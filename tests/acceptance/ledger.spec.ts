import { readFile } from "node:fs/promises";
import type { Locator, Page, Route } from "@playwright/test";
import { addEntry } from "../../server/actions/ledger.ts";
import { createStoreItem, placeOrder } from "../../server/actions/store.ts";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  ledgerEntries,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { balanceLink } from "./balances-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { test, expect } from "../support/test";
import { arrangeBudget, makeBudgetGroup } from "./budgets-helpers";
import {
  THIS_TERM,
  arrangeDues,
  makeAccountType,
  makeTreasurer,
} from "./dues-helpers";
import { lineCount } from "./layout-helpers";
import {
  arrangeEntry,
  makeLedgerKeeper,
  makeMember,
  tag,
} from "./ledger-helpers";
import { watchLoads } from "./load-helpers";
import { choose } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot, showMore } from "./shell-helpers";
import { query } from "./officer-table-helpers";
import { slugOf } from "./reports-helpers";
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
// field), "Description", and the buttons "Cancel" and "Add entry". Clicking
// a row opens "Edit entry" with "Save entry" and "Delete entry…", which asks
// "Delete this entry?" and has "Delete entry". Filters are "From", "To" and
// "Category" ("All categories"); on phones they're behind "Filter". The box
// header reads "<n> entries" and its aside "Net $754.50" ("Net −$120.00"); the
// "Total" row follows; "Clear filters" shows when nothing matches. "Download
// CSV" is a text button on tablet and desktop, a 36px icon button on phones.
// Every test makes its own category and dates its entries in 2099 (the filter test, in a year of its own), filtering
// by those dates, so no other test's entries are counted.
//
// The ledger shows 50 entries to start. Phones add 50 more with "Show more",
// kept in the address as ?show=100. Tablet and desktop page the table: "Rows per
// page" (25, 50 or 100), "1–50 of 120", "Previous" and "Next", kept as ?page=2
// and ?size=25. Changing a filter drops page and show and keeps size. A phone
// given ?page=3 still shows from the first entry, and a page past the last shows
// the last. "Clear filters" is a link with the chips (phones) or beside the
// filters; the one under "No results." is a button.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
/** An entry's note where it shows: the page also holds it for the other width. */
const noteShown = (page: Page, note: string) =>
  main(page).getByText(note).filter({ visible: true });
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
  // A date is asked for a moment after it's changed: wait for the list of
  // these dates, so nothing is checked against the one before it.
  await expect
    .poll(() => new URL(page.url()).searchParams.get("from"))
    .toBe(from);
  await expect.poll(() => new URL(page.url()).searchParams.get("to")).toBe(to);
  if (category) {
    await choose(page, "Category", category);
    await expect
      .poll(() => new URL(page.url()).searchParams.get("category"))
      .toBe(category);
  }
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
    await dialog.getByLabel("Description").fill(note);
    await click(dialog.getByRole("button", { name: "Add entry" }));
    await expect(dialog).toBeHidden();
  };
  await record("Money in", "342.50", `Car wash ${t}`);
  await record("Money out", "120", `Banners ${t}`);

  await filterBy(page, { from: "2099-01-01", to: "2099-12-31", category });
  await expect(main(page).getByText("2 entries")).toBeVisible();
  await expect(main(page).getByText("Net $222.50")).toBeVisible();
  await expect(noteShown(page, `Car wash ${t}`)).toBeVisible();
  await expect(noteShown(page, `Banners ${t}`)).toBeVisible();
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
  await dialog.getByLabel("Description").fill(`Kept note ${t}`);
  await click(dialog.getByRole("button", { name: "Add entry" }));
  await expect(dialog.getByText("Choose money in or money out.")).toBeVisible();
  await click(dialog.getByRole("radio", { name: "Money out" }));
  await dialog.getByRole("textbox", { name: "Amount" }).fill("19.999");
  await click(dialog.getByRole("button", { name: "Add entry" }));
  await expect(
    dialog.getByText("Enter dollars and cents, like 85.00."),
  ).toBeVisible();
  await expect(dialog.getByLabel("Description")).toHaveValue(`Kept note ${t}`);
});

/**
 * Opens an entry's Edit entry dialog from its row. Phones open it directly;
 * tablet and desktop open the details panel first, and its "Edit" opens it.
 */
async function openEntryDialog(page: Page, note: string) {
  await click(noteShown(page, note));
  if (!isPhone(page)) {
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: "Edit", exact: true }),
    );
  }
}

/** Closes what the entry dialog left behind: on tablet and desktop, the panel. */
async function settleEntry(page: Page) {
  if (!isPhone(page)) {
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/entry=/);
  }
  await expectNoDialog(page);
}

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
  await openEntryDialog(page, `Paper ${t}`);
  const dialog = page.getByRole("dialog", { name: "Edit entry" });
  await dialog.getByRole("textbox", { name: "Amount" }).fill("125.50");
  await click(dialog.getByRole("button", { name: "Save entry" }));
  await expect(dialog).toBeHidden();
  await settleEntry(page);
  await expect(main(page).getByText("Net −$125.50")).toBeVisible();

  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  const note = dialog.getByLabel("Description");
  await openEntryDialog(page, `Paper ${t}`);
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
  await settleEntry(page);

  const address = page.url();
  const question = confirm.getByText("Delete this entry?");
  const remove = dialog.getByRole("button", { name: "Delete entry…" });
  await openEntryDialog(page, `Paper ${t}`);
  await note.fill(`Card stock ${t}`);
  await click(remove);
  await expect(question).toBeVisible();
  await back(page);
  await expect(discardQuestion(page)).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.href.replace(/&entry=[^&]*/, "") === address,
  );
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
  await settleEntry(page);
  await expect(page).toHaveURL(
    (url) => url.href.replace(/&entry=[^&]*/, "") === address,
  );
  // Neither saved nor deleted.
  await expect(noteShown(page, `Paper ${t}`)).toBeVisible();

  // Nothing changed: Back leaves the page.
  await click(noteShown(page, `Paper ${t}`));
  if (isPhone(page)) {
    await click(remove);
    await expect(question).toBeVisible();
    await back(page);
    await expect(page).toHaveURL((url) => url.pathname === "/");
  } else {
    // The panel's Delete… asks at once. Back closes what is on top and leaves
    // the ledger where it was.
    await click(
      page.getByRole("dialog").getByRole("button", { name: "Delete…" }),
    );
    await expect(question).toBeVisible();
    await back(page);
    await expect(page).not.toHaveURL(/entry=/);
    await expect(page).toHaveURL((url) => url.pathname === "/money");
  }
  await expectNoDialog(page);

  await openMoneyByLinks(page, "Ledger");
  await filterBy(page, { from: "2099-01-01", to: "2099-12-31", category });
  await click(noteShown(page, `Paper ${t}`));
  await click(
    isPhone(page)
      ? dialog.getByRole("button", { name: "Delete entry…" })
      : page.getByRole("dialog").getByRole("button", { name: "Delete…" }),
  );
  await expect(confirm.getByText("Delete this entry?")).toBeVisible();
  await shot(page, testInfo, "delete entry confirmation");
  await click(confirm.getByRole("button", { name: "Delete entry" }).last());
  // While the panel is open the page behind it is hidden from role queries, so
  // wait until nothing is open before looking for what is left on the ledger.
  // Deleting closes the panel by itself: pressing Escape as well could go back
  // twice and drop the filters.
  await expectNoDialog(page);
  await expect(page).not.toHaveURL(/entry=/);
  await expect(main(page).getByText(`Paper ${t}`)).toHaveCount(0);
  // With other entries on the ledger the filters match nothing; when this was
  // the only entry, the ledger is empty.
  await expect(
    main(page).getByText(/^Nothing (matches these filters|in the ledger yet)/),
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

  // Each entry's note ends with its direction and date.
  const order = () =>
    main(page)
      .getByRole("row")
      .allTextContents()
      .then((rows) =>
        rows.flatMap(
          (row) => /(in|out) \d{4}-(\d\d-\d\d)/.exec(row)?.[0] ?? [],
        ),
      );
  const [feb10, feb11, jun10] = [
    `in ${y}-02-10`,
    `out ${y}-02-11`,
    `in ${y}-06-10`,
  ];
  await expect.poll(order, "newest first").toEqual([jun10, feb11, feb10]);
  const header = (name: string) =>
    main(page)
      .getByRole("columnheader")
      .filter({ has: page.getByRole("button", { name, exact: true }) });
  const press = (name: string) =>
    click(header(name).getByRole("button", { name, exact: true }));
  const sorted = async (
    name: string,
    sort: string,
    way: "ascending" | "descending",
    entries: string[],
  ) => {
    await expect.poll(order, sort).toEqual(entries);
    await expect(header(name)).toHaveAttribute("aria-sort", way);
    expect(new URL(page.url()).searchParams.get("sort")).toBe(sort);
  };
  if (isPhone(page)) {
    await expect(header("Date")).toHaveText(/^What\s*Date/);
    // By its sign, so money out comes after money in.
    await press("Amount");
    await sorted("Amount", "amount", "descending", [feb10, jun10, feb11]);
    await press("Amount");
    await sorted("Amount", "amount-up", "ascending", [feb11, jun10, feb10]);
    await page.reload();
    await sorted("Amount", "amount-up", "ascending", [feb11, jun10, feb10]);
  } else {
    await press("Out");
    await expect.poll(async () => (await order())[0], "out").toBe(feb11);
    await expect(header("Out")).toHaveAttribute("aria-sort", "descending");
    expect(new URL(page.url()).searchParams.get("sort")).toBe("out");
  }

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
  await expect(main(page).getByText("No results.")).toBeVisible();
  // The filters' own "Clear filters" is a link; the empty box has a button.
  await expect(
    main(page).getByRole("link", { name: "Clear filters" }),
  ).toHaveCount(1);
  await expect(
    main(page).getByRole("button", { name: "Clear filters" }),
  ).toHaveCount(1);
  await click(main(page).getByRole("button", { name: "Clear filters" }));
  await expect(main(page).getByText("No results.")).toHaveCount(0);
});

test("Confirm a date typed into the ledger's To asks for the list once, and an answer to an earlier date leaves a later one being typed", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Typed on a desktop's keyboard.");
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  await signIn(context, keeper.email);
  await page.clock.install();
  await page.goto(LEDGER);
  const to = main(page).getByLabel("To", { exact: true });

  // What the list is asked for, leaving out what's only fetched ahead.
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname !== "/money" || !url.searchParams.has("to")) return;
    if (request.headers()["next-router-prefetch"]) return;
    asked.push(url.searchParams.get("to")!);
  });
  let held: Route | undefined;
  await page.route(
    (url) => url.pathname === "/money" && url.searchParams.has("to"),
    async (route) => {
      if (!held && !route.request().headers()["next-router-prefetch"]) {
        held = route;
      } else await route.continue();
    },
  );
  /** Month, day and year, a key at a time, as the field takes them. */
  const type = (keys: string) => page.keyboard.type(keys, { delay: 50 });

  await to.focus();
  await type("06302098");
  await expect.poll(() => held !== undefined).toBe(true);
  expect(asked, "one request for one typed date").toEqual(["2098-06-30"]);

  // The page's timers stop, so the later date isn't asked for while the
  // earlier answer arrives.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  // Back to the month without leaving the field.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await type("07312099");
  await expect(to).toHaveValue("2099-07-31");
  await held!.continue();
  await expect.poll(() => param(page, "to")).toBe("2098-06-30");
  await expect(to).toHaveValue("2099-07-31");

  await page.clock.resume();
  await expect.poll(() => param(page, "to")).toBe("2099-07-31");
  await expect(to).toHaveValue("2099-07-31");
  // Once each, and never a year half typed.
  expect(asked).toEqual(["2098-06-30", "2099-07-31"]);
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
  await expect(noteShown(page, `Shown ${t}`)).toBeVisible();

  const button = page.getByRole("button", {
    name: "Download CSV",
    exact: true,
  });
  if (isPhone(page)) {
    const box = (await button.boundingBox())!;
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([36, 36]);
    const filter = await page
      .getByRole("button", { name: /^Filter/ })
      .boundingBox();
    expect(Math.round(box.height), "as tall as Filter").toBe(
      Math.round(filter!.height),
    );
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

/** A year no other test or run is likely to use. */
const ownYear = (t: string) => 3000 + (parseInt(t.slice(0, 5), 16) % 6000);

const pad = (i: number) => String(i).padStart(3, "0");

/**
 * $1.00 in, `count` times, recorded one second apart and put straight into the
 * database: "Row 000" is the oldest, so the newest comes first on screen.
 */
async function seedRows(
  keeper: { id: string },
  t: string,
  category: string,
  count: number,
  dateOf: (i: number) => string,
) {
  await getDb()
    .insert(ledgerEntries)
    .values(
      Array.from({ length: count }, (_, i) => ({
        direction: "in",
        cents: 100,
        enteredOn: dateOf(i),
        category,
        note: `Row ${pad(i)} ${t}`,
        recordedByMemberId: keeper.id,
        recordedAt: new Date(Date.UTC(2020, 0, 1, 0, 0, i)),
      })),
    );
}

const address = (y: number, category: string, more = "") =>
  `${LEDGER}&from=${y}-01-01&to=${y}-12-31&category=${encodeURIComponent(category)}${more}`;

const entryRows = (page: Page, t: string) =>
  main(page)
    .getByRole("row")
    .filter({ hasText: new RegExp(`Row \\d{3} ${t}`) });

const param = (page: Page, name: string) =>
  new URL(page.url()).searchParams.get(name);

const said = (page: Page, text: string) =>
  main(page).getByText(text, { exact: true });

/** The count, the net and the Total row are of everything that matches. */
async function expectWholeTotals(page: Page) {
  await expect(main(page).getByText("120 entries")).toBeVisible();
  await expect(main(page).getByText("Net $120.00")).toBeVisible();
  await expect(main(page).getByRole("row", { name: /^Total/ })).toContainText(
    "$120.00",
  );
}

test("Confirm a phone's ledger shows 50 entries, then Show more adds the rest, keeping the totals, the focus and how many are shown", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones show more instead of paging.");
  const t = tag();
  const y = ownYear(t);
  const category = `More ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 120, () => `${y}-03-04`);
  await signIn(context, keeper.email);
  await page.goto(address(y, category));

  await expect(entryRows(page, t)).toHaveCount(50);
  await expect(said(page, "50 of 120")).toBeVisible();
  await expectWholeTotals(page);
  await expect(page.getByText("Rows per page")).toBeHidden();
  await expect(
    page.getByRole("button", { name: /^(Previous|Next)$/ }),
  ).toHaveCount(0);

  await click(await showMore(page, 50));
  await expect(entryRows(page, t)).toHaveCount(100);
  await expect(said(page, "100 of 120")).toBeVisible();
  await expect(
    page.getByText("Showing 100 of 120.", { exact: true }),
  ).toBeAttached();
  // Newest first, so the 51st entry is "Row 069": focus is on its date.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.activeElement;
        return {
          tag: el?.tagName,
          text: el?.textContent ?? "",
          row: el?.closest("tr, [role=row]")?.textContent ?? "",
        };
      }),
    )
    .toMatchObject({
      tag: "BUTTON",
      text: expect.stringMatching(/Mar 4/),
      row: expect.stringContaining(`Row 069 ${t}`),
    });
  await expectWholeTotals(page);
  expect(param(page, "show")).toBe("100");
  await shot(page, testInfo, "ledger showing 100");

  await page.reload();
  await expect(entryRows(page, t)).toHaveCount(100);
  await page.goto("/");
  await page.goBack();
  await expect(entryRows(page, t)).toHaveCount(100);

  await click(await showMore(page, 100));
  await expect(entryRows(page, t)).toHaveCount(120);
  // With none left, the count goes too, with nothing in its place.
  await expect(said(page, "120 of 120")).toHaveCount(0);
  await expect(main(page).getByText(/That's all/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
  await expectWholeTotals(page);

  // A changed filter starts again at 50.
  await filterBy(page, { from: `${y}-01-02`, to: `${y}-12-31` });
  await expect(entryRows(page, t)).toHaveCount(50);
  await expect(said(page, "50 of 120")).toBeVisible();
  expect(param(page, "show")).toBeNull();
});

test("Confirm a phone's ledger shows a chip for each filter that differs from the start, each taking its own off, and Clear filters takes all off", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones show filter chips.");
  const t = tag();
  const y = ownYear(t);
  const [a, b] = [`Alpha ${t}`, `Beta ${t}`];
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, a, 1, () => `${y}-02-10`);
  await seedRows(keeper, t, b, 1, () => `${y}-02-11`);
  await signIn(context, keeper.email);
  await page.goto(LEDGER);
  const chips = page.getByRole("button", { name: /^Remove filter: / });
  const categoryChip = page.getByRole("button", {
    name: `Remove filter: Category ${a}`,
  });
  const datesChip = page.getByRole("button", {
    name: /^Remove filter: Dates Feb 1(, \d{4})? – Feb 28(, \d{4})?$/,
  });
  await expect(filterButtonOf(page)).toBeVisible();
  await expect(chips).toHaveCount(0);

  const narrow = () =>
    filterBy(page, { from: `${y}-02-01`, to: `${y}-02-28`, category: a });
  await narrow();
  await expect(categoryChip).toContainText(a);
  await expect(datesChip).toContainText("Feb 28");
  await expect(chips).toHaveCount(2);
  await shot(page, testInfo, "ledger filter chips");

  await click(categoryChip);
  await expect(categoryChip).toHaveCount(0);
  await expect(datesChip).toBeVisible();
  await expect(main(page).getByText("2 entries")).toBeVisible();
  expect(param(page, "category")).toBeNull();

  await narrow();
  await click(datesChip);
  await expect(datesChip).toHaveCount(0);
  await expect(categoryChip).toBeVisible();
  // This term holds nothing in that category.
  await expect(entryRows(page, t)).toHaveCount(0);
  expect(param(page, "from")).toBeNull();
  expect(param(page, "to")).toBeNull();

  await narrow();
  await expect(chips).toHaveCount(2);
  await click(main(page).getByRole("link", { name: "Clear filters" }));
  await expect(chips).toHaveCount(0);
  for (const name of ["from", "to", "category"]) {
    await expect.poll(() => param(page, name)).toBeNull();
  }
});

const filterButtonOf = (page: Page) =>
  main(page).getByRole("button", { name: /^Filter/ });

test("Confirm a tablet's and a desktop's ledger pages through the entries with 25, 50 or 100 rows per page, keeping the size when a filter changes", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones show more instead of paging.");
  test.setTimeout(120_000);
  const t = tag();
  const y = ownYear(t);
  const category = `Pages ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  // The 60 newest are a day later than the rest.
  await seedRows(keeper, t, category, 120, (i) =>
    i < 60 ? `${y}-03-04` : `${y}-03-05`,
  );
  await signIn(context, keeper.email);

  const size = main(page).getByRole("combobox", { name: "Rows per page" });
  const previous = main(page).getByRole("button", {
    name: "Previous",
    exact: true,
  });
  const next = main(page).getByRole("button", { name: "Next", exact: true });
  const newest = main(page).getByText(`Row 119 ${t}`);
  const fiftyFirst = noteShown(page, `Row 069 ${t}`);

  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(address(y, category));
    await expect(entryRows(page, t)).toHaveCount(50);
    await expect(said(page, "1–50 of 120")).toBeVisible();
    await expect(previous).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
    expect(
      (await size.locator("option").allInnerTexts()).map((o) => o.trim()),
    ).toEqual(["25", "50", "100"]);
    await expect(size).toHaveValue("50");
    await expectWholeTotals(page);

    await click(next);
    await expect(said(page, "51–100 of 120")).toBeVisible();
    await expect(fiftyFirst).toBeVisible();
    await expect(newest).toHaveCount(0);
    expect(param(page, "page")).toBe("2");
    await expectWholeTotals(page);
    await page.reload();
    await expect(said(page, "51–100 of 120")).toBeVisible();
    await click(previous);
    await expect(said(page, "1–50 of 120")).toBeVisible();
  }
  await shot(page, testInfo, "ledger paged");

  await page.setViewportSize({ width: 1280, height: 900 });
  await size.selectOption("25");
  await expect(said(page, "1–25 of 120")).toBeVisible();
  await expect(entryRows(page, t)).toHaveCount(25);
  await click(next);
  await expect(said(page, "26–50 of 120")).toBeVisible();

  await main(page).getByLabel("From", { exact: true }).fill(`${y}-03-05`);
  await expect(said(page, "1–25 of 60")).toBeVisible();
  expect(param(page, "page")).toBeNull();
  expect(param(page, "size")).toBe("25");
});

test("Confirm a desktop's and a tablet's ledger offers Clear filters only while a filter differs from the start, beside Category or on its own line, with no chips", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones show chips instead.");
  const t = tag();
  const y = ownYear(t);
  const category = `Clear ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 1, () => `${y}-02-10`);
  await signIn(context, keeper.email);
  const clear = main(page).getByRole("link", { name: "Clear filters" });
  const field = main(page).getByRole("combobox", { name: "Category" });

  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(LEDGER);
    await expect(field).toBeVisible();
    await expect(clear).toHaveCount(0);

    await choose(page, "Category", category);
    await expect(clear).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Remove filter/ }),
    ).toHaveCount(0);
    const at = (await field.boundingBox())!;
    const link = (await clear.boundingBox())!;
    if (width === 1280) {
      expect(link.x, "after Category").toBeGreaterThanOrEqual(at.x + at.width);
      expect(
        Math.abs(link.y + link.height / 2 - (at.y + at.height / 2)),
        "on Category's line",
      ).toBeLessThanOrEqual(8);
    } else {
      expect(link.y, "on its own line").toBeGreaterThanOrEqual(
        at.y + at.height,
      );
    }
    await shot(page, testInfo, `ledger clear filters ${width}`);
    await click(clear);
    await expect(clear).toHaveCount(0);
    expect(param(page, "category")).toBeNull();
  }
});

test("Confirm a ledger of 50 entries or fewer has nothing under it for more or for pages", async ({
  context,
  page,
}) => {
  const t = tag();
  const y = ownYear(t);
  const category = `Few ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 50, () => `${y}-03-04`);
  await signIn(context, keeper.email);
  await page.goto(address(y, category));

  await expect(entryRows(page, t)).toHaveCount(50);
  await expect(
    main(page)
      .getByText(/That's all|of 50\b|Rows per page/)
      .filter({ visible: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^(Show .*|Previous|Next)$/ }),
  ).toHaveCount(0);
});

test("Confirm a ledger address with page numbers that make no sense shows the first 50", async ({
  context,
  page,
}) => {
  const t = tag();
  const y = ownYear(t);
  const category = `Junk ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 60, () => `${y}-03-04`);
  await signIn(context, keeper.email);

  for (const junk of [
    "&page=abc&size=7&show=xyz",
    "&page=-1&size=All&show=-50",
  ]) {
    await page.goto(address(y, category, junk));
    await expect(entryRows(page, t), junk).toHaveCount(50);
    await expect(
      said(page, isPhone(page) ? "50 of 60" : "1–50 of 60"),
      junk,
    ).toBeVisible();
    await expect(noteShown(page, `Row 059 ${t}`)).toBeVisible();
  }
});

test("Confirm a ledger address for a later page shows a phone everything from the first entry, and says how many that is", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const y = ownYear(t);
  const category = `Later ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 120, () => `${y}-03-04`);
  await signIn(context, keeper.email);

  if (isPhone(page)) {
    await page.goto(address(y, category, "&page=3"));
  } else {
    // A tablet on the third page, then turned to phone width.
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(address(y, category, "&page=3"));
    await expect(said(page, "101–120 of 120")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
  }

  await expect
    .poll(() => entryRows(page, t).count())
    .toBeGreaterThanOrEqual(100);
  await expect(entryRows(page, t).first()).toContainText(`Row 119 ${t}`);
  const shown = await entryRows(page, t).count();
  const all = said(page, "120 of 120");
  if (shown === 120) {
    await expect(all).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
  } else {
    await expect(said(page, `${shown} of 120`)).toBeVisible();
    await expect(all).toHaveCount(0);
  }
  await shot(page, testInfo, "ledger on a phone given a later page");
});

test("Confirm a ledger address past the last page shows the last page on a tablet and a desktop", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Phones don't page.");
  const t = tag();
  const y = ownYear(t);
  const category = `Past ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 120, () => `${y}-03-04`);
  await signIn(context, keeper.email);
  const loads = watchLoads(page, "redirects counted");

  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    loads.restart();
    await page.goto(address(y, category, "&page=9"));
    await expect(said(page, "101–120 of 120")).toBeVisible();
    await expect(entryRows(page, t)).toHaveCount(20);
    await expect(noteShown(page, `Row 000 ${t}`)).toBeVisible();
    await expect(
      main(page).getByRole("button", { name: "Next", exact: true }),
    ).toBeDisabled();
    await expect(
      main(page).getByRole("button", { name: "Previous", exact: true }),
    ).toBeEnabled();
    expect(await loads.settled(), `page loads at ${width}px`).toBe(1);
  }
});

test("Confirm on a phone Show more moves focus to the first new row again after a filter starts the ledger over", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "Only phones show more instead of paging.");
  const t = tag();
  const y = ownYear(t);
  const category = `Again ${t}`;
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  await seedRows(keeper, t, category, 120, () => `${y}-03-04`);
  await signIn(context, keeper.email);
  await page.goto(address(y, category));

  const showMoreFocuses = async (time: string) => {
    await expect(entryRows(page, t), time).toHaveCount(50);
    await click(await showMore(page, 50));
    await expect(entryRows(page, t), time).toHaveCount(100);
    // Newest first, so the 51st entry is "Row 069".
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              document.activeElement?.closest("tr, [role=row]")?.textContent ??
              "",
          ),
        { message: time },
      )
      .toContain(`Row 069 ${t}`);
  };
  await showMoreFocuses("the first time");
  await filterBy(page, { from: `${y}-01-02`, to: `${y}-12-31` });
  await showMoreFocuses("after a filter change");
});

/** A member with a sign-in whose only grant is "Manage the store", this term. */
async function makeStoreKeeper(lastName: string) {
  const db = getDb();
  const member = await makeMember({ lastName, signIn: true });
  const [role] = await db
    .insert(roles)
    .values({ name: `Store ${tag()}` })
    .returning({ id: roles.id });
  await db
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-the-store" });
  await db
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

/**
 * How many pixels of a table cell, or of the words in it, stick out of the box
 * around its table (which hides them or has to be scrolled) or of the window.
 */
const outsideBox = (cell: Locator) =>
  cell.evaluate((el) => {
    let box = el.closest("table")!.parentElement!;
    while (
      box.tagName !== "MAIN" &&
      getComputedStyle(box).overflowX === "visible"
    ) {
      box = box.parentElement!;
    }
    const left = box.getBoundingClientRect().left + box.clientLeft;
    const right = Math.min(
      left + box.clientWidth,
      document.documentElement.clientWidth,
    );
    const words = document.createRange();
    words.selectNodeContents(el);
    return Math.max(
      0,
      ...[el.getBoundingClientRect(), words.getBoundingClientRect()].flatMap(
        (part) => [Math.max(left, 0) - part.left, part.right - right],
      ),
    );
  });

/** The cell of a row that says this amount, checked to be all on screen. */
async function expectAmountInBox(row: Locator, amount: string, what: string) {
  const cell = row.getByRole("cell").filter({ hasText: amount });
  await expect(cell, what).toBeVisible();
  await expect
    .poll(() => outsideBox(cell), { message: `${what} is cut off` })
    .toBeLessThanOrEqual(0.5);
}

test("Confirm a 320px phone shows every amount on a budget's Spending, the ledger and Balances without scrolling, and a store order's Total whole once scrolled to", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Sets a narrow phone's width.");
  const t = tag();
  const y = ownYear(t);
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  const group = await makeBudgetGroup();
  const budgetId = await arrangeBudget(keeper, group);
  // Long words in the note and the category are what push a table wide.
  const note = `Embroidered quarter-zip sweatshirts and knit beanies for the spring recruitment merchandise table ${t}`;
  const added = await addEntry(
    getDb(),
    { memberId: keeper.id },
    {
      direction: "out",
      date: `${y}-03-06`,
      amount: "1234.56",
      category: `Merchandise ${t}`,
      note,
      budgetId,
    },
  );
  if (!added.ok) throw new Error(JSON.stringify(added));

  const type = await makeAccountType(`Narrow type ${t}`);
  const treasurer = await makeTreasurer(`Treasurer${t}`);
  const storeKeeper = await makeStoreKeeper(`Storekeeper${t}`);
  const last = `Montgomery ${t}`;
  const member = await makeMember({
    firstName: "Alexandria",
    lastName: last,
    typeId: type.id,
    signIn: true,
  });
  await arrangeDues(treasurer, type.id, "1250.00");
  const item = await createStoreItem(
    getDb(),
    { memberId: storeKeeper.id },
    {
      name: `Embroidered Quarter-Zip Sweatshirt ${t}`,
      sizes: [{ size: "XL", price: "1250.00" }],
    },
  );
  if (!item.ok) throw new Error(`createStoreItem: ${JSON.stringify(item)}`);

  try {
    const placed = await placeOrder(
      getDb(),
      { memberId: member.id },
      { itemId: item.data.id, size: "XL", quantity: 1 },
    );
    if (!placed.ok) throw new Error(JSON.stringify(placed));
    await page.setViewportSize({ width: 320, height: 700 });
    const rows = main(page).getByRole("row");
    const total = main(page).getByRole("row", { name: /^Total/ });

    await signIn(context, keeper.email);
    await page.goto(`/money/budgets/${budgetId}`);
    await expectAmountInBox(
      rows.filter({ hasText: note }),
      "$1,234.56",
      "Spending's amount",
    );
    await expectAmountInBox(total, "$1,234.56", "Spending's Total");
    await shot(page, testInfo, "narrow-budget-spending");

    await page.goto(`${LEDGER}&from=${y}-01-01&to=${y}-12-31`);
    const entry = rows.filter({ hasText: note });
    await expectAmountInBox(entry, "$1,234.56", "the ledger's amount");
    await expectAmountInBox(total, "$1,234.56", "the ledger's Total");
    expect(
      await main(page)
        .getByRole("table")
        .evaluate((el) => {
          let box = el.parentElement!;
          while (
            box.tagName !== "MAIN" &&
            getComputedStyle(box).overflowX === "visible"
          ) {
            box = box.parentElement!;
          }
          return box.scrollWidth - box.clientWidth;
        }),
      "the ledger scrolls sideways",
    ).toBeLessThanOrEqual(0);
    await shot(page, testInfo, "narrow-ledger");

    await context.clearCookies();
    await signIn(context, treasurer.email);
    await page.goto("/money");
    await page.getByRole("searchbox", { name: /Search members/ }).fill(t);
    const owed = balanceLink(page, last);
    await expect(owed.getByText("$2,500.00", { exact: true })).toBeVisible();
    await expect
      .poll(() => outsideBox(owed.getByText("$2,500.00", { exact: true })), {
        message: "what the member owes is cut off",
      })
      .toBeLessThanOrEqual(0.5);
    expect(await sidewaysScroll(page), "sideways").toBeLessThanOrEqual(0);
    await shot(page, testInfo, "narrow-who-owes-what");

    await context.clearCookies();
    await signIn(context, storeKeeper.email);
    await page.goto("/store");
    await click(page.getByRole("tab", { name: /^Orders/ }));
    const cell = rows
      .filter({ hasText: last })
      .getByRole("cell")
      .filter({ hasText: "$1,250.00" });
    await cell.evaluate((el) =>
      el.scrollIntoView({ block: "center", inline: "end" }),
    );
    await expect
      .poll(() => outsideBox(cell), { message: "the order's Total is cut off" })
      .toBeLessThanOrEqual(0.5);
    expect(await lineCount(cell), "the order's Total wraps").toBe(1);
    await shot(page, testInfo, "narrow-store-orders");
  } finally {
    // Left unpaid, it would stay in the orders list for every later test.
    await getDb().$client.query(
      "delete from store_orders where member_id = $1",
      [member.id],
    );
  }
});

test("Confirm a term with nothing in its ledger says No entries", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  // Long before any entry the other tests make, on a day of its own, since
  // terms can't overlap.
  const name = `Empty ledger ${t}`;
  const [term] = await query<{ id: string }>(
    "insert into terms (name, starts_on, ends_on) select $1, d, d + 1 from (select date '1700-01-01' + floor(random() * 30000)::int as d) x returning id",
    [name],
  );
  try {
    await signIn(context, keeper.email);
    await page.goto(`${LEDGER}&term=${slugOf(name)}`);
    const box = main(page).getByRole("region", {
      name: "Ledger",
      exact: true,
    });
    await expect(box.getByText("No entries", { exact: true })).toBeVisible();
    await expect(box).not.toContainText("Nothing in the ledger");
    await shot(page, testInfo, "ledger with no entries");
  } finally {
    await query("delete from terms where id = $1", [term!.id]);
  }
});
