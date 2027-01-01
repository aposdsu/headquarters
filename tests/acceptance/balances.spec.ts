// Money › Balances: what each member owes and for what. A table from tablets up,
// with one Description column; on phones a list of rows with the totals under
// it, so whoever is taking a payment sees the names first.
//
// Each test makes its own members, type, Treasurer and charges, and narrows the
// list to them with the search field, so no total counts anyone else.
import type { Locator, Page } from "@playwright/test";
import { addDays, dayDate } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { recordPayment } from "../../server/actions/dues.ts";
import { createStoreItem, placeOrder } from "../../server/actions/store.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  balanceLink,
  balanceRow,
  balanceRows,
  balancesBox,
} from "./balances-helpers";
import {
  THIS_TERM,
  arrangeDues,
  arrangeFee,
  makeAccountType,
  makeMember,
  makeTreasurer,
  tag,
} from "./dues-helpers";
import { lockTable } from "./held-navigation-helpers";
import { cutShort, enlarge } from "./large-text-helpers";
import { lineCount, overflowOfBoxes, sidewaysScroll } from "./layout-helpers";
import { officerWith, query } from "./officer-table-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const TERM = seedTerms.fall2026.name;
const DUES = `${TERM} dues`;
const LATE = `Late fee for ${TERM} dues`;
const DUES_DUE = "2099-03-19";

const main = (page: Page) => page.getByRole("main");
const search = (page: Page) =>
  page.getByRole("searchbox", { name: /Search members/ });
const totals = (page: Page) =>
  main(page).getByRole("complementary", { name: "Totals", exact: true });
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function open(page: Page, narrowTo: string) {
  await page.goto("/money");
  await search(page).fill(narrowTo);
}

async function lateFee(memberId: string) {
  await query(
    "insert into late_fees (member_id, term_id, cents, due_on, unpaid_by) values ($1, $2, 1000, '2099-04-10', '2099-04-09')",
    [memberId, THIS_TERM],
  );
}

async function order(memberId: string, item: string, quantity = 1) {
  const manager = await officerWith("manage-the-store");
  const made = await createStoreItem(
    getDb(),
    { memberId: manager.id },
    { name: item, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const placed = await placeOrder(
    getDb(),
    { memberId },
    { itemId: made.data.id, size: "M", quantity },
  );
  if (!placed.ok) throw new Error(JSON.stringify(placed));
}

async function pay(by: { id: string }, memberId: string, amount: string) {
  const r = await recordPayment(
    getDb(),
    { memberId: by.id },
    {
      memberId,
      charge: { kind: "dues", termId: THIS_TERM },
      amount,
      paidOn: "2026-12-01",
    },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

/** A Treasurer and an account type whose dues are $85.00, due far ahead. */
async function setUp(t: string) {
  const type = await makeAccountType(`Balance type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  await arrangeDues(treasurer, type.id, "85.00");
  const member = async (lastName: string) => {
    const m = await makeMember({
      firstName: "Alexandria",
      lastName: `${lastName}${t}`,
      typeId: type.id,
    });
    return { ...m, name: `Alexandria ${lastName}${t}` };
  };
  return { type, treasurer, member };
}

const boxAt = async (part: Locator) => {
  const box = await part.boundingBox();
  expect(box, "it's drawn on the page").not.toBeNull();
  return box!;
};

test("Confirm on a phone Balances is a list with the totals under it, each row the member's name, what they owe by name, the due date with its label and the amount, and the total is the last row", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await setUp(t);
  const many = await member("Many");
  const two = await member("Two");
  const one = await member("One");
  const formal = `Formal ${t}`;
  await arrangeFee(treasurer, {
    name: formal,
    amount: "15.00",
    dueOn: "2099-04-01",
    memberIds: [many.id],
  });
  await lateFee(many.id);
  await order(many.id, `Hoodie ${t}`);
  const today = chapterToday((await getChapterSettings(getDb())).timeZone);
  const soon = addDays(today, 2);
  const retreat = `Retreat ${t}`;
  await arrangeFee(treasurer, {
    name: retreat,
    amount: "12.00",
    dueOn: "2020-01-15",
    memberIds: [two.id],
  });
  await pay(treasurer, one.id, "85.00");
  const shirt = `Shirt ${t}`;
  await arrangeFee(treasurer, {
    name: shirt,
    amount: "5.00",
    dueOn: soon,
    memberIds: [one.id],
  });

  await signIn(context, treasurer.email);
  await open(page, t);

  await expect(page.getByRole("tab", { name: /^Balances/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const box = balancesBox(page);
  await expect(box.getByRole("link")).toHaveCount(3);
  await expect(main(page).getByRole("table")).toHaveCount(0);

  // Largest balance first: $145.00, $97.00, then $5.00.
  const rows = box.getByRole("link");
  await expect(rows.nth(0)).toHaveAccessibleName(many.name);
  await expect(rows.nth(1)).toHaveAccessibleName(two.name);
  await expect(rows.nth(2)).toHaveAccessibleName(one.name);

  // Four things: the first two, oldest due first, then how many more.
  const first = balanceRow(page, many.name);
  const firstLink = balanceLink(page, many.name);
  const items = first.getByRole("listitem");
  await expect(items.nth(0)).toHaveText(`${DUES} · $85.00`);
  await expect(items.nth(1)).toHaveText(`${formal} · $15.00`);
  await expect(first).toContainText("and 2 more");
  await expect(first).not.toContainText(LATE);
  await expect(first).not.toContainText("Store order");
  await expect(first).toContainText(`Due ${dayDate(DUES_DUE)}`);
  await expect(first).toContainText("$145.00");
  await expect(firstLink).toHaveAccessibleDescription(/\$145\.00/);
  await expect(firstLink).toHaveAccessibleDescription(
    new RegExp(escape(formal)),
  );
  await expect(firstLink).toHaveAccessibleDescription(
    new RegExp(escape(`Due ${dayDate(DUES_DUE)}`)),
  );

  // Two things are both named, and something past due says so.
  const second = balanceRow(page, two.name);
  await expect(second.getByRole("listitem")).toHaveText([
    `${retreat} · $12.00`,
    `${DUES} · $85.00`,
  ]);
  await expect(second).not.toContainText(/and \d+ more/);
  await expect(second).toContainText(
    new RegExp(`Overdue\\s*${dayDate("2020-01-15")}`),
  );

  // One thing is named alone: the amount beside it already says how much.
  const third = balanceRow(page, one.name);
  await expect(third.getByRole("listitem")).toHaveText([shirt]);
  await expect(third).toContainText(new RegExp(`Due soon\\s*${dayDate(soon)}`));

  // The name on one line, the due date under it, the amount level with the
  // name at the right.
  const name = first.getByText(many.name, { exact: true });
  expect(await lineCount(name), "lines the name takes").toBe(1);
  const [row, nameAt, dueAt, amountAt] = [
    await boxAt(first),
    await boxAt(name),
    await boxAt(first.getByText(`Due ${dayDate(DUES_DUE)}`)),
    await boxAt(first.getByText("$145.00", { exact: true })),
  ];
  expect(dueAt.y).toBeGreaterThanOrEqual(nameAt.y + nameAt.height - 1);
  expect(amountAt.x).toBeGreaterThanOrEqual(nameAt.x + nameAt.width - 1);
  expect(amountAt.y).toBeLessThan(nameAt.y + nameAt.height);
  expect(row.x + row.width - (amountAt.x + amountAt.width)).toBeLessThanOrEqual(
    20,
  );

  // The total is the list's last row, and the totals' boxes are under the list.
  await expect(box).toContainText(/Total\s*\$247\.00$/);
  const list = await boxAt(box);
  expect((await boxAt(totals(page))).y).toBeGreaterThanOrEqual(
    list.y + list.height,
  );
  await shot(page, testInfo, "balances on a phone");
});

test("Confirm on a phone tapping a row on Balances opens that member's account", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await setUp(t);
  const owes = await member("Tapped");

  await signIn(context, treasurer.email);
  await open(page, t);
  await expect(main(page).getByRole("table")).toHaveCount(0);
  const row = balanceRow(page, owes.name);
  await expect(row).toContainText("$85.00");
  // Away from the name: the whole row is the way in.
  await row.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  const at = await boxAt(row);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height - 6);
  await expect(page).toHaveURL(new RegExp(`/money/members/${owes.id}$`));
  await shot(page, testInfo, "a row opens the account");
});

test("Confirm on a phone Balances cuts nothing off and never scrolls sideways at 390px, at 320px and with text at 200%", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await setUp(t);
  const long = await makeMember({
    firstName: "Alexandria-Cassandra",
    lastName: `Montgomery-Featherstonehaugh ${t}`,
  });
  const owes = await member("Plain");
  await arrangeFee(treasurer, {
    name: `Spring formal banquet, awards night and alumni reception ${t}`,
    amount: "9500.00",
    memberIds: [long.id, owes.id],
  });
  await order(long.id, `Embroidered Quarter-Zip Sweatshirt ${t}`, 2);

  await signIn(context, treasurer.email);
  const check = async (what: string) => {
    const box = balancesBox(page);
    await expect(box.getByRole("link"), what).toHaveCount(2);
    await expect(main(page).getByRole("table"), what).toHaveCount(0);
    expect.soft(await sidewaysScroll(page), what).toBeLessThanOrEqual(0);
    expect
      .soft(await overflowOfBoxes(balanceRows(page).first()), what)
      .toBeLessThanOrEqual(0);
    expect.soft(await cutShort(box), `${what}: cut off`).toEqual([]);
    await shot(page, testInfo, `balances ${what}`);
  };

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await open(page, t);
    await check(`at ${width}px`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, t);
  await enlarge(page, "page");
  await check("with text at 200%");
});

test(
  "Confirm Balances has one Description column that names each thing owed with what is left of it, a late fee as its own item and a store order with what was ordered, under Balance due",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const { treasurer, member } = await setUp(t);
    const many = await member("Many");
    const one = await member("One");
    const paid = await member("Paid");
    const formal = `Formal ${t}`;
    await arrangeFee(treasurer, {
      name: formal,
      amount: "15.00",
      dueOn: "2099-04-01",
      memberIds: [many.id],
    });
    await lateFee(many.id);
    await order(many.id, `Hoodie ${t}`, 2);
    await pay(treasurer, many.id, "30.00");
    await pay(treasurer, paid.id, "85.00");

    await signIn(context, treasurer.email);
    await open(page, t);
    const table = main(page).getByRole("table");
    for (const heading of [/Balance due/, /Description/]) {
      await expect(
        table.getByRole("columnheader", { name: heading }),
      ).toBeVisible();
    }
    for (const gone of ["Owes", "Dues", "Fees", "Store"]) {
      await expect(
        table.getByRole("columnheader", { name: gone, exact: true }),
      ).toHaveCount(0);
    }

    const row = balanceRow(page, many.name);
    await expect(row.getByRole("cell").nth(1)).toHaveText("$150.00");
    await expect(row.getByRole("listitem")).toHaveText([
      `${DUES} · $55.00`,
      `${formal} · $15.00`,
      `${LATE} · $10.00`,
      `Store order: Hoodie ${t}, M × 2 · $70.00`,
    ]);
    await expect(balanceRow(page, one.name).getByRole("listitem")).toHaveText([
      DUES,
    ]);
    const total = balancesBox(page).getByRole("row", { name: /^Total/ });
    await expect(total).toHaveText(/^Total\s*\$235\.00$/);
    await shot(page, testInfo, "balances description column");

    // Nothing owed is a dash, with no list.
    await click(main(page).getByRole("combobox", { name: "Show" }));
    await click(page.getByRole("option", { name: /^Paid up/ }));
    const settled = balanceRow(page, paid.name);
    await expect(settled).toBeVisible();
    await expect(settled.getByRole("listitem")).toHaveCount(0);
    await expect(
      settled.getByRole("cell").filter({ hasText: "–" }),
    ).not.toHaveCount(0);
  },
);

test(
  "Confirm Balances fits beside its totals on a computer and on a tablet without scrolling sideways",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const { type, treasurer } = await setUp(t);
    const long = await makeMember({
      firstName: "Alexandria-Cassandra",
      lastName: `Montgomery-Featherstonehaugh ${t}`,
      typeId: type.id,
    });
    const fee = `Spring formal banquet, awards night and alumni reception ${t}`;
    await arrangeFee(treasurer, {
      name: fee,
      amount: "9500.00",
      dueOn: "2099-04-01",
      memberIds: [long.id],
    });
    await order(long.id, `Embroidered Quarter-Zip Sweatshirt ${t}`, 2);
    await signIn(context, treasurer.email);

    for (const [width, height] of [
      [1600, 900],
      [1280, 800],
      [1024, 800],
      [768, 1024],
    ] as const) {
      await page.setViewportSize({ width, height });
      await open(page, t);
      const table = main(page).getByRole("table");
      const what = `at ${width}px`;
      await expect(
        table.getByRole("columnheader", { name: /Description/ }),
        what,
      ).toBeVisible();
      await expect(table.getByRole("link"), what).toHaveCount(1);
      expect.soft(await sidewaysScroll(page), what).toBeLessThanOrEqual(0);
      expect.soft(await overflowOfBoxes(table), what).toBeLessThanOrEqual(0);
      expect.soft(await cutShort(table), `${what}: cut off`).toEqual([]);
      // Narrower tables keep the due date and status under the name.
      const row = balanceRow(page, long.lastName);
      await expect(row, what).toContainText(dayDate(DUES_DUE));
      await expect(row, what).toContainText(type.name);
      if (width >= 1024) {
        const list = await boxAt(balancesBox(page));
        expect((await boxAt(totals(page))).x, what).toBeGreaterThanOrEqual(
          list.x + list.width,
        );
      }
      if (width === 1600) {
        for (const heading of ["Member", "Next due", "Status"]) {
          await expect(
            table.getByRole("columnheader", { name: heading }),
          ).toBeVisible();
        }
      }
      await shot(page, testInfo, `balances table ${what}`);
    }
  },
);

test("Confirm on a phone Balances' loading shape is five list rows with no column header, at the top of the page with the totals under them", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer } = await setUp(t);
  await signIn(context, treasurer.email);
  // Late fees are read for the list and by nothing around it, so the page stays
  // loading while the table is held.
  const held = await lockTable("late_fees");
  try {
    await page.goto("/money", { waitUntil: "commit" });
    const busy = main(page).locator("[aria-busy]").filter({ visible: true });
    await expect(busy).toHaveCount(1);
    // Each row's avatar is a 40px circle.
    const circles = () =>
      busy.evaluate((el) =>
        [...el.querySelectorAll("*")]
          .filter((part) => {
            const box = part.getBoundingClientRect();
            return (
              Math.round(box.width) === 40 &&
              Math.round(box.height) === 40 &&
              parseFloat(getComputedStyle(part).borderTopLeftRadius) >= 20
            );
          })
          .map((part) => part.getBoundingClientRect().top),
      );
    await expect.poll(async () => (await circles()).length).toBe(5);
    const top = (await boxAt(busy)).y;
    expect(
      (await circles())[0]! - top,
      "no header above the rows",
    ).toBeLessThan(24);
    const title = await boxAt(main(page).getByRole("heading", { level: 1 }));
    expect(
      top - (title.y + title.height),
      "nothing between the title and the rows",
    ).toBeLessThan(48);
    await shot(page, testInfo, "balances loading on a phone");
  } finally {
    await held.release();
  }
});

test("Confirm on Balances a search with no match says No results with Clear filters, which brings the list back", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const { treasurer, member } = await setUp(t);
  const owes = await member("Found");

  await signIn(context, treasurer.email);
  await open(page, `Nobody${t}`);
  const box = balancesBox(page);
  await expect(box.getByText("No results.")).toBeVisible();
  await shot(page, testInfo, "balances no results");
  await click(box.getByRole("button", { name: "Clear filters" }));
  await search(page).fill(t);
  await expect(balanceRow(page, owes.lastName)).toBeVisible();
});
