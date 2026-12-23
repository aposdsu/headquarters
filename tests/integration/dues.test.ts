import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  addFee,
  changeDues,
  editFee,
  editPayment,
  recordPayment,
  removeFee,
  removePayment,
  setDues,
} from "@/server/actions/dues.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  auditLog,
  fees,
  grants,
  memberAccountTypes,
  memberDues,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { getAccount, loadDuesAndFees, loadOwesTable } from "@/server/dues.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let termId: string;
let typeId: string;
let jordan: string;

beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term.id;
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  typeId = type.id;
  const [treasurer, member] = await t.db
    .insert(members)
    .values([
      { firstName: "Maya", lastName: "Chen" },
      { firstName: "Jordan", lastName: "Lee" },
    ])
    .returning();
  jordan = member.id;
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: jordan, termId, accountTypeId: typeId });
  const [role] = await t.db.insert(roles).values({ name: "Money" }).returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "manage-dues-and-fees" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId, memberId: treasurer.id });
  actor = { memberId: treasurer.id };
  const r = await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-19",
    amounts: [{ accountTypeId: typeId, amount: "85.00" }],
  });
  expect(r.ok).toBe(true);
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

type Charge =
  | { kind: "dues"; termId: string }
  | { kind: "fee"; feeId: string }
  | { kind: "late-fee"; termId: string };

const pay = (amount: string, id?: string, charge?: Charge) =>
  recordPayment(t.db, actor, {
    id,
    memberId: jordan,
    charge: charge ?? { kind: "dues", termId },
    amount,
    paidOn: "2027-02-10",
  });

it("records a payment once for a double submit, with one audit entry naming the member", async () => {
  const id = crypto.randomUUID();
  expect((await pay("30.00", id)).ok).toBe(true);
  expect((await pay("30.00", id)).ok).toBe(true);
  expect((await getAccount(t.db, jordan)).payments).toHaveLength(1);
  const entries = await t.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "dues.record-payment"));
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    summary: "Recorded a payment",
    recordName: "Jordan Lee",
  });
});

it("refuses a payment dated after today in the chapter's time zone", async () => {
  const r = await recordPayment(t.db, actor, {
    memberId: jordan,
    charge: { kind: "dues", termId },
    amount: "10.00",
    paidOn: "2027-02-11",
  });
  expect(r).toMatchObject({
    ok: false,
    fieldErrors: { paidOn: ["Enter today or an earlier date."] },
  });
});

it("counts a payment toward its own charge only, even with a fee due sooner", async () => {
  const fee = await addFee(t.db, actor, {
    name: "Retreat",
    amount: "20.00",
    dueOn: "2027-02-20",
    memberIds: [jordan],
  });
  if (!fee.ok) throw new Error("fee");
  await pay("30.00");
  const { charges, payments } = await getAccount(t.db, jordan);
  expect(charges.map((c) => [c.name, c.paidCents])).toEqual([
    ["Retreat", 0],
    ["Spring 2027 dues", 3000],
  ]);
  expect(payments[0]!.charge).toEqual({
    kind: "dues",
    id: termId,
    name: "Spring 2027 dues",
  });
  const [row] = await loadOwesTable(t.db, termId).then((rows) =>
    rows.filter((r) => r.memberId === jordan),
  );
  expect(row).toMatchObject({
    owedCents: 7500,
    duesCents: 5500,
    feesCents: 2000,
    nextDue: "2027-02-20",
    status: "Active",
  });
  expect(row!.charges.map((c) => [c.kind, c.id])).toEqual([
    ["fee", fee.data.id],
    ["dues", termId],
  ]);
});

it("refuses a payment over what's left on its charge, though more is owed on others, and a charge the member doesn't owe", async () => {
  const fee = await addFee(t.db, actor, {
    name: "Retreat",
    amount: "20.00",
    memberIds: [jordan],
  });
  if (!fee.ok) throw new Error("fee");
  expect(
    await pay("20.01", undefined, { kind: "fee", feeId: fee.data.id }),
  ).toMatchObject({
    fieldErrors: {
      amount: ["Retreat has $20.00 left. Enter $20.00 or less."],
    },
  });
  expect(
    await pay("5.00", undefined, { kind: "late-fee", termId }),
  ).toMatchObject({ ok: false, error: "not-found" });
  expect(
    await recordPayment(t.db, actor, {
      memberId: jordan,
      amount: "5.00",
      paidOn: "2027-02-10",
    }),
  ).toMatchObject({
    fieldErrors: { charge: ["Choose what this payment is for."] },
  });
  expect((await getAccount(t.db, jordan)).payments).toEqual([]);
});

it("pays a charge in parts", async () => {
  await pay("60.00");
  await pay("25.00");
  const { charges, owedCents } = await getAccount(t.db, jordan);
  expect(charges[0]).toMatchObject({ amountCents: 8500, paidCents: 8500 });
  expect(owedCents).toBe(0);
  expect(await pay("0.01")).toMatchObject({
    fieldErrors: {
      amount: ["Spring 2027 dues has $0.00 left. Enter $0.00 or less."],
    },
  });
  const [row] = await loadOwesTable(t.db, termId).then((rows) =>
    rows.filter((r) => r.memberId === jordan),
  );
  expect(row).toMatchObject({ owedCents: 0, duesCents: 0, charges: [] });
});

it("lets an edited payment use what it already covered, and no more", async () => {
  await pay("80.00");
  const [payment] = (await getAccount(t.db, jordan)).payments;
  expect(
    await editPayment(t.db, actor, {
      paymentId: payment.id,
      amount: "85.01",
      paidOn: "2027-02-09",
    }),
  ).toMatchObject({
    fieldErrors: {
      amount: [
        "Spring 2027 dues has $85.00 left, counting this payment. Enter $85.00 or less.",
      ],
    },
  });
  const done = await editPayment(t.db, actor, {
    paymentId: payment.id,
    amount: "85.00",
    paidOn: "2027-02-09",
    note: "Venmo",
  });
  expect(done.ok).toBe(true);
  expect((await getAccount(t.db, jordan)).payments[0]).toMatchObject({
    amountCents: 8500,
    paidOn: "2027-02-09",
    note: "Venmo",
  });
});

it("never leaves credit: lowering dues or a fee below what's paid, or removing a paid fee, is refused", async () => {
  const fee = await addFee(t.db, actor, {
    name: "Formal",
    amount: "40.00",
    memberIds: [jordan],
  });
  if (!fee.ok) throw new Error("fee");
  await pay("85.00");
  await pay("40.00", undefined, { kind: "fee", feeId: fee.data.id });
  const credit = (paid: string) => ({
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      "": [`Jordan Lee has paid ${paid} toward these. Remove a payment first.`],
    },
  });
  expect(
    await setDues(t.db, actor, {
      termId,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: typeId, amount: "80.00" }],
    }),
  ).toEqual(credit("$85.00"));
  expect(
    await setDues(t.db, actor, {
      termId,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: typeId, amount: "" }],
    }),
  ).toEqual(credit("$85.00"));
  expect(
    await editFee(t.db, actor, {
      feeId: fee.data.id,
      memberId: jordan,
      name: "Formal",
      amount: "39.99",
    }),
  ).toEqual(credit("$40.00"));
  expect(
    await editFee(t.db, actor, {
      feeId: fee.data.id,
      name: "Formal",
      amount: "39.99",
    }),
  ).toEqual(credit("$40.00"));
  expect(
    await removeFee(t.db, actor, { feeId: fee.data.id, memberId: jordan }),
  ).toEqual(credit("$40.00"));
  expect(await removeFee(t.db, actor, { feeId: fee.data.id })).toEqual(
    credit("$40.00"),
  );
  expect((await getAccount(t.db, jordan)).owedCents).toBe(0);
});

it("removes a payment and a fee, and a fee nobody owes is gone from the term", async () => {
  await pay("10.00");
  const [payment] = (await getAccount(t.db, jordan)).payments;
  expect((await removePayment(t.db, actor, { paymentId: payment.id })).ok).toBe(
    true,
  );
  const fee = await addFee(t.db, actor, {
    name: "Formal",
    amount: "40.00",
    memberIds: [jordan],
  });
  if (!fee.ok) throw new Error("fee");
  expect(
    (
      await editFee(t.db, actor, {
        feeId: fee.data.id,
        name: "Spring formal",
        amount: "45.00",
      })
    ).ok,
  ).toBe(true);
  expect((await getAccount(t.db, jordan)).owedCents).toBe(13000);
  expect((await removeFee(t.db, actor, { feeId: fee.data.id })).ok).toBe(true);
  expect(await t.db.select().from(fees)).toEqual([]);
  expect((await getAccount(t.db, jordan)).owedCents).toBe(8500);
});

it("leaves the dues of account types it isn't given alone, and an empty amount takes a type's dues away", async () => {
  const [pnm] = await t.db
    .insert(accountTypes)
    .values({ name: "PNM", pluralName: "PNMs" })
    .returning();
  await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-20",
    amounts: [{ accountTypeId: pnm.id, amount: "120" }],
  });
  expect((await getAccount(t.db, jordan)).charges[0]).toMatchObject({
    amountCents: 8500,
    dueOn: "2027-03-20",
  });
  await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-20",
    amounts: [{ accountTypeId: typeId, amount: "" }],
  });
  expect((await getAccount(t.db, jordan)).owedCents).toBe(0);
});

it("never charges changed dues above what the member's account type pays, after they move to a cheaper type", async () => {
  const [pnm] = await t.db
    .insert(accountTypes)
    .values({ name: "PNM", pluralName: "PNMs" })
    .returning();
  await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-19",
    amounts: [{ accountTypeId: pnm.id, amount: "120.00" }],
  });
  await t.db
    .update(memberAccountTypes)
    .set({ accountTypeId: pnm.id })
    .where(eq(memberAccountTypes.memberId, jordan));
  const changed = await changeDues(t.db, actor, {
    memberId: jordan,
    termId,
    amount: "100.00",
    note: "Hardship request form",
  });
  expect(changed.ok).toBe(true);
  expect((await getAccount(t.db, jordan)).owedCents).toBe(10000);

  // Now an Active, who pay $85.00: they owe that, and nothing reads as changed.
  await t.db
    .update(memberAccountTypes)
    .set({ accountTypeId: typeId })
    .where(eq(memberAccountTypes.memberId, jordan));
  const account = await getAccount(t.db, jordan);
  expect(account.owedCents).toBe(8500);
  expect(account.changes).toEqual([]);
});

it("treats changing dues to the account type's own amount as putting them back, so no hidden change is kept", async () => {
  const change = (amount: string) =>
    changeDues(t.db, actor, {
      memberId: jordan,
      termId,
      amount,
      note: "Hardship request form",
    });
  expect((await change("45.00")).ok).toBe(true);
  expect((await getAccount(t.db, jordan)).changes).toHaveLength(1);
  expect((await change("85.00")).ok).toBe(true);
  expect(await t.db.select().from(memberDues)).toEqual([]);
  expect((await getAccount(t.db, jordan)).changes).toEqual([]);

  // Raising the type's dues later reaches this member like everyone else.
  await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-19",
    amounts: [{ accountTypeId: typeId, amount: "90.00" }],
  });
  expect((await getAccount(t.db, jordan)).owedCents).toBe(9000);
});

it("says who was charged in the term: dues, a fee or a late fee, $0.00 dues included, and not someone with no dues", async () => {
  const [free, alumni] = await t.db
    .insert(accountTypes)
    .values([
      { name: "Free", pluralName: "Free" },
      { name: "Alum", pluralName: "Alumni" },
    ])
    .returning();
  const people = await t.db
    .insert(members)
    .values(
      ["Zero", "Fee", "Never", "Moved"].map((lastName) => ({
        firstName: "Sam",
        lastName,
      })),
    )
    .returning();
  const [zero, withFee, never, moved] = people.map((p) => p.id);
  await t.db.insert(memberAccountTypes).values([
    { memberId: zero, termId, accountTypeId: free.id },
    { memberId: withFee, termId, accountTypeId: alumni.id },
    { memberId: never, termId, accountTypeId: alumni.id },
    { memberId: moved, termId, accountTypeId: typeId },
  ]);
  const saved = await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-19",
    amounts: [
      { accountTypeId: typeId, amount: "85.00" },
      { accountTypeId: free.id, amount: "0.00" },
    ],
  });
  expect(saved.ok).toBe(true);
  await addFee(t.db, actor, {
    name: "Retreat",
    amount: "20.00",
    memberIds: [withFee],
  });
  // Paid this term's dues, then moved to a type that has none.
  await recordPayment(t.db, actor, {
    memberId: moved,
    charge: { kind: "dues", termId },
    amount: "85.00",
    paidOn: "2027-02-10",
  });
  await t.db
    .update(memberAccountTypes)
    .set({ accountTypeId: alumni.id })
    .where(eq(memberAccountTypes.memberId, moved));

  const charged = new Map(
    (await loadOwesTable(t.db, termId)).map((r) => [r.memberId, r.charged]),
  );
  expect([jordan, zero, withFee, moved].map((id) => charged.get(id))).toEqual([
    true,
    true,
    true,
    true,
  ]);
  // Never charged, but still a row: Add fee and Record payment list everyone.
  expect(charged.get(never)).toBe(false);
  expect(charged.get(actor.memberId)).toBe(false);
});

it("says who has paid toward each fee, which holds it, and nobody for a fee not paid toward", async () => {
  const [hannah] = await t.db
    .insert(members)
    .values({ firstName: "Hannah", lastName: "Park" })
    .returning();
  const add = async (name: string) => {
    const fee = await addFee(t.db, actor, {
      name,
      amount: "40.00",
      memberIds: [jordan, hannah.id],
    });
    if (!fee.ok) throw new Error("fee");
    return fee.data.id;
  };
  const formal = await add("Formal");
  await add("Photo");
  const paid = async () =>
    Object.fromEntries(
      (await loadDuesAndFees(t.db, termId)).fees.map((f) => [f.name, f.paid]),
    );
  expect(await paid()).toEqual({ Formal: null, Photo: null });

  expect(
    (await pay("20.00", undefined, { kind: "fee", feeId: formal })).ok,
  ).toBe(true);
  expect(await paid()).toEqual({
    Formal: { members: 1, cents: 2000, name: "Jordan Lee" },
    Photo: null,
  });

  const second = await recordPayment(t.db, actor, {
    memberId: hannah.id,
    charge: { kind: "fee", feeId: formal },
    amount: "40.00",
    paidOn: "2027-02-10",
  });
  expect(second.ok).toBe(true);
  expect(await paid()).toEqual({
    Formal: { members: 2, cents: 6000, name: null },
    Photo: null,
  });

  // Leaving the chapter takes nobody's payment back, so it still holds the fee.
  await t.db
    .update(members)
    .set({ removedAt: new Date("2027-02-10T19:00:00Z") })
    .where(eq(members.id, hannah.id));
  expect(await paid()).toEqual({
    Formal: { members: 2, cents: 6000, name: null },
    Photo: null,
  });
  expect(await removeFee(t.db, actor, { feeId: formal })).toMatchObject({
    ok: false,
    error: "invalid-input",
  });
});
