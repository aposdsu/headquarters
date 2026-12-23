import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  cancelOrder,
  createStoreItem,
  deleteStoreItem,
  markOrderPaid,
  markOrdersNotPaid,
  markOrdersNotPickedUp,
  markOrdersPaid,
  markOrdersPickedUp,
  placeOrder,
  setVenmoAccount,
  updateStoreItem,
} from "@/server/actions/store.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  auditLog,
  featureSwitches,
  grants,
  members,
  notifications,
  rolePermissions,
  roles,
  storedFiles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  countOrders,
  getOrder,
  getStoreItem,
  getVenmoAccount,
  listMyOrders,
  listOrders,
  listUnpaidOrders,
  unpaidOrderTotals,
} from "@/server/store.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";
import { deleteQueuedObjects, failSaves } from "../support/stored-objects.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let treasurer: { memberId: string };
let jordan: { memberId: string };
let avery: { memberId: string };
let r2: ReturnType<typeof createFakeR2>;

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
  const [maya, j, a] = await t.db
    .insert(members)
    .values([
      { firstName: "Maya", lastName: "Chen" },
      { firstName: "Jordan", lastName: "Lee" },
      { firstName: "Avery", lastName: "Lin" },
    ])
    .returning();
  const [role] = await t.db.insert(roles).values({ name: "Money" }).returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "manage-the-store" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId: term.id, memberId: maya.id });
  await t.db
    .insert(featureSwitches)
    .values({ name: "store", state: "everyone" });
  clearSwitchCache();
  // Items with photos read a signed link for each.
  r2 = createFakeR2({ now: () => new Date() });
  setStorage(r2.storage);
  treasurer = { memberId: maya.id };
  jordan = { memberId: j.id };
  avery = { memberId: a.id };
});
afterEach(async () => {
  unpinClock();
  resetStorage();
  clearSwitchCache();
  await t.close();
});

async function hoodie() {
  const r = await createStoreItem(t.db, treasurer, {
    name: "Chapter hoodie",
    sizes: [
      { size: "M", price: "35" },
      { size: "L", price: "40" },
    ],
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id;
}

async function order(who: { memberId: string }, itemId: string, size = "M") {
  const r = await placeOrder(t.db, who, { itemId, size, quantity: 1 });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}

it("makes one item and one order for a double submit with the same key", async () => {
  const id = crypto.randomUUID();
  const input = { id, name: "Mug", sizes: [{ size: "", price: "12" }] };
  expect((await createStoreItem(t.db, treasurer, input)).ok).toBe(true);
  expect((await createStoreItem(t.db, treasurer, input)).ok).toBe(true);
  const orderId = crypto.randomUUID();
  const first = await placeOrder(t.db, jordan, {
    id: orderId,
    itemId: id,
    size: "",
    quantity: "2",
  });
  const again = await placeOrder(t.db, jordan, {
    id: orderId,
    itemId: id,
    size: "",
    quantity: "2",
  });
  expect(first.ok && again.ok && first.data.number).toBe(
    again.ok && again.data.number,
  );
  expect(await listMyOrders(t.db, jordan)).toHaveLength(1);
  const logged = await t.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.recordType, "store-order"));
  expect(logged).toHaveLength(1);
});

it("refuses sizes listed twice, a blank size beside others, and quantities over 20", async () => {
  const twice = await createStoreItem(t.db, treasurer, {
    name: "Cap",
    sizes: [
      { size: "M", price: "10" },
      { size: "m", price: "12" },
    ],
  });
  expect(twice.ok).toBe(false);
  const blank = await createStoreItem(t.db, treasurer, {
    name: "Cap",
    sizes: [
      { size: "", price: "10" },
      { size: "L", price: "12" },
    ],
  });
  expect(blank.ok).toBe(false);
  const id = await hoodie();
  const many = await placeOrder(t.db, jordan, {
    itemId: id,
    size: "M",
    quantity: 21,
  });
  expect(many.ok).toBe(false);
});

it("keeps what an order cost when the item's price changes later", async () => {
  const id = await hoodie();
  await order(jordan, id);
  const changed = await updateStoreItem(t.db, treasurer, {
    itemId: id,
    name: "Hoodie",
    sizes: [{ size: "M", price: "50" }],
  });
  expect(changed.ok).toBe(true);
  const [mine] = await listMyOrders(t.db, jordan);
  expect(mine).toMatchObject({ itemName: "Chapter hoodie", totalCents: 3500 });
  const item = await getStoreItem(t.db, jordan, id);
  expect(item?.sizes).toEqual([{ size: "M", priceCents: 5000 }]);
});

it("deletes an item nobody ordered, and refuses one with orders", async () => {
  const unordered = await hoodie();
  expect(
    (await deleteStoreItem(t.db, treasurer, { itemId: unordered })).ok,
  ).toBe(true);
  expect(await getStoreItem(t.db, treasurer, unordered)).toBeNull();
  const ordered = await hoodie();
  await order(jordan, ordered);
  const refused = await deleteStoreItem(t.db, treasurer, { itemId: ordered });
  expect(refused.ok).toBe(false);
  expect(await getStoreItem(t.db, treasurer, ordered)).not.toBeNull();
});

it("takes only a finished store photo the Treasurer uploaded", async () => {
  const [mine, others] = await t.db
    .insert(storedFiles)
    .values([
      {
        key: "store-photo/a",
        bucket: "b",
        kind: "store-photo",
        size: 10,
        contentType: "image/jpeg",
        uploadedBy: treasurer.memberId,
        belongsToType: "store-item",
        belongsToId: crypto.randomUUID(),
        confirmedAt: new Date(),
      },
      {
        key: "store-photo/b",
        bucket: "b",
        kind: "store-photo",
        size: 10,
        contentType: "image/jpeg",
        uploadedBy: jordan.memberId,
        belongsToType: "store-item",
        belongsToId: crypto.randomUUID(),
        confirmedAt: new Date(),
      },
    ])
    .returning();
  const base = { name: "Pin", sizes: [{ size: "", price: "3" }] };
  const refused = await createStoreItem(t.db, treasurer, {
    ...base,
    photoFileId: others.id,
  });
  expect(refused).toMatchObject({ ok: false, error: "invalid-input" });
  const made = await createStoreItem(t.db, treasurer, {
    ...base,
    photoFileId: mine.id,
  });
  expect(made.ok).toBe(true);
  const item = made.ok && (await getStoreItem(t.db, treasurer, made.data.id));
  expect(item && item.photoFileId).toBe(mine.id);
});

it("deletes a replaced photo's object only once the change is saved", async () => {
  const key = "store-photo/hoodie";
  r2.put(key, "jpeg");
  const [photo] = await t.db
    .insert(storedFiles)
    .values({
      key,
      bucket: r2.storage.bucket,
      kind: "store-photo",
      size: 4,
      contentType: "image/jpeg",
      uploadedBy: treasurer.memberId,
      belongsToType: "store-item",
      belongsToId: crypto.randomUUID(),
      confirmedAt: new Date(),
    })
    .returning();
  const item = { name: "Pin", sizes: [{ size: "", price: "3" }] };
  const made = await createStoreItem(t.db, treasurer, {
    ...item,
    photoFileId: photo!.id,
  });
  if (!made.ok) throw new Error(made.error);
  const itemId = made.data.id;

  await failSaves(t.db);
  await expect(
    updateStoreItem(t.db, treasurer, { ...item, itemId }),
  ).rejects.toThrow();
  await expect(deleteStoreItem(t.db, treasurer, { itemId })).rejects.toThrow();
  await deleteQueuedObjects(t.db);
  expect(r2.keys()).toEqual([key]);

  await t.db.execute(sql`drop trigger fail_saves on audit_log`);
  expect((await updateStoreItem(t.db, treasurer, { ...item, itemId })).ok).toBe(
    true,
  );
  await deleteQueuedObjects(t.db);
  expect(r2.keys()).toEqual([]);
});

it("marks several orders paid, notifying each member, and undoes it", async () => {
  const id = await hoodie();
  const a = await order(jordan, id);
  const b = await order(avery, id, "L");
  const paid = await markOrdersPaid(t.db, treasurer, {
    orderIds: [a.id, b.id],
  });
  expect(paid.ok).toBe(true);
  expect(await countOrders(t.db, treasurer)).toEqual({
    "not-paid": 0,
    paid: 2,
    "picked-up": 0,
  });
  const notes = await t.db.select().from(notifications);
  expect(notes.map((n) => n.memberId).sort()).toEqual(
    [jordan.memberId, avery.memberId].sort(),
  );
  expect(notes[0]!.parts).toEqual(
    expect.arrayContaining([expect.objectContaining({ bold: true })]),
  );

  const undone = await markOrdersNotPaid(t.db, treasurer, { orderIds: [a.id] });
  expect(undone.ok).toBe(true);
  const [stillA] = await listOrders(t.db, treasurer, { status: "not-paid" });
  expect(stillA?.id).toBe(a.id);
  const left = await t.db.select().from(notifications);
  expect(left.map((n) => n.memberId)).toEqual([avery.memberId]);
});

it("refuses marking a picked-up order paid, and undoes a pickup", async () => {
  const id = await hoodie();
  const a = await order(jordan, id);
  await markOrderPaid(t.db, treasurer, { orderId: a.id });
  await markOrdersPickedUp(t.db, treasurer, { orderIds: [a.id] });
  const again = await markOrderPaid(t.db, treasurer, { orderId: a.id });
  expect(again.ok).toBe(false);
  await markOrdersNotPickedUp(t.db, treasurer, { orderIds: [a.id] });
  const [mine] = await listMyOrders(t.db, jordan);
  expect(mine?.status).toBe("paid");
});

it("drops a picked-up order from the member's list 30 days after pickup", async () => {
  const id = await hoodie();
  const a = await order(jordan, id);
  await markOrderPaid(t.db, treasurer, { orderId: a.id });
  await markOrdersPickedUp(t.db, treasurer, { orderIds: [a.id] });
  pinClock(new Date("2027-03-11T20:00:00Z"));
  expect(await listMyOrders(t.db, jordan)).toHaveLength(1);
  pinClock(new Date("2027-03-13T20:00:00Z"));
  expect(await listMyOrders(t.db, jordan)).toHaveLength(0);
});

it("shows an order only to the member who placed it and the Treasurer", async () => {
  const id = await hoodie();
  const a = await order(jordan, id);
  expect(await getOrder(t.db, jordan, a.id)).not.toBeNull();
  expect(await getOrder(t.db, treasurer, a.id)).not.toBeNull();
  expect(await getOrder(t.db, avery, a.id)).toBeNull();
});

it("lets whoever changes chapter settings set and clear the Venmo account, starting with @", async () => {
  const [term] = await t.db.select().from(terms);
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Settings" })
    .returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: role.id, permission: "change-chapter-settings" });
  await t.db
    .insert(grants)
    .values({ roleId: role.id, termId: term.id, memberId: avery.memberId });
  const set = (who: { memberId: string }, venmoAccount: string | null) =>
    setVenmoAccount(t.db, who, { venmoAccount });

  expect(await set(treasurer, "@apo-sdsu")).toMatchObject({
    error: "forbidden",
  });
  expect(await set(avery, "apo-sdsu")).toMatchObject({
    error: "invalid-input",
  });
  expect((await set(avery, "@apo-sdsu")).ok).toBe(true);
  expect(await getVenmoAccount(t.db)).toBe("@apo-sdsu");
  const a = await order(jordan, await hoodie());
  expect((await getOrder(t.db, jordan, a.id))?.venmoAccount).toBe("@apo-sdsu");
  expect((await set(avery, null)).ok).toBe(true);
  expect(await getVenmoAccount(t.db)).toBeNull();

  // With neither dues nor the store on, there's nothing to pay by Venmo.
  await t.db.delete(featureSwitches);
  await t.db.insert(featureSwitches).values([
    { name: "store", state: "off" },
    { name: "dues", state: "off" },
  ]);
  clearSwitchCache();
  expect(await set(avery, "@apo-sdsu")).toMatchObject({ error: "not-found" });
});

it("cancels an unpaid order once, with one audit entry, and hides others' orders from members", async () => {
  const item = await hoodie();
  const mine = await order(jordan, item);
  const theirs = await order(avery, item);
  expect(await cancelOrder(t.db, jordan, { id: theirs.id })).toMatchObject({
    ok: false,
    error: "not-found",
  });
  expect((await cancelOrder(t.db, jordan, { id: mine.id })).ok).toBe(true);
  expect(await cancelOrder(t.db, jordan, { id: mine.id })).toMatchObject({
    ok: false,
    error: "not-found",
  });
  const entries = await t.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "store.cancel-order"));
  expect(entries.map((e) => e.recordName)).toEqual([
    `Order ${mine.number}: Chapter hoodie`,
  ]);
  expect((await cancelOrder(t.db, treasurer, { id: theirs.id })).ok).toBe(true);
  expect(await listMyOrders(t.db, avery)).toEqual([]);
});

it("shows a member's unpaid orders as owed to them and money officers only, and totals them for dues managers", async () => {
  const item = await hoodie();
  const first = await order(jordan, item);
  const second = await order(jordan, item, "L");
  await markOrderPaid(t.db, treasurer, { orderId: first.id });
  const [term] = await t.db.select().from(terms);
  const [dues] = await t.db.insert(roles).values({ name: "Dues" }).returning();
  await t.db
    .insert(rolePermissions)
    .values({ roleId: dues.id, permission: "manage-dues-and-fees" });
  await t.db
    .insert(grants)
    .values({ roleId: dues.id, termId: term.id, memberId: avery.memberId });

  for (const reader of [jordan, treasurer, avery]) {
    const owed = await listUnpaidOrders(t.db, reader, jordan.memberId);
    expect(owed.map((o) => o.id)).toEqual([second.id]);
  }
  expect(await listUnpaidOrders(t.db, jordan, avery.memberId)).toEqual([]);
  expect(await unpaidOrderTotals(t.db, avery)).toEqual(
    new Map([[jordan.memberId, 4000]]),
  );
  // Running the store shows no one's dues, so no totals for Who owes what.
  expect(await unpaidOrderTotals(t.db, treasurer)).toEqual(new Map());
});
