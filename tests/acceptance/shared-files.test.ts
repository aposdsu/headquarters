// Acceptance tests for adding a shared file, server side. Vitest + PGlite. The
// screens, the fake Drive and the fake picker are in shared-files.spec.ts
// (Playwright); with the switch off the pages are in
// shared-files.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "shared-files" entry; featureForPath says "shared-files" for /files,
//                             /files/manage and any folder page under them
//   server/actions/shared-files.ts   (permission "manage-shared-files", feature switch "shared-files")
//     checkSharedLink(db, actor, { url, accessToken? })
//     addSharedFile(db, actor, { url, name, accessToken? })
//     turnOnLinkSharing(db, actor, { url, accessToken })
//         `accessToken` is Google's short-lived token from the file picker, sent only for a file chosen
//         with the picker. A pasted link has none. Whoever sends one must hold a position this term
//         whose own chapter Google account is set, or the action answers
//         { ok: false, error: "forbidden" } before it reads anything.
//   Every action answers not-signed-in with nobody, forbidden without the permission, and not-found
//   while the switch is off, even for an admin.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  while (open.length) await open.pop()!.close();
});

const LINK =
  "https://drive.google.com/file/d/1abcdefghijklmnopqrstuvwxyz012345/view";

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = async () => {
    n += 1;
    return insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
    });
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  /** Makes the member hold a position this term, with or without its own chapter Google account. */
  const holdPosition = async (
    memberId: string,
    accountEmail: string | null,
  ) => {
    const group = await insert(s.groups, { name: `Group ${++n}` });
    const position = await insert(s.positions, {
      groupId: group.id,
      name: `Position ${n}`,
      accountEmail,
    });
    await insert(s.positionHolders, {
      positionId: position.id,
      memberId,
      termId: term.id,
    });
  };
  await insert(s.featureSwitches, { name: "shared-files", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/shared-files.ts");
  return { ...t, s, term, member, grantedOnly, holdPosition, actions };
}

describe("Who may add a shared file, and the shared files switch", () => {
  it("Confirm the shared files switch covers the Shared files and Manage shared files pages", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    for (const path of [
      "/files",
      "/files/manage",
      "/files/rush-week",
      "/files/manage/rush-week",
    ]) {
      expect(featureForPath(path), path).toBe("shared-files");
    }
  });

  it("Confirm only 'manage shared files' may check or add a link, and nobody signed in may", async () => {
    const w = await world();
    const plain = await w.member();
    const other = await w.grantedOnly("post-announcements");
    for (const who of [{ memberId: plain.id }, { memberId: other.id }]) {
      expect(await w.actions.checkSharedLink(w.db, who, { url: LINK })).toEqual(
        { ok: false, error: "forbidden" },
      );
      expect(
        await w.actions.addSharedFile(w.db, who, { url: LINK, name: "Sneaky" }),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    const signedOut = await w.actions.addSharedFile(w.db, null, {
      url: LINK,
      name: "Sneaky",
    });
    expect(signedOut.error).toBe("not-signed-in");
  });

  it("Confirm a file picked with Google's picker is refused for an officer who holds no position with its own chapter account, and for a member without the permission", async () => {
    const w = await world();
    const officer = await w.grantedOnly("manage-shared-files");
    const bare = { memberId: officer.id };
    // A position without its own account is no use for the picker either.
    await w.holdPosition(officer.id, null);
    const holder = await w.member();
    await w.holdPosition(holder.id, "vp-service@example.org");
    const accessToken = "picker-someone@example.org-0123abcd";
    for (const r of [
      await w.actions.checkSharedLink(w.db, bare, { url: LINK, accessToken }),
      await w.actions.addSharedFile(w.db, bare, {
        url: LINK,
        name: "Picked",
        accessToken,
      }),
      await w.actions.turnOnLinkSharing(w.db, bare, { url: LINK, accessToken }),
      // Holding the position's account isn't enough without the permission.
      await w.actions.checkSharedLink(
        w.db,
        { memberId: holder.id },
        {
          url: LINK,
          accessToken,
        },
      ),
    ]) {
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
  });

  it("Confirm every action answers not found while the shared files switch is off, even for an admin", async () => {
    const w = await world();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(
        (await load("drizzle-orm")).eq(
          w.s.featureSwitches.name,
          "shared-files",
        ),
      );
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const who = { memberId: admin.id };
    const accessToken = "picker-someone@example.org-0123abcd";
    for (const r of [
      await w.actions.checkSharedLink(w.db, who, { url: LINK }),
      await w.actions.addSharedFile(w.db, who, { url: LINK, name: "Nope" }),
      await w.actions.turnOnLinkSharing(w.db, who, { url: LINK, accessToken }),
    ]) {
      expect(r.error).toBe("not-found");
    }
  });
});
