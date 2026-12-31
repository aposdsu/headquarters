import { eq, inArray } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  createStoreItem,
  markOrderPaid,
  markOrderPickedUp,
  placeOrder,
} from "../../server/actions/store.ts";
import {
  admins,
  chapterSettings,
  grants,
  members,
  positionOverrides,
  rolePermissions,
  roles,
  storeOrders,
} from "../../server/db/schema.ts";
import { VENMO_ACCOUNT } from "../../server/store.ts";
import { THIS_TERM, makeMember, tag } from "./dues-helpers";
import { needsDatabase, shot } from "./shell-helpers";

// A store order's page at phone width, in every state, from ordering until it is
// collected. This spec changes who holds "Manage the store" for the whole
// chapter so the names on a paid order's page are exact, which is why it runs
// alone and puts everything back.

needsDatabase();
test.describe.configure({ mode: "serial" });

type Saved = {
  admins: (typeof admins.$inferSelect)[];
  grants: (typeof grants.$inferSelect)[];
  overrides: (typeof positionOverrides.$inferSelect)[];
  venmo: (typeof chapterSettings.$inferSelect)[];
};
let saved: Saved | null = null;

/** Nobody but the members a test creates holds "Manage the store", and the chapter has a Venmo account. */
async function isolateStoreManagers(venmo: boolean) {
  const db = getDb();
  const withPermission = await db
    .select({ id: rolePermissions.roleId })
    .from(rolePermissions)
    .where(eq(rolePermissions.permission, "manage-the-store"));
  const roleIds = withPermission.map((r) => r.id);
  saved = {
    admins: await db.select().from(admins),
    grants: roleIds.length
      ? await db.select().from(grants).where(inArray(grants.roleId, roleIds))
      : [],
    overrides: await db
      .select()
      .from(positionOverrides)
      .where(eq(positionOverrides.permission, "manage-the-store")),
    venmo: await db
      .select()
      .from(chapterSettings)
      .where(eq(chapterSettings.name, VENMO_ACCOUNT)),
  };
  await db.delete(admins);
  if (roleIds.length) {
    await db.delete(grants).where(inArray(grants.roleId, roleIds));
  }
  await db
    .delete(positionOverrides)
    .where(eq(positionOverrides.permission, "manage-the-store"));
  await db
    .delete(chapterSettings)
    .where(eq(chapterSettings.name, VENMO_ACCOUNT));
  if (venmo) {
    await db
      .insert(chapterSettings)
      .values({ name: VENMO_ACCOUNT, value: "@apo-sdsu" });
  }
}

async function restore() {
  if (!saved) return;
  const db = getDb();
  await db
    .delete(chapterSettings)
    .where(eq(chapterSettings.name, VENMO_ACCOUNT));
  if (saved.venmo.length) await db.insert(chapterSettings).values(saved.venmo);
  if (saved.admins.length)
    await db.insert(admins).values(saved.admins).onConflictDoNothing();
  if (saved.grants.length)
    await db.insert(grants).values(saved.grants).onConflictDoNothing();
  if (saved.overrides.length)
    await db
      .insert(positionOverrides)
      .values(saved.overrides)
      .onConflictDoNothing();
  saved = null;
}

test.afterEach(restore);

/** A member with a sign-in whose only grant is "Manage the store", this term. */
async function makeManager(firstName: string, lastName: string) {
  const db = getDb();
  const manager = await makeMember({ firstName, lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Shop ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-store" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: manager.id });
  return manager;
}

/** An item, and an order for it placed by a new member who is signed in as the test's buyer. */
async function orderFor(quantity: number, managerId: string, t: string) {
  const db = getDb();
  const buyer = await makeMember({ lastName: `Buyer${t}`, signIn: true });
  const made = await createStoreItem(
    db,
    { memberId: managerId },
    { name: `Chapter hoodie ${t}`, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const placed = await placeOrder(
    db,
    { memberId: buyer.id },
    { itemId: made.data.id as string, size: "M", quantity },
  );
  if (!placed.ok) throw new Error(JSON.stringify(placed));
  const [order] = await db
    .select({ id: storeOrders.id, number: storeOrders.number })
    .from(storeOrders)
    .where(eq(storeOrders.memberId, buyer.id));
  return { buyer, order: order!, itemName: `Chapter hoodie ${t}` };
}

const fact = (page: import("@playwright/test").Page, label: string) =>
  page.getByText(label, { exact: true });

test("Confirm an unpaid order's page is headed with its number, labelled Not paid, and lists the item, price, Venmo account and note", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await isolateStoreManagers(true);
  const manager = await makeManager("Maya", `Chen${t}`);
  const { buyer, order, itemName } = await orderFor(2, manager.id, t);

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(
    page.getByRole("heading", { name: `Order ${order.number}`, exact: true }),
  ).toBeVisible();
  await expect(fact(page, "Not paid")).toBeVisible();
  for (const label of ["Item", "Pay", "To", "Note"]) {
    await expect(fact(page, label)).toBeVisible();
  }
  await expect(page.getByText(`${itemName}, M × 2`)).toBeVisible();
  await expect(page.getByText("$70.00").first()).toBeVisible();
  await expect(page.getByText("@apo-sdsu").first()).toBeVisible();
  await expect(page.getByText(`Order ${order.number}`).first()).toBeVisible();
  await shot(page, testInfo, "store-order-page-not-paid");
});

test("Confirm an order for one has no quantity after its item, and without a Venmo account the box has no To or Note", async ({
  context,
  page,
}) => {
  const t = tag();
  await isolateStoreManagers(false);
  const manager = await makeManager("Maya", `Chen${t}`);
  const { buyer, order, itemName } = await orderFor(1, manager.id, t);

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(page.getByText(`${itemName}, M`, { exact: true })).toBeVisible();
  await expect(page.getByText(" × ")).toHaveCount(0);
  await expect(fact(page, "Pay")).toBeVisible();
  await expect(fact(page, "To")).toHaveCount(0);
  await expect(fact(page, "Note")).toHaveCount(0);
});

test("Confirm ordering opens the order page headed with its number, with the toast saying it was placed", async ({
  context,
  page,
}) => {
  const t = tag();
  await isolateStoreManagers(true);
  const manager = await makeManager("Maya", `Chen${t}`);
  const buyer = await makeMember({ lastName: `Shopper${t}`, signIn: true });
  const made = await createStoreItem(
    getDb(),
    { memberId: manager.id },
    { name: `Chapter hoodie ${t}`, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));

  await signIn(context, buyer.email);
  await page.goto("/store");
  await page
    .getByRole("link", { name: new RegExp(`Chapter hoodie ${t}`) })
    .click();
  await page
    .getByRole("radio", { name: "M" })
    .or(page.getByRole("button", { name: "M", exact: true }))
    .click();
  await page.getByRole("button", { name: /^Order/ }).click();

  await page.waitForURL(/\/store\/orders\//);
  const [mine] = await getDb()
    .select({ number: storeOrders.number })
    .from(storeOrders)
    .where(eq(storeOrders.memberId, buyer.id));
  await expect(
    page.getByRole("heading", {
      name: `Order ${mine!.number}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(`Order ${mine!.number} placed.`)).toBeVisible();
});

test("Confirm a paid order's page says who runs the store and lists only the item and Paid", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await isolateStoreManagers(true);
  const manager = await makeManager("Maya", `Chen${t}`);
  const { buyer, order, itemName } = await orderFor(1, manager.id, t);
  const paid = await markOrderPaid(
    getDb(),
    { memberId: manager.id },
    { orderId: order.id },
  );
  if (!paid.ok) throw new Error(JSON.stringify(paid));

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(
    page.getByRole("heading", { name: `Order ${order.number}`, exact: true }),
  ).toBeVisible();
  await expect(fact(page, "Paid").first()).toBeVisible();
  await expect(
    page.getByText(`Pick it up from Maya Chen${t}, who runs the store.`),
  ).toBeVisible();
  await expect(fact(page, "Item")).toBeVisible();
  await expect(page.getByText(`${itemName}, M`)).toBeVisible();
  await expect(fact(page, "Pay")).toHaveCount(0);
  await expect(fact(page, "To")).toHaveCount(0);
  await expect(fact(page, "Note")).toHaveCount(0);
  await shot(page, testInfo, "store-order-page-paid");
});

test("Confirm a paid order's page names two people who run the store with or", async ({
  context,
  page,
}) => {
  const t = tag();
  await isolateStoreManagers(true);
  const maya = await makeManager("Maya", `Chen${t}`);
  await makeManager("Priya", `Raman${t}`);
  const { buyer, order } = await orderFor(1, maya.id, t);
  const paid = await markOrderPaid(
    getDb(),
    { memberId: maya.id },
    { orderId: order.id },
  );
  if (!paid.ok) throw new Error(JSON.stringify(paid));

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(
    page.getByText(
      `Pick it up from Maya Chen${t} or Priya Raman${t}, who run the store.`,
    ),
  ).toBeVisible();
});

test("Confirm a paid order's page names the first two of three or more people who run the store and counts the rest", async ({
  context,
  page,
}) => {
  const t = tag();
  await isolateStoreManagers(true);
  const maya = await makeManager("Maya", `Chen${t}`);
  await makeManager("Priya", `Raman${t}`);
  await makeManager("Sam", `Okafor${t}`);
  const { buyer, order } = await orderFor(1, maya.id, t);
  const paid = await markOrderPaid(
    getDb(),
    { memberId: maya.id },
    { orderId: order.id },
  );
  if (!paid.ok) throw new Error(JSON.stringify(paid));

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(
    page.getByText(
      `Pick it up from anyone who runs the store: Maya Chen${t}, Priya Raman${t} and 1 more.`,
    ),
  ).toBeVisible();
});

test("Confirm a picked up order's page is labelled Picked up with the day it was picked up", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  await isolateStoreManagers(true);
  const manager = await makeManager("Maya", `Chen${t}`);
  const { buyer, order } = await orderFor(1, manager.id, t);
  const db = getDb();
  for (const action of [markOrderPaid, markOrderPickedUp]) {
    const done = await action(
      db,
      { memberId: manager.id },
      {
        orderId: order.id,
      },
    );
    if (!done.ok) throw new Error(JSON.stringify(done));
  }
  // 19:00 UTC is the same Monday in every time zone a chapter is in.
  await db
    .update(storeOrders)
    .set({ pickedUpAt: new Date("2021-03-15T19:00:00Z") })
    .where(eq(storeOrders.id, order.id));

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(
    page.getByRole("heading", { name: `Order ${order.number}`, exact: true }),
  ).toBeVisible();
  await expect(fact(page, "Picked up").first()).toBeVisible();
  await expect(page.getByText("Picked up Mon, Mar 15.")).toBeVisible();
  await shot(page, testInfo, "store-order-page-picked-up");
});

test("Confirm a paid order's page doesn't name someone who runs the store but was removed from the chapter", async ({
  context,
  page,
}) => {
  const t = tag();
  await isolateStoreManagers(true);
  const maya = await makeManager("Maya", `Chen${t}`);
  const gone = await makeManager("Priya", `Raman${t}`);
  const db = getDb();
  // Removing someone leaves their admin row and grants where they were.
  await db.insert(admins).values({ memberId: gone.id });
  await db
    .update(members)
    .set({ removedAt: new Date() })
    .where(eq(members.id, gone.id));
  const { buyer, order } = await orderFor(1, maya.id, t);
  const paid = await markOrderPaid(
    db,
    { memberId: maya.id },
    { orderId: order.id },
  );
  if (!paid.ok) throw new Error(JSON.stringify(paid));

  await signIn(context, buyer.email);
  await page.goto(`/store/orders/${order.id}`);
  await expect(
    page.getByText(`Pick it up from Maya Chen${t}, who runs the store.`),
  ).toBeVisible();
  await expect(page.getByText(`Raman${t}`)).toHaveCount(0);
});
