// Acceptance tests for who the audit log says made a change when no member did.
// Vitest + PGlite; the screen is in audit-log-actor.spec.ts (Playwright).
//
// The interface these tests build to:
//   auditLog (server/db/schema.ts) has a column actorKind: "member" |
//     "system-admin" | "developer" | "hq".
//   changeSwitch (the developers' feature switch command) writes "developer".
//   System actions (defineSystemAction) write "system-admin".
//   listAuditLog entries each carry actorKind.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  close: () => Promise<void>;
};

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
    (await load("server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

async function world() {
  (await load("server/clock.ts")).pinClock(new Date("2027-02-10T20:00:00Z"));
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.featureSwitches, { name: "audit-log", state: "everyone" });
  const reader = await insert(s.members, {
    firstName: "Rae",
    lastName: "Reader",
    email: "rae@example.test",
  });
  await insert(s.admins, { memberId: reader.id });
  const newAdmin = await insert(s.members, {
    firstName: "Nia",
    lastName: "Newadmin",
    email: "nia@example.test",
  });
  const { listAuditLog } = await load("server/audit-log.ts");
  const entries = async () => {
    const r = await listAuditLog(db, { memberId: reader.id }, {});
    expect(r.ok).toBe(true);
    return r.data.entries as {
      actorMemberId: string | null;
      actorKind: string;
      action?: string;
      recordName: string;
    }[];
  };
  return { db, s, insert, newAdmin, entries };
}

describe("who the audit log says made a change", () => {
  it("Confirm a switch changed with the feature switch command is read back as a developer's change with no member", async () => {
    const w = await world();
    const command = await load("server/features/command.ts");
    await command.changeSwitch(w.db, "calendar-reading", "everyone", []);

    const [entry] = await w.entries();
    expect(entry).toMatchObject({
      actorMemberId: null,
      actorKind: "developer",
      recordName: "Calendar reading",
    });
  });

  it("Confirm a change the system admin made is read back as the system admin's change with no member", async () => {
    const w = await world();
    const admins = await load("server/actions/admins.ts");
    const r = await admins.addAdminAsSystemAdmin(w.db, {
      memberId: w.newAdmin.id,
    });
    expect(r.ok).toBe(true);

    const [entry] = await w.entries();
    expect(entry).toMatchObject({
      actorMemberId: null,
      actorKind: "system-admin",
      recordName: "Nia Newadmin",
    });
  });

  it("Confirm a change a member made is read back as a member's change", async () => {
    const w = await world();
    const admins = await load("server/actions/admins.ts");
    const r = await admins.addAdmin(
      w.db,
      { memberId: (await w.db.select().from(w.s.admins))[0].memberId },
      { memberId: w.newAdmin.id },
    );
    expect(r.ok).toBe(true);
    const [entry] = await w.entries();
    expect(entry.actorKind).toBe("member");
    expect(entry.actorMemberId).not.toBeNull();
  });

  it('Confirm a change the app made itself is listed as made by The app, and filtering by "hq" finds it', async () => {
    const w = await world();
    const { recordAudit } = await load("server/audit-record.ts");
    await recordAudit(w.db, "hq", {
      action: "terms.start",
      summary: "Started a term",
      recordType: "term",
      recordId: "made-up-term",
      recordName: "Made-up Term",
    });
    const { listAuditLog } = await load("server/audit-log.ts");
    const readerId = (await w.db.select().from(w.s.admins))[0].memberId;
    const r = await listAuditLog(
      w.db,
      { memberId: readerId },
      { personId: "hq" },
    );
    expect(r.ok).toBe(true);
    expect(
      (r.data.entries as { recordName: string; person: string }[]).map((e) => [
        e.recordName,
        e.person,
      ]),
    ).toEqual([["Made-up Term", "The app"]]);
  });
});
