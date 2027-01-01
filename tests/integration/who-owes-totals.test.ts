import { afterEach, beforeEach, expect, it } from "vitest";
import { downloadWhoOwes, recordPayment } from "@/server/actions/dues.ts";
import { savePreference } from "@/server/actions/preferences.ts";
import { copyMemberContacts } from "@/server/actions/reports.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  duesAmounts,
  duesTerms,
  featureSwitches,
  fees,
  grants,
  lateFees,
  memberAccountTypes,
  memberDues,
  memberFees,
  members,
  rolePermissions,
  roles,
  storeItems,
  storeOrders,
  terms,
} from "@/server/db/schema.ts";
import { loadDuesAndFees, loadOwesTable } from "@/server/dues.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { getPreference } from "@/server/preferences.ts";
import { loadWhoOwes } from "@/server/who-owes.ts";
import { createTestDb } from "../support/db.ts";

// Who owes what in three terms, seen on Feb 10, 2027:
//   Noah   owes Fall 2026 dues ($85.00) and their late fee ($10.00), and
//          Spring 2027 dues ($85.00)
//   Hana   paid her Fall and Spring dues
//   Sia    pays no dues; owes $35.00 on a store order
//   Lee    owes Fall 2027 dues ($40.00), set early, and nothing else

let t: Awaited<ReturnType<typeof createTestDb>>;
let maya: { memberId: string };
let term: Record<"fall" | "spring" | "next", string>;
let id: Record<"noah" | "hana" | "sia" | "lee", string>;

beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(featureSwitches).values([
    { name: "dues", state: "everyone" },
    { name: "store", state: "everyone" },
  ]);
  clearSwitchCache();
  const [fall, spring, next] = await t.db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-18" },
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
      { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
    ])
    .returning();
  term = { fall: fall.id, spring: spring.id, next: next.id };
  const [active, pledge, alum] = await t.db
    .insert(accountTypes)
    .values([
      { name: "Active", pluralName: "Actives" },
      { name: "Pledge", pluralName: "Pledges" },
      { name: "Alum", pluralName: "Alumni" },
    ])
    .returning();
  const person = (firstName: string, lastName: string) => ({
    firstName,
    lastName,
    email: `${firstName}@example.test`.toLowerCase(),
  });
  const [treasurer, noah, hana, sia, lee] = await t.db
    .insert(members)
    .values([
      person("Maya", "Chen"),
      person("Noah", "Williams"),
      person("Hana", "Park"),
      person("Sia", "Shopper"),
      person("Lee", "Later"),
    ])
    .returning();
  maya = { memberId: treasurer.id };
  id = { noah: noah.id, hana: hana.id, sia: sia.id, lee: lee.id };
  await t.db.insert(duesTerms).values([
    { termId: fall.id, dueOn: "2026-10-16" },
    { termId: spring.id, dueOn: "2027-03-19" },
    { termId: next.id, dueOn: "2027-10-15" },
  ]);
  await t.db.insert(duesAmounts).values([
    { termId: fall.id, accountTypeId: active.id, cents: 8500 },
    { termId: spring.id, accountTypeId: active.id, cents: 8500 },
    { termId: next.id, accountTypeId: pledge.id, cents: 4000 },
  ]);
  await t.db.insert(memberAccountTypes).values([
    ...[noah, hana].flatMap((m) =>
      [fall, spring].map((x) => ({
        memberId: m.id,
        termId: x.id,
        accountTypeId: active.id,
      })),
    ),
    { memberId: sia.id, termId: spring.id, accountTypeId: alum.id },
    { memberId: lee.id, termId: next.id, accountTypeId: pledge.id },
  ]);
  await t.db.insert(lateFees).values({
    memberId: noah.id,
    termId: fall.id,
    cents: 1000,
    dueOn: "2026-10-24",
    unpaidBy: "2026-10-23",
  });
  const [money] = await t.db
    .insert(roles)
    .values({ name: "Money" })
    .returning();
  await t.db.insert(rolePermissions).values([
    { roleId: money.id, permission: "manage-dues-and-fees" },
    { roleId: money.id, permission: "download-csvs" },
    { roleId: money.id, permission: "manage-the-roster" },
  ]);
  await t.db
    .insert(grants)
    .values({ roleId: money.id, termId: spring.id, memberId: treasurer.id });
  for (const termId of [fall.id, spring.id]) {
    const paid = await recordPayment(t.db, maya, {
      memberId: hana.id,
      charge: { kind: "dues", termId },
      amount: "85.00",
      paidOn: "2027-02-01",
    });
    expect(paid.ok, JSON.stringify(paid)).toBe(true);
  }
  const [item] = await t.db
    .insert(storeItems)
    .values({ id: crypto.randomUUID(), name: "Hoodie" })
    .returning();
  await t.db.insert(storeOrders).values({
    id: crypto.randomUUID(),
    itemId: item.id,
    memberId: sia.id,
    itemName: "Hoodie",
    size: "M",
    quantity: 1,
    totalCents: 3500,
  });
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
});

const view = async (termId: string) =>
  loadWhoOwes(t.db, await loadAccess(t.db, maya.memberId), termId);
const file = async (termId: string, show = "owe") => {
  const r = await downloadWhoOwes(t.db, maya, { termId, filters: { show } });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.csv.replace(/^\uFEFF/, "").split(/\r?\n/);
};
const owed = (rows: { memberId: string; owedCents: number }[]) =>
  Object.fromEntries(
    rows.filter((r) => r.owedCents > 0).map((r) => [r.memberId, r.owedCents]),
  );

it("counts everything owed in this term's view, with totals that add up to it", async () => {
  const { rows, totals, onlyTerm } = await view(term.spring);
  expect(onlyTerm).toBe(false);
  expect(owed(rows)).toEqual({
    [id.noah]: 18_000,
    [id.sia]: 3500,
    [id.lee]: 4000,
  });
  expect(totals).toEqual({
    billedCents: 17_000,
    paidCents: 8500,
    leftCents: 8500,
    earlierCents: 9500,
    laterCents: 4000,
    storeCents: 3500,
    inAllCents: 25_500,
    due: [{ key: `dues:${term.spring}`, name: "Dues", on: "2027-03-19" }],
    overdue: { members: 1, cents: 9500 },
  });
});

it("lists only what's still owed from an earlier term, and still offers every charge to Record payment", async () => {
  const { rows, totals, onlyTerm, store } = await view(term.fall);
  expect(onlyTerm).toBe(true);
  expect(store).toBe(false);
  expect(owed(rows)).toEqual({ [id.noah]: 9500 });
  const noah = rows.find((r) => r.memberId === id.noah)!;
  expect(noah).toMatchObject({
    duesCents: 8500,
    feesCents: 1000,
    storeCents: 0,
    accountOwedCents: 18_000,
  });
  expect(noah.charges).toHaveLength(3);
  expect(totals).toMatchObject({
    billedCents: 18_000,
    paidCents: 8500,
    leftCents: 9500,
    earlierCents: 0,
    laterCents: 0,
    storeCents: 0,
    inAllCents: 9500,
    overdue: { members: 1, cents: 9500 },
  });
});

it("gives an earlier term's file and Copy emails the members its list shows", async () => {
  const lines = await file(term.fall);
  expect(lines[0]).toBe(
    "Member,Account type,Balance due,Next due,Dues,Fees,Late fees,Payments,Changed dues",
  );
  expect(lines.filter(Boolean)).toHaveLength(2);
  expect(lines[1]).toContain("Noah Williams,Active,95.00,2026-10-16,85.00");
  const copied = await copyMemberContacts(t.db, maya, {
    list: "who-owes",
    termId: term.fall,
    field: "email",
  });
  expect(copied).toMatchObject({ ok: true, data: ["noah@example.test"] });
});

it("says Yes under Changed dues in the file, never the amounts", async () => {
  await t.db.insert(memberDues).values({
    memberId: id.noah,
    termId: term.spring,
    cents: 4500,
    note: "Hardship",
    changedAt: new Date("2027-02-01T20:00:00Z"),
  });
  const lines = await file(term.spring);
  expect(lines.find((l) => l.startsWith("Noah"))).toMatch(/,Yes$/);
  expect(lines.find((l) => l.startsWith("Sia"))).toMatch(/,$/);
});

it("lists the term's one-off fees under Due dates, and a late fee as overdue the day it's added", async () => {
  const [ticket] = await t.db
    .insert(fees)
    .values({
      id: crypto.randomUUID(),
      termId: term.spring,
      name: "Formal ticket",
      dueOn: "2027-03-26",
    })
    .returning();
  await t.db
    .insert(memberFees)
    .values({ feeId: ticket.id, memberId: id.hana, cents: 4000 });
  await t.db.insert(lateFees).values({
    memberId: id.hana,
    termId: term.spring,
    cents: 1000,
    dueOn: "2027-02-10",
    unpaidBy: "2027-02-09",
  });
  const { rows, totals } = await view(term.spring);
  expect(totals.due).toEqual([
    { key: `dues:${term.spring}`, name: "Dues", on: "2027-03-19" },
    { key: `fee:${ticket.id}`, name: "Formal ticket", on: "2027-03-26" },
  ]);
  expect(totals.overdue).toEqual({ members: 2, cents: 10_500 });
  expect(rows.find((r) => r.memberId === id.hana)!.overdue).toBe(true);
});

it("keeps every balance in the table other reports read, whichever term they ask for", async () => {
  expect(owed(await loadOwesTable(t.db, term.fall))).toEqual({
    [id.noah]: 18_000,
    [id.lee]: 4000,
  });
});

it("never answers in the validation library's words", async () => {
  const long = await downloadWhoOwes(t.db, maya, {
    termId: term.spring,
    filters: { search: "x".repeat(201) },
  });
  expect(long).toMatchObject({
    fieldErrors: { filters: ["Use 200 characters or fewer in the search."] },
  });
  const odd = await downloadWhoOwes(t.db, maya, {
    termId: term.spring,
    filters: { show: "nobody" },
  });
  expect(odd).toMatchObject({
    fieldErrors: { filters: ["Check this and try again."] },
  });
});

it("remembers whether a member hid the totals, for them alone", async () => {
  const read = (memberId: string) =>
    getPreference(t.db, { memberId }, "who-owes-totals");
  expect(await read(maya.memberId)).toBe("shown");
  const saved = await savePreference(t.db, maya, {
    name: "who-owes-totals",
    value: "hidden",
  });
  expect(saved.ok).toBe(true);
  expect(await read(maya.memberId)).toBe("hidden");
  expect(await read(id.noah)).toBe("shown");
});

it("totals a term's dues and fees for the Dues and fees tab, adding up to what Who owes what billed", async () => {
  const [ticket] = await t.db
    .insert(fees)
    .values({
      id: crypto.randomUUID(),
      termId: term.fall,
      name: "Formal ticket",
      dueOn: "2026-11-06",
    })
    .returning();
  await t.db
    .insert(memberFees)
    .values({ feeId: ticket.id, memberId: id.sia, cents: 4000 });
  const { totals } = await loadDuesAndFees(t.db, term.fall);
  expect(totals).toEqual({
    duesCents: 17_000,
    // The ticket and Noah's late fee.
    feesCents: 5000,
    paidInFull: { members: 1, of: 2 },
    due: [
      { key: `dues:${term.fall}`, name: "Dues", on: "2026-10-16" },
      { key: `fee:${ticket.id}`, name: "Formal ticket", on: "2026-11-06" },
    ],
  });
  const { totals: owes } = await view(term.fall);
  expect(owes.billedCents).toBe(totals.duesCents + totals.feesCents);
});

/** A term nobody has a status in, with no dues yet. */
async function farTerm() {
  const [far] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2028",
      startsOn: "2028-01-18",
      endsOn: "2028-05-12",
    })
    .returning();
  return far.id;
}

it("has no paid in full count before a term's dues are set", async () => {
  const { totals } = await loadDuesAndFees(t.db, await farTerm());
  expect(totals).toEqual({
    duesCents: 0,
    feesCents: 0,
    paidInFull: null,
    due: [],
  });
});

it("remembers each tab's totals choice on its own", async () => {
  const saved = await savePreference(t.db, maya, {
    name: "dues-and-fees-totals",
    value: "hidden",
  });
  expect(saved.ok).toBe(true);
  expect(await getPreference(t.db, maya, "dues-and-fees-totals")).toBe(
    "hidden",
  );
  expect(await getPreference(t.db, maya, "who-owes-totals")).toBe("shown");
});

it("says Yes under Changed dues only for a change in the file's own term", async () => {
  await t.db.insert(memberDues).values({
    memberId: id.noah,
    termId: term.fall,
    cents: 4500,
    note: "Hardship",
    changedAt: new Date("2026-10-01T20:00:00Z"),
  });
  const noah = async (termId: string) =>
    (await file(termId)).find((l) => l.startsWith("Noah"));
  expect(await noah(term.spring)).toMatch(/,$/);
  expect(await noah(term.fall)).toMatch(/,Yes$/);
});

it("lists when a later term's dues are due before anyone is charged, on both tabs", async () => {
  const far = await farTerm();
  const [type] = await t.db.select().from(accountTypes).limit(1);
  await t.db.insert(duesTerms).values({ termId: far, dueOn: "2028-03-17" });
  await t.db
    .insert(duesAmounts)
    .values({ termId: far, accountTypeId: type.id, cents: 9000 });
  const due = [{ key: `dues:${far}`, name: "Dues", on: "2028-03-17" }];
  const { totals } = await loadDuesAndFees(t.db, far);
  expect(totals).toEqual({
    duesCents: 0,
    feesCents: 0,
    paidInFull: { members: 0, of: 0 },
    due,
  });
  expect((await view(far)).totals.due).toEqual(due);
});
