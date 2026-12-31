import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db";
import { seedTerms } from "../../server/db/seed";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import {
  arrangeBudget,
  arrangeViewers,
  makeBudgetGroup,
  THIS_TERM,
  tag,
} from "./budgets-helpers";
import { grantOnly } from "./invitations-helpers";
import { makeLedgerKeeper, makeMember } from "./ledger-helpers";
import { choose } from "./roster-helpers";
import { click, isPhone, needsDatabase, openMenu, shot } from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";
import { expectUnderlined } from "./link-underline-helpers";

// Budgets in the browser at phone and desktop width. The rules about amounts
// and about who sees which budget are in budgets.test.ts.
//
// Names the screens must carry: the list is at /money/budgets (the Money
// page's "Budgets" tab), a budget at /money/budgets/<id>. "New budget" opens a
// dialog with "For" (a picker, "Search groups and positions"), "Amount",
// "Who can see this" ("The committee's chair", "The executive board", "People
// and groups") and "Create budget". Each row is a link named like "Service
// Committee, $240.00 of $500.00 spent, within budget". A budget's page has
// "Record spending" and a "Change" control that opens "Who can see this
// budget". The entry dialog has a "Budget" select for money out.
// Other tests' budgets are in the same list, so no test counts or totals what
// someone who sees every budget sees. Entries are dated in 2099.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const BUDGETS = "/money/budgets";

const rowFor = (page: Page, name: string, rest: string) =>
  main(page).getByRole("link", { name: `${name}, ${rest}` });

const picker = (dialog: Locator) =>
  dialog
    .getByRole("combobox", { name: /Search groups and positions|^For/ })
    .or(dialog.getByPlaceholder("Search groups and positions"))
    .first();

/** Opens New budget and fills it for one group, stopping before Create. */
async function fillNewBudget(page: Page, group: string, amount: string) {
  await click(
    page.getByRole("button", { name: "New budget", exact: true }).first(),
  );
  const dialog = page.getByRole("dialog", { name: "New budget" });
  await picker(dialog).fill(group);
  await click(page.getByRole("option", { name: new RegExp(group) }).first());
  await dialog.getByRole("textbox", { name: "Amount" }).fill(amount);
  return dialog;
}

/** The text of the option chosen in the entry dialog's Budget select. */
const chosenBudget = (dialog: Locator) =>
  dialog
    .getByRole("combobox", { name: /^Budget/ })
    .evaluate((el) =>
      el instanceof HTMLSelectElement
        ? (el.selectedOptions[0]?.text ?? "")
        : (el.textContent ?? ""),
    );

/** Fills the entry dialog's fields other than direction and budget. */
async function fillEntry(
  page: Page,
  dialog: Locator,
  { amount, note }: { amount: string; note: string },
) {
  const category = `Budget ${tag()}`;
  await dialog.getByLabel("Date").fill("2099-03-04");
  await dialog.getByRole("textbox", { name: "Amount" }).fill(amount);
  await choose(page, "Category", "New category…");
  await dialog.getByLabel("New category").fill(category);
  await dialog.getByLabel("What it was for").fill(note);
  return category;
}

test("Confirm the Treasurer creates a budget for a group with an amount, starting visible to its chair, and it's listed", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const group = await makeBudgetGroup();
  await signIn(context, keeper.email);
  await page.goto(BUDGETS);

  const dialog = await fillNewBudget(page, group.name, "500");
  await expect(
    dialog.getByRole("checkbox", { name: /The committee.s chair/ }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("checkbox", { name: "The executive board" }),
  ).not.toBeChecked();
  await click(dialog.getByRole("button", { name: "Create budget" }));
  await expect(dialog).toBeHidden();

  await page.goto(BUDGETS);
  await expect(
    rowFor(page, group.name, "$0.00 of $500.00 spent, within budget"),
  ).toBeVisible();
  await shot(page, testInfo, "budget listed");
});

test("Confirm on a phone New budget's People and groups opens its sheet with focus in the search, so typing a name and pressing Enter chooses them", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only phones open a second sheet.");
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  await signIn(context, keeper.email);
  await page.goto(BUDGETS);
  await click(
    page.getByRole("button", { name: "New budget", exact: true }).first(),
  );
  const dialog = page.getByRole("dialog", { name: "New budget" });
  await click(dialog.getByRole("combobox", { name: "People and groups" }));

  const sheet = page.getByRole("dialog", { name: "People and groups" });
  await expect(
    sheet.getByRole("combobox", { name: "People and groups" }),
  ).toBeFocused();
  await page.keyboard.type(keeper.lastName);
  await expect(
    sheet.getByRole("option", { name: new RegExp(keeper.lastName) }),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await shot(page, testInfo, "people-and-groups-sheet");
  await click(sheet.getByRole("button", { name: "Done" }));
  await expect(
    dialog.getByRole("button", {
      name: new RegExp(`^Remove .*${keeper.lastName}`),
    }),
  ).toBeVisible();
});

test("Confirm New budget closes without asking while nothing is changed or it's put back, and over a typed amount asks first, Keep editing returning to the amount and Discard starting it empty next time", async ({
  context,
  page,
}) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  await signIn(context, keeper.email);
  await page.goto(BUDGETS);
  const open = () =>
    click(
      page.getByRole("button", { name: "New budget", exact: true }).first(),
    );
  const dialog = page.getByRole("dialog", { name: "New budget" });
  const amount = dialog.getByRole("textbox", { name: "Amount" });

  await open();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expectNoDialog(page);

  await open();
  await amount.pressSequentially("5");
  await amount.press("Backspace");
  await expect(amount).toHaveValue("");
  await page.keyboard.press("Escape");
  await expectNoDialog(page);

  await open();
  await amount.fill("500");
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue(/^500/);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);
  await open();
  await expect(amount).toHaveValue("");
});

test("Confirm a second budget for a group in the same term is refused, saying it already has one, with a way to open it, which asks before leaving what was typed", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const group = await makeBudgetGroup();
  const id = await arrangeBudget(keeper, group);
  await signIn(context, keeper.email);
  await page.goto(BUDGETS);

  const dialog = await fillNewBudget(page, group.name, "200");
  await click(dialog.getByRole("button", { name: "Create budget" }));
  await expect(
    dialog.getByText(`${group.name} already has a Fall 2026 budget.`),
  ).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Amount" })).toHaveValue(
    /^200/,
  );
  await expect(dialog.getByRole("link", { name: "Open it" })).toBeVisible();
  await expectUnderlined(page, dialog.getByRole("link", { name: "Open it" }));
  await shot(page, testInfo, "budget already exists");

  const openIt = dialog.getByRole("link", { name: "Open it" });
  await click(openIt);
  await answerDiscard(page, "Keep editing");
  await expect(page).toHaveURL(new RegExp(`${BUDGETS}$`));
  await expect(dialog.getByRole("textbox", { name: "Amount" })).toHaveValue(
    /^200/,
  );
  await click(openIt);
  await answerDiscard(page, "Discard");
  await expect(page).toHaveURL(new RegExp(`${BUDGETS}/${id}$`));
  await expectNoDialog(page);
});

test("Confirm Record spending on a budget puts money out in the ledger under that budget, and the budget shows what's left", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const group = await makeBudgetGroup();
  const id = await arrangeBudget(keeper, group);
  const note = `Paint ${tag()}`;
  await signIn(context, keeper.email);
  await page.goto(`${BUDGETS}/${id}`);

  await click(page.getByRole("button", { name: "Record spending" }));
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog.getByRole("radio", { name: "Money out" })).toBeChecked();
  expect(await chosenBudget(dialog)).toContain(group.name);
  const category = await fillEntry(page, dialog, { amount: "240", note });
  await click(dialog.getByRole("button", { name: "Add entry" }));
  await expect(dialog).toBeHidden();

  await expect(main(page)).toContainText("$240.00 of $500.00 spent");
  await expect(main(page)).toContainText("$260.00 left");
  await expect(
    main(page).getByText(note).filter({ visible: true }),
  ).toBeVisible();
  await shot(page, testInfo, "budget with what is left");

  await page.goto(
    `/money?tab=ledger&from=2099-01-01&to=2099-12-31&category=${encodeURIComponent(category)}`,
  );
  const row = main(page).getByRole("row", { name: new RegExp(note) });
  await expect(row).toContainText("$240.00");
  await expect(row).toContainText(group.name);
  await expect(main(page).getByText("Net −$240.00")).toBeVisible();
  await shot(page, testInfo, "ledger with the budget named");
});

test("Confirm Add entry warns that spending goes over a budget, still saves it, and the budget shows as over", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const group = await makeBudgetGroup();
  const id = await arrangeBudget(keeper, group);
  await signIn(context, keeper.email);
  await page.goto("/money?tab=ledger");

  await click(
    page.getByRole("button", { name: "Add entry", exact: true }).first(),
  );
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await click(dialog.getByRole("radio", { name: "Money in" }));
  await expect(dialog.getByRole("combobox", { name: /^Budget/ })).toHaveCount(
    0,
  );
  await click(dialog.getByRole("radio", { name: "Money out" }));
  await fillEntry(page, dialog, { amount: "535", note: `Vans ${tag()}` });
  await choose(page, "Budget", group.name);
  await expect(dialog).toContainText(
    `This puts ${group.name} $35.00 over its $500.00 budget. You can still save it.`,
  );
  await click(dialog.getByRole("button", { name: "Add entry" }));
  await expect(dialog).toBeHidden();

  await page.goto(BUDGETS);
  await expect(
    rowFor(page, group.name, "$535.00 of $500.00 spent, over budget"),
  ).toBeVisible();
  await click(
    rowFor(page, group.name, "$535.00 of $500.00 spent, over budget"),
  );
  await expect(page).toHaveURL(new RegExp(`${BUDGETS}/${id}`));
  await expect(main(page)).toContainText("Over budget");
  await expect(main(page)).toContainText("Over by $35.00");
  await shot(page, testInfo, "budget over");
});

test("Confirm a member a budget covers sees only that budget, read only, and is never sent the others", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const mine = await makeBudgetGroup("Mine");
  const theirs = await makeBudgetGroup("Theirs");
  const viewer = await makeMember({ lastName: `View${tag()}`, signIn: true });
  const mineId = await arrangeBudget(keeper, mine);
  const theirsId = await arrangeBudget(keeper, theirs, 12300);
  await arrangeViewers(keeper, mineId, [viewer.id]);
  await signIn(context, viewer.email);

  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: "Money" })).toBeVisible();

  await page.goto(BUDGETS);
  await expect(
    rowFor(page, mine.name, "$0.00 of $500.00 spent, within budget"),
  ).toBeVisible();
  await expect(main(page)).toContainText("$0.00 of $500.00 spent");
  await expect(page.getByRole("button", { name: "New budget" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Ledger" })).toHaveCount(0);
  expect(await page.content()).not.toContain(theirs.name);
  await shot(page, testInfo, "only the budgets I may see");

  await page.goto(`${BUDGETS}/${mineId}`);
  await expect(main(page)).toContainText(mine.name);
  for (const name of ["Record spending", /Edit budget/, /Delete budget/]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(
    main(page)
      .getByRole("button", { name: "Change", exact: true })
      .or(main(page).getByRole("link", { name: "Change", exact: true })),
  ).toHaveCount(0);

  await page.goto(`${BUDGETS}/${theirsId}`);
  const sent = await page.content();
  expect(sent).not.toContain(theirs.name);
  expect(sent).not.toContain("$123.00");
});

test("Confirm someone with Manage the ledger changes who can see a budget and its amount from its page, both are saved, and reopening either dialog shows the saved values", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const group = await makeBudgetGroup();
  const id = await arrangeBudget(keeper, group);
  await signIn(context, keeper.email);
  await page.goto(`${BUDGETS}/${id}`);

  const openSetting = async () => {
    await click(
      main(page)
        .getByRole("button", { name: "Change", exact: true })
        .or(main(page).getByRole("link", { name: "Change", exact: true }))
        .filter({ visible: true })
        .first(),
    );
    return page.getByRole("dialog", { name: "Who can see this budget" });
  };
  let dialog = await openSetting();
  const board = dialog.getByRole("checkbox", { name: "The executive board" });
  await expect(board).not.toBeChecked();
  await board.check();
  await click(dialog.getByRole("button", { name: /^Save/ }));
  await expect(dialog).toBeHidden();

  // Reopened on the same page, each dialog starts from what was just saved,
  // or saving again would put the old values back.
  await expect(
    main(page)
      .getByText(/executive board/i)
      .filter({ visible: true }),
  ).toBeVisible();
  dialog = await openSetting();
  await expect(
    dialog.getByRole("checkbox", { name: "The executive board" }),
  ).toBeChecked();
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();

  const openEdit = async () => {
    await click(
      page
        .getByRole("button", { name: /^Edit budget/ })
        .filter({ visible: true })
        .first(),
    );
    return page.getByRole("dialog", { name: "Edit budget" });
  };
  const edit = await openEdit();
  const amount = edit.getByRole("textbox", { name: "Amount" });
  await expect(amount).toHaveValue("500.00");
  await amount.fill("650");
  await click(edit.getByRole("button", { name: "Save budget" }));
  await expect(edit).toBeHidden();
  await expect(main(page)).toContainText("$0.00 of $650.00 spent");
  await openEdit();
  await expect(amount).toHaveValue("650.00");
  await shot(page, testInfo, "edit budget reopened with the saved amount");

  await page.reload();
  dialog = await openSetting();
  await expect(
    dialog.getByRole("checkbox", { name: "The executive board" }),
  ).toBeChecked();
  await shot(page, testInfo, "who can see this budget");
});

test("Confirm a budget has no For fact, and Group or Position under its title links to it for whoever may open it", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("groups-and-positions"),
    "Without Groups and positions there is nothing to link to.",
  );
  const linker = await makeLedgerKeeper(`Linker${tag()}`);
  await grantOnly(linker.id, "manage-groups-and-positions");
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const group = await makeBudgetGroup();
  const groupBudget = await arrangeBudget(linker, group);
  const { createBudget } = await import("../../server/actions/budgets.ts");
  const made = await createBudget(
    getDb(),
    { memberId: linker.id },
    {
      termId: THIS_TERM,
      positionId: group.positionId,
      name: "Helper",
      cents: 10000,
    },
  );
  expect(made.ok, JSON.stringify(made)).toBe(true);
  const positionBudget = made.ok ? made.data.id : "";
  const term = seedTerms.fall2026.name;
  const fact = (label: string) =>
    main(page)
      .getByRole("term")
      .filter({ hasText: new RegExp(`^${label}$`) });
  const open = async (id: string, kind: "Group" | "Position") => {
    await page.goto(`${BUDGETS}/${id}`);
    await expect(
      main(page).getByText(`${kind} · ${term} budget`, { exact: true }),
    ).toBeVisible();
    await expect(fact("Budget")).toBeVisible();
    await expect(fact("For")).toHaveCount(0);
    return (await page
      .getByRole("heading", { level: 1 })
      .first()
      .textContent())!.trim();
  };

  await signIn(context, linker.email);
  for (const [id, kind, address] of [
    [groupBudget, "Group", `/groups/${group.id}`],
    [positionBudget, "Position", `/groups?position=${group.positionId}`],
  ] as const) {
    const name = await open(id, kind);
    const link = main(page).getByRole("link", {
      name: `${kind}, ${name}`,
      exact: true,
    });
    await expect(link).toHaveText(kind);
    await expect(link).toHaveAttribute("href", address);
    await shot(page, testInfo, `${kind.toLowerCase()} under a budget's title`);
  }
  await click(main(page).getByRole("link", { name: /^Position, / }));
  await expect(page).toHaveURL(
    new RegExp(`/groups\\?position=${group.positionId}`),
  );

  // Someone who keeps the ledger but can't manage groups had no link before.
  await context.clearCookies();
  await signIn(context, keeper.email);
  for (const [id, kind] of [
    [groupBudget, "Group"],
    [positionBudget, "Position"],
  ] as const) {
    await open(id, kind);
    await expect(
      main(page).getByRole("link", { name: /^(Group|Position)\b/ }),
    ).toHaveCount(0);
  }
});
