import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { addEntry } from "../../server/actions/ledger.ts";
import { ledgerEntries } from "../../server/db/schema.ts";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { arrangeBudget, makeBudgetGroup } from "./budgets-helpers";
import { back } from "./discard-helpers";
import { makeLedgerKeeper, tag } from "./ledger-helpers";
import { needsDatabase } from "./shell-helpers";

// A ledger row on Money's Ledger tab opens the entry in a details panel from
// the right on tablet and desktop, and the entry dialog on phones. An entry has
// no page of its own, so the panel's header has "Copy link" where a page would
// have "Open full page". Each test makes its own keeper, category and three
// entries dated in 2099, and filters the ledger to them by the address, so the
// list holds exactly those rows.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const DIALOG = (page: Page) => page.getByRole("dialog");
const PANEL = (page: Page) =>
  DIALOG(page).filter({ has: page.getByRole("button", { name: "Next" }) });

async function ledgerWithEntries() {
  const t = tag();
  const keeper = await makeLedgerKeeper(`Keeper${t}`);
  const category = `Panel ${t}`;
  const group = await makeBudgetGroup();
  const budgetId = await arrangeBudget(keeper, group);
  const notes = [1, 2, 3].map((n) => `Supplies ${n} ${t}`);
  for (const [i, note] of notes.entries()) {
    const r = await addEntry(
      getDb(),
      { memberId: keeper.id },
      {
        direction: "out",
        date: `2099-03-0${i + 1}`,
        amount: `${10 + i}.00`,
        category,
        note,
        budgetId,
      },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
  const found = await getDb()
    .select({ id: ledgerEntries.id, note: ledgerEntries.note })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.category, category));
  const entries = notes.map((note) => ({
    note,
    id: found.find((f) => f.note === note)!.id,
  }));
  const address = `/money?tab=ledger&from=2099-01-01&to=2099-12-31&category=${encodeURIComponent(category)}`;
  return { t, keeper, entries, address };
}

/** An entry's note where it shows: the page holds it for both widths. */
const noteShown = (page: Page, note: string) =>
  main(page).getByText(note).filter({ visible: true });

/** The entries in the order the list shows them (newest first). */
async function listed(page: Page, entries: { note: string; id: string }[]) {
  const withRows = entries.map((e) => ({
    ...e,
    cell: noteShown(page, e.note),
  }));
  const ys = await Promise.all(
    withRows.map(async (e) => (await e.cell.boundingBox())!.y),
  );
  return withRows
    .map((e, i) => ({ e, y: ys[i]! }))
    .sort((a, b) => a.y - b.y)
    .map((x) => x.e);
}

/** Focus is on the row or something inside it. */
async function expectFocusIn(cell: Locator) {
  const row = cell.locator(
    "xpath=ancestor-or-self::*[@role='row' or self::tr or self::a or self::li][1]",
  );
  await expect
    .poll(() =>
      row.evaluate(
        (el) =>
          el === document.activeElement || el.contains(document.activeElement),
      ),
    )
    .toBe(true);
}

const position = (page: Page, n: number) =>
  PANEL(page).getByText(`${n} of 3`, { exact: true });

test.describe("details panel on the ledger", { tag: "@desktop" }, () => {
  test("Confirm clicking a ledger row opens the entry in a panel with Copy link, the position, Previous, Next, Close, the note as its title, a facts box, and Edit and Delete… in the footer", async ({
    context,
    page,
  }) => {
    const w = await ledgerWithEntries();
    await signIn(context, w.keeper.email);
    await page.goto(w.address);
    const rows = await listed(page, w.entries);
    await rows[0]!.cell.click();

    await expect(page).toHaveURL(new RegExp(`entry=${rows[0]!.id}`));
    const panel = PANEL(page);
    await expect(panel).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Copy link" }),
    ).toBeVisible();
    await expect(
      panel.getByRole("link", { name: "Open full page" }),
    ).toHaveCount(0);
    await expect(position(page, 1)).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Previous" }),
    ).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Next" })).toBeEnabled();
    await expect(
      panel.getByRole("button", { name: "Close", exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: rows[0]!.note }),
    ).toBeVisible();
    for (const label of ["Date", "Category", "Budget", "Recorded by"]) {
      await expect(panel.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(
      panel.getByText(/Money (in|out)|^(In|Out)$/).first(),
    ).toBeVisible();
    await expect(panel.getByText(new RegExp(`Keeper${w.t}`))).toBeVisible();
    await expect(
      panel.getByRole("button", { name: "Edit", exact: true }),
    ).toBeVisible();
    await expect(panel.getByRole("button", { name: "Delete…" })).toBeVisible();
  });

  test("Confirm Edit in the panel's footer opens the entry dialog", async ({
    context,
    page,
  }) => {
    const w = await ledgerWithEntries();
    await signIn(context, w.keeper.email);
    await page.goto(w.address);
    const rows = await listed(page, w.entries);
    await rows[0]!.cell.click();
    await PANEL(page)
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Edit entry" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("dialog", { name: "Edit entry" })
        .getByLabel("What it was for"),
    ).toHaveValue(rows[0]!.note);
  });

  test("Confirm Next and Previous move the panel through the entries and keep focus on the button pressed", async ({
    context,
    page,
  }) => {
    const w = await ledgerWithEntries();
    await signIn(context, w.keeper.email);
    await page.goto(w.address);
    const rows = await listed(page, w.entries);
    await rows[0]!.cell.click();
    const panel = PANEL(page);
    const next = panel.getByRole("button", { name: "Next" });
    await next.click();
    await expect(position(page, 2)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`entry=${rows[1]!.id}`));
    await expect(
      panel.getByRole("heading", { name: rows[1]!.note }),
    ).toBeVisible();
    await expect(next).toBeFocused();
    const previous = panel.getByRole("button", { name: "Previous" });
    await previous.click();
    await expect(position(page, 1)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`entry=${rows[0]!.id}`));
    await expect(previous).toBeFocused();
  });

  for (const how of ["Escape", "Close", "Back"] as const) {
    test(`Confirm ${how} closes the ledger panel, drops the entry from the address and returns focus to its row`, async ({
      context,
      page,
    }) => {
      const w = await ledgerWithEntries();
      await signIn(context, w.keeper.email);
      await page.goto(w.address);
      const rows = await listed(page, w.entries);
      await rows[1]!.cell.click();
      await expect(PANEL(page)).toBeVisible();
      if (how === "Escape") await page.keyboard.press("Escape");
      else if (how === "Close")
        await PANEL(page)
          .getByRole("button", { name: "Close", exact: true })
          .click();
      else await back(page);
      await expect(PANEL(page)).toHaveCount(0);
      await expect(page).not.toHaveURL(/entry=/);
      await expectFocusIn(rows[1]!.cell);
    });
  }

  test("Confirm a shared ledger link with an entry opens the panel straight away", async ({
    context,
    page,
  }) => {
    const w = await ledgerWithEntries();
    await signIn(context, w.keeper.email);
    const target = w.entries[2]!;
    await page.goto(`${w.address}&entry=${target.id}`);
    await expect(
      PANEL(page).getByRole("heading", { name: target.note }),
    ).toBeVisible();
  });

  test("Confirm Copy link says the link was copied", async ({
    context,
    page,
  }) => {
    const w = await ledgerWithEntries();
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signIn(context, w.keeper.email);
    await page.goto(w.address);
    const rows = await listed(page, w.entries);
    await rows[0]!.cell.click();
    await PANEL(page).getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByText("Link copied.")).toBeVisible();
  });
});

test("Confirm on a phone a ledger row opens the entry dialog and no panel", async ({
  context,
  page,
}) => {
  const w = await ledgerWithEntries();
  await signIn(context, w.keeper.email);
  await page.goto(w.address);
  await noteShown(page, w.entries[0]!.note).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  await expect(page.getByText(/^\d+ of \d+$/)).toHaveCount(0);
});
