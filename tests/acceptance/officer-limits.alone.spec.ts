// What an officer sees once a day's limit on changing sign-in emails or
// resetting passwords is reached: in the two dialogs, and on Update members.
// The counting itself is tested with the server's tests. The counts are set in
// the database. One count is all officers' together, so this file runs apart
// from all other specs and puts back what it found.
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { accounts, rateLimits } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test as base } from "../support/test";
import { grantOnly } from "./invitations-helpers";
import { csv, csvFile, main, next } from "./people-import-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { makeWithPassword, newAddress } from "./sign-in-email-change-helpers";

needsDatabase();

const RESETS_EACH =
  "You've reached today's limit for resetting passwords. Try again tomorrow, or ask another officer.";
const RESETS_ALL =
  "Officers have reached today's limit for resetting passwords. Members can still set a new one with Forgot password.";
const EMAILS_EACH =
  "You've reached today's limit for changing sign-in emails. Try again tomorrow, or ask another officer.";
const EMAILS_ALL =
  "Officers have reached today's limit for changing sign-in emails. Try again tomorrow.";
const NOT_SAVED_YET =
  "Nothing is saved until you update, and the app doesn't keep the file.";

type SetCount = (key: string, count: number) => Promise<void>;

/** Sets a day's count, and afterwards puts back what was there. */
const test = base.extend<{ setCount: SetCount }>({
  setCount: async ({}, use) => {
    const db = getDb();
    const before = new Map<string, typeof rateLimits.$inferSelect | null>();
    await use(async (key, count) => {
      if (!before.has(key)) {
        const [row] = await db
          .select()
          .from(rateLimits)
          .where(eq(rateLimits.key, key));
        before.set(key, row ?? null);
      }
      const set = { count, lastRequest: Date.now() };
      await db
        .insert(rateLimits)
        .values({ id: randomUUID(), key, ...set })
        .onConflictDoUpdate({ target: rateLimits.key, set });
    });
    if (!before.size) return;
    await db
      .delete(rateLimits)
      .where(inArray(rateLimits.key, [...before.keys()]));
    const kept = [...before.values()].filter((row) => row !== null);
    if (kept.length) await db.insert(rateLimits).values(kept);
  },
});

/** An officer who may force a reset, change sign-in emails and update members. */
async function makeOfficer() {
  const officer = await makeMember({
    lastName: `Limited${tag()}`,
    signIn: true,
  });
  await grantOnly(officer.id, "force-a-password-reset");
  await grantRoster(officer.id);
  return officer;
}

async function openFromMenu(page: Page, memberId: string, item: string) {
  await page.goto(`/members/${memberId}`);
  await click(page.getByRole("button", { name: "More actions" }));
  await click(page.getByRole("menuitem", { name: item }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const above = async (upper: Locator, lower: Locator) => {
  const [a, b] = [await upper.boundingBox(), await lower.boundingBox()];
  expect(a!.y).toBeLessThan(b!.y);
};

for (const [whose, key, count, words] of [
  [
    "their own",
    (id: string) => `officer-today|password-resets|${id}`,
    50,
    RESETS_EACH,
  ],
  ["all officers'", () => "officers-today|password-resets", 100, RESETS_ALL],
] as const) {
  test(`Confirm the reset password dialog says when ${whose} limit for the day is reached, with the button turned off`, async ({
    context,
    page,
    setCount,
  }, testInfo) => {
    const officer = await makeOfficer();
    const member = await makeWithPassword(`Reset${tag()}`);
    await setCount(key(officer.id), count);
    await signIn(context, officer.email);
    const dialog = await openFromMenu(page, member.id, "Force password reset…");
    const reset = dialog.getByRole("button", { name: "Reset password" });
    await click(reset);

    const said = dialog.getByText(words);
    await expect(said).toBeVisible();
    await expect(reset).toBeDisabled();
    await above(said, dialog.getByRole("button", { name: "Cancel" }));
    await shot(page, testInfo, "reset-password-limit-reached");
  });
}

for (const [whose, key, count, words] of [
  [
    "their own",
    (id: string) => `officer-today|sign-in-emails|${id}`,
    100,
    EMAILS_EACH,
  ],
  ["all officers'", () => "officers-today|sign-in-emails", 200, EMAILS_ALL],
] as const) {
  test(`Confirm the change sign-in email dialog says when ${whose} limit for the day is reached, keeping what was typed`, async ({
    context,
    page,
    setCount,
  }, testInfo) => {
    const officer = await makeOfficer();
    const member = await makeWithPassword(`Move${tag()}`);
    const address = newAddress();
    await setCount(key(officer.id), count);
    await signIn(context, officer.email);
    const dialog = await openFromMenu(page, member.id, "Change sign-in email…");
    const field = dialog.getByLabel("New email");
    const send = dialog.getByRole("button", { name: "Send link" });
    await field.fill(address);
    await click(send);

    const said = dialog.getByText(words);
    await expect(said).toBeVisible();
    await expect(field).toHaveValue(address);
    await expect(send).toBeDisabled();
    await above(said, field);
    await shot(page, testInfo, "change-sign-in-email-limit-reached");
  });
}

/**
 * Update members, at Check changes, with a file that changes the sign-in email
 * of `count` members. `beforeCheck` gets the officer to set their count.
 */
async function checkFile(
  page: Page,
  context: Parameters<typeof signIn>[0],
  count: number,
  beforeCheck: (officerId: string) => Promise<void>,
) {
  const officer = await makeOfficer();
  const people = [];
  for (let i = 0; i < count; i++)
    people.push(await makeWithPassword(`Listed${tag()}`));
  await beforeCheck(officer.id);
  await signIn(context, officer.email);
  await page.goto("/members/update");
  await page
    .locator('input[type="file"]')
    .setInputFiles(
      csvFile(
        csv([["App ID", "Email"], ...people.map((p) => [p.id, newAddress()])]),
      ),
    );
  await next(page, "Check changes");
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  return { officer, people };
}

async function chooseAnother(page: Page) {
  await click(main(page).getByRole("button", { name: "Choose another file" }));
  await expect(page.getByText("Step 1 of 3")).toBeVisible();
}

const own = (id: string) => `officer-today|sign-in-emails|${id}`;

test("Confirm a file that changes more sign-in emails than are left today says how many can still be changed, before anything is pressed", async ({
  context,
  page,
  setCount,
}, testInfo) => {
  test.slow();
  await checkFile(page, context, 13, (id) => setCount(own(id), 88));

  await expect(
    main(page).getByText(
      "This file changes 13 sign-in emails, and you can change 12 more today.",
    ),
  ).toBeVisible();
  await expect(
    main(page).getByText(
      "Leave up to 12 of them in the file, then choose it again. Do the rest tomorrow.",
    ),
  ).toBeVisible();
  await expect(main(page).getByText(NOT_SAVED_YET)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Update 13 members" }),
  ).toBeDisabled();
  await shot(page, testInfo, "update-members-some-left");
  await chooseAnother(page);
});

test("Confirm a file that changes sign-in emails once none are left today says to take them out", async ({
  context,
  page,
  setCount,
}, testInfo) => {
  await checkFile(page, context, 2, (id) => setCount(own(id), 100));

  await expect(
    main(page).getByText(
      "This file changes 2 sign-in emails, and today's limit for those is reached.",
    ),
  ).toBeVisible();
  await expect(
    main(page).getByText(
      "Take them out of the file, then choose it again. Do those tomorrow.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Update 2 members" }),
  ).toBeDisabled();
  await shot(page, testInfo, "update-members-none-left");
  await chooseAnother(page);
});

test("Confirm when more sign-in emails were changed after the check, updating changes nothing and says so", async ({
  context,
  page,
  setCount,
}, testInfo) => {
  const { officer, people } = await checkFile(page, context, 2, (id) =>
    setCount(own(id), 98),
  );
  await expect(main(page).getByText(NOT_SAVED_YET)).toBeVisible();
  // Meanwhile the officer changes two elsewhere.
  await setCount(own(officer.id), 100);

  await next(page, "Update 2 members");
  const dialog = page.getByRole("dialog");
  await click(dialog.getByRole("button", { name: "Update 2 members" }));

  await expect(dialog).toBeHidden();
  await expect(
    main(page).getByText(
      "Nothing was updated. This file changes 2 sign-in emails, and today's limit for those is reached.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Update 2 members" }),
  ).toBeDisabled();
  const kept = await getDb()
    .select({ email: accounts.email })
    .from(accounts)
    .where(
      inArray(
        accounts.id,
        people.map((p) => p.accountId),
      ),
    );
  expect(kept.map((a) => a.email).sort()).toEqual(
    people.map((p) => p.email).sort(),
  );
  await shot(page, testInfo, "update-members-nothing-updated");
  await chooseAnother(page);
});
