import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  arrangeEntry,
  makeLedgerKeeper,
  makeMember,
  tag,
} from "./ledger-helpers";
import { choose } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  answerDiscard,
  back,
  discardQuestion,
  expectNoDialog,
  openMoneyByLinks,
} from "./discard-helpers";

// The ledger in the browser at phone and desktop width. What each action does
// with the numbers is in ledger.test.ts.
//
// Names the screens must carry: the Money page's third tab is "Ledger"
// (/money?tab=ledger). "Add entry" (the page's action) opens a dialog with
// "Money in" and "Money out", "Date", "Amount", "Category" (a select whose
// last option is "New category…", which swaps it for a "New category" text
// field), "What it was for", and the buttons "Cancel" and "Add entry". Clicking
// a row opens "Edit entry" with "Save entry" and "Delete entry…", which asks
// "Delete this entry?" and has "Delete entry". Filters are "From", "To" and
// "Category" ("All categories"); on phones they're behind "Filter". The box
// header reads "<n> entries" and its aside "Net $754.50" ("Net −$120.00"); the
// "Total" row follows; "Clear filters" shows when nothing matches. "Download
// CSV" is a text button on tablet and desktop, a 40px icon button on phones.
// Every test makes its own category and dates its entries in 2099 (the filter test, in a year of its own), filtering
// by those dates, so no other test's entries are counted.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const LEDGER = "/money?tab=ledger";

/** Sets From and To (and Category when given), opening the filter panel on phones. */
async function filterBy(
  page: Page,
  { from, to, category }: { from: string; to: string; category?: string },
) {
  if (isPhone(page)) await click(page.getByRole("button", { name: /^Filter/ }));
  const scope = isPhone(page) ? page.getByRole("dialog") : main(page);
  await scope.getByLabel("From", { exact: true }).fill(from);
  await scope.getByLabel("To", { exact: true }).fill(to);
  if (category) await choose(page, "Category", category);
  if (isPhone(page)) await page.keyboard.press("Escape");
}

test("Confirm the Treasurer records money in and money out with a date, amount, category and note, and both are in the ledger with the totals", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  const category = `Cat ${t}`;
  await signIn(context, keeper.email);
  await page.goto(LEDGER);

  const record = async (
    direction: "Money in" | "Money out",
    amount: string,
    note: string,
  ) => {
    await click(
      page.getByRole("button", { name: "Add entry", exact: true }).first(),
    );
    const dialog = page.getByRole("dialog");
    await click(dialog.getByRole("radio", { name: direction }));
    await dialog.getByLabel("Date").fill("2099-03-04");
    await dialog.getByRole("textbox", { name: "Amount" }).fill(amount);
    await choose(page, "Category", "New category…");
    await dialog.getByLabel("New category").fill(category);
    await dialog.getByLabel("What it was for").fill(note);
    await click(dialog.getByRole("button", { name: "Add entry" }));
    await expect(dialog).toBeHidden();
  };
  await record("Money in", "342.50", `Car wash ${t}`);
  await record("Money out", "120", `Banners ${t}`);

  await filterBy(page, { from: "2099-01-01", to: "2099-12-31", category });
  await expect(main(page).getByText("2 entries")).toBeVisible();
  await expect(main(page).getByText("Net $222.50")).toBeVisible();
  await expect(main(page).getByText(`Car wash ${t}`)).toBeVisible();
  await expect(main(page).getByText(`Banners ${t}`)).toBeVisible();
  await shot(page, testInfo, "ledger with an entry in and out");
});

test("Confirm the Add entry dialog asks for money in or out, and refuses a bad amount with the words to fix it, keeping what was typed", async ({
  context,
  page,
}) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await signIn(context, keeper.email);
  await page.goto(LEDGER);
  await click(
    page.getByRole("button", { name: "Add entry", exact: true }).first(),
  );
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What it was for").fill(`Kept note ${t}`);
  await click(dialog.getByRole("button", { name: "Add entry" }));
  await expect(dialog.getByText("Choose money in or money out.")).toBeVisible();
  await click(dialog.getByRole("radio", { name: "Money out" }));
  await dialog.getByRole("textbox", { name: "Amount" }).fill("19.999");
  await click(dialog.getByRole("button", { name: "Add entry" }));
  await expect(
    dialog.getByText("Enter dollars and cents, like 85.00."),
  ).toBeVisible();
  await expect(dialog.getByLabel("What it was for")).toHaveValue(
    `Kept note ${t}`,
  );
});

test("Confirm opening an entry lets the Treasurer change it, and deleting it asks first and then takes it off the ledger, while a cancelled delete keeps a changed note that closing then asks about, the browser's Back on the delete question over a changed entry asks too, and leaves the page over an unchanged one", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  const category = `Edit ${t}`;
  await arrangeEntry(keeper, {
    direction: "out",
    date: "2099-03-04",
    amount: "120.00",
    category,
    note: `Paper ${t}`,
  });
  await signIn(context, keeper.email);
  await openMoneyByLinks(page, "Ledger");
  await filterBy(page, { from: "2099-01-01", to: "2099-12-31", category });
  await click(main(page).getByText(`Paper ${t}`));
  const dialog = page.getByRole("dialog", { name: "Edit entry" });
  await dialog.getByRole("textbox", { name: "Amount" }).fill("125.50");
  await click(dialog.getByRole("button", { name: "Save entry" }));
  await expect(dialog).toBeHidden();
  await expect(main(page).getByText("Net −$125.50")).toBeVisible();

  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  const note = dialog.getByLabel("What it was for");
  await click(main(page).getByText(`Paper ${t}`));
  await note.fill(`Card stock ${t}`);
  await click(dialog.getByRole("button", { name: "Delete entry…" }));
  await expect(confirm.getByText("Delete this entry?")).toBeVisible();
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(note).toHaveValue(`Card stock ${t}`);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(note).toHaveValue(`Card stock ${t}`);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);

  const address = page.url();
  const question = confirm.getByText("Delete this entry?");
  const remove = dialog.getByRole("button", { name: "Delete entry…" });
  await click(main(page).getByText(`Paper ${t}`));
  await note.fill(`Card stock ${t}`);
  await click(remove);
  await expect(question).toBeVisible();
  await back(page);
  await expect(discardQuestion(page)).toBeVisible();
  await expect(page).toHaveURL(address);
  await answerDiscard(page, "Keep editing");
  await expect(question).toBeVisible();
  // Escape there goes back to the form without asking.
  await page.keyboard.press("Escape");
  await expect(note).toHaveValue(`Card stock ${t}`);
  await expect(discardQuestion(page)).toHaveCount(0);
  await click(remove);
  await expect(question).toBeVisible();
  await back(page);
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await expect(page).toHaveURL(address);
  // Neither saved nor deleted.
  await expect(main(page).getByText(`Paper ${t}`)).toBeVisible();

  // Nothing changed: Back leaves the page.
  await click(main(page).getByText(`Paper ${t}`));
  await click(remove);
  await expect(question).toBeVisible();
  await back(page);
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await expectNoDialog(page);

  await openMoneyByLinks(page, "Ledger");
  await filterBy(page, { from: "2099-01-01", to: "2099-12-31", category });
  await click(main(page).getByText(`Paper ${t}`));
  await click(dialog.getByRole("button", { name: "Delete entry…" }));
  await expect(confirm.getByText("Delete this entry?")).toBeVisible();
  await shot(page, testInfo, "delete entry confirmation");
  await click(confirm.getByRole("button", { name: "Delete entry" }).last());
  await expect(main(page).getByText(`Paper ${t}`)).toHaveCount(0);
  await expect(
    main(page).getByText("Nothing matches these filters."),
  ).toBeVisible();
});

test("Confirm filtering by dates and by category updates the entry count, the net and the Total row, and Clear filters brings them back", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  // A year no other test or run uses, so the date-only steps count just these entries.
  const y = 3000 + (parseInt(t.slice(0, 5), 16) % 6000);
  const a = `Alpha ${t}`;
  const b = `Beta ${t}`;
  const entry = (
    direction: "in" | "out",
    date: string,
    amount: string,
    category: string,
  ) =>
    arrangeEntry(keeper, {
      direction,
      date,
      amount,
      category,
      note: `${category} ${direction} ${date}`,
    });
  await entry("in", `${y}-02-10`, "100.00", a);
  await entry("out", `${y}-02-11`, "30.00", a);
  await entry("in", `${y}-06-10`, "50.00", b);

  await signIn(context, keeper.email);
  await page.goto(LEDGER);
  await filterBy(page, { from: `${y}-01-01`, to: `${y}-12-31` });
  await expect(main(page).getByText("3 entries")).toBeVisible();
  await expect(main(page).getByText("Net $120.00")).toBeVisible();

  await filterBy(page, { from: `${y}-01-01`, to: `${y}-03-31` });
  await expect(main(page).getByText("2 entries")).toBeVisible();
  await expect(main(page).getByText("Net $70.00")).toBeVisible();
  const total = main(page).getByRole("row", { name: /^Total/ });
  if (isPhone(page)) await expect(total).toContainText("$70.00");
  else {
    await expect(total).toContainText("$100.00");
    await expect(total).toContainText("$30.00");
  }
  await shot(page, testInfo, "ledger filtered by dates");

  await filterBy(page, { from: `${y}-01-01`, to: `${y}-12-31`, category: b });
  await expect(
    main(page).getByText("1 entry").or(main(page).getByText("1 entries")),
  ).toBeVisible();
  await expect(main(page).getByText("Net $50.00")).toBeVisible();

  await filterBy(page, { from: `${y}-01-01`, to: `${y}-01-31`, category: b });
  await expect(
    main(page).getByText("Nothing matches these filters."),
  ).toBeVisible();
  await click(main(page).getByRole("button", { name: "Clear filters" }));
  await expect(
    main(page).getByText("Nothing matches these filters."),
  ).toHaveCount(0);
});

test("Confirm Download CSV gives a file of exactly the entries the filters show, named for the dates, with a Downloaded toast", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  const category = `Csv ${t}`;
  await arrangeEntry(keeper, {
    direction: "in",
    date: "2099-02-10",
    amount: "342.50",
    category,
    note: `Shown ${t}`,
  });
  await arrangeEntry(keeper, {
    direction: "out",
    date: "2099-08-10",
    amount: "9.00",
    category,
    note: `Hidden ${t}`,
  });

  await signIn(context, keeper.email);
  await page.goto(LEDGER);
  await filterBy(page, { from: "2099-02-01", to: "2099-02-28", category });
  await expect(main(page).getByText(`Shown ${t}`)).toBeVisible();

  const button = page.getByRole("button", {
    name: "Download CSV",
    exact: true,
  });
  if (isPhone(page)) {
    const box = (await button.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([40, 40]);
  }
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(button),
  ]);
  expect(download.suggestedFilename()).toBe(
    "ledger-2099-02-01-to-2099-02-28.csv",
  );
  await expect(
    page.getByText("Downloaded ledger-2099-02-01-to-2099-02-28.csv."),
  ).toBeVisible();
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain(`Shown ${t}`);
  expect(csv).toContain("342.50");
  expect(csv).not.toContain(`Hidden ${t}`);
  await shot(page, testInfo, "ledger downloaded");
});

test("Confirm an officer with Manage the ledger but not Download CSVs sees the ledger with no Download CSV button", async ({
  context,
  page,
}) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`, { download: false });
  await signIn(context, keeper.email);
  await page.goto(LEDGER);
  // The Ledger is their only Money tab, so no tab row is drawn; the page's
  // action and the box's count show the ledger is there.
  await expect(
    page.getByRole("button", { name: "Add entry", exact: true }).first(),
  ).toBeVisible();
  await expect(main(page).getByText(/\d+ entr(y|ies)/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download CSV" })).toHaveCount(
    0,
  );
});

test("Confirm a member without Manage the ledger has no Ledger tab and sees no entries, even by the address", async ({
  context,
  page,
}) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  const secret = `Private ${t}`;
  await arrangeEntry(keeper, {
    direction: "in",
    date: "2099-02-10",
    amount: "5.00",
    category: `Hid ${t}`,
    note: secret,
  });
  const plain = await makeMember({ lastName: `Plain${t}`, signIn: true });

  await signIn(context, plain.email);
  await page.goto(LEDGER);
  await expect(page.getByRole("tab", { name: "Ledger" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add entry" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(secret);
});

test("Confirm a tablet's ledger filters share one line with Download CSV at the page's right edge", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  await signIn(context, keeper.email);
  const scope = main(page);
  const category = scope.getByRole("combobox", { name: "Category" });
  const download = scope.getByRole("button", {
    name: "Download CSV",
    exact: true,
  });

  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(LEDGER);
  await expect(download).toBeVisible();
  const middle = async (target: typeof category) => {
    const box = (await target.boundingBox())!;
    return box.y + box.height / 2;
  };
  const line = await middle(category);
  for (const [name, target] of [
    ["From", scope.getByLabel("From", { exact: true })],
    ["To", scope.getByLabel("To", { exact: true })],
    ["Download CSV", download],
  ] as const) {
    expect
      .soft(
        Math.abs((await middle(target)) - line),
        `${name} on Category's line`,
      )
      .toBeLessThanOrEqual(4);
  }
  const edge = await scope.evaluate(
    (el) =>
      el.getBoundingClientRect().right -
      parseFloat(getComputedStyle(el).paddingRight),
  );
  const button = (await download.boundingBox())!;
  expect
    .soft(
      Math.abs(button.x + button.width - edge),
      "Download CSV ends at the page's right edge",
    )
    .toBeLessThanOrEqual(1);
  expect((await category.boundingBox())!.width).toBeLessThan(200);
  await shot(page, testInfo, "tablet-ledger-filters-768");

  await page.setViewportSize({ width: 1023, height: 900 });
  await page.goto(LEDGER);
  await expect(download).toBeVisible();
  expect((await category.boundingBox())!.width).toBe(200);
  await shot(page, testInfo, "tablet-ledger-filters-1023");
});
