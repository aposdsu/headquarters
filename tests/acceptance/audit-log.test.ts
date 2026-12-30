// Acceptance tests for the audit log's server side. Vitest + PGlite. The
// screen is in audit-log.spec.ts (Playwright).
//
// The interface these tests build to (server/audit-log.ts, behind the
// "audit-log" switch, called as listAuditLog(db, actor, query)):
//   actor   { memberId } or null when nobody is signed in
//   query   { personId?, from?, to?, page?, pageSize? }
//           from / to are "YYYY-MM-DD" in the chapter's time zone, both days included;
//           page starts at 1, pageSize defaults to 50 and is at most 100
//   result  { ok: true, data: { entries, total } }, entries newest first, each with
//           at (Date), actorMemberId, summary, recordType, recordId, recordName;
//           total counts every matching entry, not just this page.
//   refusals { ok: false, error } with "not-signed-in", "forbidden" (no "see-the-audit-log")
//           and "not-found" (switch off, even for an admin); a refusal carries no entries.
// The permission is "see-the-audit-log" ("See the audit log"), given to admins.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

async function world(switchState: "everyone" | "off" = "everyone") {
  // Inside the made-up Spring 2027 term below, so its grants count.
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.featureSwitches, { name: "audit-log", state: switchState });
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
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const grantedOnly = async (permission: string) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const entry = (actorMemberId: string, at: string, recordName: string) =>
    insert(s.auditLog, {
      at: new Date(at),
      actorMemberId,
      action: "groups.rename",
      summary: "Renamed a group",
      recordType: "group",
      recordId: recordName,
      recordName,
    });
  const { listAuditLog } = await load("@root/server/audit-log.ts");
  const list = (
    actor: { memberId: string } | null,
    query: Record<string, unknown> = {},
  ) => listAuditLog(db, actor, query);
  const past = (
    actorMemberId: string,
    action: string,
    summary: string,
    recordType = "member",
  ) =>
    insert(s.auditLog, {
      at: new Date("2027-02-01T18:00:00Z"),
      actorMemberId,
      action,
      summary,
      recordType,
      recordId: action,
      recordName: "Pat Lee",
    });
  return { db, member, admin, grantedOnly, entry, past, list };
}

describe("the audit log's data", () => {
  it("Confirm an admin gets the latest entries first, each with who, what, which record and when", async () => {
    const w = await world();
    const admin = await w.admin();
    const other = await w.member();
    await w.entry(other.id, "2027-02-01T18:00:00Z", "Older");
    await w.entry(admin.id, "2027-02-03T18:00:00Z", "Newer");

    const r = await w.list({ memberId: admin.id });
    expect(r.ok).toBe(true);
    expect(
      r.data.entries.map((e: { recordName: string }) => e.recordName),
    ).toEqual(["Newer", "Older"]);
    expect(r.data.entries[0]).toMatchObject({
      actorMemberId: admin.id,
      summary: "Renamed a group",
      recordType: "group",
      recordName: "Newer",
    });
    expect(new Date(r.data.entries[0].at).toISOString()).toBe(
      "2027-02-03T18:00:00.000Z",
    );
  });

  it("Confirm a member with the permission 'See the audit log' alone can read it", async () => {
    const w = await world();
    const reader = await w.grantedOnly("see-the-audit-log");
    await w.entry(reader.id, "2027-02-01T18:00:00Z", "Visible");
    const r = await w.list({ memberId: reader.id });
    expect(r.ok).toBe(true);
    expect(r.data.total).toBe(1);
  });

  it("Confirm filtering by person and by date range returns only the matching entries", async () => {
    const w = await world();
    const admin = await w.admin();
    const a = await w.member();
    const b = await w.member();
    await w.entry(a.id, "2027-02-01T18:00:00Z", "A early");
    await w.entry(a.id, "2027-02-10T18:00:00Z", "A late");
    await w.entry(b.id, "2027-02-10T19:00:00Z", "B late");
    const names = (r: { data: { entries: { recordName: string }[] } }) =>
      r.data.entries.map((e) => e.recordName).sort();
    const me = { memberId: admin.id };

    expect(names(await w.list(me, { personId: a.id }))).toEqual([
      "A early",
      "A late",
    ]);
    expect(
      names(await w.list(me, { from: "2027-02-09", to: "2027-02-11" })),
    ).toEqual(["A late", "B late"]);
    expect(
      names(
        await w.list(me, {
          personId: a.id,
          from: "2027-02-09",
          to: "2027-02-11",
        }),
      ),
    ).toEqual(["A late"]);
  });

  it("Confirm the next page continues where the first ended and the total counts every entry", async () => {
    const w = await world();
    const admin = await w.admin();
    for (let i = 0; i < 120; i++) {
      const minute = String(Math.floor(i / 60)).padStart(2, "0");
      const second = String(i % 60).padStart(2, "0");
      await w.entry(
        admin.id,
        `2027-02-01T18:${minute}:${second}Z`,
        `Entry ${i + 1}`,
      );
    }
    const me = { memberId: admin.id };
    const first = await w.list(me, { page: 1, pageSize: 50 });
    const second = await w.list(me, { page: 2, pageSize: 50 });
    const third = await w.list(me, { page: 3, pageSize: 50 });
    const names = (r: { data: { entries: { recordName: string }[] } }) =>
      r.data.entries.map((e) => e.recordName);
    expect(first.data.total).toBe(120);
    expect(names(first)).toEqual(
      Array.from({ length: 50 }, (_, i) => `Entry ${120 - i}`),
    );
    expect(names(second)).toEqual(
      Array.from({ length: 50 }, (_, i) => `Entry ${70 - i}`),
    );
    expect(names(third)).toEqual(
      Array.from({ length: 20 }, (_, i) => `Entry ${20 - i}`),
    );
  });
});

describe("entries about graduating members, written before that was removed", () => {
  it("Confirm past graduation entries still show, under the kind of change they had", async () => {
    const w = await world();
    const admin = await w.admin();
    await w.past(
      admin.id,
      "members.graduate",
      "Graduated a member from Active to Alumni",
    );
    await w.past(
      admin.id,
      "graduation.set-order",
      "Changed the graduation order",
      "graduation-order",
    );
    const summaries = async (query?: Record<string, unknown>) => {
      const r = await w.list({ memberId: admin.id }, query);
      expect(r.ok).toBe(true);
      return r.data.entries.map((e: { summary: string }) => e.summary).sort();
    };

    expect(await summaries()).toEqual([
      "Changed the graduation order",
      "Graduated a member from Active to Alumni",
    ]);
    expect(await summaries({ type: "member" })).toEqual([
      "Graduated a member from Active to Alumni",
    ]);
    expect(await summaries({ type: "graduation-order" })).toEqual([
      "Changed the graduation order",
    ]);
  });
});

describe("who is refused", () => {
  it("Confirm a member without 'See the audit log' is refused on the server and gets no entries", async () => {
    const w = await world();
    const admin = await w.admin();
    await w.entry(admin.id, "2027-02-01T18:00:00Z", "Secret");
    const plain = await w.member();
    const other = await w.grantedOnly("edit-all-calendars");

    for (const who of [plain, other]) {
      const r = await w.list({ memberId: who.id });
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
  });

  it("Confirm nobody signed in is refused and gets no entries", async () => {
    const w = await world();
    expect(await w.list(null)).toEqual({ ok: false, error: "not-signed-in" });
  });

  it("Confirm the audit log answers not found while its switch is off, even for an admin", async () => {
    const w = await world("off");
    const admin = await w.admin();
    await w.entry(admin.id, "2027-02-01T18:00:00Z", "Hidden");
    expect(await w.list({ memberId: admin.id })).toEqual({
      ok: false,
      error: "not-found",
    });
  });
});
