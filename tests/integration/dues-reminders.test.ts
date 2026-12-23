import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addFee, changeDues, setDues } from "@/server/actions/dues.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  duesPayments,
  grants,
  memberAccountTypes,
  members,
  notifications,
  outbox,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { duesReminderHandlers } from "@/server/dues-reminders.ts";
import { sendNotificationToMembers } from "@/server/notifications/send.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import { acceptInvitation } from "../acceptance/accept-invitation.ts";
import { createTestDb } from "../support/db.ts";

vi.mock("@/server/notifications/send.ts", async (original) => {
  const real =
    await original<typeof import("@/server/notifications/send.ts")>();
  return {
    ...real,
    sendNotificationToMembers: vi.fn(real.sendNotificationToMembers),
  };
});

const DUE_ON = "2027-03-19";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let termId: string;
let typeId: string;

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
  const [treasurer] = await t.db
    .insert(members)
    .values({ firstName: "Maya", lastName: "Chen" })
    .returning();
  const [role] = await t.db.insert(roles).values({ name: "Money" }).returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "manage-dues-and-fees" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId, memberId: treasurer.id });
  actor = { memberId: treasurer.id };
  const set = await setDues(t.db, actor, {
    termId,
    dueOn: DUE_ON,
    amounts: [{ accountTypeId: typeId, amount: "100.00" }],
  });
  expect(set.ok).toBe(true);
});
afterEach(async () => {
  vi.mocked(sendNotificationToMembers).mockClear();
  unpinClock();
  await t.close();
});

/** A member whose dues are $100.00, with this much paid toward them. */
async function member(firstName: string, paidCents = 0): Promise<string> {
  const [m] = await t.db
    .insert(members)
    .values({
      firstName,
      lastName: "Lee",
      email: `${firstName.toLowerCase()}@example.test`,
    })
    .returning();
  await acceptInvitation(t.db, m);
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: m.id, termId, accountTypeId: typeId });
  // Saved directly: Record payment refuses more than what's left.
  if (paidCents) {
    await t.db.insert(duesPayments).values({
      id: crypto.randomUUID(),
      memberId: m.id,
      cents: paidCents,
      paidOn: "2027-02-10",
      duesTermId: termId,
      recordedByMemberId: actor.memberId,
    });
  }
  return m.id;
}

/** Runs the reminder, and gives back each member's sentence by their id. */
async function remind(): Promise<Record<string, string>> {
  pinClock(new Date("2027-03-12T17:00:00Z"));
  await duesReminderHandlers()["dues-reminder"]({
    payload: { termId, dueOn: DUE_ON },
    step: (_name, run) => run(),
    db: t.db,
  });
  const rows = await t.db.select().from(notifications);
  return Object.fromEntries(
    rows.map((n) => [n.memberId, plainText(n.parts as TextPart[])]),
  );
}

const owes = (amount: string) =>
  `You owe ${amount} for Spring 2027 dues, due Fri, Mar 19.`;

it("tells a member who has paid nothing the full amount, with only the dues in bold and no amount in the email's subject", async () => {
  const jordan = await member("Jordan");
  expect(await remind()).toEqual({ [jordan]: owes("$100.00") });
  const [notice] = await t.db.select().from(notifications);
  expect(notice.parts).toEqual([
    { text: "You owe $100.00 for " },
    { text: "Spring 2027 dues", bold: true },
    { text: ", due Fri, Mar 19." },
  ]);
  const emails = (await t.db.select().from(outbox)).filter(
    (r) => r.kind === "notification-email",
  );
  expect(emails.map((r) => r.payload)).toEqual([
    {
      notificationId: notice.id,
      subject: "Spring 2027 dues are due Fri, Mar 19",
    },
  ]);
});

it("tells a member who has paid part only what's left", async () => {
  const casey = await member("Casey", 6000);
  expect(await remind()).toEqual({ [casey]: owes("$40.00") });
});

it("sends nothing to a member who has paid in full or paid more than they owe", async () => {
  await member("Riley", 10000);
  await member("Dana", 12500);
  expect(await remind()).toEqual({});
});

it("works out what's left from dues that were lowered, and leaves a payment toward a fee out of it", async () => {
  const lowered = await member("Wes", 4500);
  const changed = await changeDues(t.db, actor, {
    memberId: lowered,
    termId,
    amount: "60.00",
    note: "Scholarship",
  });
  expect(changed.ok).toBe(true);
  const paidFee = await member("Pat");
  const feeId = crypto.randomUUID();
  const fee = await addFee(t.db, actor, {
    id: feeId,
    name: "Retreat",
    amount: "40.00",
    dueOn: "2027-03-01",
    memberIds: [paidFee],
  });
  expect(fee.ok).toBe(true);
  await t.db.insert(duesPayments).values({
    id: crypto.randomUUID(),
    memberId: paidFee,
    cents: 4000,
    paidOn: "2027-02-10",
    feeId,
    recordedByMemberId: actor.memberId,
  });
  expect(await remind()).toEqual({
    [lowered]: owes("$15.00"),
    [paidFee]: owes("$100.00"),
  });
});

it("tells members with the same amount left together, whatever their dues were", async () => {
  const casey = await member("Casey", 6000);
  const wes = await member("Wes", 2000);
  const changed = await changeDues(t.db, actor, {
    memberId: wes,
    termId,
    amount: "60.00",
    note: "Scholarship",
  });
  expect(changed.ok).toBe(true);
  const jordan = await member("Jordan");
  expect(await remind()).toEqual({
    [casey]: owes("$40.00"),
    [wes]: owes("$40.00"),
    [jordan]: owes("$100.00"),
  });
  const together = vi
    .mocked(sendNotificationToMembers)
    .mock.calls.map(([, memberIds]) => [...memberIds].sort());
  expect(together).toHaveLength(2);
  expect(together).toContainEqual([casey, wes].sort());
  expect(together).toContainEqual([jordan]);
});
