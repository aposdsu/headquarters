import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { changeDues, setDues, setLateFees } from "@/server/actions/dues.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  auditLog,
  grants,
  memberAccountTypes,
  members,
  notifications,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { addLateFees, getAccount } from "@/server/dues.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let termId: string;
let typeId: string;
let jordan: string;

const at = (iso: string) => pinClock(new Date(`${iso}T20:00:00Z`));

beforeEach(async () => {
  t = await createTestDb();
  at("2027-02-10");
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
  await setDues(t.db, actor, {
    termId,
    dueOn: "2027-03-19",
    amounts: [{ accountTypeId: typeId, amount: "85.00" }],
  });
  const on = await setLateFees(t.db, actor, {
    enabled: true,
    amount: "10.00",
    graceDays: 7,
  });
  expect(on.ok).toBe(true);
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const lateFees = async () =>
  (await getAccount(t.db, jordan)).charges.filter((c) => c.kind === "late-fee");

it("adds no late fee to a member removed from the chapter", async () => {
  await t.db
    .update(members)
    .set({ removedAt: new Date("2027-03-01T00:00:00Z") })
    .where(eq(members.id, jordan));
  at("2027-03-27");
  expect(await addLateFees(t.db)).toBe(0);
  expect(await lateFees()).toEqual([]);
});

it("makes a late fee due the day it's added, with the designed notification, even after the grace period was shortened", async () => {
  at("2027-03-30");
  expect(
    (
      await setLateFees(t.db, actor, {
        enabled: true,
        amount: "10.00",
        graceDays: 14,
      })
    ).ok,
  ).toBe(true);
  at("2027-04-03");
  expect(
    (
      await setLateFees(t.db, actor, {
        enabled: true,
        amount: "10.00",
        graceDays: 2,
      })
    ).ok,
  ).toBe(true);
  expect(await addLateFees(t.db)).toBe(1);
  expect(await lateFees()).toEqual([
    expect.objectContaining({
      dueOn: "2027-04-03",
      detail: "Spring 2027 dues not paid by Sun, Mar 21",
    }),
  ]);
  const [note] = await t.db.select().from(notifications);
  expect(note.parts).toEqual([
    { text: "A " },
    { text: "$10.00 late fee", bold: true },
    { text: " was added to Spring 2027 dues." },
  ]);
});

it("audits changing dues back to the account type's amount as putting them back, and audits nothing when there was no change", async () => {
  const change = (amount: string) =>
    changeDues(t.db, actor, {
      memberId: jordan,
      termId,
      amount,
      note: "Hardship request form",
    });
  const summaries = async () =>
    (
      await t.db
        .select({ summary: auditLog.summary })
        .from(auditLog)
        .where(eq(auditLog.recordId, jordan))
    ).map((r) => r.summary);
  expect((await change("85.00")).ok).toBe(true);
  expect(await summaries()).toEqual([]);
  expect((await change("45.00")).ok).toBe(true);
  expect((await change("85.00")).ok).toBe(true);
  expect(await summaries()).toEqual([
    "Changed a member's dues",
    "Put a member's dues back",
  ]);
});
