// Acceptance tests for changing one member's dues, server side.
// Vitest + PGlite. The dialog and the pages are in dues-changes.spec.ts.
//
// The interface these tests build to (written before any code), on top of
// the dues actions and reads in dues.test.ts:
//   server/actions/dues.ts    (permission "manage-dues-and-fees", feature switch "dues")
//     changeDues(db, actor, { memberId, termId, amount, note })
//         The member owes `amount` (typed text, read as whole cents) for that term's dues from now on.
//         A refusal is { ok: false, error: "invalid-input", fieldErrors } with the words under
//           "amount": above the account type's dues  "Enter up to $85.00, what Actives pay."
//                     below what's paid toward them   "Jordan has paid $30.00 toward these dues. Enter $30.00 or more."
//           "note":   empty or blank                  "Add a note saying why."
//     putBackDues(db, actor, { memberId, termId })
//         The member owes the account type's amount for that term again.
//   server/dues.ts
//     getAccount(db, memberId) gains
//       changes: [{ termId, termName, fromCents, toCents, note: string, changedOn: "YYYY-MM-DD" }]
//         one for each term whose dues are changed for this member (none once put back); `charges` shows the new amount.
//     getWhatIOwe(db, actor) has the same `changes` with fromCents, toCents, termName and
//         changedOn but no `note` key; the note appears nowhere in what it returns.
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

const NOTE = "Hardship request form, Mar 12.";

async function world() {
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

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const actives = await insert(s.accountTypes, { name: "Actives" });
  let n = 0;
  const member = async (
    typeId?: string,
    names: { firstName?: string; lastName?: string } = {},
  ) => {
    n += 1;
    const m = await insert(s.members, {
      firstName: names.firstName ?? "Test",
      lastName: names.lastName ?? `Person${n}`,
      email: `person${n}@example.test`,
    });
    if (typeId) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    }
    return m;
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
  await insert(s.featureSwitches, { name: "dues", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/dues.ts");
  const reads = await load("@root/server/dues.ts");
  const treasurer = await grantedOnly("manage-dues-and-fees");
  const actor = { memberId: treasurer.id };
  const setDues = (amount: string) =>
    actions.setDues(db, actor, {
      termId: term.id,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: actives.id, amount }],
    });
  const jordan = await member(actives.id, {
    firstName: "Jordan",
    lastName: "Lee",
  });
  await setDues("85.00");
  const change = (
    amount: string,
    note = NOTE,
    as = actor,
    memberId = jordan.id,
  ) => actions.changeDues(db, as, { memberId, termId: term.id, amount, note });
  return {
    ...t,
    s,
    term,
    actives,
    jordan,
    member,
    grantedOnly,
    actions,
    actor,
    treasurer,
    setDues,
    change,
    pay: (amount: string) =>
      actions.recordPayment(db, actor, {
        memberId: jordan.id,
        charge: { kind: "dues", termId: term.id },
        amount,
        paidOn: "2027-02-10",
      }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    account: async (id = jordan.id) => (await reads.getAccount(db, id)) as any,
    mine: async (id = jordan.id) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (await reads.getWhatIOwe(db, { memberId: id })) as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    audit: async () => (await db.select().from(s.auditLog)) as any[],
  };
}

describe("Changing a member's dues", () => {
  it("Confirm changing a member's dues to a lower amount with a note makes them owe the new amount from then on and is audited", async () => {
    const w = await world();
    const before = (await w.audit()).length;
    const r = await w.change("45.00");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const a = await w.account();
    expect(a.owedCents).toBe(4500);
    expect(a.charges).toEqual([
      expect.objectContaining({
        kind: "dues",
        name: "Spring 2027 dues",
        amountCents: 4500,
      }),
    ]);
    expect(a.changes).toEqual([
      expect.objectContaining({
        termId: w.term.id,
        termName: "Spring 2027",
        fromCents: 8500,
        toCents: 4500,
        note: NOTE,
      }),
    ]);
    expect((await w.mine()).owedCents).toBe(4500);
    const rows = await w.audit();
    expect(rows.length).toBe(before + 1);
    expect(rows.at(-1)!.actorMemberId).toBe(w.treasurer.id);
  });

  it("Confirm another member of the same account type still owes the usual amount", async () => {
    const w = await world();
    const other = await w.member(w.actives.id);
    expect((await w.change("0.00")).ok).toBe(true);
    expect((await w.account()).owedCents).toBe(0);
    expect((await w.account(other.id)).owedCents).toBe(8500);
  });
});

describe("The allowed range", () => {
  it("Confirm an amount above the account type's dues, or below what the member has paid toward them, is refused with the allowed range and changes nothing", async () => {
    const w = await world();
    expect(await w.change("85.01")).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { amount: ["Enter up to $85.00, what Actives pay."] },
    });
    expect((await w.pay("30.00")).ok).toBe(true);
    expect(await w.change("29.99")).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        amount: [
          "Jordan has paid $30.00 toward these dues. Enter $30.00 or more.",
        ],
      },
    });
    const a = await w.account();
    expect(a.owedCents).toBe(5500);
    expect(a.changes ?? []).toEqual([]);
    // The edges are allowed: exactly what's paid.
    expect((await w.change("30.00")).ok).toBe(true);
    expect((await w.account()).owedCents).toBe(0);
  });
});

describe("The note", () => {
  it("Confirm changing dues without a note, or with a blank one, is refused with 'Add a note saying why.' and changes nothing", async () => {
    const w = await world();
    for (const note of ["", "   "]) {
      expect(await w.change("45.00", note)).toMatchObject({
        ok: false,
        error: "invalid-input",
        fieldErrors: { note: ["Add a note saying why."] },
      });
    }
    expect((await w.account()).owedCents).toBe(8500);
  });

  it("Confirm the member's own What I owe shows the changed dues and the amounts but never the note", async () => {
    const w = await world();
    await w.change("45.00");
    const mine = await w.mine();
    expect(mine.owedCents).toBe(4500);
    expect(mine.changes).toEqual([
      expect.objectContaining({
        termName: "Spring 2027",
        fromCents: 8500,
        toCents: 4500,
      }),
    ]);
    expect(mine.changes[0]).not.toHaveProperty("note");
    expect(JSON.stringify(mine)).not.toContain("Hardship");
  });
});

describe("Putting dues back", () => {
  it("Confirm putting changed dues back makes the member owe the account type's full amount again, and is audited", async () => {
    const w = await world();
    await w.change("45.00");
    const before = (await w.audit()).length;
    const r = await w.actions.putBackDues(w.db, w.actor, {
      memberId: w.jordan.id,
      termId: w.term.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const a = await w.account();
    expect(a.owedCents).toBe(8500);
    expect(a.changes ?? []).toEqual([]);
    expect((await w.audit()).length).toBe(before + 1);
    expect((await w.mine()).owedCents).toBe(8500);
  });
});

describe("The account type's dues change later", () => {
  it("Confirm members whose dues were changed keep their own amount when the account type's dues are saved again, and everyone else follows the new amount", async () => {
    const w = await world();
    const other = await w.member(w.actives.id);
    await w.change("45.00");
    expect((await w.setDues("90.00")).ok).toBe(true);
    expect((await w.account()).owedCents).toBe(4500);
    expect((await w.account(other.id)).owedCents).toBe(9000);
    // Putting back goes to the type's amount as it is now.
    await w.actions.putBackDues(w.db, w.actor, {
      memberId: w.jordan.id,
      termId: w.term.id,
    });
    expect((await w.account()).owedCents).toBe(9000);
  });
});

describe("Who may change dues", () => {
  it("Confirm only 'manage dues and fees' may change or put back dues; the ledger officer, the member and a plain member are refused and nothing changes", async () => {
    const w = await world();
    const ledgerOnly = await w.grantedOnly("manage-the-ledger");
    const plain = await w.member();
    for (const who of [
      { memberId: ledgerOnly.id },
      { memberId: plain.id },
      { memberId: w.jordan.id },
    ]) {
      expect(await w.change("45.00", NOTE, who)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    await w.change("45.00");
    for (const who of [
      { memberId: ledgerOnly.id },
      { memberId: plain.id },
      { memberId: w.jordan.id },
    ]) {
      expect(
        await w.actions.putBackDues(w.db, who, {
          memberId: w.jordan.id,
          termId: w.term.id,
        }),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect((await w.account()).owedCents).toBe(4500);
    const signedOut = await w.change("45.00", NOTE, null as never);
    expect(signedOut.error).toBe("not-signed-in");
  });

  it("Confirm changing or putting back dues answers not found while the dues switch is off, even for an admin", async () => {
    const w = await world();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where((await load("drizzle-orm")).eq(w.s.featureSwitches.name, "dues"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const who = { memberId: admin.id };
    expect((await w.change("45.00", NOTE, who)).error).toBe("not-found");
    expect(
      (
        await w.actions.putBackDues(w.db, who, {
          memberId: w.jordan.id,
          termId: w.term.id,
        })
      ).error,
    ).toBe("not-found");
    expect((await w.account()).owedCents).toBe(8500);
  });
});
