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
import { getAccount, loadOwesTable } from "@/server/dues.ts";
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

const pay = (amount: string, id?: string) =>
  recordPayment(t.db, actor, {
    id,
    memberId: jordan,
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
    amount: "10.00",
    paidOn: "2027-02-11",
  });
  expect(r).toMatchObject({
    ok: false,
    fieldErrors: { paidOn: ["Enter today or an earlier date."] },
  });
});

it("pays the oldest due first: a fee due before the dues is covered first", async () => {
  await addFee(t.db, actor, {
    name: "Retreat",
    amount: "20.00",
    dueOn: "2027-02-20",
    memberIds: [jordan],
  });
  await pay("50.00");
  const { charges } = await getAccount(t.db, jordan);
  expect(charges.map((c) => [c.name, c.paidCents])).toEqual([
    ["Retreat", 2000],
    ["Spring 2027 dues", 3000],
  ]);
  const [row] = await loadOwesTable(t.db, termId).then((rows) =>
    rows.filter((r) => r.memberId === jordan),
  );
  expect(row).toMatchObject({
    owedCents: 5500,
    duesCents: 5500,
    feesCents: 0,
    nextDue: "2027-03-19",
    status: "Active",
  });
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
    fieldErrors: { amount: ["Jordan owes $85.00. Enter $85.00 or less."] },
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
  await pay("125.00");
  const credit = {
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      "": ["Jordan Lee has paid $125.00 toward these. Remove a payment first."],
    },
  };
  expect(
    await setDues(t.db, actor, {
      termId,
      dueOn: "2027-03-19",
      amounts: [{ accountTypeId: typeId, amount: "80.00" }],
    }),
  ).toEqual(credit);
  expect(
    await editFee(t.db, actor, {
      feeId: fee.data.id,
      memberId: jordan,
      name: "Formal",
      amount: "39.99",
    }),
  ).toEqual(credit);
  expect(
    await removeFee(t.db, actor, { feeId: fee.data.id, memberId: jordan }),
  ).toEqual(credit);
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
