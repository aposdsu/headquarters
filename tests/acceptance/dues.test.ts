// Acceptance tests for dues, payments and one-off fees, server side.
// Vitest + PGlite. The screens are in dues.spec.ts (Playwright); with the
// switch off the pages are in dues.switches-off.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/list.ts   a "dues" entry; featureForPath says "dues" for /money, /money/members/{id},
//                             /money/dues/{term} and /owe
//   server/actions/dues.ts    (permission "manage-dues-and-fees", feature switch "dues")
//     setDues(db, actor, { termId, dueOn: "YYYY-MM-DD", amounts: [{ accountTypeId, amount }] })
//         dues per account type for a term, with one due date for the term. Every member who has
//         that account type in that term owes the amount, as a charge named "<term name> dues".
//         Only the types listed change; an amount of "" means that type pays no dues.
//     recordPayment(db, actor, { memberId, amount, paidOn: "YYYY-MM-DD", note? }) -> data { id }
//     addFee(db, actor, { name, amount, dueOn?: "YYYY-MM-DD", memberIds: string[] }) -> data { id }
//     amount is the text typed in the money field ("85", "85.00", "1,000.00"), read as dollars and cents.
//     A refusal is { ok: false, error: "invalid-input", fieldErrors } with the words under "amount":
//       a payment over what's owed  "Jordan owes $95.00. Enter $95.00 or less."
//       empty                       "Enter an amount, like 85.00."
//       not a number or more than two decimals  "Enter dollars and cents, like 85.00."
//       zero                        "Enter an amount more than $0.00."
//   server/dues.ts            reads, all amounts in whole cents (integers)
//     getAccount(db, memberId) -> {
//       owedCents,                               charges minus payments, never below 0
//       charges:  [{ kind: "dues" | "fee", name, amountCents, dueOn: string | null }],
//       payments: [{ id, amountCents, paidOn: "YYYY-MM-DD", note: string | null }] }
//     getWhatIOwe(db, actor)  -> the same shape, for the signed-in member only
//     listWhoOwes(db)         -> [{ memberId, owedCents }] only members who owe more than 0, largest first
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
  (await load("@root/server/clock.ts")).pinClock(PINNED);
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
  const accountType = (name: string) => insert(s.accountTypes, { name });
  const actives = await accountType("Actives");
  const pnms = await accountType("PNMs");
  const alumni = await accountType("Alumni");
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
  const setDues = (amounts: [string, string][], dueOn = "2027-03-19") =>
    actions.setDues(db, actor, {
      termId: term.id,
      dueOn,
      amounts: amounts.map(([accountTypeId, amount]) => ({
        accountTypeId,
        amount,
      })),
    });
  const pay = (memberId: string, amount: string, paidOn = "2027-02-10") =>
    actions.recordPayment(db, actor, { memberId, amount, paidOn });
  const fee = (memberIds: string[], amount: string, name = "Spring formal") =>
    actions.addFee(db, actor, { name, amount, memberIds });

  return {
    ...t,
    s,
    term,
    actives,
    pnms,
    alumni,
    member,
    grantedOnly,
    actions,
    actor,
    setDues,
    pay,
    fee,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    account: async (id: string) => (await reads.getAccount(db, id)) as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    whoOwes: async () => (await reads.listWhoOwes(db)) as any[],
    reads,
  };
}

describe("Setting dues", () => {
  it("Confirm setting dues per account type for a term with a due date makes each member of that type owe it, and members of a type with no dues owe nothing", async () => {
    const w = await world();
    const active = await w.member(w.actives.id);
    const pnm = await w.member(w.pnms.id);
    const alum = await w.member(w.alumni.id);
    const r = await w.setDues([
      [w.actives.id, "85.00"],
      [w.pnms.id, "120"],
      [w.alumni.id, ""],
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const a = await w.account(active.id);
    expect(a.owedCents).toBe(8500);
    expect(a.charges).toEqual([
      expect.objectContaining({
        kind: "dues",
        name: "Spring 2027 dues",
        amountCents: 8500,
        dueOn: "2027-03-19",
      }),
    ]);
    expect((await w.account(pnm.id)).owedCents).toBe(12000);
    expect((await w.account(alum.id)).owedCents).toBe(0);
  });
});

describe("Recording payments", () => {
  it("Confirm recording a member's payment with an amount and date lowers what they owe by that amount", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    await w.setDues([[w.actives.id, "85.00"]]);
    const r = await w.pay(jordan.id, "30.00", "2027-02-09");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const a = await w.account(jordan.id);
    expect(a.owedCents).toBe(5500);
    expect(a.payments).toEqual([
      expect.objectContaining({ amountCents: 3000, paidOn: "2027-02-09" }),
    ]);
  });

  it("Confirm a payment over what a member owes is refused with the amount they owe, and an exact payment is taken", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id, {
      firstName: "Jordan",
      lastName: "Lee",
    });
    await w.setDues([[w.actives.id, "95.00"]]);
    const over = await w.pay(jordan.id, "100.00");
    expect(over).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { amount: ["Jordan owes $95.00. Enter $95.00 or less."] },
    });
    expect((await w.account(jordan.id)).payments).toEqual([]);
    await w.pay(jordan.id, "30.00");
    const again = await w.pay(jordan.id, "65.01");
    expect(again).toMatchObject({
      ok: false,
      fieldErrors: { amount: ["Jordan owes $65.00. Enter $65.00 or less."] },
    });
    expect((await w.pay(jordan.id, "65.00")).ok).toBe(true);
    expect((await w.account(jordan.id)).owedCents).toBe(0);
  });
});

describe("One-off fees", () => {
  it("Confirm adding a one-off fee for members adds it to what each of them owes, on top of their dues", async () => {
    const w = await world();
    const a = await w.member(w.actives.id);
    const b = await w.member(w.actives.id);
    const other = await w.member(w.actives.id);
    await w.setDues([[w.actives.id, "85.00"]]);
    const r = await w.fee([a.id, b.id], "40.00");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.account(a.id)).owedCents).toBe(12500);
    expect((await w.account(b.id)).owedCents).toBe(12500);
    expect((await w.account(other.id)).owedCents).toBe(8500);
    expect((await w.account(a.id)).charges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "fee",
          name: "Spring formal",
          amountCents: 4000,
        }),
      ]),
    );
  });
});

describe("Who owes what and what I owe", () => {
  it("Confirm the who-owes-what list has every member with a balance and the amount, and leaves out members who are paid up", async () => {
    const w = await world();
    const big = await w.member(w.pnms.id);
    const small = await w.member(w.actives.id);
    const paidUp = await w.member(w.actives.id);
    const none = await w.member(w.alumni.id);
    await w.setDues([
      [w.actives.id, "85.00"],
      [w.pnms.id, "120.00"],
    ]);
    await w.pay(paidUp.id, "85.00");
    await w.pay(small.id, "10.50");
    expect(await w.whoOwes()).toEqual([
      { memberId: big.id, owedCents: 12000 },
      { memberId: small.id, owedCents: 7450 },
    ]);
    expect((await w.whoOwes()).map((r) => r.memberId)).not.toContain(none.id);
  });

  it("Confirm a member sees their own dues, fees and payments and nobody else's", async () => {
    const w = await world();
    const me = await w.member(w.actives.id);
    const them = await w.member(w.actives.id);
    await w.setDues([[w.actives.id, "85.00"]]);
    await w.fee([me.id], "5.00", "My parking fee");
    await w.fee([them.id], "7.00", "Their formal ticket");
    await w.pay(me.id, "10.00");
    await w.pay(them.id, "20.00");
    const mine = await w.reads.getWhatIOwe(w.db, { memberId: me.id });
    expect(mine.owedCents).toBe(8000);
    expect(mine.charges.map((c: { name: string }) => c.name).sort()).toEqual([
      "My parking fee",
      "Spring 2027 dues",
    ]);
    expect(
      mine.payments.map((p: { amountCents: number }) => p.amountCents),
    ).toEqual([1000]);
    expect(JSON.stringify(mine)).not.toContain("Their formal ticket");
  });
});

describe("Whole cents", () => {
  it("Confirm amounts are whole cents, so sums that floating point gets wrong come out exact, and more than two decimals is refused", async () => {
    const w = await world();
    const m = await w.member(w.actives.id);
    await w.setDues([[w.actives.id, "19.99"]]);
    await w.fee([m.id], "0.10", "One");
    await w.fee([m.id], "0.20", "Two");
    const a = await w.account(m.id);
    expect(a.owedCents).toBe(2029);
    expect(Number.isInteger(a.owedCents)).toBe(true);
    for (const c of a.charges)
      expect(Number.isInteger(c.amountCents)).toBe(true);
    expect((await w.pay(m.id, "20.29")).ok).toBe(true);
    expect((await w.account(m.id)).owedCents).toBe(0);

    const refused = await w.fee([m.id], "19.999");
    expect(refused).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { amount: ["Enter dollars and cents, like 85.00."] },
    });

    // No column HQ keeps an amount in can hold fractions of a cent.
    const { rows } = await w.db.$client.query(
      `select table_name, column_name, data_type from information_schema.columns
       where table_schema = 'public'
         and (column_name ~* '(amount|cents|price)')
         and data_type in ('numeric', 'real', 'double precision', 'money')`,
    );
    expect(rows).toEqual([]);
  });
});

describe("Who may, and the dues switch", () => {
  it("Confirm only 'manage dues and fees' may set dues, record payments or add fees, and nobody signed in may", async () => {
    const w = await world();
    const m = await w.member(w.actives.id);
    const ledgerOnly = await w.grantedOnly("manage-the-ledger");
    const plain = await w.member();
    for (const who of [
      { memberId: ledgerOnly.id },
      { memberId: plain.id },
      { memberId: m.id },
    ]) {
      expect(
        await w.actions.setDues(w.db, who, {
          termId: w.term.id,
          dueOn: "2027-03-19",
          amounts: [{ accountTypeId: w.actives.id, amount: "85.00" }],
        }),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(
        await w.actions.addFee(w.db, who, {
          name: "Sneaky",
          amount: "5.00",
          memberIds: [m.id],
        }),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect((await w.account(m.id)).owedCents).toBe(0);
    const signedOut = await w.actions.recordPayment(w.db, null, {
      memberId: m.id,
      amount: "1.00",
      paidOn: "2027-02-10",
    });
    expect(signedOut.error).toBe("not-signed-in");
  });

  it("Confirm the dues switch covers the Money pages and What I owe, and every action answers not found while it is off, even for an admin, and nothing changes", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    for (const path of [
      "/money",
      "/money/members/5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11",
      "/money/dues/spring-2027",
      "/owe",
    ]) {
      expect(featureForPath(path), path).toBe("dues");
    }

    const w = await world();
    const m = await w.member(w.actives.id);
    await w.setDues([[w.actives.id, "85.00"]]);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where((await load("drizzle-orm")).eq(w.s.featureSwitches.name, "dues"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    const who = { memberId: admin.id };
    for (const r of [
      await w.actions.setDues(w.db, who, {
        termId: w.term.id,
        dueOn: "2027-03-19",
        amounts: [{ accountTypeId: w.actives.id, amount: "99.00" }],
      }),
      await w.actions.recordPayment(w.db, who, {
        memberId: m.id,
        amount: "10.00",
        paidOn: "2027-02-10",
      }),
      await w.actions.addFee(w.db, who, {
        name: "Nope",
        amount: "5.00",
        memberIds: [m.id],
      }),
    ]) {
      expect(r.error).toBe("not-found");
    }
    const a = await w.account(m.id);
    expect(a.owedCents).toBe(8500);
    expect(a.payments).toEqual([]);
  });
});
