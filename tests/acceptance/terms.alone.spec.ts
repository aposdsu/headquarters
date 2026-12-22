import type { Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { seedTerms } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { holdSetupState } from "./setup-checklist-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// Terms, the screens that save the current mark. Requirements follow the mark,
// which every spec shares, so this file runs apart from all of them and puts
// the mark back after each test, however it ends. The rest of the term screens
// is in terms.spec.ts.

needsDatabase();

const { fall2026, spring2027 } = seedTerms;
const TERMS = "/settings/chapter/terms";

let release: (() => Promise<void>) | undefined;
/** The terms marked current before the test: one, or none. */
let marked: string[] | undefined;

async function currentTerms() {
  const { rows } = await getDb().$client.query(
    "select id from terms where is_current",
  );
  return (rows as { id: string }[]).map((r) => r.id);
}

/** Marks this term current, or none, straight in the database. */
async function mark(termId: string | undefined) {
  const { $client } = getDb();
  await $client.query("update terms set is_current = false where is_current");
  if (termId) {
    await $client.query("update terms set is_current = true where id = $1", [
      termId,
    ]);
  }
}

test.beforeEach(async ({}, testInfo) => {
  if (!process.env.DATABASE_URL) return;
  release = await holdSetupState(testInfo);
  marked = await currentTerms();
  await mark(fall2026.id);
});
test.afterEach(async () => {
  try {
    if (marked) await mark(marked[0]);
  } finally {
    await release?.();
    marked = release = undefined;
  }
});

const dialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog"));

const box = (page: Page) =>
  page.getByRole("checkbox", { name: "This is the current term" });

const save = (page: Page) =>
  click(page.getByRole("button", { name: "Save changes" }));

/** The question naming the term that stops being current. */
async function expectAsked(page: Page) {
  const confirm = dialog(page);
  await expect(
    confirm.getByText("Make Spring 2027 the current term?"),
  ).toBeVisible();
  await expect(confirm).toContainText("Fall 2026 stops being current.");
  return confirm;
}

async function expectSavedAsCurrent(page: Page) {
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${TERMS}$`));
  expect(await currentTerms()).toEqual([spring2027.id]);
}

test("Confirm making Spring 2027 current and saying yes saves it as the only current term", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto(`${TERMS}/${spring2027.id}`);
  await box(page).check();
  await save(page);

  const confirm = await expectAsked(page);
  expect(await currentTerms()).toEqual([fall2026.id]);
  await click(confirm.getByRole("button", { name: "Make current" }));
  await expectSavedAsCurrent(page);
  await shot(page, testInfo, "terms-made-current");
});

test("Confirm a term marked current after the page opened is asked about before its mark is taken, and cancelling keeps it", async ({
  context,
  page,
}, testInfo) => {
  await mark(undefined);
  await signIn(context, SEEDED.admin);
  await page.goto(`${TERMS}/${spring2027.id}`);
  await box(page).check();
  // Someone else makes Fall 2026 current while this page is open.
  await mark(fall2026.id);

  await save(page);
  let confirm = await expectAsked(page);
  expect(await currentTerms()).toEqual([fall2026.id]);
  await shot(page, testInfo, "terms-marked-meanwhile");
  await click(confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();
  expect(await currentTerms()).toEqual([fall2026.id]);

  await save(page);
  confirm = await expectAsked(page);
  expect(await currentTerms()).toEqual([fall2026.id]);
  await click(confirm.getByRole("button", { name: "Make current" }));
  await expectSavedAsCurrent(page);
});
