import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  createStoreItem,
  markOrderPaid,
  markOrderPickedUp,
  placeOrder,
} from "../../server/actions/store.ts";
import { grants, rolePermissions, roles } from "../../server/db/schema.ts";
import { THIS_TERM, makeMember, makeTreasurer, tag } from "./dues-helpers";
import { grantOnly } from "./invitations-helpers";
import { overflowOfBoxes, sidewaysScroll } from "./layout-helpers";
import { click, isPhone, needsDatabase, openMenu, shot } from "./shell-helpers";

// The chapter store, in the browser at phone and desktop width. What each
// action does is in store.test.ts.
//
// Names the screens must carry (the Treasurer here is anyone who can manage the
// store, a permission that is separate from managing dues and fees): "Store" in the menu, leading to /store. The store page has the item
// tiles (each a link named for the item) and, for the Treasurer, "New item" and
// the tabs "Items" and "Orders". An item page has "Size" (choices named by size,
// as radios or buttons), a "Quantity" field and an "Order" button. Placing an
// order opens the order page with the heading "Order <number> placed" and the
// labelled facts "Pay", "To" and "Note". The Treasurer's Orders tab has a "Show"
// select ("Not paid", "Paid", "Picked up", "All", each with a count in its list
// but not once chosen) in a box named "Orders", and table
// rows holding the member's name, the item and size, the status and a "Mark
// paid" or "Mark picked up" button. The item form has "Name", "Description",
// "Size" and "Price" fields per size, "Add size", "One size only" and
// "Create item". The order page of an unpaid order
// has a "Cancel order" button (assumed copy, matched loosely) that opens a confirm
// dialog with its own "Cancel order" button; a paid order's page has none.
//
// Manual check: the photo field on the item form (needs a real upload).

needsDatabase();

/** A member with a sign-in whose only grant is "Manage the store", this term. */
async function makeStoreManager(lastName: string) {
  const db = getDb();
  const manager = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Store ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-store" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: manager.id });
  return manager;
}

const CHOICES = {
  "not-paid": "Not paid",
  paid: "Paid",
  "picked-up": "Picked up",
  all: "All",
};

/** A "Show" option, whatever count it carries: it changes when an order is marked. */
const choiceOption = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("option", { name: new RegExp(`^${name} \\([\\d,]+\\)$`) });

async function show(
  page: import("@playwright/test").Page,
  value: keyof typeof CHOICES,
) {
  await click(page.getByRole("combobox", { name: "Show", exact: true }));
  await click(choiceOption(page, CHOICES[value]));
}

/** The numbers standing on the "Show" select's line, to its right. */
async function countsBeside(box: import("@playwright/test").Locator) {
  const select = box.getByRole("combobox", { name: "Show", exact: true });
  const at = (await select.boundingBox())!;
  const found: string[] = [];
  for (const number of await box.getByText(/^\s*[\d,]+\s*$/).all()) {
    const n = await number.boundingBox();
    if (!n) continue;
    const middle = n.y + n.height / 2;
    if (middle > at.y && middle < at.y + at.height && n.x >= at.x + at.width)
      found.push((await number.innerText()).trim());
  }
  return found;
}

async function seedItem(treasurerId: string, name: string) {
  const r = await createStoreItem(
    getDb(),
    { memberId: treasurerId },
    {
      name,
      sizes: [
        { size: "M", price: "35.00" },
        { size: "XL", price: "40.00" },
      ],
    },
  );
  if (!r.ok) throw new Error(`createStoreItem: ${JSON.stringify(r)}`);
  return r.data.id as string;
}

test("Confirm the Treasurer adds an item with sizes and prices and a member then sees it in the store", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Shopper${t}`, signIn: true });
  const name = `Zebra scarf ${t}`;

  await signIn(context, treasurer.email);
  await page.goto("/store");
  await click(
    page
      .getByRole("link", { name: "New item" })
      .or(page.getByRole("button", { name: "New item" }))
      .first(),
  );
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Description").fill("Warm and striped.");
  await page.getByLabel("Size").first().fill("S");
  await page.getByLabel("Price").first().fill("20");
  await click(page.getByRole("button", { name: "Add size" }));
  await page.getByLabel("Size").nth(1).fill("L");
  await page.getByLabel("Price").nth(1).fill("25");
  await click(page.getByRole("button", { name: "Create item" }));
  await expect(page.getByText("Item created.")).toBeVisible();

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/store");
  const tile = page.getByRole("link", { name: new RegExp(name) });
  await expect(tile).toBeVisible();
  await expect(tile).toContainText("$20.00");
  await expect(tile).toContainText("$25.00");
  await shot(page, testInfo, "store-item-added");
});

test("Confirm a member orders an item in a size, the order is unpaid, and the order page shows how to pay on Venmo without taking a payment", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Buyer${t}`, signIn: true });
  const name = `Hoodie ${t}`;
  await seedItem(treasurer.id, name);

  await signIn(context, member.email);
  await page.goto("/store");
  await click(page.getByRole("link", { name: new RegExp(name) }));
  await click(
    page
      .getByRole("radio", { name: "XL" })
      .or(page.getByRole("button", { name: "XL", exact: true })),
  );
  await page.getByLabel("Quantity").fill("2");
  await click(page.getByRole("button", { name: /^Order/ }));

  const heading = page.getByRole("heading", { name: /^Order \d+ placed$/ });
  await expect(heading).toBeVisible();
  const number = /\d+/.exec((await heading.textContent()) ?? "")![0];
  await expect(page.getByText("Pay for it on Venmo.")).toBeVisible();
  await expect(page.getByText("$80.00").first()).toBeVisible();
  await expect(page.getByText(`Order ${number}`).first()).toBeVisible();
  await expect(page.getByLabel(/card number/i)).toHaveCount(0);
  await shot(page, testInfo, "store-order-placed");

  await page.goto("/store");
  const mine = page.getByRole("listitem").filter({ hasText: name });
  await expect(mine).toContainText("Not paid");
  await expect(mine).toContainText("XL");
});

test("Confirm ordering without choosing a size asks for one and saves nothing", async ({
  context,
  page,
}) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Undecided${t}`, signIn: true });
  const name = `Cap ${t}`;
  await seedItem(treasurer.id, name);

  await signIn(context, member.email);
  await page.goto("/store");
  await click(page.getByRole("link", { name: new RegExp(name) }));
  await click(page.getByRole("button", { name: /^Order/ }));
  await expect(page.getByText("Choose a size.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /placed$/ })).toHaveCount(0);
});

test("Confirm the Treasurer marks an order paid, the member is notified and sees it paid, and the Treasurer then marks it picked up", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({
    firstName: "Jordan",
    lastName: `Payer${t}`,
    signIn: true,
  });
  const name = `Tote ${t}`;
  const itemId = await seedItem(treasurer.id, name);
  const placed = await placeOrder(
    getDb(),
    { memberId: member.id },
    { itemId, size: "M", quantity: 1 },
  );
  if (!placed.ok) throw new Error(JSON.stringify(placed));

  await signIn(context, treasurer.email);
  await page.goto("/store");
  await click(page.getByRole("tab", { name: /^Orders/ }));
  const ownRow = () => page.getByRole("row").filter({ hasText: `Payer${t}` });
  await expect(ownRow()).toContainText(name);
  await expect(ownRow()).toContainText("M");
  await expect(ownRow()).toContainText("$35.00");
  // Only "All" says each order's status: every other choice is one status.
  await show(page, "all");
  await expect(ownRow()).toContainText("Not paid");
  await show(page, "not-paid");
  await expect(ownRow()).toContainText(name);
  await shot(page, testInfo, "store-orders-list");
  await click(ownRow().getByRole("button", { name: "Mark paid" }));
  await expect(page.getByText(/^Marked paid\./)).toBeVisible();

  await show(page, "paid");
  await expect(ownRow()).toContainText(name);
  await show(page, "all");
  await expect(ownRow()).toContainText("Paid");
  await show(page, "paid");
  await click(ownRow().getByRole("button", { name: "Mark picked up" }));
  await show(page, "picked-up");
  await expect(ownRow()).toContainText(name);
  await show(page, "all");
  await expect(ownRow()).toContainText("Picked up");

  await context.clearCookies();
  await signIn(context, member.email);
  await page.goto("/notifications");
  await expect(
    page.getByRole("main").getByRole("listitem").filter({ hasText: /paid/i }),
  ).toBeVisible();
  await page.goto("/store");
  await expect(
    page.getByRole("listitem").filter({ hasText: name }),
  ).toContainText("Picked up");
});

test("Confirm a member sees the Store in the menu and a plain member has no orders tab", async ({
  context,
  page,
}) => {
  const t = tag();
  const member = await makeMember({ lastName: `Plain${t}`, signIn: true });
  await signIn(context, member.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(
    menu.getByRole("link", { name: "Store", exact: true }),
  ).toBeVisible();
  await page.goto("/store");
  await expect(page.getByRole("tab", { name: /^Orders/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New item" })).toHaveCount(0);
});

test("Confirm a member cancels their own unpaid order from the order page and it leaves Your orders, and a paid order has no cancel button", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Changer${t}`, signIn: true });
  const name = `Beanie ${t}`;
  const itemId = await seedItem(treasurer.id, name);
  const mk = async () => {
    const r = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId, size: "M", quantity: 1 },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data.id as string;
  };
  const doomed = await mk();
  const paid = await mk();
  await markOrderPaid(getDb(), { memberId: treasurer.id }, { orderId: paid });

  await signIn(context, member.email);
  await page.goto("/store");
  const rows = page.getByRole("listitem").filter({ hasText: name });
  await expect(rows).toHaveCount(2);

  await page.goto(`/store/orders/${paid}`);
  await expect(page.getByRole("button", { name: /Cancel order/ })).toHaveCount(
    0,
  );

  await page.goto(`/store/orders/${doomed}`);
  await click(page.getByRole("button", { name: /Cancel order/ }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await shot(page, testInfo, "store-cancel-order");
  await click(dialog.getByRole("button", { name: /Cancel order/ }));
  await expect(page.getByText(/^Order \d+ cancelled\.$/)).toBeVisible();

  await page.goto("/store");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Paid");
  await page.goto(`/store/orders/${doomed}`);
  await expect(
    page.getByRole("heading", { name: /no longer available/i }),
  ).toBeVisible();
});

test("Confirm someone with Manage dues and fees but not Manage the store has no Orders tab or New item and can't open the orders list", async ({
  context,
  page,
}) => {
  const t = tag();
  const duesOnly = await makeTreasurer(`DuesOnly${t}`);
  await signIn(context, duesOnly.email);
  await page.goto("/store");
  await expect(page.getByRole("tab", { name: /^Orders/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New item" })).toHaveCount(0);
});

// These two run one after the other: the phone's order has a name too long to
// wrap, which would widen the unpaid orders table the tablet one measures.
test.describe(() => {
  test.describe.configure({ mode: "default" });

  test("Confirm a tablet's unpaid orders fit their box, with each row's More button inside it", async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), "Sets its own width");
    const t = tag();
    const treasurer = await makeStoreManager(`Treasurer${t}`);
    // The tag is its own word, so it never widens the name's longest one.
    const last = `Vanderbilt-Featherstonehaugh ${t}`;
    const member = await makeMember({
      firstName: "Anastasia-Gabrielle",
      lastName: last,
      signIn: true,
    });
    const item = await createStoreItem(
      getDb(),
      { memberId: treasurer.id },
      {
        name: `Embroidered Quarter-Zip Pullover Sweatshirt ${t}`,
        sizes: [{ size: "XL", price: "1250.00" }],
      },
    );
    if (!item.ok) throw new Error(`createStoreItem: ${JSON.stringify(item)}`);
    const placed = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId: item.data.id, size: "XL", quantity: 1 },
    );
    if (!placed.ok) throw new Error(JSON.stringify(placed));

    await signIn(context, treasurer.email);
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto("/store");
    await click(page.getByRole("tab", { name: /^Orders/ }));
    await show(page, "not-paid");
    const own = page.getByRole("row").filter({ hasText: last });
    await expect(own).toContainText("$1,250.00");

    const table = page.getByRole("main").getByRole("table");
    expect
      .soft(await overflowOfBoxes(table), "the table is wider than its box")
      .toBeLessThanOrEqual(0);
    const more = own.getByRole("button", { name: /^More for order \d+$/ });
    const button = (await more.boundingBox())!;
    // The box's inner right edge, which is what cuts the table off.
    const edge = await table.evaluate((el) => {
      const box = el.parentElement!;
      return (
        box.getBoundingClientRect().left + box.clientLeft + box.clientWidth
      );
    });
    expect
      .soft(button.x + button.width, "the More button ends inside the box")
      .toBeLessThanOrEqual(edge);
    await shot(page, testInfo, "tablet-unpaid-orders");
  });

  test("Confirm a phone's orders table scrolls inside its box, never the whole page", async ({
    context,
    page,
  }, testInfo) => {
    test.skip(isPhone(page), "Sets its own width");
    const t = tag();
    const treasurer = await makeStoreManager(`Treasurer${t}`);
    const member = await makeMember({
      firstName: "Anastasia-Gabrielle",
      lastName: `Featherstonehaughvanderbiltworthington ${t}`,
      signIn: true,
    });
    const itemId = await seedItem(treasurer.id, `Quarter-Zip Sweatshirt ${t}`);
    const placed = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId, size: "XL", quantity: 1 },
    );
    if (!placed.ok) throw new Error(JSON.stringify(placed));

    try {
      await signIn(context, treasurer.email);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/store");
      await click(page.getByRole("tab", { name: /^Orders/ }));
      await expect(page.getByRole("row").filter({ hasText: t })).toBeVisible();
      expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
      await shot(page, testInfo, "phone-orders-table");
    } finally {
      // Left unpaid, it would stay in that list for every test after this one.
      await getDb().$client.query(
        "delete from store_orders where member_id = $1",
        [member.id],
      );
    }
  });
});

test("Confirm an item with an order says it can't be deleted on its edit page, and one with no orders offers Delete item", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Buyer${t}`, signIn: true });
  const ordered = await seedItem(treasurer.id, `Ordered hoodie ${t}`);
  const untouched = await seedItem(treasurer.id, `Untouched hoodie ${t}`);
  const placed = await placeOrder(
    getDb(),
    { memberId: member.id },
    { itemId: ordered, size: "M", quantity: 1 },
  );
  if (!placed.ok) throw new Error(`placeOrder: ${JSON.stringify(placed)}`);

  await signIn(context, treasurer.email);
  const note = page.getByText(
    "This item has orders, so it can be hidden but not deleted.",
  );
  const remove = page.getByRole("button", { name: "Delete item…" });

  await page.goto(`/store/${ordered}/edit`);
  await expect(note).toBeVisible();
  await expect(remove).toHaveCount(0);
  await shot(page, testInfo, "store-item-with-orders");

  await page.goto(`/store/${untouched}/edit`);
  await expect(remove).toBeVisible();
  await expect(note).toHaveCount(0);
});

test("Confirm the orders box has no title and Show names its choice without a count, giving a count beside it only for a choice the Orders tab doesn't count", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const member = await makeMember({ lastName: `Counter${t}`, signIn: true });
  const itemId = await seedItem(treasurer.id, `Scarf ${t}`);
  const order = async () => {
    const r = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId, size: "M", quantity: 1 },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data.id as string;
  };
  await order();
  await markOrderPaid(
    getDb(),
    { memberId: treasurer.id },
    { orderId: await order() },
  );

  await signIn(context, treasurer.email);
  await page.goto("/store");
  await click(page.getByRole("tab", { name: /^Orders/ }));
  const main = page.getByRole("main");
  const box = main.getByRole("region", { name: "Orders", exact: true });
  await expect(box.getByRole("row").filter({ hasText: t })).toBeVisible();
  await expect(box.getByRole("heading")).toHaveCount(0);
  await expect(main.getByText("Show", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Orders/ })).toHaveText(
    /^Orders\s*[\d,]+$/,
  );

  const select = box.getByRole("combobox", { name: "Show", exact: true });
  await expect(select).toHaveText(/^\s*Not paid\s*$/);
  const countBeside = async () => (await countsBeside(box)).length > 0;
  await expect.poll(countBeside).toBe(false);

  await click(select);
  for (const name of Object.values(CHOICES)) {
    await expect(choiceOption(page, name)).toBeVisible();
  }
  await click(choiceOption(page, "Paid"));
  await expect(select).toHaveText(/^\s*Paid\s*$/);
  await expect(box.getByRole("row").filter({ hasText: t })).toBeVisible();
  await expect.poll(countBeside).toBe(true);
  await shot(page, testInfo, "store-orders-paid-count");

  await show(page, "not-paid");
  await expect(select).toHaveText(/^\s*Not paid\s*$/);
  await expect.poll(countBeside).toBe(false);
});

test("Confirm opening a single order from its link counts only the order it lists", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  const itemId = await seedItem(treasurer.id, `Beanie ${t}`);
  // Two orders, so a count of every order can't read the same as the one row.
  const order = async (lastName: string) => {
    const member = await makeMember({ lastName, signIn: true });
    const r = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId, size: "M", quantity: 1 },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.data.id as string;
  };
  const linked = await order(`Linked${t}`);
  await order(`Other${t}`);

  await signIn(context, treasurer.email);
  await page.goto(`/store?tab=orders&order=${linked}`);
  const box = page
    .getByRole("main")
    .getByRole("region", { name: "Orders", exact: true });
  const rows = box.getByRole("row").filter({ hasText: t });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`Linked${t}`);
  // Every row but the headings' is the linked order.
  await expect(box.getByRole("row")).toHaveCount(2);
  await expect(
    box.getByRole("combobox", { name: "Show", exact: true }),
  ).toHaveText(/^\s*All\s*$/);
  await expect.poll(() => countsBeside(box)).toEqual(["1"]);
  await shot(page, testInfo, "store-single-order-count");
});

/**
 * A Treasurer who reached one order by its link on the member's money account,
 * with other orders in every status beside it in the full list.
 */
async function openOneOrderFromAccount(
  context: import("@playwright/test").BrowserContext,
  page: import("@playwright/test").Page,
) {
  const t = tag();
  const treasurer = await makeStoreManager(`Treasurer${t}`);
  await grantOnly(treasurer.id, "manage-dues-and-fees");
  const itemName = `Windbreaker ${t}`;
  const itemId = await seedItem(treasurer.id, itemName);
  const actor = { memberId: treasurer.id };
  const order = async (lastName: string) => {
    const member = await makeMember({ lastName, signIn: true });
    const r = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId, size: "M", quantity: 1 },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
    return { memberId: member.id, orderId: r.data.id as string };
  };
  const linked = await order(`Linked${t}`);
  await order(`Waiting${t}`);
  const paid = await order(`Settled${t}`);
  const done = await order(`Collected${t}`);
  for (const o of [paid, done]) {
    const r = await markOrderPaid(getDb(), actor, { orderId: o.orderId });
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
  const picked = await markOrderPickedUp(getDb(), actor, {
    orderId: done.orderId,
  });
  if (!picked.ok) throw new Error(JSON.stringify(picked));

  const box = page
    .getByRole("main")
    .getByRole("region", { name: "Orders", exact: true });
  const select = box.getByRole("combobox", { name: "Show", exact: true });
  const rows = box.getByRole("row").filter({ hasText: t });
  /** Which of this test's four buyers the list holds, in no order. */
  const listed = () =>
    expect.poll(async () =>
      (await rows.allInnerTexts())
        .map(
          (text) => text.match(/(Linked|Waiting|Settled|Collected)(?=\w)/)![1],
        )
        .sort(),
    );
  const onlyTheLinked = async () => {
    await expect(page).toHaveURL(new RegExp(`order=${linked.orderId}`));
    await listed().toEqual(["Linked"]);
    await expect(box.getByRole("row")).toHaveCount(2);
    await expect(select).toHaveText(/^\s*All\s*$/);
  };

  await signIn(context, treasurer.email);
  await page.goto(`/money/members/${linked.memberId}`);
  await click(
    page.getByRole("main").getByRole("link", { name: new RegExp(itemName) }),
  );
  await onlyTheLinked();
  return { t, box, select, listed, onlyTheLinked };
}

const EVERY_ORDER = ["Collected", "Linked", "Settled", "Waiting"];

for (const [choice, buyers] of [
  ["all", EVERY_ORDER],
  ["not-paid", ["Linked", "Waiting"]],
  ["paid", ["Settled"]],
  ["picked-up", ["Collected"]],
] as const) {
  test(`Confirm choosing ${CHOICES[choice]} under Show while one order is open lists that choice, and Back returns to the one order`, async ({
    context,
    page,
  }, testInfo) => {
    const { select, listed, onlyTheLinked } = await openOneOrderFromAccount(
      context,
      page,
    );

    await show(page, choice);
    await expect(page).not.toHaveURL(/[?&]order=/);
    await listed().toEqual([...buyers]);
    await expect(select).toHaveText(new RegExp(`^\\s*${CHOICES[choice]}\\s*$`));
    await shot(page, testInfo, `store-show-${choice}-from-one-order`);

    await page.goBack();
    await onlyTheLinked();
  });
}

test("Confirm switching from one open order to Items and back to Orders lists every order waiting to be paid", async ({
  context,
  page,
}, testInfo) => {
  const { select, listed } = await openOneOrderFromAccount(context, page);

  await click(page.getByRole("tab", { name: /^Items/ }));
  await expect(page).not.toHaveURL(/tab=orders/);
  await click(page.getByRole("tab", { name: /^Orders/ }));
  await expect(page).toHaveURL(/tab=orders/);
  await listed().toEqual(["Linked", "Waiting"]);
  await expect(select).toHaveText(/^\s*Not paid\s*$/);
  await expect(page).not.toHaveURL(/[?&]order=/);
  await shot(page, testInfo, "store-orders-after-items");
});
