import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { positionHolders } from "../../server/db/schema.ts";
import {
  THIS_TERM,
  arrangeBudget,
  makeBudgetGroup,
  tag,
} from "./budgets-helpers";
import { makeLedgerKeeper, makeMember } from "./ledger-helpers";
import { holdSetupState, setPositions } from "./setup-checklist-helpers";
import { click, needsDatabase, openMenu, shot } from "./shell-helpers";

// The President's view of Budgets. The President position is one setting the
// whole chapter shares, so this runs apart from the other specs and puts it back.

needsDatabase();

let release: (() => Promise<void>) | undefined;
let restore: (() => Promise<void>) | undefined;

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  release = await holdSetupState(testInfo);
});
test.afterEach(async () => {
  try {
    await restore?.();
  } finally {
    await release?.();
    restore = release = undefined;
  }
});

test("Confirm the President sees every budget and changes who can see each one, without Manage the ledger", async ({
  context,
  page,
}, testInfo) => {
  const keeper = await makeLedgerKeeper(`Keeper${tag()}`);
  const first = await makeBudgetGroup("First");
  const second = await makeBudgetGroup("Second");
  const ids = [
    await arrangeBudget(keeper, first),
    await arrangeBudget(keeper, second),
  ];
  const office = await makeBudgetGroup("Office");
  const president = await makeMember({
    lastName: `Chief${tag()}`,
    signIn: true,
  });
  await getDb().insert(positionHolders).values({
    positionId: office.positionId,
    memberId: president.id,
    termId: THIS_TERM,
  });
  restore = await setPositions(null, office.positionId);

  await signIn(context, president.email);
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: "Money" })).toBeVisible();

  const main = page.getByRole("main");
  await page.goto("/money/budgets");
  for (const group of [first, second]) {
    await expect(
      main.getByRole("link", {
        name: `${group.name}, $0.00 of $500.00 spent, within budget`,
      }),
    ).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "New budget" })).toHaveCount(0);
  await shot(page, testInfo, "president sees every budget");

  const change = main
    .getByRole("button", { name: "Change", exact: true })
    .or(main.getByRole("link", { name: "Change", exact: true }))
    .filter({ visible: true })
    .first();
  const dialog = page.getByRole("dialog", { name: "Who can see this budget" });
  const board = dialog.getByRole("checkbox", { name: "The executive board" });
  for (const id of ids) {
    await page.goto(`/money/budgets/${id}`);
    await expect(change).toBeVisible();
    for (const name of ["Record spending", /Edit budget/, /Delete budget/]) {
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    }
    await click(change);
    await expect(board).not.toBeChecked();
    await board.check();
    await click(dialog.getByRole("button", { name: /^Save/ }));
    await expect(dialog).toBeHidden();
    await page.reload();
    await click(change);
    await expect(board).toBeChecked();
    await shot(page, testInfo, "president changes who can see a budget");
  }
});
