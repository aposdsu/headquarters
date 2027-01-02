// Acceptance tests for credit added by hand, server code.
// Vitest + PGlite. The screens are in credit.spec.ts (Playwright).
//
// The interface these tests build to (written before any code):
//   server/actions/credit.ts   (permission "add-credit-by-hand", feature switch "requirements")
//     addCredit(db, actor, { requirementId, memberId, partId?, amount, note })
//         amount is the text typed in the one duration field (hours: "2", "2h",
//         "1:30", "90m") or a whole number (count). note is required. Saved for
//         the current term. -> data { id, entered, counted } in the kind's unit
//         (minutes for hours): what was typed, and how much of it counts after
//         the requirement's cap on outside credit.
//         Refusals: "forbidden" (no permission, or the member is the actor),
//         "invalid-input" with fieldErrors (unreadable amount, empty note, hand
//         entry blocked as fieldErrors.requirementId), "not-found" (switch off).
//     deleteCredit(db, actor, { id })   same permission and switch
//   server/credit.ts
//     memberCredit(db, { memberId, requirementId, termId }) -> number
//         the member's progress in the kind's unit: every credit counted, with
//         the credit added by hand limited to the requirement's cap.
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
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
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
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });

  const actions = await load("@root/server/actions/credit.ts");
  const { memberCredit } = await load("@root/server/credit.ts");

  const officer = await grantedOnly("add-credit-by-hand");
  const actor = { memberId: officer.id };
  const student = await member();

  const requirement = async (over: Record<string, unknown> = {}) => {
    const r = await insert(s.requirements, {
      name: "Service",
      color: "blue",
      kind: "hours",
      ...over,
    });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    return r;
  };
  const add = (requirementId: string, over: Record<string, unknown> = {}) =>
    actions.addCredit(db, actor, {
      requirementId,
      memberId: student.id,
      amount: "2",
      note: "Tutoring at Hoover High",
      ...over,
    });
  const progress = (requirementId: string, memberId = student.id) =>
    memberCredit(db, {
      memberId,
      requirementId,
      termId: term.id,
    }) as Promise<number>;
  const rowsFor = async (requirementId: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (await db.select().from(s.credits)) as any[];

  return {
    ...t,
    s,
    term,
    actions,
    officer,
    actor,
    student,
    member,
    grantedOnly,
    requirement,
    add,
    progress,
    rowsFor,
    audit: async () =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await db.select().from(s.auditLog)) as any[],
  };
}

describe("Adding credit by hand", () => {
  it("Confirm an officer with 'add credit by hand' saves 2 hours with a note, who added it and when", async () => {
    const w = await world();
    const service = await w.requirement();
    const r = await w.add(service.id);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toEqual(
      expect.objectContaining({ entered: 120, counted: 120 }),
    );
    const rows = await w.rowsFor(service.id);
    expect(rows).toEqual([
      expect.objectContaining({
        requirementId: service.id,
        termId: w.term.id,
        memberId: w.student.id,
        amount: 120,
        note: "Tutoring at Hoover High",
        addedByMemberId: w.officer.id,
      }),
    ]);
    expect(rows[0].createdAt).toBeInstanceOf(Date);
    expect(rows[0].createdAt.toISOString()).toBe(PINNED.toISOString());
    expect(await w.progress(service.id)).toBe(120);
  });

  it("Confirm the amount typed as 2, 2h, 1:30 or 90m is read as one duration, and an unreadable one or a missing note is refused", async () => {
    const w = await world();
    const service = await w.requirement();
    for (const [text, minutes] of [
      ["2", 120],
      ["2h", 120],
      ["1:30", 90],
      ["90m", 90],
    ] as const) {
      const r = await w.add(service.id, { amount: text });
      expect(r.ok, text).toBe(true);
      expect(r.data.entered, text).toBe(minutes);
    }
    const bad = await w.add(service.id, { amount: "1:75" });
    expect(bad.error).toBe("invalid-input");
    expect(bad.fieldErrors.amount).toBeTruthy();
    const noNote = await w.add(service.id, { note: "   " });
    expect(noNote.error).toBe("invalid-input");
    expect(noNote.fieldErrors.note).toBeTruthy();
    expect(await w.rowsFor(service.id)).toHaveLength(4);
  });

  it("Confirm a member without 'add credit by hand' is refused and nothing is saved", async () => {
    const w = await world();
    const service = await w.requirement();
    const other = await w.grantedOnly("set-requirements");
    const r = await w.actions.addCredit(
      w.db,
      { memberId: other.id },
      {
        requirementId: service.id,
        memberId: w.student.id,
        amount: "2",
        note: "Nope",
      },
    );
    expect(r).toEqual({ ok: false, error: "forbidden" });
    expect(await w.rowsFor(service.id)).toEqual([]);
  });

  it("Confirm a count requirement takes 100000 but refuses 200000, 0, -1 and 1.5 with 'Enter a whole number, like 6.'", async () => {
    const w = await world();
    const drive = await w.requirement({ name: "Pledges", kind: "count" });
    for (const typed of ["200000", "0", "-1", "1.5"]) {
      const r = await w.add(drive.id, { amount: typed });
      expect(r.ok).toBe(false);
      expect(r.fieldErrors.amount).toContain("Enter a whole number, like 6.");
    }
    expect(await w.rowsFor(drive.id)).toEqual([]);
    const ok = await w.add(drive.id, { amount: "100000" });
    expect(ok.ok).toBe(true);
    expect(await w.progress(drive.id)).toBe(100000);
  });

  it("Confirm a requirement with hand entry blocked refuses credit, even from an admin", async () => {
    const w = await world();
    const meetings = await w.requirement({
      name: "Chapter meetings",
      kind: "percentage",
      handCreditBlocked: true,
    });
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    for (const actor of [w.actor, { memberId: admin.id }]) {
      const r = await w.actions.addCredit(w.db, actor, {
        requirementId: meetings.id,
        memberId: w.student.id,
        amount: "1",
        note: "Came late",
      });
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(r.fieldErrors.requirementId).toBeTruthy();
    }
    expect(await w.rowsFor(meetings.id)).toEqual([]);
  });

  it("Confirm with a cap of 5 outside hours and 4 already added, 3 more count only 1 more hour and the answer says so", async () => {
    const w = await world();
    const service = await w.requirement({ outsideCap: 300 });
    expect((await w.add(service.id, { amount: "4h" })).data).toEqual(
      expect.objectContaining({ entered: 240, counted: 240 }),
    );
    expect(await w.progress(service.id)).toBe(240);
    const r = await w.add(service.id, { amount: "3h" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data).toEqual(
      expect.objectContaining({ entered: 180, counted: 60 }),
    );
    // Saved as typed, counted only up to the cap.
    expect(await w.progress(service.id)).toBe(300);
    expect((await w.rowsFor(service.id)).map((x) => x.amount).sort()).toEqual([
      180, 240,
    ]);
    // Past the cap, nothing more counts.
    const more = await w.add(service.id, { amount: "1h" });
    expect(more.data).toEqual(
      expect.objectContaining({ entered: 60, counted: 0 }),
    );
    expect(await w.progress(service.id)).toBe(300);
  });

  it("Confirm a member can't add credit for themselves, even with the permission", async () => {
    const w = await world();
    const service = await w.requirement();
    const r = await w.actions.addCredit(w.db, w.actor, {
      requirementId: service.id,
      memberId: w.officer.id,
      amount: "2",
      note: "Mine",
    });
    expect(r).toEqual({ ok: false, error: "forbidden" });
    const plain = await w.member();
    const r2 = await w.actions.addCredit(
      w.db,
      { memberId: plain.id },
      {
        requirementId: service.id,
        memberId: plain.id,
        amount: "2",
        note: "Mine",
      },
    );
    expect(r2.ok).toBe(false);
    expect(await w.rowsFor(service.id)).toEqual([]);
  });

  it("Confirm every credit action answers not found while the requirements switch is off", async () => {
    const w = await world();
    const service = await w.requirement();
    const made = await w.add(service.id);
    await w.db.update(w.s.featureSwitches).set({ state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect((await w.add(service.id)).error).toBe("not-found");
    expect(
      (await w.actions.deleteCredit(w.db, w.actor, { id: made.data.id })).error,
    ).toBe("not-found");
    expect(await w.rowsFor(service.id)).toHaveLength(1);
  });
});

describe("Credit after an account is deleted", () => {
  it("Confirm credit can't be added by hand for a member whose account was deleted", async () => {
    const w = await world();
    const service = await w.requirement();
    process.env.BETTER_AUTH_SECRET ??=
      "test-secret-0123456789-abcdefghijklmnop";
    process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
    const eraser = await w.grantedOnly(
      "delete-an-account",
      "change-permissions",
    );
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "remove-members", state: "everyone" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const members = await load("@root/server/actions/members.ts");
    const gone = await members.deleteAccount(
      w.db,
      { memberId: eraser.id },
      { memberId: w.student.id },
    );
    expect(gone.ok, JSON.stringify(gone)).toBe(true);

    const [student] = (await w.db.select().from(w.s.members)).filter(
      (m: { id: string }) => m.id === w.student.id,
    );
    expect(await w.add(service.id)).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        memberId: [
          `${student.firstName} ${student.lastName}'s account was deleted, so credit can't be added.`,
        ],
      },
    });
    expect(await w.rowsFor(service.id)).toHaveLength(0);
  });
});

describe("Deleting credit", () => {
  it("Confirm deleting a credit drops the member's progress and the audit log records both the add and the delete", async () => {
    const w = await world();
    const service = await w.requirement();
    const a = await w.add(service.id, { amount: "2h" });
    const b = await w.add(service.id, { amount: "1h" });
    expect(await w.progress(service.id)).toBe(180);
    const before = (await w.audit()).length;
    const d = await w.actions.deleteCredit(w.db, w.actor, { id: a.data.id });
    expect(d.ok, JSON.stringify(d)).toBe(true);
    expect(await w.progress(service.id)).toBe(60);
    expect((await w.rowsFor(service.id)).map((x) => x.id)).toEqual([b.data.id]);
    const rows = await w.audit();
    expect(rows.length).toBe(before + 1);
    const about = rows.filter((x) => x.recordId === a.data.id);
    expect(
      about,
      "one entry for adding it and one for deleting it",
    ).toHaveLength(2);
    expect(rows.at(-1)!.actorMemberId ?? about.at(-1)!.actorMemberId).toBe(
      w.officer.id,
    );
  });

  it("Confirm deleting credit needs the permission, and an unknown credit is not found", async () => {
    const w = await world();
    const service = await w.requirement();
    const made = await w.add(service.id);
    const other = await w.grantedOnly("set-requirements");
    expect(
      await w.actions.deleteCredit(
        w.db,
        { memberId: other.id },
        { id: made.data.id },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await w.rowsFor(service.id)).toHaveLength(1);
    expect(
      (
        await w.actions.deleteCredit(w.db, w.actor, {
          id: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10",
        })
      ).error,
    ).toBe("not-found");
  });
});
