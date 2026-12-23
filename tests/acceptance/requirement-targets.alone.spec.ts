import { count, isNull, like } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  amountRow,
  MAIN,
  chapter,
  makeRequirement,
  requiredAmountsTab,
} from "./requirement-targets-helpers";
import { THIS_TERM } from "./roster-helpers";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// Required amounts in a chapter with a long list of account types. A save
// names every account type it sets an amount for, and the server refuses a list
// of more than 100, so a chapter with more types than that must still be able
// to save a requirement and to count the members a change affects. The form
// shows a field for every type, so nothing here depends on the type's place
// in the list.
//
// SHARED STATE: this file adds spare account types, which every other spec's
// type lists and counts would see, so it runs apart from them. It adds only as
// many as the chapter lacks to pass 100 (one insert, after counting) and
// removes every one it added when it ends, also when a test fails, and first
// thing, in case an earlier run was cut short. Nothing else is changed: each
// test makes its own types, members and requirement.

needsDatabase();

const SPARE = "Spare type ";
const MANY = 100;

const countTypes = async () =>
  (
    await getDb()
      .select({ n: count() })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt))
  )[0]!.n;

const removeSpareTypes = async () => {
  await getDb()
    .delete(accountTypes)
    .where(like(accountTypes.name, `${SPARE}%`));
};

test.beforeAll(async () => {
  await removeSpareTypes();
  const missing = MANY + 1 - (await countTypes());
  if (missing > 0) {
    await getDb()
      .insert(accountTypes)
      .values(
        Array.from({ length: missing }, (_, i) => ({
          name: `${SPARE}${String(i).padStart(3, "0")}`,
          pluralName: `${SPARE}${i}s`,
        })),
      );
  }
  expect(
    await countTypes(),
    "more account types than a save can name",
  ).toBeGreaterThan(MANY);
});

test.afterAll(removeSpareTypes);

/** A requirement for this term that already asks `minutes` of one account type. */
async function seedRequirement(name: string, typeId: string, minutes: number) {
  const db = getDb();
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "blue", kind: "hours" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  await db.insert(requirementTargets).values({
    requirementId: r!.id,
    termId: THIS_TERM,
    accountTypeId: typeId,
    amount: minutes,
  });
  return r!.id;
}

test("Confirm a requirement with a required amount for one account type saves, with the amount on its Required amounts tab, when the chapter has more than 100 account types", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  await makeRequirement(page, `Service ${w.t}`, { [w.base]: "15" });

  await requiredAmountsTab(page);
  // A row is the type's name and its amount in two spans with nothing between
  // them in the page's text, so the row is found by its name and the amount is
  // read as its own text, never as a word inside the row's text.
  const row = (type: string) =>
    MAIN(page)
      .getByRole("listitem")
      .filter({ has: page.getByText(type, { exact: true }) });
  await expect(row(w.base).getByText("15h", { exact: true })).toBeVisible();
  // The types left without an amount still take the one they build on.
  await expect(
    row(w.child).getByText(`15h, from ${w.base}`, { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "required-amount-with-many-account-types");
});

test("Confirm changing a required amount still shows how many members it affects before it saves, when the chapter has more than 100 account types", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  await signIn(context, SEEDED.exec);
  const w = await chapter();
  const name = `Service ${w.t}`;
  const id = await seedRequirement(name, w.baseId, 15 * 60);

  await page.goto(`/requirements/${id}/edit`);
  await page.getByLabel(w.base, { exact: true }).fill("18");
  await click(page.getByRole("button", { name: "Save changes" }));

  const dialog = page.getByRole("dialog", {
    name: "Save new required amounts?",
  });
  await expect(dialog).toBeVisible();
  // Two members of the type, plus the one whose type builds on it.
  await expect(
    dialog.getByText(`This changes what 3 members owe for ${name} this term.`),
  ).toBeVisible();
  await expect(
    amountRow(dialog, `${w.base} 15h → 18h`).getByText("2 members", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    amountRow(dialog, `Types that build on ${w.base} 15h → 18h`).getByText(
      "1 member",
      { exact: true },
    ),
  ).toBeVisible();
  await shot(page, testInfo, "save-new-amounts-with-many-account-types");

  await click(dialog.getByRole("button", { name: "Save new amounts" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await requiredAmountsTab(page);
  await expect(
    MAIN(page)
      .getByText(/\b18h\b/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});
