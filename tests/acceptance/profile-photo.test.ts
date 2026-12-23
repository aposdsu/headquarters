// Acceptance tests for profile photos, server side: setting, replacing and
// removing a member's photo. Vitest + PGlite against the fake R2
// (support/fake-r2.ts). The screens (choosing, cropping, the saved image) are in
// profile-photo.spec.ts (Playwright); the switched-off server is in
// profile-photo.switches-off.spec.ts.
//
// The interface these tests build to:
//   A photo is two stored_files rows per member, both kind "profile-photo",
//   contentType "image/jpeg", belongsToId = the member's id: belongsToType
//   "member-photo-512" (the large copy) and "member-photo-128" (the small one).
//   The current photo is the confirmed, not-deleted pair. Uploads use the
//   existing requestUpload in server/actions/files.ts.
//   server/actions/members.ts
//     setMemberPhoto    ("members.setPhoto";    { memberId, largeFileId, smallFileId })
//     removeMemberPhoto ("members.removePhoto"; { memberId })
//   Both behind the `roster` switch, permission "manage-the-roster" or the
//   member's own record. setMemberPhoto confirms the two uploads, deletes the
//   previous pair and writes one audit entry.
//
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteQueuedObjects, failSaves } from "../support/stored-objects.ts";
import { createFakeR2 } from "./support/fake-r2.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  close: () => Promise<void>;
};

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    (await load("@root/server/storage/client.ts")).resetStorage();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const LARGE = "member-photo-512";
const SMALL = "member-photo-128";

type Row = { [key: string]: unknown };
type Pair = { largeFileId: string; smallFileId: string };

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const fake = createFakeR2({ now: () => clock.now() });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);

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
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const officer = async () => {
    const m = await member();
    const role = await insert(s.roles, { name: "Roster officer" });
    await insert(s.rolePermissions, {
      roleId: role.id,
      permission: "manage-the-roster",
    });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const files = async () => (await db.select().from(s.storedFiles)) as Row[];
  const auditRows = async (action?: string) =>
    ((await db.select().from(s.auditLog)) as Row[]).filter(
      (r) => !action || r.action === action,
    );
  const setSwitch = async (state: "off" | "everyone") => {
    await insert(s.featureSwitches, { name: "roster", state });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  const filesActions = await load("@root/server/actions/files.ts");
  const members = await load("@root/server/actions/members.ts");

  /** What the browser does for one copy: ask for a link, then PUT the bytes. */
  const upload = async (
    by: { id: string },
    forMember: { id: string },
    belongsToType: string,
    over: Record<string, unknown> = {},
    put = true,
  ) => {
    const size = belongsToType === LARGE ? 3000 : 800;
    const contentType =
      (over.contentType as string | undefined) ?? "image/jpeg";
    const r = await filesActions.requestUpload(
      db,
      { memberId: by.id },
      {
        kind: "profile-photo",
        contentType: "image/jpeg",
        size,
        belongsToType,
        belongsToId: forMember.id,
        ...over,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (put) {
      const res = await fake.storage.fetch(r.data.url, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: new Uint8Array(size).fill(9),
      });
      expect(res.status).toBe(200);
    }
    return r.data.fileId as string;
  };
  /** The pair a member would send to setMemberPhoto. */
  const pair = async (
    by: { id: string },
    forMember: { id: string },
  ): Promise<Pair> => ({
    largeFileId: await upload(by, forMember, LARGE),
    smallFileId: await upload(by, forMember, SMALL),
  });
  const set = (
    actor: { id: string } | null,
    forMember: { id: string },
    ids: Pair,
  ) =>
    members.setMemberPhoto(db, actor && { memberId: actor.id }, {
      memberId: forMember.id,
      ...ids,
    });
  const remove = (actor: { id: string } | null, forMember: { id: string }) =>
    members.removeMemberPhoto(db, actor && { memberId: actor.id }, {
      memberId: forMember.id,
    });
  const byId = async (id: string) => (await files()).find((f) => f.id === id)!;
  /** The member's current photo: the confirmed, not-deleted rows. */
  const current = async (memberId: string) =>
    (await files()).filter(
      (f) =>
        f.kind === "profile-photo" &&
        f.belongsToId === memberId &&
        f.confirmedAt &&
        !f.deletedAt,
    );

  return {
    ...t,
    fake,
    member,
    officer,
    files,
    auditRows,
    setSwitch,
    upload,
    pair,
    set,
    remove,
    byId,
    current,
  };
}

describe("Setting a photo", () => {
  it("Confirm a member sets their own photo: both copies are confirmed, and one audit entry is written", async () => {
    const w = await world();
    const me = await w.member();
    const ids = await w.pair(me, me);

    const result = await w.set(me, me, ids);
    expect(result.ok, JSON.stringify(result)).toBe(true);

    const now = await w.current(me.id);
    expect(now.map((f) => f.belongsToType).sort()).toEqual([SMALL, LARGE]);
    for (const f of now) {
      expect(f.contentType).toBe("image/jpeg");
      expect(f.uploadedBy).toBe(me.id);
    }
    expect((await w.byId(ids.largeFileId)).belongsToType).toBe(LARGE);
    expect((await w.byId(ids.smallFileId)).belongsToType).toBe(SMALL);

    const audit = await w.auditRows("members.setPhoto");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorMemberId: me.id });
    expect(w.fake.keys()).toHaveLength(2);
  });

  it("Confirm a new photo replaces the old pair: the old files are deleted with a reason and gone from storage, and the member keeps exactly one photo", async () => {
    const w = await world();
    const me = await w.member();
    const first = await w.pair(me, me);
    expect((await w.set(me, me, first)).ok).toBe(true);
    const firstKeys = [
      (await w.byId(first.largeFileId)).key,
      (await w.byId(first.smallFileId)).key,
    ] as string[];

    const second = await w.pair(me, me);
    expect((await w.set(me, me, second)).ok).toBe(true);

    for (const id of [first.largeFileId, first.smallFileId]) {
      const old = await w.byId(id);
      expect(old.deletedAt).toBeTruthy();
      expect(String(old.deleteReason)).not.toBe("");
      expect(old.deletedBy).toBe(me.id);
    }
    await deleteQueuedObjects(w.db);
    for (const key of firstKeys) expect(w.fake.keys()).not.toContain(key);

    const now = await w.current(me.id);
    expect(now.map((f) => f.id).sort()).toEqual(
      [second.largeFileId, second.smallFileId].sort(),
    );
    expect(await w.auditRows("members.setPhoto")).toHaveLength(2);
  });

  it("Confirm an officer with Manage the roster sets and removes another member's photo", async () => {
    const w = await world();
    const officer = await w.officer();
    const lex = await w.member();
    const ids = await w.pair(officer, lex);

    expect((await w.set(officer, lex, ids)).ok).toBe(true);
    expect(await w.current(lex.id)).toHaveLength(2);
    expect(await w.auditRows("members.setPhoto")).toHaveLength(1);

    expect((await w.remove(officer, lex)).ok).toBe(true);
    expect(await w.current(lex.id)).toHaveLength(0);
    await deleteQueuedObjects(w.db);
    expect(w.fake.keys()).toEqual([]);
    const audit = await w.auditRows("members.removePhoto");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorMemberId: officer.id });
  });

  it("Confirm a member without Manage the roster can't set or remove another member's photo", async () => {
    const w = await world();
    const lex = await w.member();
    const mine = await w.member();
    const theirs = await w.pair(lex, lex);
    expect((await w.set(lex, lex, theirs)).ok).toBe(true);

    // Setting is refused even with files the actor really uploaded.
    const ids = await w.pair(mine, lex);
    expect(await w.set(mine, lex, ids)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await w.remove(mine, lex)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await w.set(null, lex, ids)).toMatchObject({ ok: false });

    // Lex's photo is untouched, and only Lex's own change was audited.
    expect((await w.current(lex.id)).map((f) => f.id).sort()).toEqual(
      [theirs.largeFileId, theirs.smallFileId].sort(),
    );
    expect(await w.auditRows("members.setPhoto")).toHaveLength(1);
    expect(await w.auditRows("members.removePhoto")).toHaveLength(0);
  });

  it("Confirm files that aren't this member's own photo uploads are refused, and nothing changes", async () => {
    const w = await world();
    const me = await w.member();
    const other = await w.member();
    const good = await w.pair(me, me);

    const cases: Record<string, Pair> = {
      "someone else's uploads": await w.pair(other, me),
      "uploads for another member": await w.pair(me, other),
      "the copies swapped": {
        largeFileId: good.smallFileId,
        smallFileId: good.largeFileId,
      },
      "the same copy twice": {
        largeFileId: good.largeFileId,
        smallFileId: good.largeFileId,
      },
      "a file that was never uploaded": {
        largeFileId: await w.upload(me, me, LARGE, {}, false),
        smallFileId: await w.upload(me, me, SMALL),
      },
      "another kind of file": {
        largeFileId: await w.upload(me, me, LARGE, { kind: "store-photo" }),
        smallFileId: await w.upload(me, me, SMALL),
      },
      "a photo that isn't a JPEG": {
        largeFileId: await w.upload(me, me, LARGE, {
          contentType: "image/png",
        }),
        smallFileId: await w.upload(me, me, SMALL),
      },
      "a file that doesn't exist": {
        largeFileId: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10",
        smallFileId: good.smallFileId,
      },
    };
    for (const [label, ids] of Object.entries(cases)) {
      const result = await w.set(me, me, ids);
      expect(result.ok, label).toBe(false);
      expect(await w.current(me.id), label).toHaveLength(0);
    }
    expect(await w.auditRows("members.setPhoto")).toHaveLength(0);

    // The honest pair still works afterwards.
    expect((await w.set(me, me, good)).ok).toBe(true);
  });
});

describe("Removing a photo", () => {
  it("Confirm removing a photo deletes both copies with a reason, empties storage and writes one audit entry", async () => {
    const w = await world();
    const me = await w.member();
    const ids = await w.pair(me, me);
    expect((await w.set(me, me, ids)).ok).toBe(true);

    expect((await w.remove(me, me)).ok).toBe(true);
    expect(await w.current(me.id)).toHaveLength(0);
    for (const id of [ids.largeFileId, ids.smallFileId]) {
      const f = await w.byId(id);
      expect(f.deletedAt).toBeTruthy();
      expect(String(f.deleteReason)).not.toBe("");
    }
    await deleteQueuedObjects(w.db);
    expect(w.fake.keys()).toEqual([]);
    expect(await w.auditRows("members.removePhoto")).toHaveLength(1);
  });

  it("Confirm when a new photo, or removing it, couldn't be saved, the photo the member had is still stored", async () => {
    const w = await world();
    const me = await w.member();
    const first = await w.pair(me, me);
    expect((await w.set(me, me, first)).ok).toBe(true);
    const second = await w.pair(me, me);

    await failSaves(w.db);
    await expect(w.set(me, me, second)).rejects.toThrow();
    await expect(w.remove(me, me)).rejects.toThrow();
    await deleteQueuedObjects(w.db);
    for (const id of [first.largeFileId, first.smallFileId]) {
      const { key, deletedAt } = await w.byId(id);
      expect(deletedAt).toBeNull();
      expect(w.fake.keys()).toContain(key);
    }
  });
});

describe("The roster switch", () => {
  it("Confirm both photo actions answer not found, and change nothing, while the roster is off", async () => {
    const w = await world();
    const me = await w.member();
    const ids = await w.pair(me, me);
    await w.setSwitch("off");

    expect(await w.set(me, me, ids)).toEqual({ ok: false, error: "not-found" });
    expect(await w.remove(me, me)).toEqual({ ok: false, error: "not-found" });
    expect(await w.current(me.id)).toHaveLength(0);
    expect(await w.auditRows("members.setPhoto")).toEqual([]);
    expect(await w.auditRows("members.removePhoto")).toEqual([]);
  });
});

/** Deletes a member's account through the action, as an admin. */
async function erase(
  w: Awaited<ReturnType<typeof world>>,
  who: { id: string },
) {
  process.env.BETTER_AUTH_SECRET ??= "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
  const eraser = await w.member();
  const s = await load("@root/server/db/schema.ts");
  await w.db.insert(s.admins).values({ memberId: eraser.id });
  await w.db
    .insert(s.featureSwitches)
    .values({ name: "remove-members", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const members = await load("@root/server/actions/members.ts");
  const gone = await members.deleteAccount(
    w.db,
    { memberId: eraser.id },
    { memberId: who.id },
  );
  expect(gone.ok, JSON.stringify(gone)).toBe(true);
}

describe("A page left open while the account is deleted", () => {
  it("Confirm an officer can neither set a deleted member's photo from files uploaded before the deletion nor upload one since, and no photo of theirs is shown", async () => {
    const w = await world();
    const officer = await w.officer();
    const goes = await w.member();
    const stays = await w.member();
    const before = await w.pair(officer, goes);
    const kept = await w.pair(officer, stays);

    await erase(w, goes);
    expect(await w.set(officer, goes, before)).toEqual({
      ok: false,
      error: "not-found",
    });
    const records = (await w.files()).length;
    const filesActions = await load("@root/server/actions/files.ts");
    for (const belongsToType of [LARGE, SMALL]) {
      expect(
        await filesActions.requestUpload(
          w.db,
          { memberId: officer.id },
          {
            kind: "profile-photo",
            contentType: "image/jpeg",
            size: 800,
            belongsToType,
            belongsToId: goes.id,
          },
        ),
      ).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.files()).toHaveLength(records);
    expect(await w.current(goes.id)).toHaveLength(0);

    // The same officer can still upload for, and set, someone in the chapter.
    await w.pair(officer, stays);
    const ok = await w.set(officer, stays, kept);
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(await w.current(stays.id)).toHaveLength(2);
  });

  it("Confirm a member who can't change someone's photo gets the same answer whoever it's for", async () => {
    const w = await world();
    const plain = await w.member();
    const goes = await w.member();
    const stays = await w.member();
    await erase(w, goes);
    const filesActions = await load("@root/server/actions/files.ts");

    /** Asks for both copies, then tries to make them that member's photo. */
    const attempt = async (who: { id: string }) => {
      const asked = [];
      const ids = [];
      for (const belongsToType of [LARGE, SMALL]) {
        const r = await filesActions.requestUpload(
          w.db,
          { memberId: plain.id },
          {
            kind: "profile-photo",
            contentType: "image/jpeg",
            size: 800,
            belongsToType,
            belongsToId: who.id,
          },
        );
        expect(r.ok, JSON.stringify(r)).toBe(true);
        const { fileId, url, ...rest } = r.data;
        expect(url).toBeTruthy();
        ids.push(fileId as string);
        asked.push({ ...r, data: rest });
      }
      const [largeFileId, smallFileId] = ids as [string, string];
      const set = await w.set(plain, who, { largeFileId, smallFileId });
      return { asked, set };
    };

    const gone = await attempt(goes);
    const current = await attempt(stays);
    expect(gone).toEqual(current);
    expect(current.set.ok).toBe(false);
    expect(await w.current(goes.id)).toHaveLength(0);
    expect(await w.current(stays.id)).toHaveLength(0);
  });
});
