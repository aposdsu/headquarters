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
//     recordPayment(db, actor, { id?, memberId, charge, amount, paidOn: "YYYY-MM-DD", note? }) -> data { id }
//         charge is { kind: "dues", termId } | { kind: "fee", feeId } | { kind: "late-fee", termId }.
//         Each payment is for that one charge. A charge the member doesn't owe, or an amount
//         over what's left on that charge, is refused (even when they owe more on other charges):
//         "Spring 2027 dues has $55.00 left. Enter $55.00 or less." under "amount".
//     editPayment(db, actor, { paymentId, amount, paidOn, note? }) keeps the payment's charge; its own
//         old amount isn't counted against what's left on the charge.
//     removePayment(db, actor, { paymentId }) only its charge owes more.
//     editFee / removeFee / setDues / putBackDues refuse a change that leaves a charge with less than
//         has been paid toward it: "Jordan Lee has paid $30.00 toward these. Remove a payment first."
//     addFee(db, actor, { name, amount, dueOn?: "YYYY-MM-DD", memberIds: string[] }) -> data { id }
//     amount is the text typed in the money field ("85", "85.00", "1,000.00"), read as dollars and cents.
//     A refusal is { ok: false, error: "invalid-input", fieldErrors } with the words under "amount":
//       a payment over what's left  "Spring 2027 dues has $95.00 left. Enter $95.00 or less."
//       empty                       "Enter an amount, like 85.00."
//       not a number or more than two decimals  "Enter dollars and cents, like 85.00."
//       zero                        "Enter an amount more than $0.00."
//   server/dues.ts            reads, all amounts in whole cents (integers)
//     getAccount(db, memberId) -> {
//       owedCents,                               charges minus payments, never below 0
//       charges:  [{ kind: "dues" | "fee", name, amountCents, dueOn: string | null }],
//       payments: [{ id, amountCents, paidOn: "YYYY-MM-DD", note: string | null,
//                    charge: { kind: "dues" | "fee" | "late-fee", id, name } }] }
//       charges also carry paidCents, what payments toward that charge cover; id is the term's id for dues
//       and late fees and the fee's id for a fee. Every payment is for one charge and counts toward that charge only.
//     getWhatIOwe(db, actor)  -> the same shape, for the signed-in member only
//     listWhoOwes(db)         -> [{ memberId, owedCents }] only members who owe more than 0, largest first
//
// Who owes what, the report (the last tests in this file), builds to the same files plus:
//   server/dues.ts
//     whoOwesReport(db, access, termId) -> rows, for the members still in the chapter who owe more than
//         $0, largest first (the same list and order as listWhoOwes, which does not change). `access` is
//         the viewer's (loadAccess); it decides only whether the notes on changed dues are in the rows.
//         It checks no permission and no feature switch. A row:
//           { memberId, name: "First Last", accountType: string | null (their account type's name that term),
//             owedCents, duesCents, feesCents, lateFeesCents, storeCents (what is still owed under each of
//             the four, in whole cents; owedCents is their sum, so a member whose only balance is an
//             unpaid store order is listed. storeCents is the member's store orders not paid, counted
//             only while the store switch is on for the viewer and the viewer has "manage-dues-and-fees",
//             and 0 otherwise), nextDue: "YYYY-MM-DD" | null (the earliest unpaid charge),
//             charges: [{ kind: "dues" | "fee" | "late-fee", name, amountCents, paidCents, leftCents,
//                         dueOn: string | null,
//                         payments: [{ paymentId, amountCents, paidOn }] }],
//                each charge with what payments have covered, as getAccount counts them, and the payments
//                toward it, which add up to paidCents: each payment recorded for the charge, with its whole
//                amount and its own date (a payment is for one charge, so it is under that charge only),
//             changes: [{ name, fromCents, toCents, changedOn, by, note? }] for dues a money officer
//                changed: `by` is who changed them and `note` the reason, both only for a viewer with
//                "manage-dues-and-fees"; for anyone else `by` is null and the `note` key is left out }
//   server/actions/dues.ts   (switch "dues")
//     viewWhoOwes(db, actor, { termId })   a read, needs "manage-dues-and-fees". Data: whoOwesReport rows.
//     downloadWhoOwes(db, actor, { termId, filters? })   an action "money.download-who-owes", needs
//         "download-csvs" and (in its work) "manage-dues-and-fees". Data { fileName, csv } with fileName
//         "who-owes-<term slug>.csv", built with server/csv.ts. `filters` is what the screen has:
//         { search?: string (part of a name, not case sensitive), accountTypeId?: string,
//           overdueOnly?: boolean (the earliest unpaid charge is past its due date) }. Columns: Member,
//         Account type, Owes, Next due, Dues, Fees, Late fees, Store (only while the store switch is on
//         for the downloader; dollars and cents, "85.00"; Next due "YYYY-MM-DD"), Payments (each payment toward each charge, as "<charge name>: <amount> ..."),
//         and Changed dues ("Yes" or empty, not the amounts), the last column: the private reason for
//         changed dues is not in the file, which can be forwarded to anyone.
//         A late fee counts as past due for overdueOnly, whatever date it has. For a term that started
//         before this one, the file and Copy emails hold only what is still owed from that term, with no
//         Store column or store orders. A refusal for bad input never carries the validation library's
//         words; a search over 200 characters says "Use 200 characters or fewer in the search." under
//         "filters". One audit entry that holds no
//         member data (not the search words either); none for a refusal.
//         filters.show is "owe" (the default), "paid" or "everyone". "paid" and "everyone", in the file
//         and in Copy emails (copyMemberContacts), leave out members who were never charged: no dues,
//         fee or late fee in the term and nothing owed now. Dues of $0.00 are a charge; an unpaid store
//         order or a balance from an earlier term is something owed.
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acceptInvitation } from "./accept-invitation.ts";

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
  const accountType = (name: string, buildsOnId?: string) =>
    insert(s.accountTypes, { name, buildsOnId });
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
    await acceptInvitation(db, m);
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
  const duesCharge = { kind: "dues", termId: term.id } as const;
  // Pays toward the term's dues unless told which charge.
  const pay = (
    memberId: string,
    amount: string,
    paidOn = "2027-02-10",
    charge: object = duesCharge,
    extra: object = {},
  ) =>
    actions.recordPayment(db, actor, {
      memberId,
      charge,
      amount,
      paidOn,
      ...extra,
    });
  const fee = (
    memberIds: string[],
    amount: string,
    name = "Spring formal",
    dueOn?: string,
  ) => actions.addFee(db, actor, { name, amount, memberIds, dueOn });
  const payFee = (
    memberId: string,
    feeId: string,
    amount: string,
    paidOn = "2027-02-10",
  ) => pay(memberId, amount, paidOn, { kind: "fee", feeId });

  return {
    ...t,
    s,
    term,
    actives,
    pnms,
    alumni,
    accountType,
    member,
    grantedOnly,
    actions,
    actor,
    setDues,
    pay,
    payFee,
    duesCharge,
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

describe("A later term's totals", () => {
  it("Confirm dues set before anyone has a status in the term list its due date and count nobody toward paid in full, and before dues are set there is no count", async () => {
    const w = await world();
    const [later] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-10",
      })
      .returning();

    const before = await w.reads.loadDuesAndFees(w.db, later.id);
    expect(before.totals.paidInFull).toBeNull();
    expect(before.totals.due).toEqual([]);

    const set = await w.actions.setDues(w.db, w.actor, {
      termId: later.id,
      dueOn: "2027-09-20",
      amounts: [{ accountTypeId: w.actives.id, amount: "85.00" }],
    });
    expect(set.ok, JSON.stringify(set)).toBe(true);

    const { totals } = await w.reads.loadDuesAndFees(w.db, later.id);
    expect(totals.due).toEqual([
      { key: `dues:${later.id}`, name: "Dues", on: "2027-09-20" },
    ]);
    expect(totals.paidInFull).toEqual({ members: 0, of: 0 });
  });
});

describe("Dues through 'builds on'", () => {
  const duesCharge = (cents: number) =>
    expect.objectContaining({
      kind: "dues",
      name: "Spring 2027 dues",
      amountCents: cents,
      dueOn: "2027-03-19",
    });

  it("Confirm a type with no dues amount owes what the nearest type up its 'builds on' chain has, and a chain with no amount anywhere has no dues", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const probation = await w.accountType("Probation", associates.id);
    const lapsed = await w.accountType("Lapsed", w.alumni.id);
    const active = await w.member(w.actives.id);
    const associate = await w.member(associates.id);
    const deep = await w.member(probation.id);
    const alum = await w.member(w.alumni.id);
    const gone = await w.member(lapsed.id);
    const r = await w.setDues([
      [w.actives.id, "95.00"],
      [associates.id, ""],
      [w.alumni.id, ""],
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    // Associates were saved empty; Probation was never listed at all.
    for (const m of [active, associate, deep]) {
      const a = await w.account(m.id);
      expect(a.charges).toEqual([duesCharge(9500)]);
      expect(a.owedCents).toBe(9500);
    }
    for (const m of [alum, gone]) {
      const a = await w.account(m.id);
      expect(a.charges).toEqual([]);
      expect(a.owedCents).toBe(0);
    }
    const mine = await w.reads.getWhatIOwe(w.db, { memberId: deep.id });
    expect(mine.owedCents).toBe(9500);

    // A later change to the parent reaches the types that follow it.
    expect((await w.setDues([[w.actives.id, "90.00"]])).ok).toBe(true);
    expect((await w.account(deep.id)).owedCents).toBe(9000);
  });

  it("Confirm a type's own dues amount overrides the inherited one for it and the types that build on it, and emptying it brings the inherited amount back", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const probation = await w.accountType("Probation", associates.id);
    const active = await w.member(w.actives.id);
    const associate = await w.member(associates.id);
    const deep = await w.member(probation.id);
    await w.setDues([
      [w.actives.id, "95.00"],
      [associates.id, "50.00"],
    ]);
    expect((await w.account(active.id)).owedCents).toBe(9500);
    expect((await w.account(associate.id)).owedCents).toBe(5000);
    expect((await w.account(deep.id)).owedCents).toBe(5000);

    expect((await w.setDues([[associates.id, ""]])).ok).toBe(true);
    expect((await w.account(associate.id)).owedCents).toBe(9500);
    expect((await w.account(deep.id)).owedCents).toBe(9500);
  });

  it("Confirm dues of 0.00 save as dues at $0: those members and the types that follow owe nothing and count as paid in full, while the parent still owes its amount", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const probation = await w.accountType("Probation", associates.id);
    const active = await w.member(w.actives.id);
    const associate = await w.member(associates.id);
    const deep = await w.member(probation.id);
    for (const zero of ["0", "$0.00", "0.00"]) {
      const r = await w.setDues([
        [w.actives.id, "95.00"],
        [associates.id, zero],
      ]);
      expect(r.ok, `${zero}: ${JSON.stringify(r)}`).toBe(true);
    }
    expect((await w.account(active.id)).owedCents).toBe(9500);
    expect((await w.account(associate.id)).owedCents).toBe(0);
    expect((await w.account(deep.id)).owedCents).toBe(0);
    expect(await w.whoOwes()).toEqual([
      { memberId: active.id, owedCents: 9500 },
    ]);

    const table = await w.reads.loadOwesTable(w.db, w.term.id);
    for (const m of [associate, deep]) {
      expect(
        table.find((r: { memberId: string }) => r.memberId === m.id),
      ).toMatchObject({ owedCents: 0, duesCents: 0, nextDue: null });
    }
    const box = await w.reads.loadDuesAndFees(w.db, w.term.id);
    for (const id of [associates.id, probation.id]) {
      expect(box.types.find((t: { id: string }) => t.id === id)).toMatchObject({
        members: 1,
        paidInFull: 1,
      });
    }
  });

  it("Confirm payments, the amounts left and the paid-in-full count all use an inherited dues amount", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const jordan = await w.member(associates.id, {
      firstName: "Jordan",
      lastName: "Lee",
    });
    await w.setDues([[w.actives.id, "95.00"]]);
    expect(await w.pay(jordan.id, "100.00")).toMatchObject({
      ok: false,
      fieldErrors: {
        amount: ["Spring 2027 dues has $95.00 left. Enter $95.00 or less."],
      },
    });
    expect((await w.pay(jordan.id, "30.00")).ok).toBe(true);
    expect(await w.whoOwes()).toEqual([
      { memberId: jordan.id, owedCents: 6500 },
    ]);
    const table = await w.reads.loadOwesTable(w.db, w.term.id);
    expect(
      table.find((r: { memberId: string }) => r.memberId === jordan.id),
    ).toMatchObject({
      owedCents: 6500,
      duesCents: 6500,
      nextDue: "2027-03-19",
    });
    expect((await w.pay(jordan.id, "65.00")).ok).toBe(true);
    const box = await w.reads.loadDuesAndFees(w.db, w.term.id);
    expect(
      box.types.find((t: { id: string }) => t.id === associates.id),
    ).toMatchObject({ members: 1, paidInFull: 1 });
  });

  it("Confirm one member's inherited dues can be lowered, stay lowered when the parent changes, and go back to the inherited amount", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const jordan = await w.member(associates.id);
    await w.setDues([[w.actives.id, "95.00"]]);
    const who = { memberId: jordan.id, termId: w.term.id };
    const r = await w.actions.changeDues(w.db, w.actor, {
      ...who,
      amount: "45.00",
      note: "Request form",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.account(jordan.id)).owedCents).toBe(4500);
    await w.setDues([[w.actives.id, "90.00"]]);
    expect((await w.account(jordan.id)).owedCents).toBe(4500);
    expect((await w.actions.putBackDues(w.db, w.actor, who)).ok).toBe(true);
    expect((await w.account(jordan.id)).owedCents).toBe(9000);
  });

  it("Confirm a change that would lower inherited dues below what a member has paid is refused and nothing changes", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const follower = await w.member(associates.id);
    await w.setDues([[w.actives.id, "95.00"]]);
    expect((await w.pay(follower.id, "85.00")).ok).toBe(true);

    // Lowering the parent's amount reaches the follower who has paid.
    expect(await w.setDues([[w.actives.id, "50.00"]])).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect((await w.account(follower.id)).owedCents).toBe(1000);

    // So does emptying a higher override, when the parent's is lower.
    expect((await w.setDues([[associates.id, "120.00"]])).ok).toBe(true);
    expect((await w.setDues([[w.actives.id, "50.00"]])).ok).toBe(true);
    expect(await w.setDues([[associates.id, ""]])).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect((await w.account(follower.id)).owedCents).toBe(3500);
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

  it("Confirm a payment over what is left on its charge is refused with what's left on that charge, and an exact payment is taken", async () => {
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
      fieldErrors: {
        amount: ["Spring 2027 dues has $95.00 left. Enter $95.00 or less."],
      },
    });
    expect((await w.account(jordan.id)).payments).toEqual([]);
    await w.pay(jordan.id, "30.00");
    const again = await w.pay(jordan.id, "65.01");
    expect(again).toMatchObject({
      ok: false,
      fieldErrors: {
        amount: ["Spring 2027 dues has $65.00 left. Enter $65.00 or less."],
      },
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
    const one = (await w.fee([m.id], "0.10", "One")).data.id;
    const two = (await w.fee([m.id], "0.20", "Two")).data.id;
    const a = await w.account(m.id);
    expect(a.owedCents).toBe(2029);
    expect(Number.isInteger(a.owedCents)).toBe(true);
    for (const c of a.charges)
      expect(Number.isInteger(c.amountCents)).toBe(true);
    expect((await w.pay(m.id, "19.99")).ok).toBe(true);
    expect((await w.payFee(m.id, one, "0.10")).ok).toBe(true);
    expect((await w.payFee(m.id, two, "0.20")).ok).toBe(true);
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
      charge: w.duesCharge,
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
        charge: w.duesCharge,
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

// A member with Spring 2027 dues of $85.00 (due Fri, Mar 19) and a $40.00 fee.
async function duesAndFee(feeDueOn?: string) {
  const w = await world();
  const jordan = await w.member(w.actives.id, {
    firstName: "Jordan",
    lastName: "Lee",
  });
  await w.setDues([[w.actives.id, "85.00"]]);
  const feeRow = await w.fee([jordan.id], "40.00", "Spring formal", feeDueOn);
  expect(feeRow.ok, JSON.stringify(feeRow)).toBe(true);
  return { w, jordan, feeId: feeRow.data.id as string };
}

type Seen = {
  kind: string;
  id: string;
  name: string;
  amountCents: number;
  paidCents: number;
};
const charge = (a: { charges: Seen[] }, kind: string, name?: string): Seen => {
  const c = a.charges.find(
    (x) => x.kind === kind && (!name || x.name === name),
  );
  expect(c, `${kind} ${name ?? ""}`).toBeDefined();
  return c!;
};

describe("A payment is for one charge", () => {
  it("Confirm a payment is saved against the one charge it was recorded for, so a payment toward a fee never counts toward the dues", async () => {
    // The fee is due before the dues, and also the case where it's due after.
    for (const feeDueOn of ["2027-03-01", "2027-03-30"]) {
      const { w, jordan, feeId } = await duesAndFee(feeDueOn);
      const r = await w.payFee(jordan.id, feeId, "40.00");
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const a = await w.account(jordan.id);
      expect(charge(a, "fee").paidCents).toBe(4000);
      expect(charge(a, "dues").paidCents).toBe(0);
      expect(a.owedCents).toBe(8500);
      expect(a.payments).toEqual([
        expect.objectContaining({
          amountCents: 4000,
          charge: { kind: "fee", id: feeId, name: "Spring formal" },
        }),
      ]);
    }
  });

  it("Confirm a payment toward the dues leaves the fee owed in full, whichever is due first", async () => {
    const { w, jordan, feeId } = await duesAndFee("2027-03-01");
    expect((await w.pay(jordan.id, "30.00")).ok).toBe(true);
    const a = await w.account(jordan.id);
    expect(charge(a, "dues").paidCents).toBe(3000);
    expect(charge(a, "fee").paidCents).toBe(0);
    expect(a.payments[0].charge).toEqual({
      kind: "dues",
      id: w.term.id,
      name: "Spring 2027 dues",
    });
    expect(feeId).toBeTruthy();
  });

  it("Confirm $60 and then $40 against a $100 charge pay it in full, with both payments listed under it", async () => {
    const w = await world();
    const jordan = await w.member(w.actives.id);
    const fee = await w.fee([jordan.id], "100.00", "Retreat fee");
    const feeId = fee.data.id as string;
    expect((await w.payFee(jordan.id, feeId, "60.00")).ok).toBe(true);
    expect((await w.payFee(jordan.id, feeId, "40.00")).ok).toBe(true);
    const a = await w.account(jordan.id);
    expect(charge(a, "fee").paidCents).toBe(10000);
    expect(
      a.payments
        .filter((p: { charge: { id: string } }) => p.charge.id === feeId)
        .map((p: { amountCents: number }) => p.amountCents)
        .sort(),
    ).toEqual([4000, 6000]);
    const more = await w.payFee(jordan.id, feeId, "0.01");
    expect(more).toMatchObject({ ok: false, error: "invalid-input" });
    expect(more.fieldErrors.amount[0]).toContain("Retreat fee has $0.00 left");
  });

  it("Confirm a payment bigger than what's left on its charge is refused with what's left on that charge, even when the member owes more on other charges", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    const over = await w.payFee(jordan.id, feeId, "40.01");
    expect(over).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        amount: ["Spring formal has $40.00 left. Enter $40.00 or less."],
      },
    });
    const overDues = await w.pay(jordan.id, "85.01");
    expect(overDues).toMatchObject({
      ok: false,
      fieldErrors: {
        amount: ["Spring 2027 dues has $85.00 left. Enter $85.00 or less."],
      },
    });
    expect((await w.account(jordan.id)).payments).toEqual([]);
    expect((await w.payFee(jordan.id, feeId, "40.00")).ok).toBe(true);
    // $85 is still owed on the dues, but nothing is left on the fee.
    expect((await w.payFee(jordan.id, feeId, "1.00")).ok).toBe(false);
  });

  it("Confirm a payment for a charge the member doesn't owe is refused and nothing is recorded", async () => {
    const { w, jordan } = await duesAndFee();
    const other = await w.member(w.actives.id);
    const theirs = await w.fee([other.id], "10.00", "Their fee");
    const noDues = await w.member(w.alumni.id);
    const refusals = [
      await w.payFee(jordan.id, theirs.data.id, "5.00"),
      await w.pay(noDues.id, "5.00"),
      await w.pay(jordan.id, "5.00", "2027-02-10", {
        kind: "late-fee",
        termId: w.term.id,
      }),
      await w.pay(jordan.id, "5.00", "2027-02-10", {
        kind: "fee",
        feeId: crypto.randomUUID(),
      }),
    ];
    for (const r of refusals) expect(r.ok, JSON.stringify(r)).toBe(false);
    expect((await w.account(jordan.id)).payments).toEqual([]);
    expect((await w.account(noDues.id)).payments).toEqual([]);
  });

  it("Confirm a repeated submit with the same id records one payment", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    const id = crypto.randomUUID();
    const charge = { kind: "fee", feeId };
    expect(
      (await w.pay(jordan.id, "10.00", "2027-02-10", charge, { id })).ok,
    ).toBe(true);
    expect(
      (await w.pay(jordan.id, "10.00", "2027-02-10", charge, { id })).ok,
    ).toBe(true);
    expect((await w.account(jordan.id)).payments).toHaveLength(1);
  });
});

describe("Editing and removing a payment", () => {
  it("Confirm editing a payment's amount, date and note keeps its charge, and its own old amount isn't counted against what's left", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    const made = await w.payFee(jordan.id, feeId, "25.00");
    const paymentId = made.data.id as string;
    const edit = (amount: string, paidOn = "2027-02-09", note?: string) =>
      w.actions.editPayment(w.db, w.actor, { paymentId, amount, paidOn, note });

    const over = await edit("40.01");
    expect(over).toMatchObject({ ok: false, error: "invalid-input" });
    expect(over.fieldErrors.amount[0]).toMatch(
      /^Spring formal has \$40\.00 left/,
    );
    expect(over.fieldErrors.amount[0]).toContain("Enter $40.00 or less.");

    const ok = await edit("40.00", "2027-02-08", "Venmo");
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const a = await w.account(jordan.id);
    expect(a.payments).toEqual([
      expect.objectContaining({
        id: paymentId,
        amountCents: 4000,
        paidOn: "2027-02-08",
        note: "Venmo",
        charge: { kind: "fee", id: feeId, name: "Spring formal" },
      }),
    ]);
    expect(charge(a, "fee").paidCents).toBe(4000);
    expect(charge(a, "dues").paidCents).toBe(0);
    expect(a.owedCents).toBe(8500);
  });

  it("Confirm editing a payment is checked against its own charge only, not against what the member owes in all", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    const dues = await w.pay(jordan.id, "30.00");
    await w.payFee(jordan.id, feeId, "10.00");
    // Owes $85 in all, but the dues payment can only grow to the dues' $85.
    const r = await w.actions.editPayment(w.db, w.actor, {
      paymentId: dues.data.id,
      amount: "85.00",
      paidOn: "2027-02-10",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const tooMuch = await w.actions.editPayment(w.db, w.actor, {
      paymentId: dues.data.id,
      amount: "85.01",
      paidOn: "2027-02-10",
    });
    expect(tooMuch.ok).toBe(false);
    expect(tooMuch.fieldErrors.amount[0]).toMatch(
      /^Spring 2027 dues has \$85\.00 left/,
    );
  });

  it("Confirm removing a payment makes only its charge owe more", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    await w.pay(jordan.id, "85.00");
    const part = await w.payFee(jordan.id, feeId, "15.00");
    expect((await w.account(jordan.id)).owedCents).toBe(2500);
    const r = await w.actions.removePayment(w.db, w.actor, {
      paymentId: part.data.id,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const a = await w.account(jordan.id);
    expect(charge(a, "fee").paidCents).toBe(0);
    expect(charge(a, "dues").paidCents).toBe(8500);
    expect(a.owedCents).toBe(4000);
  });
});

describe("Showing which charge each payment was for", () => {
  it("Confirm the Treasurer's account and the member's own What I owe say which charge each payment was for and what's been paid toward each charge", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    await w.pay(jordan.id, "30.00");
    await w.payFee(jordan.id, feeId, "40.00");
    for (const a of [
      await w.account(jordan.id),
      await w.reads.getWhatIOwe(w.db, { memberId: jordan.id }),
    ]) {
      expect(charge(a, "dues").paidCents).toBe(3000);
      expect(charge(a, "fee").paidCents).toBe(4000);
      expect(
        a.payments
          .map((p: { charge: object }) => p.charge)
          .sort((x: { kind: string }, y: { kind: string }) =>
            x.kind.localeCompare(y.kind),
          ),
      ).toEqual([
        { kind: "dues", id: w.term.id, name: "Spring 2027 dues" },
        { kind: "fee", id: feeId, name: "Spring formal" },
      ]);
      expect(a.owedCents).toBe(5500);
    }
  });
});

describe("A change can't leave a charge with less than has been paid toward it", () => {
  const USUAL =
    "Jordan Lee has paid $50.00 toward these. Remove a payment first.";

  it("Confirm lowering the account type's dues below what's been paid toward them is refused, even while the member owes a fee", async () => {
    const { w, jordan } = await duesAndFee();
    await w.pay(jordan.id, "50.00");
    const r = await w.setDues([[w.actives.id, "40.00"]]);
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(r)).toContain(USUAL);
    expect((await w.account(jordan.id)).charges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "dues", amountCents: 8500 }),
      ]),
    );
    expect((await w.setDues([[w.actives.id, "50.00"]])).ok).toBe(true);
  });

  it("Confirm lowering the account type's dues below what a member with changed dues has paid is refused, and their dues stay as changed", async () => {
    const { w, jordan } = await duesAndFee();
    const changed = await w.actions.changeDues(w.db, w.actor, {
      memberId: jordan.id,
      termId: w.term.id,
      amount: "60.00",
      note: "Hardship",
    });
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    await w.pay(jordan.id, "50.00");
    const r = await w.setDues([[w.actives.id, "40.00"]]);
    expect(r).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(r)).toContain(USUAL);
    expect(charge(await w.account(jordan.id), "dues").amountCents).toBe(6000);
  });

  it("Confirm editing a fee below what's been paid toward it is refused, and the fee can't be removed, for one member or for everyone, even while the dues are owed", async () => {
    const { w, jordan, feeId: ownFee } = await duesAndFee();
    const other = await w.member(w.actives.id);
    const shared = await w.fee([jordan.id, other.id], "40.00", "Retreat");
    const feeId = shared.data.id as string;
    expect(ownFee).not.toBe(feeId);
    await w.payFee(jordan.id, feeId, "30.00");
    const edit = (amount: string, memberId?: string) =>
      w.actions.editFee(w.db, w.actor, {
        feeId,
        memberId,
        name: "Retreat",
        amount,
      });
    for (const r of [await edit("10.00"), await edit("10.00", jordan.id)]) {
      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      expect(JSON.stringify(r)).toContain(
        "Jordan Lee has paid $30.00 toward these. Remove a payment first.",
      );
    }
    for (const r of [
      await w.actions.removeFee(w.db, w.actor, { feeId }),
      await w.actions.removeFee(w.db, w.actor, { feeId, memberId: jordan.id }),
    ]) {
      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      expect(JSON.stringify(r)).toContain("Remove a payment first.");
    }
    const a = await w.account(jordan.id);
    expect(charge(a, "fee", "Retreat")).toMatchObject({
      amountCents: 4000,
      paidCents: 3000,
    });
    // At exactly what's been paid is allowed, and so is a fee nobody has paid toward.
    expect((await edit("30.00", jordan.id)).ok).toBe(true);
    expect(
      (await w.actions.removeFee(w.db, w.actor, { feeId, memberId: other.id }))
        .ok,
    ).toBe(true);
  });

  it("Confirm removing a payment first lets the fee be removed", async () => {
    const { w, jordan, feeId } = await duesAndFee();
    const p = await w.payFee(jordan.id, feeId, "30.00");
    expect((await w.actions.removeFee(w.db, w.actor, { feeId })).ok).toBe(
      false,
    );
    await w.actions.removePayment(w.db, w.actor, { paymentId: p.data.id });
    const r = await w.actions.removeFee(w.db, w.actor, { feeId });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.account(jordan.id)).owedCents).toBe(8500);
  });
});

// The dues task: saving a term's dues creates one task for it, for every
// account type that has a dues amount (its own or one it builds on), due on
// the dues due date. HQ ticks it off once the member's dues are covered and
// opens it again when they aren't, until the task closes. The tests read it
// the way the task list does (listOwnTasks and taskAudience in
// server/tasks.ts); the only tasks in these databases are the ones HQ made.
type World = Awaited<ReturnType<typeof world>>;
type OwnTask = { id: string; dueOn: string };

async function tasksOf(w: World, memberId: string) {
  const tasks = await load("@root/server/tasks.ts");
  return (await tasks.listOwnTasks(w.db, memberId, {
    termId: w.term.id,
  })) as { todo: OwnTask[]; done: OwnTask[]; closed: OwnTask[] };
}

/** Which tab of the member's task list the dues task is in, and no other. */
async function duesTask(w: World, memberId: string) {
  const own = await tasksOf(w, memberId);
  return {
    todo: own.todo.length,
    done: own.done.length,
    closed: own.closed.length,
  };
}
const OPEN = { todo: 1, done: 0, closed: 0 };
const DONE = { todo: 0, done: 1, closed: 0 };
const NONE = { todo: 0, done: 0, closed: 0 };

function ok<T extends { ok: boolean }>(r: T): T {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r;
}

describe("The dues task", () => {
  /** An Active who owes $85.00, with their dues task open. */
  async function owing() {
    const w = await world();
    const jordan = await w.member(w.actives.id, {
      firstName: "Jordan",
      lastName: "Lee",
    });
    ok(await w.setDues([[w.actives.id, "85.00"]]));
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    return { w, jordan, who: { memberId: jordan.id, termId: w.term.id } };
  }

  const paid = async (w: World, memberId: string, amount: string) =>
    ok(await w.pay(memberId, amount)).data.id as string;

  const lower = async (
    w: World,
    who: { memberId: string; termId: string },
    amount: string,
  ) =>
    ok(
      await w.actions.changeDues(w.db, w.actor, {
        ...who,
        amount,
        note: "Request form",
      }),
    );

  it("Confirm saving a term's dues gives one dues task, due on the dues due date, to every account type with a dues amount, its own or one it builds on, and none to a type without dues", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.actives.id);
    const probation = await w.accountType("Probation", associates.id);
    const lapsed = await w.accountType("Lapsed", w.alumni.id);
    const active = await w.member(w.actives.id);
    const associate = await w.member(associates.id);
    const deep = await w.member(probation.id);
    const pnm = await w.member(w.pnms.id);
    const alum = await w.member(w.alumni.id);
    const gone = await w.member(lapsed.id);
    ok(
      await w.setDues([
        [w.actives.id, "95.00"],
        [w.pnms.id, "40.00"],
        [w.alumni.id, ""],
      ]),
    );

    const [task] = (await tasksOf(w, active.id)).todo;
    expect(task).toMatchObject({ dueOn: "2027-03-19" });
    const tasks = await load("@root/server/tasks.ts");
    expect((await tasks.taskAudience(w.db, task.id)).sort()).toEqual(
      [active.id, associate.id, deep.id, pnm.id].sort(),
    );
    for (const m of [associate, deep, pnm]) {
      expect((await tasksOf(w, m.id)).todo.map((t) => t.id)).toEqual([task.id]);
    }
    for (const m of [alum, gone]) {
      expect(await duesTask(w, m.id)).toEqual(NONE);
    }

    // Saving again changes the same task: its due date and who it's for.
    ok(await w.setDues([[w.pnms.id, ""]], "2027-04-02"));
    expect((await tasksOf(w, deep.id)).todo).toEqual([
      expect.objectContaining({ id: task.id, dueOn: "2027-04-02" }),
    ]);
    expect(await duesTask(w, active.id)).toEqual(OPEN);
    expect(await duesTask(w, pnm.id)).toEqual(NONE);
  });

  it("Confirm the dues task is done as soon as dues of $0.00 are saved, for that type and the types that follow it", async () => {
    const w = await world();
    const associates = await w.accountType("Associates", w.pnms.id);
    const pnm = await w.member(w.pnms.id);
    const follower = await w.member(associates.id);
    const active = await w.member(w.actives.id);
    ok(
      await w.setDues([
        [w.actives.id, "95.00"],
        [w.pnms.id, "0.00"],
      ]),
    );
    expect(await duesTask(w, pnm.id)).toEqual(DONE);
    expect(await duesTask(w, follower.id)).toEqual(DONE);
    expect(await duesTask(w, active.id)).toEqual(OPEN);
  });

  it("Confirm the dues task is done once payments against the dues cover them in full", async () => {
    const { w, jordan } = await owing();
    const other = await w.member(w.actives.id);
    await paid(w, jordan.id, "30.00");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    await paid(w, jordan.id, "55.00");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    expect(await duesTask(w, other.id)).toEqual(OPEN);
  });

  it("Confirm payments against a fee or a late fee don't tick off the dues task while the dues aren't covered", async () => {
    const { w, jordan } = await owing();
    const feeId = ok(await w.fee([jordan.id], "85.00")).data.id as string;
    ok(await w.payFee(jordan.id, feeId, "85.00"));
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);

    ok(
      await w.actions.setLateFees(w.db, w.actor, {
        enabled: true,
        amount: "10.00",
        graceDays: 7,
      }),
    );
    // The day after the grace period ends, when the late fee is added.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-03-27T20:00:00Z"),
    );
    await w.reads.addLateFees(w.db);
    ok(
      await w.pay(jordan.id, "10.00", "2027-03-27", {
        kind: "late-fee",
        termId: w.term.id,
      }),
    );
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm lowering a member's dues to what they've already paid ticks off their dues task, including 0.00 with nothing paid", async () => {
    const { w, jordan, who } = await owing();
    const unpaid = await w.member(w.actives.id);
    await paid(w, jordan.id, "30.00");
    await lower(w, who, "30.00");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    expect(await duesTask(w, unpaid.id)).toEqual(OPEN);
    await lower(w, { memberId: unpaid.id, termId: w.term.id }, "0.00");
    expect(await duesTask(w, unpaid.id)).toEqual(DONE);
  });

  it("Confirm a partial payment, or dues lowered to more than what's paid, leaves the dues task open", async () => {
    const { w, jordan, who } = await owing();
    await paid(w, jordan.id, "30.00");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    await lower(w, who, "45.00");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm putting changed dues back so they're no longer covered opens the dues task again", async () => {
    const { w, jordan, who } = await owing();
    await lower(w, who, "0.00");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    ok(await w.actions.putBackDues(w.db, w.actor, who));
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    // Typing the full amount is the other way to put them back.
    await lower(w, who, "0.00");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    await lower(w, who, "85.00");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm deleting a payment so the dues are no longer covered opens the dues task again", async () => {
    const { w, jordan } = await owing();
    const paymentId = await paid(w, jordan.id, "85.00");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    ok(await w.actions.removePayment(w.db, w.actor, { paymentId }));
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm editing a payment's amount ticks off the dues task or opens it again to match", async () => {
    const { w, jordan } = await owing();
    const paymentId = await paid(w, jordan.id, "30.00");
    const edit = async (amount: string) =>
      ok(
        await w.actions.editPayment(w.db, w.actor, {
          paymentId,
          amount,
          paidOn: "2027-02-10",
        }),
      );
    await edit("85.00");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    await edit("58.00");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm changing the account type's dues ticks off or reopens the dues task for members who have paid", async () => {
    const { w, jordan } = await owing();
    await paid(w, jordan.id, "50.00");
    ok(await w.setDues([[w.actives.id, "50.00"]]));
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    ok(await w.setDues([[w.actives.id, "85.00"]]));
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm a fee due before the dues never takes money paid toward the dues, so the dues task stays done", async () => {
    const { w, jordan } = await owing();
    await paid(w, jordan.id, "85.00");
    ok(await w.fee([jordan.id], "20.00", "Formal", "2027-04-30"));
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    const early = ok(await w.fee([jordan.id], "20.00", "Retreat", "2027-02-20"))
      .data.id as string;
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    expect(charge(await w.account(jordan.id), "fee", "Retreat").paidCents).toBe(
      0,
    );
    ok(await w.actions.removeFee(w.db, w.actor, { feeId: early }));
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });

  it("Confirm a dues task that has closed stays done when its payment is deleted", async () => {
    const { w, jordan } = await owing();
    const paymentId = await paid(w, jordan.id, "85.00");
    // The next term, where the same member is still the Treasurer: last
    // term's role lapses when it ends.
    const [next] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-05-15",
        endsOn: "2027-12-15",
      })
      .returning();
    const [held] = (await w.db.select().from(w.s.grants)).filter(
      (g: { memberId: string }) => g.memberId === w.actor.memberId,
    );
    await w.db.insert(w.s.grants).values({
      roleId: held.roleId,
      termId: next.id,
      memberId: w.actor.memberId,
    });
    // After the term's last day, May 14, which is later than the due date.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-20T20:00:00Z"),
    );
    ok(await w.actions.removePayment(w.db, w.actor, { paymentId }));
    expect((await w.account(jordan.id)).owedCents).toBe(8500);
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });

  it("Confirm a member can't tick or untick their dues task themselves", async () => {
    const { w, jordan } = await owing();
    for (const name of ["tasks", "requirements"]) {
      await w.db
        .insert(w.s.featureSwitches)
        .values({ name, state: "everyone" });
    }
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const actions = await load("@root/server/actions/tasks.ts");
    const me = { memberId: jordan.id };
    const [task] = (await tasksOf(w, jordan.id)).todo;
    const ticked = await actions.markTaskDone(w.db, me, { id: task.id });
    expect(ticked.ok).toBe(false);
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);

    await paid(w, jordan.id, "85.00");
    const unticked = await actions.markTaskNotDone(w.db, me, { id: task.id });
    expect(unticked.ok).toBe(false);
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });

  // Dues saved before HQ added dues tasks by itself have no task. The daily
  // sweep adds the missing ones.
  async function sweep(w: World) {
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    // Other tasks reach outside the database; only the dues tasks matter here.
    for (const task of dailyTasks)
      await task({ db: w.db, qstash: null }).catch(() => {});
  }

  /** A term's dues as stored, with no task: $85.00 for Actives, $0.00 for PNMs. */
  async function duesWithoutTask(w: World, termId: string, dueOn: string) {
    await w.db.insert(w.s.duesTerms).values({ termId, dueOn });
    await w.db.insert(w.s.duesAmounts).values([
      { termId, accountTypeId: w.actives.id, cents: 8500 },
      { termId, accountTypeId: w.pnms.id, cents: 0 },
    ]);
  }

  async function paidToward(
    w: World,
    termId: string,
    memberId: string,
    cents: number,
  ) {
    await w.db.insert(w.s.duesPayments).values({
      id: (await load("node:crypto")).randomUUID(),
      memberId,
      cents,
      paidOn: "2027-02-10",
      recordedByMemberId: w.actor.memberId,
      duesTermId: termId,
    });
  }

  it("Confirm the daily work gives a term with dues and no dues task one for every member who owes dues, done or open to match what they've paid, and running it again changes nothing", async () => {
    const w = await world();
    const paidUp = await w.member(w.actives.id);
    const partly = await w.member(w.actives.id);
    const unpaid = await w.member(w.actives.id);
    const free = await w.member(w.pnms.id);
    const alum = await w.member(w.alumni.id);
    await duesWithoutTask(w, w.term.id, "2027-03-19");
    await paidToward(w, w.term.id, paidUp.id, 8500);
    await paidToward(w, w.term.id, partly.id, 3000);
    expect(await duesTask(w, unpaid.id)).toEqual(NONE);

    for (let run = 0; run < 2; run++) {
      await sweep(w);
      expect(await duesTask(w, paidUp.id)).toEqual(DONE);
      expect(await duesTask(w, partly.id)).toEqual(OPEN);
      expect(await duesTask(w, unpaid.id)).toEqual(OPEN);
      expect(await duesTask(w, free.id)).toEqual(DONE);
      expect(await duesTask(w, alum.id)).toEqual(NONE);
      expect((await tasksOf(w, unpaid.id)).todo[0]!.dueOn).toBe("2027-03-19");
      expect(await w.db.select().from(w.s.tasks)).toHaveLength(1);
    }
  });

  it("Confirm the daily work adds the missing dues task to a past term too, done for those who paid and not for those who didn't", async () => {
    const w = await world();
    const [past] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2026",
        startsOn: "2026-08-24",
        endsOn: "2026-12-11",
      })
      .returning();
    const paidUp = await w.member();
    const unpaid = await w.member();
    for (const m of [paidUp, unpaid]) {
      await w.db.insert(w.s.memberAccountTypes).values({
        memberId: m.id,
        termId: past.id,
        accountTypeId: w.actives.id,
      });
    }
    await duesWithoutTask(w, past.id, "2026-09-30");
    await paidToward(w, past.id, paidUp.id, 8500);

    await sweep(w);
    await sweep(w);

    const tasks = await load("@root/server/tasks.ts");
    const inPast = async (memberId: string) => {
      const own = await tasks.listOwnTasks(w.db, memberId, { termId: past.id });
      return {
        done: own.done.length as number,
        notDone: (own.todo.length + own.closed.length) as number,
      };
    };
    expect(await inPast(paidUp.id)).toEqual({ done: 1, notDone: 0 });
    expect(await inPast(unpaid.id)).toEqual({ done: 0, notDone: 1 });
    expect(await w.db.select().from(w.s.tasks)).toHaveLength(1);
  });
});

// Changing which account type a member's dues come from: their own account
// type or status, or what a type builds on.
//
// The actions that change them are the ones the screens use:
//   setMemberStatus (server/actions/officer-table.ts)
//   graduateMembers (server/actions/graduation.ts)
//   updateMembers (server/actions/member-update.ts), the member list import
//   editAccountType (server/actions/account-types.ts)
type Membership = Awaited<ReturnType<typeof membership>>;

/**
 * The dues world, plus an officer who can change statuses and account types,
 * and dues of $85.00 for Actives and $40.00 for PNMs. Alumni pay none.
 */
async function membership() {
  const w = await world();
  for (const name of [
    "roster",
    "chapter-setup",
    "graduation-order",
    "invitations",
  ]) {
    await w.db.insert(w.s.featureSwitches).values({ name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const officer = await w.grantedOnly(
    "change-a-members-status",
    "change-chapter-settings",
    "manage-the-roster",
    // So no change is refused for leaving nobody able to change permissions.
    "change-permissions",
  );
  const as = { memberId: officer.id };
  ok(
    await w.setDues([
      [w.actives.id, "85.00"],
      [w.pnms.id, "40.00"],
    ]),
  );

  const statuses = await load("@root/server/actions/officer-table.ts");
  const types = await load("@root/server/actions/account-types.ts");
  return {
    ...w,
    officer: as,
    setStatus: async (memberId: string, type: { id: string }) =>
      ok(
        await statuses.setMemberStatus(w.db, as, {
          memberId,
          accountTypeId: type.id,
        }),
      ),
    buildsOn: async (
      type: { id: string },
      name: string,
      base: { id: string },
    ) =>
      ok(
        await types.editAccountType(w.db, as, {
          id: type.id,
          name,
          pluralName: name,
          buildsOnId: base.id,
        }),
      ),
    graduate: async (
      memberIds: string[],
      to: { id: string },
      from: { id: string },
    ) => {
      const graduation = await load("@root/server/actions/graduation.ts");
      ok(
        await graduation.setGraduationOrder(w.db, as, {
          accountTypeIds: [from.id, to.id],
        }),
      );
      return ok(
        await graduation.graduateMembers(w.db, as, {
          termId: w.term.id,
          members: memberIds.map((id) => ({ id, from: from.id, to: to.id })),
        }),
      );
    },
  };
}

const owedBy = async (w: Membership, memberId: string) =>
  (await w.account(memberId)).owedCents as number;

describe("The dues task after a member's account type changes", () => {
  it("Confirm changing a member's account type to one whose dues they haven't paid in full opens their done dues task again", async () => {
    const w = await membership();
    const jordan = await w.member(w.pnms.id);
    ok(await w.pay(jordan.id, "40.00"));
    expect(await duesTask(w, jordan.id)).toEqual(DONE);

    await w.setStatus(jordan.id, w.actives);
    expect(await owedBy(w, jordan.id)).toBe(4500);
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm changing a member's account type to one whose dues their payments already cover ticks off their dues task", async () => {
    const w = await membership();
    const jordan = await w.member(w.actives.id);
    const sam = await w.member(w.actives.id);
    ok(await w.pay(jordan.id, "40.00"));
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);

    await w.setStatus(jordan.id, w.pnms);
    await w.setStatus(sam.id, w.pnms);
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    // Nothing paid toward the new amount: still open.
    expect(await duesTask(w, sam.id)).toEqual(OPEN);
  });

  it("Confirm graduating members opens or ticks off their dues task to match the status they graduate to", async () => {
    const w = await membership();
    const up = await w.member(w.pnms.id);
    ok(await w.pay(up.id, "40.00"));
    expect(await duesTask(w, up.id)).toEqual(DONE);
    await w.graduate([up.id], w.actives, w.pnms);
    expect(await duesTask(w, up.id)).toEqual(OPEN);

    const down = await w.member(w.actives.id);
    ok(await w.pay(down.id, "40.00"));
    expect(await duesTask(w, down.id)).toEqual(OPEN);
    await w.graduate([down.id], w.pnms, w.actives);
    expect(await duesTask(w, down.id)).toEqual(DONE);
  });

  it("Confirm changing statuses by importing the member list opens or ticks off each member's dues task to match", async () => {
    const w = await membership();
    const up = await w.member(w.pnms.id);
    const down = await w.member(w.actives.id);
    ok(await w.pay(up.id, "40.00"));
    ok(await w.pay(down.id, "40.00"));
    const update = await load("@root/server/actions/member-update.ts");

    const r = await update.updateMembers(w.db, w.officer, {
      id: "0b9a9a4e-5a1e-4c43-9f0e-3f1d6c6b2a11",
      columns: ["HQ ID", "Status"],
      rows: [
        [up.id, "Actives"],
        [down.id, "PNMs"],
      ],
    });
    expect(r, JSON.stringify(r)).toMatchObject({
      ok: true,
      data: { updated: 2 },
    });
    expect(await duesTask(w, up.id)).toEqual(OPEN);
    expect(await duesTask(w, down.id)).toEqual(DONE);
  });

  it("Confirm changing what an account type builds on opens or ticks off the dues task of each member of it, and of the types built on it, to match what they've paid", async () => {
    const w = await membership();
    const associates = await w.accountType("Associates", w.actives.id);
    const probation = await w.accountType("Probation", associates.id);
    const part = await w.member(associates.id);
    const full = await w.member(associates.id);
    const follower = await w.member(probation.id);
    const none = await w.member(associates.id);
    ok(await w.setDues([])); // brings the task to the new types
    ok(await w.pay(part.id, "40.00"));
    ok(await w.pay(full.id, "85.00"));
    ok(await w.pay(follower.id, "40.00"));
    expect(await duesTask(w, part.id)).toEqual(OPEN);
    expect(await duesTask(w, full.id)).toEqual(DONE);
    expect(await duesTask(w, follower.id)).toEqual(OPEN);

    await w.buildsOn(associates, "Associates", w.pnms);
    expect(await duesTask(w, part.id)).toEqual(DONE);
    expect(await duesTask(w, follower.id)).toEqual(DONE);
    expect(await duesTask(w, full.id)).toEqual(DONE);
    expect(await duesTask(w, none.id)).toEqual(OPEN);

    await w.buildsOn(associates, "Associates", w.actives);
    expect(await duesTask(w, part.id)).toEqual(OPEN);
    expect(await duesTask(w, follower.id)).toEqual(OPEN);
    expect(await duesTask(w, full.id)).toEqual(DONE);
  });

  it("Confirm a type that starts paying dues through what it builds on gets the term's dues task for its members", async () => {
    const w = await membership();
    const lapsed = await w.accountType("Lapsed");
    const member = await w.member(lapsed.id);
    expect(await duesTask(w, member.id)).toEqual(NONE);

    await w.buildsOn(lapsed, "Lapsed", w.pnms);
    expect(await owedBy(w, member.id)).toBe(4000);
    expect(await duesTask(w, member.id)).toEqual(OPEN);
  });

  it("Confirm a dues task that has closed stays done when the member's account type changes to one that costs more", async () => {
    const w = await membership();
    const jordan = await w.member(w.pnms.id);
    ok(await w.pay(jordan.id, "40.00"));
    // Their role lapses with the term, so the officer acts as an admin here.
    await w.db.insert(w.s.admins).values({ memberId: w.officer.memberId });
    // After the term's last day, May 14, which is later than the due date.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-20T20:00:00Z"),
    );
    await w.setStatus(jordan.id, w.actives);
    expect(await owedBy(w, jordan.id)).toBe(4500);
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });
});

// ---------------------------------------------------------------------------
// The Who owes what report
// ---------------------------------------------------------------------------

const NOTE = "Hardship request form, Mar 12.";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Every charge's listed payments add up to what is paid on it. */
function addsUp(row: Any) {
  for (const c of row.charges) {
    expect(
      c.payments.reduce((sum: number, p: Any) => sum + p.amountCents, 0),
      `${row.name}: ${c.name}`,
    ).toBe(c.paidCents);
  }
}

/**
 * The shared world with a money officer ("Quincy Treasurer", who may also
 * download), a reader who may only view reports, and the reads built on `access`.
 */
async function reportWorld() {
  const w = await world();
  const { eq } = await load("drizzle-orm");
  const { loadAccess } = await load("@root/server/permissions/check.ts");
  const insertRow = async (table: unknown, values: Any) =>
    (await w.db.insert(table).values(values).returning())[0] as {
      id: string;
    };
  /** A member with these permissions this term, who owes nothing. */
  const officer = async (
    firstName: string,
    lastName: string,
    ...permissions: string[]
  ) => {
    const m = await insertRow(w.s.members, {
      firstName,
      lastName,
      email: `${firstName}.${lastName}@example.test`.toLowerCase(),
    });
    const role = await insertRow(w.s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await w.db
        .insert(w.s.rolePermissions)
        .values({ roleId: role.id, permission });
    }
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role.id, termId: w.term.id, memberId: m.id });
    return m;
  };
  const quincy = await officer(
    "Quincy",
    "Treasurer",
    "manage-dues-and-fees",
    "download-csvs",
  );
  const reader = await officer("Rae", "Reader", "view-reports");
  const named = (first: string, last: string, typeId = w.actives.id) =>
    w.member(typeId, { firstName: first, lastName: last });
  const report = async (viewer: { id: string }) =>
    (await w.reads.whoOwesReport(
      w.db,
      await loadAccess(w.db, viewer.id),
      w.term.id,
    )) as Any[];
  const rowOf = (rows: Any[], m: { id: string }) =>
    rows.find((r) => r.memberId === m.id);
  const chargeOf = (row: Any, kind: string, name?: string) =>
    row.charges.find((c: Any) => c.kind === kind && (!name || c.name === name));
  const addFee = (
    memberIds: string[],
    amount: string,
    dueOn?: string,
    name = "Spring formal",
  ) =>
    w.actions.addFee(
      w.db,
      { memberId: quincy.id },
      { name, amount, dueOn, memberIds },
    );
  /** A late fee as the daily job makes it: a row for the member and term. */
  const lateFee = (memberId: string, cents: number) =>
    w.db.insert(w.s.lateFees).values({
      memberId,
      termId: w.term.id,
      cents,
      dueOn: "2027-03-27",
      unpaidBy: "2027-03-26",
    });
  /** A payment toward the term's dues, or toward the charge given. Returns its id. */
  const payToward = async (
    memberId: string,
    amount: string,
    paidOn: string,
    charge: object = w.duesCharge,
  ) => {
    const r = await w.pay(memberId, amount, paidOn, charge);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const changeDues = async (memberId: string, amount: string) => {
    const r = await w.actions.changeDues(
      w.db,
      { memberId: quincy.id },
      { memberId, termId: w.term.id, amount, note: NOTE },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const actorOf = (who: { id: string } | null) =>
    who ? { memberId: who.id } : null;
  const download = (who: { id: string } | null, input: object = {}) =>
    w.actions.downloadWhoOwes(w.db, actorOf(who), {
      termId: w.term.id,
      ...input,
    });
  /** The downloaded file, read the way a spreadsheet would. */
  const file = async (who: { id: string }, input: object = {}) => {
    const r = await download(who, input);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const csv = r.data.csv as string;
    const [header, ...lines] = Papa.parse<string[]>(csv.replace(/^﻿/, ""), {
      delimiter: ",",
      skipEmptyLines: true,
    }).data;
    const rows = lines.map((cells) =>
      Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
    ) as Record<string, string>[];
    return {
      fileName: r.data.fileName as string,
      csv,
      header: header!,
      rows,
      names: rows.map((x) => x.Member!).sort(),
      row: (name: string) => {
        const found = rows.find((x) => x.Member === name);
        expect(found, `a row for ${name}`).toBeTruthy();
        return found!;
      },
    };
  };
  const downloads = async () =>
    ((await w.db.select().from(w.s.auditLog)) as Any[]).filter(
      (a) => a.action === "money.download-who-owes",
    );
  const switchOff = async () => {
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "dues"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };
  return {
    ...w,
    eq,
    officer,
    quincy,
    reader,
    named,
    report,
    rowOf,
    chargeOf,
    addFee,
    lateFee,
    payToward,
    changeDues,
    download,
    file,
    downloads,
    switchOff,
  };
}

type ReportWorld = Awaited<ReturnType<typeof reportWorld>>;

const actorOfQuincy = (w: ReportWorld) => ({ memberId: w.quincy.id });

/**
 * Actives pay $85.00 due Mar 19, and every payment here is recorded for one
 * charge. Members:
 *   Cal  dues, a $15.00 fee due Mar 25 and a $10.00 late fee: $110.00, nothing paid
 *   Sam  the same, paid $85.00 toward the dues and $15.00 toward the fee: $10.00 left
 *   Ann  dues and the fee, paid $30.00: $55.00 of dues and the fee still owed
 *   Ben  dues only, paid $50.00 and then $20.00: $15.00 left
 *   Jordan  dues changed to $45.00 by Quincy, with a note
 *   Pat  paid dues in full; Gus owes dues but was removed from the chapter
 */
async function owedScene(w: ReportWorld) {
  const [cal, sam, ann, ben, jordan, pat, gus] = await Promise.all([
    w.named("Cal", "Lopez"),
    w.named("Sam", "Ruiz"),
    w.named("Ann", "Cho"),
    w.named("Ben", "Ito"),
    w.named("Jordan", "Lee"),
    w.named("Pat", "Paidup"),
    w.named("Gus", "Gone"),
  ]);
  await w.db
    .update(w.s.members)
    .set({ removedAt: new Date("2027-01-20T00:00:00Z") })
    .where(w.eq(w.s.members.id, gus.id));
  await w.setDues([[w.actives.id, "85.00"]]);
  const fee = await w.addFee([cal.id, sam.id, ann.id], "15.00", "2027-03-25");
  expect(fee.ok, JSON.stringify(fee)).toBe(true);
  await w.lateFee(cal.id, 1000);
  await w.lateFee(sam.id, 1000);
  const samDues = await w.payToward(sam.id, "85.00", "2027-02-09");
  const samFee = await w.payToward(sam.id, "15.00", "2027-02-09", {
    kind: "fee",
    feeId: fee.data.id,
  });
  const annPayment = await w.payToward(ann.id, "30.00", "2027-02-09");
  const benFirst = await w.payToward(ben.id, "50.00", "2027-02-01");
  const benSecond = await w.payToward(ben.id, "20.00", "2027-02-05");
  await w.payToward(pat.id, "85.00", "2027-02-09");
  await w.changeDues(jordan.id, "45.00");
  return {
    cal,
    sam,
    ann,
    ben,
    jordan,
    pat,
    gus,
    samDues,
    samFee,
    annPayment,
    benFirst,
    benSecond,
  };
}

/**
 * A store manager, a hoodie ($35.00 in M, $40.00 in XL) and these members:
 *   Sia  an Alumni who owes nothing else and has an unpaid $35.00 order
 *   Cal  an Active with $85.00 of dues and an unpaid $40.00 order
 *   Pam  an Alumni whose $35.00 order is paid
 */
async function storeScene() {
  const w = await reportWorld();
  const store = await load("@root/server/actions/store.ts");
  const manager = await w.officer("Sue", "Store", "manage-the-store");
  const made = await store.createStoreItem(
    w.db,
    { memberId: manager.id },
    {
      name: "Chapter hoodie",
      sizes: [
        { size: "M", price: "35.00" },
        { size: "XL", price: "40.00" },
      ],
    },
  );
  expect(made.ok, JSON.stringify(made)).toBe(true);
  const order = async (memberId: string, size: string, paid = false) => {
    const r = await store.placeOrder(
      w.db,
      { memberId },
      { itemId: made.data.id, size, quantity: 1 },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!paid) return;
    const marked = await store.markOrderPaid(
      w.db,
      { memberId: manager.id },
      { orderId: r.data.id },
    );
    expect(marked.ok, JSON.stringify(marked)).toBe(true);
  };
  const sia = await w.named("Sia", "Shopper", w.alumni.id);
  const cal = await w.named("Cal", "Lopez");
  const pam = await w.named("Pam", "Paidshop", w.alumni.id);
  await w.setDues([[w.actives.id, "85.00"]]);
  await order(sia.id, "M");
  await order(cal.id, "XL");
  await order(pam.id, "M", true);
  const storeOff = async () => {
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "store", state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };
  return { ...w, sia, cal, pam, storeOff };
}

describe("The Who owes what report", () => {
  it("Confirm the report lists every member who owes with the largest balance first, and leaves out members who are paid up, owe nothing or were removed, while listWhoOwes still answers as before", async () => {
    const w = await reportWorld();
    const big = await w.named("Bea", "Big", w.pnms.id);
    const small = await w.named("Sal", "Small");
    const paidUp = await w.named("Pat", "Paidup");
    const none = await w.named("Al", "Alum", w.alumni.id);
    const gone = await w.named("Gus", "Gone");
    await w.db
      .update(w.s.members)
      .set({ removedAt: new Date("2027-01-20T00:00:00Z") })
      .where(w.eq(w.s.members.id, gone.id));
    await w.setDues([
      [w.actives.id, "85.00"],
      [w.pnms.id, "120.00"],
    ]);
    await w.payToward(paidUp.id, "85.00", "2027-02-09");
    await w.payToward(small.id, "10.50", "2027-02-09");

    const rows = await w.report(w.quincy);

    expect(rows.map((r) => r.memberId)).toEqual([big.id, small.id]);
    expect(rows.map((r) => r.owedCents)).toEqual([12000, 7450]);
    expect(rows[0]).toMatchObject({ name: "Bea Big", accountType: "PNMs" });
    expect(rows[1]).toMatchObject({
      name: "Sal Small",
      accountType: "Actives",
    });
    for (const m of [paidUp, none, gone])
      expect(w.rowOf(rows, m)).toBeUndefined();
    // The read the older callers use is the same list and the same order.
    expect(await w.whoOwes()).toEqual(
      rows.map((r) => ({ memberId: r.memberId, owedCents: r.owedCents })),
    );
  });

  it("Confirm the report and its file count dues a type takes from the type it builds on, and leave out members whose dues are $0 or whose chain has no dues", async () => {
    const w = await reportWorld();
    const associates = await w.accountType("Associates", w.actives.id);
    const probation = await w.accountType("Probation", associates.id);
    const free = await w.accountType("Free", w.actives.id);
    const lapsed = await w.accountType("Lapsed", w.alumni.id);
    const active = await w.named("Al", "Active");
    const heir = await w.named("Ida", "Heir", associates.id);
    const deep = await w.named("Dee", "Deep", probation.id);
    const exempt = await w.named("Ezra", "Exempt", free.id);
    const gone = await w.named("Lou", "Lapsed", lapsed.id);
    const r = await w.setDues([
      [w.actives.id, "95.00"],
      [free.id, "0.00"],
    ]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await w.payToward(heir.id, "30.00", "2027-02-09");

    const rows = await w.report(w.quincy);

    expect(rows.map((x) => x.memberId).sort()).toEqual(
      [active.id, heir.id, deep.id].sort(),
    );
    expect(w.rowOf(rows, heir)).toMatchObject({
      accountType: "Associates",
      owedCents: 6500,
      duesCents: 6500,
      nextDue: "2027-03-19",
    });
    expect(w.chargeOf(w.rowOf(rows, heir), "dues")).toMatchObject({
      amountCents: 9500,
      paidCents: 3000,
      leftCents: 6500,
      payments: [{ amountCents: 3000, paidOn: "2027-02-09" }],
    });
    expect(w.rowOf(rows, deep)).toMatchObject({
      owedCents: 9500,
      duesCents: 9500,
    });
    for (const m of [exempt, gone]) expect(w.rowOf(rows, m)).toBeUndefined();
    for (const row of rows) addsUp(row);

    const f = await w.file(w.quincy);
    expect(f.names).toEqual(["Al Active", "Dee Deep", "Ida Heir"]);
    expect(f.row("Ida Heir")).toMatchObject({
      "Account type": "Associates",
      Owes: "65.00",
      Dues: "65.00",
    });
    expect(f.row("Dee Deep")).toMatchObject({ Owes: "95.00", Dues: "95.00" });
  });

  it("Confirm each row shows what is still owed in dues, fees and late fees, the next due date, and each charge with its amount, what is paid and what is left", async () => {
    const w = await reportWorld();
    const x = await owedScene(w);

    const cal = w.rowOf(await w.report(w.quincy), x.cal);

    expect(cal).toMatchObject({
      name: "Cal Lopez",
      accountType: "Actives",
      owedCents: 11000,
      duesCents: 8500,
      feesCents: 1500,
      lateFeesCents: 1000,
      nextDue: "2027-03-19",
    });
    expect(cal.charges).toHaveLength(3);
    expect(w.chargeOf(cal, "dues")).toMatchObject({
      name: "Spring 2027 dues",
      amountCents: 8500,
      paidCents: 0,
      leftCents: 8500,
      dueOn: "2027-03-19",
      payments: [],
    });
    expect(w.chargeOf(cal, "fee")).toMatchObject({
      name: "Spring formal",
      amountCents: 1500,
      paidCents: 0,
      leftCents: 1500,
      dueOn: "2027-03-25",
      payments: [],
    });
    expect(w.chargeOf(cal, "late-fee")).toMatchObject({
      name: "Late fee",
      amountCents: 1000,
      paidCents: 0,
      leftCents: 1000,
      dueOn: "2027-03-27",
      payments: [],
    });
  });

  it("Confirm a payment recorded for the newer of two charges is listed under that charge only, whole, and the older charge stays owed", async () => {
    const w = await reportWorld();
    const jo = await w.named("Jo", "Newer");
    await w.setDues([[w.actives.id, "85.00"]]);
    await w.addFee([jo.id], "40.00", "2027-03-01", "Retreat");
    const newer = await w.addFee([jo.id], "15.00", "2027-03-25", "Formal");
    const paid = await w.payFee(jo.id, newer.data.id, "15.00", "2027-02-09");
    expect(paid.ok, JSON.stringify(paid)).toBe(true);

    const row = w.rowOf(await w.report(w.quincy), jo);

    expect(row).toMatchObject({
      owedCents: 12500,
      duesCents: 8500,
      feesCents: 4000,
    });
    expect(w.chargeOf(row, "fee", "Formal")).toMatchObject({
      paidCents: 1500,
      leftCents: 0,
      payments: [
        { paymentId: paid.data.id, amountCents: 1500, paidOn: "2027-02-09" },
      ],
    });
    // Older charges aren't paid first when the payment says which charge it is for.
    expect(w.chargeOf(row, "fee", "Retreat")).toMatchObject({
      paidCents: 0,
      leftCents: 4000,
      payments: [],
    });
    expect(w.chargeOf(row, "dues")).toMatchObject({
      paidCents: 0,
      leftCents: 8500,
      payments: [],
    });
    addsUp(row);
  });

  it("Confirm payments recorded for the dues and for a fee each keep their whole amount and date under their own charge, whichever charge is older", async () => {
    const w = await reportWorld();
    const jo = await w.named("Jo", "Both");
    await w.setDues([[w.actives.id, "85.00"]]);
    const fee = await w.addFee([jo.id], "15.00", "2027-03-25");
    const forFee = await w.payFee(jo.id, fee.data.id, "10.00", "2027-02-09");
    const forDues = await w.pay(jo.id, "30.00", "2027-02-01");
    expect(forFee.ok && forDues.ok, JSON.stringify([forFee, forDues])).toBe(
      true,
    );

    const row = w.rowOf(await w.report(w.quincy), jo);

    expect(row).toMatchObject({
      owedCents: 6000,
      duesCents: 5500,
      feesCents: 500,
    });
    expect(w.chargeOf(row, "dues")).toMatchObject({
      paidCents: 3000,
      leftCents: 5500,
      payments: [
        { paymentId: forDues.data.id, amountCents: 3000, paidOn: "2027-02-01" },
      ],
    });
    expect(w.chargeOf(row, "fee")).toMatchObject({
      paidCents: 1000,
      leftCents: 500,
      payments: [
        { paymentId: forFee.data.id, amountCents: 1000, paidOn: "2027-02-09" },
      ],
    });
    addsUp(row);
  });

  it("Confirm a payment toward a late fee is listed under the late fee only, and a part payment toward the dues under the dues, each with its whole amount and date", async () => {
    const w = await reportWorld();
    const jo = await w.named("Jo", "Mixed");
    await w.setDues([[w.actives.id, "85.00"]]);
    await w.addFee([jo.id], "15.00", "2027-03-25");
    await w.lateFee(jo.id, 1000);
    const part = await w.payToward(jo.id, "30.00", "2027-02-09");
    const late = await w.payToward(jo.id, "10.00", "2027-02-01", {
      kind: "late-fee",
      termId: w.term.id,
    });

    const row = w.rowOf(await w.report(w.quincy), jo);

    expect(row).toMatchObject({
      owedCents: 7000,
      duesCents: 5500,
      feesCents: 1500,
      lateFeesCents: 0,
    });
    expect(w.chargeOf(row, "dues")).toMatchObject({
      paidCents: 3000,
      leftCents: 5500,
      payments: [{ paymentId: part, amountCents: 3000, paidOn: "2027-02-09" }],
    });
    expect(w.chargeOf(row, "fee")).toMatchObject({
      paidCents: 0,
      leftCents: 1500,
      payments: [],
    });
    expect(w.chargeOf(row, "late-fee")).toMatchObject({
      paidCents: 1000,
      leftCents: 0,
      payments: [{ paymentId: late, amountCents: 1000, paidOn: "2027-02-01" }],
    });
    addsUp(row);
  });

  it("Confirm each charge lists the payments recorded toward it, whole and with their own dates: one payment, a part payment, and two payments on one charge", async () => {
    const w = await reportWorld();
    const x = await owedScene(w);
    const rows = await w.report(w.quincy);
    for (const r of rows) addsUp(r);

    // $85.00 toward the dues and $15.00 toward the fee: each under its own charge.
    const sam = w.rowOf(rows, x.sam);
    expect(sam).toMatchObject({
      owedCents: 1000,
      duesCents: 0,
      feesCents: 0,
      lateFeesCents: 1000,
      nextDue: "2027-03-27",
    });
    expect(w.chargeOf(sam, "dues")).toMatchObject({
      paidCents: 8500,
      leftCents: 0,
      payments: [
        {
          paymentId: x.samDues,
          amountCents: 8500,
          paidOn: "2027-02-09",
        },
      ],
    });
    expect(w.chargeOf(sam, "fee")).toMatchObject({
      paidCents: 1500,
      leftCents: 0,
      payments: [
        {
          paymentId: x.samFee,
          amountCents: 1500,
          paidOn: "2027-02-09",
        },
      ],
    });
    expect(w.chargeOf(sam, "late-fee")).toMatchObject({
      paidCents: 0,
      leftCents: 1000,
      payments: [],
    });

    // A part payment of $30.00 toward the dues.
    const ann = w.rowOf(rows, x.ann);
    expect(ann).toMatchObject({
      owedCents: 7000,
      duesCents: 5500,
      feesCents: 1500,
    });
    expect(w.chargeOf(ann, "dues")).toMatchObject({
      paidCents: 3000,
      leftCents: 5500,
      payments: [{ paymentId: x.annPayment, amountCents: 3000 }],
    });
    expect(w.chargeOf(ann, "fee")).toMatchObject({
      paidCents: 0,
      leftCents: 1500,
      payments: [],
    });

    // Several payments on one charge are all listed under it.
    const ben = w.rowOf(rows, x.ben);
    expect(ben.owedCents).toBe(1500);
    const dues = w.chargeOf(ben, "dues");
    expect(dues).toMatchObject({ paidCents: 7000, leftCents: 1500 });
    expect(
      dues.payments
        .map((p: Any) => [p.paymentId, p.amountCents, p.paidOn])
        .sort(),
    ).toEqual(
      [
        [x.benFirst, 5000, "2027-02-01"],
        [x.benSecond, 2000, "2027-02-05"],
      ].sort(),
    );
  });

  it("Confirm changed dues show who changed them and the note to a money officer, and a read for anyone else leaves the note out entirely", async () => {
    const w = await reportWorld();
    const x = await owedScene(w);

    const money = w.rowOf(await w.report(w.quincy), x.jordan);
    expect(money).toMatchObject({ owedCents: 4500 });
    expect(w.chargeOf(money, "dues")).toMatchObject({
      amountCents: 4500,
      leftCents: 4500,
    });
    expect(money.changes).toEqual([
      expect.objectContaining({
        name: "Spring 2027 dues",
        fromCents: 8500,
        toCents: 4500,
        by: "Quincy Treasurer",
        note: NOTE,
      }),
    ]);

    // An officer who only views reports sees the change and nothing about why.
    const other = await w.report(w.reader);
    const jordan = w.rowOf(other, x.jordan);
    expect(jordan.changes).toEqual([
      expect.objectContaining({
        name: "Spring 2027 dues",
        fromCents: 8500,
        toCents: 4500,
      }),
    ]);
    expect(jordan.changes[0]).not.toHaveProperty("note");
    expect(jordan.changes[0].by ?? null).toBeNull();
    const text = JSON.stringify(other);
    expect(text).not.toContain("Hardship");
    expect(text).not.toContain("Quincy");
    // A member whose dues weren't changed has none.
    expect(w.rowOf(await w.report(w.quincy), x.cal).changes ?? []).toEqual([]);
  });

  it("Confirm a member whose only balance is an unpaid store order is listed with it as storeCents and in owedCents, one whose order is paid is left out, and the four kinds add up to what is owed", async () => {
    const x = await storeScene();

    const rows = await x.report(x.quincy);

    expect(rows.map((r) => r.memberId)).toEqual([x.cal.id, x.sia.id]);
    expect(x.rowOf(rows, x.cal)).toMatchObject({
      owedCents: 12500,
      duesCents: 8500,
      storeCents: 4000,
    });
    expect(x.rowOf(rows, x.sia)).toMatchObject({
      name: "Sia Shopper",
      owedCents: 3500,
      duesCents: 0,
      feesCents: 0,
      lateFeesCents: 0,
      storeCents: 3500,
    });
    expect(x.rowOf(rows, x.pam)).toBeUndefined();
    for (const r of rows) {
      expect(r.duesCents + r.feesCents + r.lateFeesCents + r.storeCents).toBe(
        r.owedCents,
      );
    }
  });

  it("Confirm store orders are left out of the report while the store is switched off, and a member who owes only an order is no longer listed", async () => {
    const x = await storeScene();
    await x.storeOff();

    const rows = await x.report(x.quincy);

    expect(rows.map((r) => r.memberId)).toEqual([x.cal.id]);
    expect(rows[0]).toMatchObject({ owedCents: 8500, storeCents: 0 });
  });

  it("Confirm the report a money officer opens is for Manage dues and fees only, and answers not found while Dues is switched off", async () => {
    const w = await reportWorld();
    const x = await owedScene(w);
    const ledger = await w.officer("Lee", "Ledger", "manage-the-ledger");
    const plain = await w.member();
    const view = (who: { id: string } | null) =>
      w.actions.viewWhoOwes(w.db, who ? { memberId: who.id } : null, {
        termId: w.term.id,
      });

    const ok = await view(w.quincy);
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(w.rowOf(ok.data, x.jordan).changes[0].note).toBe(NOTE);
    for (const who of [w.reader, ledger, plain]) {
      expect(await view(who)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await view(null)).toEqual({ ok: false, error: "not-signed-in" });

    await w.switchOff();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    expect(await view(admin)).toEqual({ ok: false, error: "not-found" });
  });
});

describe("The Who owes what file", () => {
  const HEADER = [
    "Member",
    "Account type",
    "Owes",
    "Next due",
    "Dues",
    "Fees",
    "Late fees",
    "Store",
    "Payments",
    "Changed dues",
  ];

  it("Confirm downloading gives a file named for the term with a row for each member who owes, their balance in dollars and cents, and the dues, fees and late fees still owed", async () => {
    const w = await reportWorld();
    await owedScene(w);

    const f = await w.file(w.quincy);

    expect(f.fileName).toBe("who-owes-spring-2027.csv");
    expect(f.header).toEqual(HEADER);
    // Pat is paid up and Gus was removed.
    expect(f.names).toEqual([
      "Ann Cho",
      "Ben Ito",
      "Cal Lopez",
      "Jordan Lee",
      "Sam Ruiz",
    ]);
    expect(f.row("Cal Lopez")).toMatchObject({
      "Account type": "Actives",
      Owes: "110.00",
      "Next due": "2027-03-19",
      Dues: "85.00",
      Fees: "15.00",
      "Late fees": "10.00",
      Store: "0.00",
      Payments: "",
      "Changed dues": "",
    });
    expect(f.row("Sam Ruiz")).toMatchObject({
      Owes: "10.00",
      "Next due": "2027-03-27",
      Dues: "0.00",
      Fees: "0.00",
      "Late fees": "10.00",
    });
    expect(f.row("Ben Ito")).toMatchObject({ Owes: "15.00", Dues: "15.00" });
  });

  it("Confirm the file has a Store column after Late fees while the store is on, with a member who owes only a store order in it", async () => {
    const x = await storeScene();

    const f = await x.file(x.quincy);

    expect(f.header).toEqual(HEADER);
    expect(f.names).toEqual(["Cal Lopez", "Sia Shopper"]);
    expect(f.row("Sia Shopper")).toMatchObject({
      "Account type": "Alumni",
      Owes: "35.00",
      Dues: "0.00",
      Fees: "0.00",
      "Late fees": "0.00",
      Store: "35.00",
    });
    expect(f.row("Cal Lopez")).toMatchObject({
      Owes: "125.00",
      Dues: "85.00",
      Store: "40.00",
    });
  });

  it("Confirm the file has no Store column and no store orders in Owes while the store is switched off", async () => {
    const x = await storeScene();
    await x.storeOff();

    const f = await x.file(x.quincy);

    expect(f.header).toEqual(HEADER.filter((h) => h !== "Store"));
    expect(f.names).toEqual(["Cal Lopez"]);
    expect(f.row("Cal Lopez").Owes).toBe("85.00");
  });

  it("Confirm the Payments cell lists a payment under the charge it was recorded for, not the older dues, with its whole amount", async () => {
    const w = await reportWorld();
    const jo = await w.named("Jo", "Newer");
    await w.setDues([[w.actives.id, "85.00"]]);
    const fee = await w.addFee([jo.id], "15.00", "2027-03-25");
    const paid = await w.payFee(jo.id, fee.data.id, "10.00", "2027-02-09");
    expect(paid.ok, JSON.stringify(paid)).toBe(true);

    const cell = (await w.file(w.quincy)).row("Jo Newer").Payments;

    expect(cell).toContain("Spring formal");
    expect(cell).toContain("10.00");
    expect(cell).not.toContain("Spring 2027 dues");
  });

  it("Confirm the Payments cell names each charge and the amount paid toward it, and Changed dues says Yes for changed dues, with the note on changed dues nowhere in the file", async () => {
    const w = await reportWorld();
    await owedScene(w);

    const f = await w.file(w.quincy);

    const sam = f.row("Sam Ruiz").Payments;
    for (const part of [
      "Spring 2027 dues",
      "85.00",
      "Spring formal",
      "15.00",
    ]) {
      expect(sam).toContain(part);
    }
    const ben = f.row("Ben Ito").Payments;
    for (const part of ["Spring 2027 dues", "50.00", "20.00"]) {
      expect(ben).toContain(part);
    }
    const jordan = f.row("Jordan Lee");
    expect(jordan["Changed dues"]).toBe("Yes");
    expect(f.row("Cal Lopez")["Changed dues"]).toBe("");
    // The reason is private, and a file gets forwarded.
    expect(f.header.at(-1)).toBe("Changed dues");
    expect(f.csv).not.toContain("Hardship");
    expect(jordan.Owes).toBe("45.00");
  });

  it("Confirm the search and filters the screen has are applied to the file, every member they match and not a page of the list", async () => {
    const w = await reportWorld();
    await owedScene(w);
    const pia = await w.named("Pia", "Pnm", w.pnms.id);
    await w.addFee([pia.id], "10.00", "2027-04-01", "Poster");
    const names = async (filters: object) =>
      (await w.file(w.quincy, { filters })).names;

    expect(await names({})).toHaveLength(6);
    expect(await names({ search: "RUIZ" })).toEqual(["Sam Ruiz"]);
    expect(await names({ search: "o" })).toEqual([
      "Ann Cho",
      "Ben Ito",
      "Cal Lopez",
      "Jordan Lee",
    ]);
    expect(await names({ accountTypeId: w.pnms.id })).toEqual(["Pia Pnm"]);
    expect(await names({ accountTypeId: w.actives.id })).toHaveLength(5);
  });

  it("Confirm Overdue only keeps the members whose earliest unpaid charge is past due", async () => {
    const w = await reportWorld();
    await w.named("Cal", "Lopez");
    const pia = await w.named("Pia", "Pnm", w.pnms.id);
    // Actives' dues were due Feb 1, before "now" (Feb 10); Pia's fee is later.
    await w.setDues([[w.actives.id, "85.00"]], "2027-02-01");
    await w.addFee([pia.id], "10.00", "2027-03-01", "Poster");

    const overdue = await w.file(w.quincy, { filters: { overdueOnly: true } });
    const everyone = await w.file(w.quincy);

    expect(overdue.names).toEqual(["Cal Lopez"]);
    expect(everyone.names).toEqual(["Cal Lopez", "Pia Pnm"]);
  });

  it("Confirm a late fee counts as overdue for Overdue only, whatever date it has", async () => {
    const w = await reportWorld();
    const only = await w.named("Lou", "Lateonly", w.alumni.id);
    const both = await w.named("Cal", "Lopez");
    await w.named("Pia", "Ahead");
    // Dues due Mar 19 and late fees dated Mar 27, all after "now" (Feb 10).
    await w.setDues([[w.actives.id, "85.00"]]);
    await w.lateFee(only.id, 1000);
    await w.lateFee(both.id, 1000);

    const overdue = await w.file(w.quincy, { filters: { overdueOnly: true } });

    expect(overdue.names).toEqual(["Cal Lopez", "Lou Lateonly"]);
  });

  it("Confirm Who owes what for an earlier term has only what is still owed from that term, in the file and in Copy emails, with no store orders", async () => {
    const x = await storeScene();
    const [earlier] = await x.db
      .insert(x.s.terms)
      .values({
        name: "Fall 2026",
        startsOn: "2026-08-24",
        endsOn: "2026-12-18",
      })
      .returning();
    /** A fee of the earlier term. */
    const oldFee = async (memberId: string, amount: string, name: string) => {
      const r = await x.addFee([memberId], amount, "2026-11-01", name);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      await x.db
        .update(x.s.fees)
        .set({ termId: earlier.id })
        .where(x.eq(x.s.fees.id, r.data.id));
      return r.data.id as string;
    };
    await oldFee(x.cal.id, "95.00", "Old formal");
    const dee = await x.named("Dee", "Paidold", x.alumni.id);
    const shirt = await oldFee(dee.id, "20.00", "Old shirt");
    await x.payToward(dee.id, "20.00", "2027-02-09", {
      kind: "fee",
      feeId: shirt,
    });
    // Charged this term only.
    await x.named("Nia", "New");

    const inTerm = (show: string) =>
      x.file(x.quincy, { termId: earlier.id, filters: { show } });
    const owe = await inTerm("owe");

    expect(owe.header).not.toContain("Store");
    expect(owe.names).toEqual(["Cal Lopez"]);
    expect(owe.row("Cal Lopez")).toMatchObject({
      Owes: "95.00",
      Dues: "0.00",
      Fees: "95.00",
    });
    expect((await inTerm("paid")).names).toEqual(["Dee Paidold"]);
    expect((await inTerm("everyone")).names).toEqual([
      "Cal Lopez",
      "Dee Paidold",
    ]);

    // This term still counts everything: $85.00, $95.00 and a $40.00 order.
    const now = await x.file(x.quincy);
    expect(now.row("Cal Lopez").Owes).toBe("220.00");

    const { copyMemberContacts } = await load(
      "@root/server/actions/reports.ts",
    );
    const copied = await copyMemberContacts(x.db, actorOfQuincy(x), {
      list: "who-owes",
      termId: earlier.id,
      field: "email",
      filters: { show: "owe" },
    });
    expect(copied.ok, JSON.stringify(copied)).toBe(true);
    const [cal] = await x.db
      .select({ email: x.s.members.email })
      .from(x.s.members)
      .where(x.eq(x.s.members.id, x.cal.id));
    expect(copied.data).toEqual([cal.email]);
  });

  it("Confirm a refused download says what to change in HQ's words, never the validation library's", async () => {
    const w = await reportWorld();
    const messages = (r: Any) =>
      Object.values(r.fieldErrors ?? {}).flat() as string[];

    const long = await w.download(w.quincy, {
      filters: { search: "a".repeat(201) },
    });
    const wrong = await w.download(w.quincy, {
      filters: { accountTypeId: "not-an-id" },
    });

    for (const r of [long, wrong]) {
      expect(r).toMatchObject({ ok: false, error: "invalid-input" });
      for (const message of messages(r)) {
        expect(message).not.toMatch(/^(Too big|Invalid)/);
      }
    }
    expect(long.fieldErrors.filters).toContain(
      "Use 200 characters or fewer in the search.",
    );
    expect(await w.downloads()).toHaveLength(0);
  });

  it("Confirm Paid up and Everyone, in the file and in Copy emails, leave out members who were never charged, and keep those with $0.00 dues, a paid fee or late fee, or a balance from an earlier term", async () => {
    const w = await reportWorld();
    const free = await w.accountType("Free", w.actives.id);
    const [earlier] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2026",
        startsOn: "2026-08-24",
        endsOn: "2026-12-18",
      })
      .returning();
    const earlierLateFee = async (memberId: string) => {
      await w.db.insert(w.s.lateFees).values({
        memberId,
        termId: earlier.id,
        cents: 1000,
        dueOn: "2026-11-01",
        unpaidBy: "2026-10-31",
      });
      return { kind: "late-fee", termId: earlier.id };
    };
    const owes = await w.named("Cal", "Owes");
    const paid = await w.named("Pat", "Paidup");
    const zero = await w.named("Zed", "Zero", free.id);
    const feePaid = await w.named("Fay", "Feepaid", w.alumni.id);
    const latePaid = await w.named("Lou", "Latepaid", w.alumni.id);
    const oldOwed = await w.named("Ed", "Earlier", w.alumni.id);
    const oldPaid = await w.named("Ola", "Oldpaid", w.alumni.id);
    await w.named("Al", "Never", w.alumni.id);
    const dues = await w.setDues([
      [w.actives.id, "85.00"],
      [free.id, "0.00"],
    ]);
    expect(dues.ok, JSON.stringify(dues)).toBe(true);
    await w.payToward(paid.id, "85.00", "2027-02-09");
    const fee = await w.addFee([feePaid.id], "15.00", "2027-03-25");
    expect(fee.ok, JSON.stringify(fee)).toBe(true);
    await w.payToward(feePaid.id, "15.00", "2027-02-09", {
      kind: "fee",
      feeId: fee.data.id,
    });
    await w.lateFee(latePaid.id, 1000);
    await w.payToward(latePaid.id, "10.00", "2027-02-09", {
      kind: "late-fee",
      termId: w.term.id,
    });
    await earlierLateFee(oldOwed.id);
    const settled = await earlierLateFee(oldPaid.id);
    await w.payToward(oldPaid.id, "10.00", "2027-02-09", settled);

    // Quincy and Rae, the officers, were never charged either.
    const lists = {
      owe: [owes, oldOwed],
      paid: [paid, zero, feePaid, latePaid],
      everyone: [owes, oldOwed, paid, zero, feePaid, latePaid],
    };
    const names = {
      owe: ["Cal Owes", "Ed Earlier"],
      paid: ["Fay Feepaid", "Lou Latepaid", "Pat Paidup", "Zed Zero"],
      everyone: [
        "Cal Owes",
        "Ed Earlier",
        "Fay Feepaid",
        "Lou Latepaid",
        "Pat Paidup",
        "Zed Zero",
      ],
    };
    const { copyMemberContacts } = await load(
      "@root/server/actions/reports.ts",
    );
    for (const show of ["owe", "paid", "everyone"] as const) {
      const f = await w.file(w.quincy, { filters: { show } });
      expect(f.names, `the ${show} file`).toEqual(names[show]);
      const copied = await copyMemberContacts(w.db, actorOfQuincy(w), {
        list: "who-owes",
        termId: w.term.id,
        field: "email",
        filters: { show },
      });
      expect(copied.ok, JSON.stringify(copied)).toBe(true);
      const emails = await Promise.all(
        lists[show].map(async (m) => {
          const [row] = await w.db
            .select({ email: w.s.members.email })
            .from(w.s.members)
            .where(w.eq(w.s.members.id, m.id));
          return row.email as string;
        }),
      );
      expect([...copied.data].sort(), `the ${show} emails`).toEqual(
        emails.sort(),
      );
    }
  });

  it("Confirm a member who owes only a store order is under Everyone, and one whose only charge was a store order now paid is under neither Paid up nor Everyone", async () => {
    const x = await storeScene();

    const everyone = await x.file(x.quincy, { filters: { show: "everyone" } });
    const paid = await x.file(x.quincy, { filters: { show: "paid" } });

    // Pam has no dues, fee or late fee, and owes nothing for her order.
    expect(everyone.names).toEqual(["Cal Lopez", "Sia Shopper"]);
    expect(paid.names).toEqual([]);
  });

  it("Confirm cells a spreadsheet would run as a formula are neutralised", async () => {
    const w = await reportWorld();
    await w.named("=SUM(1+1)", "Formula");
    await w.setDues([[w.actives.id, "85.00"]]);

    const f = await w.file(w.quincy);

    const cell = f.names.find((n) => n.includes("SUM(1+1)"));
    expect(cell).toBeTruthy();
    expect(cell).not.toMatch(/^[=+\-@\t\r]/);
  });

  it("Confirm each download is recorded once with no member details, the words searched for included, and a refused download is not", async () => {
    const w = await reportWorld();
    await owedScene(w);
    const before = ((await w.db.select().from(w.s.auditLog)) as Any[]).length;

    expect(await w.download(w.reader)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(((await w.db.select().from(w.s.auditLog)) as Any[]).length).toBe(
      before,
    );

    await w.file(w.quincy, { filters: { search: "Ruiz" } });
    const entries = await w.downloads();
    expect(entries).toHaveLength(1);
    expect(((await w.db.select().from(w.s.auditLog)) as Any[]).length).toBe(
      before + 1,
    );
    expect(entries[0].actorMemberId).toBe(w.quincy.id);
    const words = `${entries[0].summary} ${entries[0].recordName}`;
    for (const detail of [
      "Ruiz",
      "Sam",
      "Cal",
      "Lopez",
      "Jordan",
      "Hardship",
      "@",
      "example",
    ]) {
      expect(words).not.toContain(detail);
    }

    await w.file(w.quincy);
    expect(await w.downloads()).toHaveLength(2);
  });

  it("Confirm the file needs both Manage dues and fees and Download CSVs, and a signed-out visitor is refused", async () => {
    const w = await reportWorld();
    await owedScene(w);
    const duesOnly = await w.officer("Dora", "Dues", "manage-dues-and-fees");
    const downloadsOnly = await w.officer("Dan", "Downer", "download-csvs");
    const ledger = await w.officer(
      "Lee",
      "Ledger",
      "manage-the-ledger",
      "download-csvs",
    );
    const reports = await w.officer(
      "Rex",
      "Reports",
      "view-reports",
      "download-csvs",
    );
    const plain = await w.member();

    for (const who of [duesOnly, downloadsOnly, ledger, reports, plain]) {
      expect(await w.download(who)).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.download(null)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.downloads()).toHaveLength(0);
  });

  it("Confirm the download answers not found while Dues is switched off, even for an admin, and records nothing", async () => {
    const w = await reportWorld();
    await owedScene(w);
    await w.switchOff();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });

    expect(await w.download(admin)).toEqual({ ok: false, error: "not-found" });
    expect(await w.downloads()).toHaveLength(0);
  });
});

// A membership change may leave someone having paid more toward a term's dues
// than they now owe. It saves; money officers are told.
describe("Paid more than owed after a membership change", () => {
  type Notice = {
    id: string;
    memberId: string;
    kind: string;
    category: string;
    icon: string;
    href: string | null;
    parts: { text: string; bold?: boolean }[];
  };
  const textOf = (n: Notice) => n.parts.map((p) => p.text).join("");

  const notices = async (w: Membership) =>
    ((await w.db.select().from(w.s.notifications)) as Notice[]).filter(
      (n) => n.kind === "paid-more-than-owed",
    );

  /** Jordan Lee, an Active who has paid $75.00 of $85.00. */
  async function paid75() {
    const w = await membership();
    const jordan = await w.member(w.actives.id, {
      firstName: "Jordan",
      lastName: "Lee",
    });
    const paymentId = ok(await w.pay(jordan.id, "75.00")).data.id as string;
    return { w, jordan, paymentId };
  }

  const SENTENCE =
    "Jordan Lee has paid $35.00 more toward Spring 2027 dues than they owe.";

  it("Confirm a status change that leaves a member having paid more than they owe saves, and their dues show as paid in full", async () => {
    const { w, jordan } = await paid75();
    await w.setStatus(jordan.id, w.pnms);

    const a = await w.account(jordan.id);
    expect(a.charges).toEqual([
      expect.objectContaining({ kind: "dues", amountCents: 4000 }),
    ]);
    // Nothing is owed, and there's no credit counted against anything else.
    expect(a.owedCents).toBe(0);
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    expect(await w.whoOwes()).toEqual([]);
    const tab = await w.reads.loadDuesAndFees(w.db, w.term.id);
    expect(
      tab.types.find((t: { id: string }) => t.id === w.pnms.id),
    ).toMatchObject({ members: 1, paidInFull: 1 });
  });

  it("Confirm the 'paid more than they owe' notification and its email go to each person with Manage dues and fees, linking to the member's account, and to nobody else", async () => {
    const { w, jordan } = await paid75();
    const second = await w.grantedOnly("manage-dues-and-fees");
    await w.setStatus(jordan.id, w.pnms);

    const sent = await notices(w);
    expect(sent.map((n) => n.memberId).sort()).toEqual(
      [w.actor.memberId, second.id].sort(),
    );
    for (const n of sent) {
      expect(textOf(n)).toBe(SENTENCE);
      expect(n.parts.filter((p) => p.bold).map((p) => p.text)).toEqual([
        "Jordan Lee",
      ]);
      expect(n).toMatchObject({
        category: "money",
        icon: "wallet",
        href: `/money/members/${jordan.id}`,
      });
    }
    // Email starts on for this kind.
    const emails = (
      (await w.db.select().from(w.s.outbox)) as {
        kind: string;
        payload: { notificationId?: string; subject?: string };
      }[]
    ).filter(
      (o) =>
        o.kind === "notification-email" &&
        sent.some((n) => n.id === o.payload.notificationId),
    );
    expect(emails.map((o) => o.payload.subject)).toEqual([
      "Jordan Lee paid more than they owe",
      "Jordan Lee paid more than they owe",
    ]);
  });

  it("Confirm graduating a member, importing their status and changing what their type builds on each tell money officers when it leaves them having paid more", async () => {
    const w = await membership();
    const associates = await w.accountType("Associates", w.actives.id);
    const one = await w.member(w.actives.id, {
      firstName: "Ana",
      lastName: "One",
    });
    const two = await w.member(w.actives.id, {
      firstName: "Ben",
      lastName: "Two",
    });
    const three = await w.member(associates.id, {
      firstName: "Cam",
      lastName: "Three",
    });
    ok(await w.setDues([]));
    for (const m of [one, two, three]) ok(await w.pay(m.id, "75.00"));

    await w.graduate([one.id], w.pnms, w.actives);
    const update = await load("@root/server/actions/member-update.ts");
    ok(
      await update.updateMembers(w.db, w.officer, {
        id: "7c1f4f0e-9d3b-4f57-8a4b-2b0f5d9c6e22",
        columns: ["HQ ID", "Status"],
        rows: [[two.id, "PNMs"]],
      }),
    );
    await w.buildsOn(associates, "Associates", w.pnms);

    const sent = await notices(w);
    expect(sent.map(textOf).sort()).toEqual(
      ["Ana One", "Ben Two", "Cam Three"].map(
        (name) =>
          `${name} has paid $35.00 more toward Spring 2027 dues than they owe.`,
      ),
    );
    expect(sent.map((n) => n.memberId)).toEqual(
      Array(3).fill(w.actor.memberId),
    );
  });

  it("Confirm money officers are told once for a member and term, even when the change is undone and made again", async () => {
    const { w, jordan } = await paid75();
    await w.setStatus(jordan.id, w.pnms);
    await w.setStatus(jordan.id, w.pnms);
    await w.setStatus(jordan.id, w.actives);
    await w.setStatus(jordan.id, w.pnms);
    // Lower still: the same member and term.
    await w.setStatus(jordan.id, w.alumni);
    expect((await notices(w)).map(textOf)).toEqual([SENTENCE]);
  });

  it("Confirm each term a member has paid more toward than they owe gets its own notification", async () => {
    const w = await membership();
    const associates = await w.accountType("Associates", w.actives.id);
    const jordan = await w.member(associates.id, {
      firstName: "Jordan",
      lastName: "Lee",
    });
    const [next] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-10",
      })
      .returning();
    await w.db.insert(w.s.memberAccountTypes).values({
      memberId: jordan.id,
      termId: next.id,
      accountTypeId: associates.id,
    });
    ok(
      await w.actions.setDues(w.db, w.actor, {
        termId: next.id,
        dueOn: "2027-09-20",
        amounts: [
          { accountTypeId: w.actives.id, amount: "85.00" },
          { accountTypeId: w.pnms.id, amount: "40.00" },
        ],
      }),
    );
    ok(await w.setDues([]));
    for (const termId of [w.term.id, next.id]) {
      ok(
        await w.pay(jordan.id, "75.00", "2027-02-10", {
          kind: "dues",
          termId,
        }),
      );
    }

    await w.buildsOn(associates, "Associates", w.pnms);
    expect((await notices(w)).map(textOf).sort()).toEqual([
      "Jordan Lee has paid $35.00 more toward Fall 2027 dues than they owe.",
      SENTENCE,
    ]);
  });

  it("Confirm a membership change that leaves a member having paid no more than they owe tells nobody, and one that leaves them having paid more tells money officers", async () => {
    const w = await membership();
    const exact = await w.member(w.actives.id);
    const unpaid = await w.member(w.actives.id);
    const over = await w.member(w.actives.id, {
      firstName: "Jordan",
      lastName: "Lee",
    });
    ok(await w.pay(exact.id, "40.00"));
    ok(await w.pay(over.id, "75.00"));
    await w.setStatus(exact.id, w.pnms);
    await w.setStatus(unpaid.id, w.alumni);
    expect(await notices(w)).toEqual([]);

    await w.setStatus(over.id, w.pnms);
    expect((await notices(w)).map(textOf)).toEqual([SENTENCE]);
  });

  it("Confirm moving a member who has paid toward dues to a type that pays none saves and tells money officers what they've paid", async () => {
    const { w, jordan } = await paid75();
    await w.setStatus(jordan.id, w.alumni);

    expect(await owedBy(w, jordan.id)).toBe(0);
    expect(await w.whoOwes()).toEqual([]);
    expect((await notices(w)).map(textOf)).toEqual([
      "Jordan Lee has paid $75.00 more toward Spring 2027 dues than they owe.",
    ]);
  });

  it("Confirm paying more than is owed toward dues never pays off a fee, so the member still owes the whole fee", async () => {
    const { w, jordan } = await paid75();
    ok(await w.fee([jordan.id], "25.00", "Retreat"));
    for (const type of [w.pnms, w.alumni]) {
      await w.setStatus(jordan.id, type);
      expect(await owedBy(w, jordan.id)).toBe(2500);
      expect(await w.whoOwes()).toEqual([
        { memberId: jordan.id, owedCents: 2500 },
      ]);
      const { loadAccess } = await load("@root/server/permissions/check.ts");
      const rows = await w.reads.whoOwesReport(
        w.db,
        await loadAccess(w.db, w.actor.memberId),
        w.term.id,
      );
      expect(rows).toEqual([
        expect.objectContaining({
          owedCents: 2500,
          duesCents: 0,
          feesCents: 2500,
        }),
      ]);
    }
  });

  it("Confirm the Treasurer can still save other money changes for an overpaid member, but not one that makes the overpayment bigger", async () => {
    const { w, jordan } = await paid75();
    const feeId = ok(await w.fee([jordan.id], "25.00", "Retreat")).data
      .id as string;
    await w.setStatus(jordan.id, w.pnms);

    ok(
      await w.actions.editFee(w.db, w.actor, {
        feeId,
        memberId: jordan.id,
        name: "Retreat",
        amount: "20.00",
      }),
    );
    ok(
      await w.setDues(
        [
          [w.actives.id, "85.00"],
          [w.pnms.id, "40.00"],
        ],
        "2027-03-26",
      ),
    );
    expect(await owedBy(w, jordan.id)).toBe(2000);

    expect(await w.setDues([[w.pnms.id, "30.00"]])).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect((await w.account(jordan.id)).charges).toContainEqual(
      expect.objectContaining({ kind: "dues", amountCents: 4000 }),
    );
  });

  it("Confirm the Treasurer can change the payment of an overpaid member to match what they owe", async () => {
    const { w, jordan, paymentId } = await paid75();
    await w.setStatus(jordan.id, w.pnms);

    ok(
      await w.actions.editPayment(w.db, w.actor, {
        paymentId,
        amount: "40.00",
        paidOn: "2027-02-10",
      }),
    );
    expect(await owedBy(w, jordan.id)).toBe(0);
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });
});

// Each action that records or changes money says what it did to the member's
// dues task, `duesTask`: "done" when it ticked it off, "open" when it opened it
// again, and null when nothing changed for it, so the screen can say so.
describe("Saying what the money did to the dues task", () => {
  /** An Active who owes $85.00 and a fee, with their dues task open. */
  async function owing() {
    const made = await duesAndFee();
    expect(await duesTask(made.w, made.jordan.id)).toEqual(OPEN);
    const who = { memberId: made.jordan.id, termId: made.w.term.id };
    const change = (amount: string) =>
      made.w.actions.changeDues(made.w.db, made.w.actor, {
        ...who,
        amount,
        note: "Request form",
      });
    const edit = (paymentId: string, amount: string) =>
      made.w.actions.editPayment(made.w.db, made.w.actor, {
        paymentId,
        amount,
        paidOn: "2027-02-10",
      });
    const remove = (paymentId: string) =>
      made.w.actions.removePayment(made.w.db, made.w.actor, { paymentId });
    return { ...made, who, change, edit, remove };
  }
  const said = <T extends { ok: boolean }>(r: T) =>
    (ok(r) as unknown as { data: { duesTask: unknown } }).data.duesTask;
  const paymentIdOf = <T extends { ok: boolean }>(r: T) =>
    (ok(r) as unknown as { data: { id: string } }).data.id;

  it("Confirm recording a payment says the dues task is done only when it pays the term's dues in full", async () => {
    const { w, jordan, feeId } = await owing();
    expect(said(await w.pay(jordan.id, "30.00"))).toBeNull();
    expect(said(await w.payFee(jordan.id, feeId, "40.00"))).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    expect(said(await w.pay(jordan.id, "55.00"))).toBe("done");
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });

  it("Confirm a payment toward a fee or a late fee after the dues are paid says nothing about the dues task", async () => {
    const { w, jordan, feeId } = await owing();
    ok(
      await w.actions.setLateFees(w.db, w.actor, {
        enabled: true,
        amount: "10.00",
        graceDays: 7,
      }),
    );
    // The day after the grace period ends, when the late fee is added.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-03-27T20:00:00Z"),
    );
    await w.reads.addLateFees(w.db);
    const lateFee = await w.pay(jordan.id, "10.00", "2027-03-27", {
      kind: "late-fee",
      termId: w.term.id,
    });
    expect(said(lateFee)).toBeNull();
    expect(said(await w.pay(jordan.id, "85.00", "2027-03-27"))).toBe("done");
    expect(
      said(await w.payFee(jordan.id, feeId, "40.00", "2027-03-27")),
    ).toBeNull();
  });

  it("Confirm a repeated submit of the payment that finished the dues says nothing changed the second time", async () => {
    const { w, jordan } = await owing();
    const id = crypto.randomUUID();
    const pay = () =>
      w.pay(jordan.id, "85.00", "2027-02-10", w.duesCharge, { id });
    expect(said(await pay())).toBe("done");
    expect(said(await pay())).toBeNull();
  });

  it("Confirm removing a payment says the dues task opened again only when it was done", async () => {
    const { w, jordan, remove } = await owing();
    const first = paymentIdOf(await w.pay(jordan.id, "30.00"));
    expect(said(await remove(first))).toBeNull();
    const full = paymentIdOf(await w.pay(jordan.id, "85.00"));
    expect(said(await remove(full))).toBe("open");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm editing a payment says whether it ticked off the dues task, opened it again or left it as it was", async () => {
    const { w, jordan, edit } = await owing();
    const id = paymentIdOf(await w.pay(jordan.id, "30.00"));
    expect(said(await edit(id, "40.00"))).toBeNull();
    expect(said(await edit(id, "85.00"))).toBe("done");
    expect(said(await edit(id, "85.00"))).toBeNull();
    expect(said(await edit(id, "80.00"))).toBe("open");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm changing a member's dues to what they've paid says the dues task is done, and raising them or putting them back says it opened again", async () => {
    const { w, jordan, who, change } = await owing();
    const putBack = () => w.actions.putBackDues(w.db, w.actor, who);
    ok(await w.pay(jordan.id, "30.00"));
    expect(said(await change("45.00"))).toBeNull();
    expect(said(await change("30.00"))).toBe("done");
    expect(said(await change("40.00"))).toBe("open");
    expect(said(await change("30.00"))).toBe("done");
    expect(said(await putBack())).toBe("open");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    expect(said(await change("45.00"))).toBeNull();
    expect(said(await putBack())).toBeNull();
  });

  it("Confirm changing dues to 0.00 with nothing paid says the dues task is done", async () => {
    const { change } = await owing();
    expect(said(await change("0.00"))).toBe("done");
  });

  it("Confirm removing or changing the payment of a closed dues task says nothing changed", async () => {
    const { w, jordan, edit, remove } = await owing();
    const id = paymentIdOf(await w.pay(jordan.id, "85.00"));
    // The next term, where the same member is still the Treasurer: last
    // term's role lapses when it ends.
    const [next] = await w.db
      .insert(w.s.terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-05-15",
        endsOn: "2027-12-15",
      })
      .returning();
    const [held] = (await w.db.select().from(w.s.grants)).filter(
      (g: { memberId: string }) => g.memberId === w.actor.memberId,
    );
    await w.db.insert(w.s.grants).values({
      roleId: held.roleId,
      termId: next.id,
      memberId: w.actor.memberId,
    });
    // After the term's last day, May 14, which is later than the due date.
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-05-20T20:00:00Z"),
    );
    expect(said(await edit(id, "80.00"))).toBeNull();
    expect(said(await remove(id))).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
  });

  it("Confirm removing one of the payments that together paid the dues says the dues task opened again, whichever one it is", async () => {
    const { w, jordan, remove } = await owing();
    const first = paymentIdOf(await w.pay(jordan.id, "40.00"));
    expect(said(await w.pay(jordan.id, "45.00"))).toBe("done");
    expect(said(await remove(first))).toBe("open");
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });

  it("Confirm nothing is said about the dues task while tasks are off, and the task still follows what's paid", async () => {
    const { w, jordan, who, change, edit, remove } = await owing();
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "tasks", state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();

    const paid = await w.pay(jordan.id, "85.00");
    expect(said(paid)).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    const id = paymentIdOf(paid);
    expect(said(await edit(id, "30.00"))).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    expect(said(await change("30.00"))).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(DONE);
    expect(said(await w.actions.putBackDues(w.db, w.actor, who))).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
    ok(await edit(id, "85.00"));
    expect(said(await remove(id))).toBeNull();
    expect(await duesTask(w, jordan.id)).toEqual(OPEN);
  });
});

describe("The dues task on the officers' task list", () => {
  type Row = {
    title: string;
    auto: boolean;
    done: number;
    total: number;
  };

  async function officers() {
    const w = await world();
    for (const name of ["tasks", "requirements"]) {
      await w.db
        .insert(w.s.featureSwitches)
        .values({ name, state: "everyone" });
    }
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const actions = await load("@root/server/actions/tasks.ts");
    const paid = await w.member(w.actives.id);
    await w.member(w.actives.id);
    // Didn't save the dues, and set none of them.
    const officer = await w.grantedOnly("create-tasks");
    ok(await w.setDues([[w.actives.id, "85.00"]]));
    ok(await w.pay(paid.id, "85.00"));
    const list = async (memberId: string) =>
      (
        ok(
          await actions.viewManagedTasks(
            w.db,
            { memberId },
            { termId: w.term.id },
          ),
        ) as unknown as { data: Row[] }
      ).data;
    return { w, actions, officer, list };
  }

  /** A task done by a form, set by an officer who isn't the one reading. */
  async function formTaskByAnother(
    { w, actions }: Awaited<ReturnType<typeof officers>>,
    approverId: string,
  ) {
    await w.db
      .insert(w.s.featureSwitches)
      .values({ name: "form-builder", state: "everyone" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const maker = await w.grantedOnly("create-tasks");
    ok(
      await actions.createTask(
        w.db,
        { memberId: maker.id },
        {
          title: "Risk waiver",
          termId: w.term.id,
          dueOn: "2027-04-02",
          how: "form",
          approverMemberId: approverId,
          audience: { accountTypeIds: [w.actives.id] },
        },
      ),
    );
  }

  it("Confirm everyone with Create tasks sees the term's dues task with its count, whoever saved the dues, marked as ticking itself off", async () => {
    const { w, actions, officer, list } = await officers();
    ok(
      await actions.createTask(
        w.db,
        { memberId: officer.id },
        {
          title: "Sign the risk waiver",
          termId: w.term.id,
          dueOn: "2027-04-02",
          audience: { accountTypeIds: [w.actives.id] },
        },
      ),
    );
    expect(await list(officer.id)).toEqual([
      expect.objectContaining({
        title: "Pay Spring 2027 dues",
        auto: true,
        done: 1,
        total: 2,
      }),
      expect.objectContaining({
        title: "Sign the risk waiver",
        auto: false,
      }),
    ]);
    const other = await w.grantedOnly("create-tasks");
    expect((await list(other.id)).map((t) => t.title)).toEqual([
      "Pay Spring 2027 dues",
    ]);
  });

  it("Confirm the dues task isn't listed while the dues feature is off", async () => {
    const { w, officer, list } = await officers();
    expect(await list(officer.id)).toHaveLength(1);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where((await load("drizzle-orm")).eq(w.s.featureSwitches.name, "dues"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect(await list(officer.id)).toEqual([]);
  });

  it("Confirm someone with only 'Approve form answers' gets the term's form tasks and not the dues task", async () => {
    const scene = await officers();
    const approver = await scene.w.grantedOnly("approve-form-answers");
    await formTaskByAnother(scene, approver.id);
    expect((await scene.list(approver.id)).map((t) => t.title)).toEqual([
      "Risk waiver",
    ]);
  });

  it("Confirm someone with both 'Create tasks' and 'Approve form answers' gets the dues task, others' form tasks and their own tasks, each once", async () => {
    const scene = await officers();
    const { w, actions, list } = scene;
    const both = await w.grantedOnly("create-tasks", "approve-form-answers");
    await formTaskByAnother(scene, both.id);
    ok(
      await actions.createTask(
        w.db,
        { memberId: both.id },
        {
          title: "Sign up for dinner",
          termId: w.term.id,
          dueOn: "2027-04-02",
          audience: { accountTypeIds: [w.actives.id] },
        },
      ),
    );
    expect((await list(both.id)).map((t) => t.title).sort()).toEqual([
      "Pay Spring 2027 dues",
      "Risk waiver",
      "Sign up for dinner",
    ]);
  });
});

/** Deletes a member's account through the action, as someone who may. */
async function erase(w: World, memberId: string) {
  process.env.BETTER_AUTH_SECRET ??= "test-secret-0123456789-abcdefghijklmnop";
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
  const eraser = await w.grantedOnly("delete-an-account", "change-permissions");
  await w.db
    .insert(w.s.featureSwitches)
    .values({ name: "remove-members", state: "everyone" })
    .onConflictDoNothing();
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const members = await load("@root/server/actions/members.ts");
  const r = await members.deleteAccount(
    w.db,
    { memberId: eraser.id },
    { memberId },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

// Once an account is deleted nobody can tell that person about a new charge, so
// none is made. What they already owe can still be paid, lowered or removed.
describe("Charges after an account is deleted", () => {
  const NEW_CHARGE =
    "Jordan Lee's account was deleted, so nothing new can be charged to them.";
  const cantGoUp = (most: string) =>
    `Jordan Lee's account was deleted, so this can't go up. Enter ${most} or less.`;
  const refused = (field: string, message: string) => ({
    ok: false,
    error: "invalid-input",
    fieldErrors: { [field]: [message] },
  });

  const jordanOf = (w: World, typeId: string) =>
    w.member(typeId, { firstName: "Jordan", lastName: "Lee" });
  const owes = async (w: World, memberId: string) =>
    (await w.account(memberId)).owedCents as number;

  /** Jordan and Sam, both Actives who owe $85.00 of dues. */
  async function pair() {
    const w = await world();
    const jordan = await jordanOf(w, w.actives.id);
    const sam = await w.member(w.actives.id);
    ok(await w.setDues([[w.actives.id, "85.00"]]));
    const who = { memberId: jordan.id, termId: w.term.id };
    const change = (amount: string) =>
      w.actions.changeDues(w.db, w.actor, {
        ...who,
        amount,
        note: "Request form",
      });
    return { w, jordan, sam, who, change };
  }

  /** The pair, both also given a $40.00 fee, before Jordan is deleted. */
  async function withFee() {
    const p = await pair();
    const feeId = ok(await p.w.fee([p.jordan.id, p.sam.id], "40.00")).data
      .id as string;
    await erase(p.w, p.jordan.id);
    const edit = (amount: string, memberId?: string) =>
      p.w.actions.editFee(p.w.db, p.w.actor, {
        feeId,
        memberId,
        name: "Spring formal",
        amount,
      });
    const feeOf = async (memberId: string) =>
      (await p.w.account(memberId)).charges.find(
        (c: { kind: string }) => c.kind === "fee",
      )?.amountCents as number | undefined;
    return { ...p, feeId, edit, feeOf };
  }

  it("Confirm a fee can't be added for a member whose account was deleted", async () => {
    const { w, jordan } = await pair();
    await erase(w, jordan.id);

    expect(await w.fee([jordan.id], "15.00")).toMatchObject(
      refused("", NEW_CHARGE),
    );
    expect(await w.db.select().from(w.s.fees)).toHaveLength(0);
    expect(await owes(w, jordan.id)).toBe(8500);
  });

  it("Confirm a fee for several members, one of them deleted, is refused and nobody gets it", async () => {
    const { w, jordan, sam } = await pair();
    await erase(w, jordan.id);

    expect(await w.fee([sam.id, jordan.id], "15.00")).toMatchObject(
      refused("", NEW_CHARGE),
    );
    expect(await w.db.select().from(w.s.fees)).toHaveLength(0);
    expect(await owes(w, sam.id)).toBe(8500);
    expect(await owes(w, jordan.id)).toBe(8500);
  });

  it("Confirm a deleted member's fee can be lowered and not raised", async () => {
    const { jordan, sam, edit, feeOf } = await withFee();

    expect(await edit("45.00", jordan.id)).toMatchObject(
      refused("amount", cantGoUp("$40.00")),
    );
    expect(await feeOf(jordan.id)).toBe(4000);
    ok(await edit("40.00", jordan.id));
    ok(await edit("25.00", jordan.id));
    expect(await feeOf(jordan.id)).toBe(2500);
    expect(await feeOf(sam.id)).toBe(4000);
  });

  it("Confirm raising a fee for everyone raises it for the others and leaves a deleted member's as it was, and lowering it lowers theirs too", async () => {
    const { jordan, sam, edit, feeOf } = await withFee();

    ok(await edit("50.00"));
    expect(await feeOf(sam.id)).toBe(5000);
    expect(await feeOf(jordan.id)).toBe(4000);

    ok(await edit("30.00"));
    expect(await feeOf(sam.id)).toBe(3000);
    expect(await feeOf(jordan.id)).toBe(3000);
  });

  it("Confirm a deleted member's dues can be changed down, to nothing even, and never up", async () => {
    const { w, jordan, change } = await pair();
    await erase(w, jordan.id);

    expect(await change("90.00")).toMatchObject(
      refused("amount", cantGoUp("$85.00")),
    );
    ok(await change("45.00"));
    expect(await owes(w, jordan.id)).toBe(4500);
    expect(await change("60.00")).toMatchObject(
      refused("amount", cantGoUp("$45.00")),
    );
    expect(await owes(w, jordan.id)).toBe(4500);
    ok(await change("0.00"));
    expect(await owes(w, jordan.id)).toBe(0);
  });

  it("Confirm a deleted member's changed dues can't be put back to the full amount", async () => {
    const { w, jordan, who, change } = await pair();
    ok(await change("45.00"));
    await erase(w, jordan.id);

    expect(await w.actions.putBackDues(w.db, w.actor, who)).toMatchObject(
      refused("", NEW_CHARGE),
    );
    expect(await owes(w, jordan.id)).toBe(4500);
    expect((await w.account(jordan.id)).changes).toHaveLength(1);
  });

  it("Confirm dues set for the first time after a deletion never charge that member, whether the term or only their type had none", async () => {
    const w = await world();
    const jordan = await jordanOf(w, w.actives.id);
    const sam = await w.member(w.actives.id);
    const gone = await w.member(w.alumni.id);
    const alum = await w.member(w.alumni.id);
    await erase(w, jordan.id);

    ok(await w.setDues([[w.actives.id, "85.00"]]));
    expect(await owes(w, jordan.id)).toBe(0);
    expect((await w.account(jordan.id)).charges).toEqual([]);
    expect(await owes(w, sam.id)).toBe(8500);

    // The term has dues by now, and this member's type gets its first amount.
    await erase(w, gone.id);
    ok(await w.setDues([[w.alumni.id, "50.00"]]));
    expect(await owes(w, gone.id)).toBe(0);
    expect((await w.account(gone.id)).charges).toEqual([]);
    expect(await owes(w, alum.id)).toBe(5000);
  });

  it("Confirm a deleted member's dues follow a drop in their type's dues, and come back up only to what they owed when deleted", async () => {
    const { w, jordan, sam } = await pair();
    await erase(w, jordan.id);

    ok(await w.setDues([[w.actives.id, "95.00"]]));
    expect(await owes(w, jordan.id)).toBe(8500);
    expect(await owes(w, sam.id)).toBe(9500);

    ok(await w.setDues([[w.actives.id, "70.00"]]));
    expect(await owes(w, jordan.id)).toBe(7000);
    expect(await owes(w, sam.id)).toBe(7000);

    ok(await w.setDues([[w.actives.id, "95.00"]]));
    expect(await owes(w, jordan.id)).toBe(8500);
    expect(await owes(w, sam.id)).toBe(9500);
  });

  it("Confirm dues an officer changed before a deletion stay as changed when the type's dues are raised", async () => {
    const { w, jordan, sam, change } = await pair();
    ok(await change("45.00"));
    await erase(w, jordan.id);

    ok(await w.setDues([[w.actives.id, "95.00"]]));
    expect(await owes(w, jordan.id)).toBe(4500);
    expect(await owes(w, sam.id)).toBe(9500);
  });

  it("Confirm changing what a type builds on to a dearer one leaves a deleted member's dues as they were", async () => {
    const w = await membership();
    const associates = await w.accountType("Associates", w.actives.id);
    const jordan = await jordanOf(w, associates.id);
    const sam = await w.member(associates.id);
    ok(await w.setDues([[w.pnms.id, "120.00"]]));
    expect(await owes(w, jordan.id)).toBe(8500);
    await erase(w, jordan.id);

    await w.buildsOn(associates, "Associates", w.pnms);
    expect(await owes(w, jordan.id)).toBe(8500);
    expect(await owes(w, sam.id)).toBe(12000);
  });

  it("Confirm what a deleted member already owes can still be paid, the payment edited or removed, and a fee removed", async () => {
    const { w, jordan, feeId, feeOf } = await withFee();

    const paymentId = ok(await w.pay(jordan.id, "30.00")).data.id as string;
    ok(
      await w.actions.editPayment(w.db, w.actor, {
        paymentId,
        amount: "50.00",
        paidOn: "2027-02-09",
      }),
    );
    expect(await owes(w, jordan.id)).toBe(7500);
    ok(await w.actions.removePayment(w.db, w.actor, { paymentId }));
    expect(await owes(w, jordan.id)).toBe(12500);
    ok(
      await w.actions.removeFee(w.db, w.actor, {
        feeId,
        memberId: jordan.id,
      }),
    );
    expect(await feeOf(jordan.id)).toBeUndefined();
    expect(await owes(w, jordan.id)).toBe(8500);
  });

  it("Confirm a deleted member's status can't be changed", async () => {
    const w = await membership();
    const jordan = await jordanOf(w, w.pnms.id);
    await erase(w, jordan.id);
    const statuses = await load("@root/server/actions/officer-table.ts");

    expect(
      await statuses.setMemberStatus(w.db, w.officer, {
        memberId: jordan.id,
        accountTypeId: w.actives.id,
      }),
    ).toMatchObject({ ok: false, error: "not-found" });
    expect(await owes(w, jordan.id)).toBe(4000);
  });

  it("Confirm a member who is removed but not deleted can still be given a fee, and have it raised", async () => {
    const { w, jordan } = await pair();
    await w.db.$client.query(
      "update members set removed_at = now() where id = $1",
      [jordan.id],
    );

    const feeId = ok(await w.fee([jordan.id], "15.00")).data.id as string;
    ok(
      await w.actions.editFee(w.db, w.actor, {
        feeId,
        memberId: jordan.id,
        name: "Spring formal",
        amount: "20.00",
      }),
    );
    expect(await owes(w, jordan.id)).toBe(10500);
  });
});
