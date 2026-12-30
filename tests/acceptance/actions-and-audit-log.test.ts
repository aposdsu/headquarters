// Acceptance tests for the actions layer with the audit log. There is no
// screen, so these are Vitest integration tests (PGlite).
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// Terms (the chapter's time zone is America/Los_Angeles):
//   last term    2026-08-24 .. 2026-12-18
//   current term 2027-01-19 .. 2027-05-14
// "Today" is pinned to 2027-02-10 (20:00 UTC).
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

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
  client: {
    query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
  };
  close: () => Promise<void>;
};

const open: Opened[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const PERMISSION = "manage-groups-and-positions";

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as {
      id: string;
    };

  const last = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-18",
    isCurrent: false,
  });
  const current = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const group = await insert(s.groups, { name: "Service Committee" });

  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  /** A member whose only grant is a role holding `permission`, in `termId`. */
  const grantedOnly = async (permission: string, termId: string) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role for ${permission}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, { roleId: role.id, termId, memberId: m.id });
    return m;
  };

  const groupName = async (id = group.id) =>
    (await db.select().from(s.groups).where(eq(s.groups.id, id)))[0]?.name as
      string | undefined;
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as {
      [key: string]: unknown;
    }[];

  return {
    ...t,
    s,
    insert,
    terms: { last, current },
    group,
    member,
    admin,
    grantedOnly,
    groupName,
    auditRows,
  };
}

describe("Schema failure", () => {
  it("Confirm input that fails its schema is refused with the field errors, and nothing changes", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const admin = await w.admin();

    const tooLong = await renameGroup(
      w.db,
      { memberId: admin.id },
      { groupId: w.group.id, name: "x".repeat(81) },
    );
    expect(tooLong.ok).toBe(false);
    expect(tooLong.error).toBe("invalid-input");
    expect(Object.keys(tooLong.fieldErrors)).toEqual(["name"]);
    expect(tooLong.fieldErrors.name.length).toBeGreaterThan(0);

    const blank = await renameGroup(
      w.db,
      { memberId: admin.id },
      { groupId: w.group.id, name: "   " },
    );
    expect(blank).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(blank.fieldErrors)).toEqual(["name"]);

    const notAnId = await renameGroup(
      w.db,
      { memberId: admin.id },
      { groupId: "not-a-uuid", name: "Fine" },
    );
    expect(notAnId).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(notAnId.fieldErrors)).toEqual(["groupId"]);

    const missing = await renameGroup(w.db, { memberId: admin.id }, {});
    expect(missing).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(missing.fieldErrors).sort()).toEqual([
      "groupId",
      "name",
    ]);

    expect(await w.groupName()).toBe("Service Committee");
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm input is checked before permission, so a refused schema never reveals a permission answer", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const nobody = await w.member();

    const result = await renameGroup(
      w.db,
      { memberId: nobody.id },
      { groupId: w.group.id, name: "" },
    );
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  });
});

describe("Permission", () => {
  it("Confirm a member without the action's permission is refused on the server and nothing changes", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const plain = await w.member();
    const otherPermission = await w.grantedOnly(
      "edit-all-calendars",
      w.terms.current.id,
    );

    for (const who of [plain, otherPermission]) {
      const result = await renameGroup(
        w.db,
        { memberId: who.id },
        { groupId: w.group.id, name: "Renamed" },
      );
      expect(result).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.groupName()).toBe("Service Committee");
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm a member who has the permission this term is allowed", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const granted = await w.grantedOnly(PERMISSION, w.terms.current.id);
    const admin = await w.admin();

    const a = await renameGroup(
      w.db,
      { memberId: granted.id },
      { groupId: w.group.id, name: "Granted rename" },
    );
    expect(a).toEqual({
      ok: true,
      data: { id: w.group.id, name: "Granted rename" },
    });
    const b = await renameGroup(
      w.db,
      { memberId: admin.id },
      { groupId: w.group.id, name: "Admin rename" },
    );
    expect(b).toEqual({
      ok: true,
      data: { id: w.group.id, name: "Admin rename" },
    });
    expect(await w.groupName()).toBe("Admin rename");
  });

  it("Confirm a member whose only grant was for last term is refused, because permissions follow the term", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const former = await w.grantedOnly(PERMISSION, w.terms.last.id);

    const result = await renameGroup(
      w.db,
      { memberId: former.id },
      { groupId: w.group.id, name: "Renamed" },
    );
    expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(await w.groupName()).toBe("Service Committee");
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("Nobody signed in", () => {
  it("Confirm an action called with no signed-in member is refused and nothing changes", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");

    const result = await renameGroup(w.db, null, {
      groupId: w.group.id,
      name: "Renamed",
    });
    expect(result).toEqual({ ok: false, error: "not-signed-in" });

    // Not signed in is answered first, even for input that is also invalid.
    const invalid = await renameGroup(w.db, null, {});
    expect(invalid).toEqual({ ok: false, error: "not-signed-in" });

    expect(await w.groupName()).toBe("Service Committee");
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("The audit log entry", () => {
  it("Confirm a successful action leaves exactly one entry saying who, what, which record and when", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const admin = await w.admin();

    const result = await renameGroup(
      w.db,
      { memberId: admin.id },
      { groupId: w.group.id, name: "  Fellowship Committee  " },
    );
    expect(result).toEqual({
      ok: true,
      data: { id: w.group.id, name: "Fellowship Committee" },
    });
    expect(await w.groupName()).toBe("Fellowship Committee");

    const rows = await w.auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: admin.id,
      action: "groups.rename",
      summary: "Renamed a group",
      recordType: "group",
      recordId: w.group.id,
      recordName: "Fellowship Committee",
    });
    expect((rows[0].at as Date).getTime()).toBe(PINNED.getTime());
  });

  it("Confirm each successful call adds its own single entry and a refused call adds none", async () => {
    const w = await world();
    const { renameGroup } = await load("@root/server/actions/groups.ts");
    const admin = await w.admin();
    const plain = await w.member();
    const as = (m: { id: string }) => ({ memberId: m.id });

    await renameGroup(w.db, as(admin), { groupId: w.group.id, name: "One" });
    await renameGroup(w.db, as(plain), { groupId: w.group.id, name: "Nope" });
    await renameGroup(w.db, as(admin), { groupId: w.group.id, name: "Two" });

    const rows = await w.auditRows();
    expect(rows.map((r) => r.recordName).sort()).toEqual(["One", "Two"]);
  });

  it("Confirm the change and its entry are saved together by the same action", async () => {
    const w = await world();
    const { defineAction } = await load("@root/server/actions/define.ts");
    const admin = await w.admin();
    const touch = defineAction({
      name: "test.touch",
      input: z.object({ groupId: z.string().uuid(), name: z.string() }),
      permission: PERMISSION,
      run: async ({
        tx,
        input,
      }: {
        tx: any; // eslint-disable-line @typescript-eslint/no-explicit-any
        input: { groupId: string; name: string };
      }) => {
        await tx
          .update(w.s.groups)
          .set({ name: input.name })
          .where(eq(w.s.groups.id, input.groupId));
        return { id: input.groupId, name: input.name };
      },
      audit: (_input: unknown, result: { id: string; name: string }) => ({
        summary: "Touched a group",
        recordType: "group",
        recordId: result.id,
        recordName: result.name,
      }),
    });

    const result = await touch(
      w.db,
      { memberId: admin.id },
      { groupId: w.group.id, name: "Touched" },
    );
    expect(result.ok).toBe(true);
    expect(await w.groupName()).toBe("Touched");
    const rows = await w.auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: "test.touch",
      summary: "Touched a group",
      recordName: "Touched",
    });
  });
});

describe("Work that fails halfway", () => {
  it("Confirm when the work throws after changing something, the call rejects and neither the change nor an entry is saved", async () => {
    const w = await world();
    const { defineAction } = await load("@root/server/actions/define.ts");
    const admin = await w.admin();
    const boom = defineAction({
      name: "test.fail-halfway",
      input: z.object({ groupId: z.string().uuid() }),
      permission: PERMISSION,
      run: async ({
        tx,
        input,
      }: {
        tx: any; // eslint-disable-line @typescript-eslint/no-explicit-any
        input: { groupId: string };
      }) => {
        await tx
          .update(w.s.groups)
          .set({ name: "Half done" })
          .where(eq(w.s.groups.id, input.groupId));
        await tx.insert(w.s.groups).values({ name: "Half-made group" });
        throw new Error("The work failed halfway");
      },
      audit: () => ({
        summary: "Should never be saved",
        recordType: "group",
        recordId: "x",
        recordName: "x",
      }),
    });

    await expect(
      boom(w.db, { memberId: admin.id }, { groupId: w.group.id }),
    ).rejects.toThrow("The work failed halfway");

    expect(await w.groupName()).toBe("Service Committee");
    // HQ's own Testers group exists in every database; ignore it.
    const groups = (await w.db.select().from(w.s.groups)).filter(
      (g: { isTesters?: boolean }) => !g.isTesters,
    );
    expect(groups.map((g: { name: string }) => g.name)).toEqual([
      "Service Committee",
    ]);
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("The audit write fails", () => {
  it("Confirm when the audit entry can't be saved, the call rejects and the change is not saved either", async () => {
    const w = await world();
    const { defineAction } = await load("@root/server/actions/define.ts");
    const admin = await w.admin();
    const unsavable = defineAction({
      name: "test.unsavable-audit",
      input: z.object({ groupId: z.string().uuid() }),
      permission: PERMISSION,
      run: async ({
        tx,
        input,
      }: {
        tx: any; // eslint-disable-line @typescript-eslint/no-explicit-any
        input: { groupId: string };
      }) => {
        await tx
          .update(w.s.groups)
          .set({ name: "Changed before audit" })
          .where(eq(w.s.groups.id, input.groupId));
        return { id: input.groupId };
      },
      // The NUL (\u0000) is intentional: Postgres can't store it in a text column.
      audit: (_input: unknown, result: { id: string }) => ({
        summary: "Changed a group",
        recordType: "group",
        recordId: result.id,
        recordName: "bad\u0000name",
      }),
    });

    await expect(
      unsavable(w.db, { memberId: admin.id }, { groupId: w.group.id }),
    ).rejects.toThrow();

    expect(await w.groupName()).toBe("Service Committee");
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("No secrets in the entry", () => {
  it("Confirm an entry holds only the fields the log keeps and none of the input's passwords, tokens or personal details", async () => {
    const w = await world();
    const { defineAction } = await load("@root/server/actions/define.ts");
    const admin = await w.admin();
    const SECRETS = {
      password: "hunter2-Sup3rSecret!",
      token: "tok_live_9f8e7d6c5b4a",
      email: "private.person@secret-mail.test",
      phone: "+1 555 013 7788",
    };
    const risky = defineAction({
      name: "test.risky-input",
      input: z.object({
        groupId: z.string().uuid(),
        password: z.string(),
        token: z.string(),
        email: z.string(),
        phone: z.string(),
      }),
      permission: PERMISSION,
      // As one that makes something new does, so what was sent is hashed.
      once: (input: { groupId: string }) => ({ ...input, id: input.groupId }),
      run: async ({ input }: { input: { groupId: string } }) => ({
        id: input.groupId,
        name: "Service Committee",
      }),
      audit: (_input: unknown, result: { id: string; name: string }) => ({
        summary: "Handled a risky input",
        recordType: "group",
        recordId: result.id,
        recordName: result.name,
      }),
    });

    const result = await risky(
      w.db,
      { memberId: admin.id },
      { groupId: w.group.id, ...SECRETS },
    );
    expect(result.ok).toBe(true);

    const { rows } = await w.client.query("select * from audit_log");
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        "id",
        "at",
        "actor_member_id",
        "actor_kind",
        "action",
        "summary",
        "record_type",
        "record_id",
        "record_name",
        // For telling a second try from the first: the id the form sent, and
        // a hash of what it sent, keyed with the server's secret, so nothing
        // in it can be read back. No screen is given either.
        "request_id",
        "request_hash",
        // The acting system admin's email, kept only on a system admin's own
        // entry so the log says which admin made a change.
        "actor_name",
        // The table's columns: what changed, from what, to what, and the
        // role it was done in. None apply to this entry, so they are empty.
        "verb",
        "field",
        "before",
        "after",
        "actor_role",
        "withheld",
      ].sort(),
    );
    expect(rows[0].actor_name).toBeNull();
    expect(rows[0].withheld).toBe(false);
    expect(rows[0].field).toBeNull();
    expect(rows[0].request_hash).toMatch(/^[0-9a-f]{64}$/);
    const text = JSON.stringify(rows[0]);
    for (const secret of Object.values(SECRETS)) {
      expect(text).not.toContain(secret);
    }
  });
});
