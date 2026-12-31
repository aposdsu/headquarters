import { randomUUID } from "node:crypto";
import { getDb } from "../../server/db/index.ts";
import { accounts, members } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Settings (/settings): Edit profile is a row under You, as DESIGN.md's Member
// settings > One Settings page > Groups table shows it. It always shows, its
// summary (phone and tablet list) is the member's name plus " · pronouns" when
// they have some, and at every size it opens /members/{own id}/edit, so it is
// never the current item of the sub-navigation. Each test makes its own member.

needsDatabase();

async function makeMember(pronouns: string | null) {
  const tag = randomUUID().slice(0, 8);
  const email = `editrow-${tag}@example.test`;
  const accountId = `user-editrow-${tag}`;
  const db = getDb();
  await db
    .insert(accounts)
    .values({ id: accountId, name: `Alex ${tag}`, email });
  const [m] = await db
    .insert(members)
    .values({ firstName: "Alex", lastName: tag, email, accountId, pronouns })
    .returning({ id: members.id });
  return { email, id: m!.id, name: `Alex ${tag}` };
}

const editRow = (page: import("@playwright/test").Page) =>
  page
    .getByRole("main")
    .getByRole("link", { name: /^Edit profile/ })
    .filter({ visible: true });

// Both sizes: phone lists the rows with summaries, desktop shows them in the
// sub-navigation without summaries.
test(
  "Confirm Settings shows Edit profile as a row under You at every size, with the member's name and pronouns as its summary on phones",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const m = await makeMember("he/him");
    await signIn(context, m.email);
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText("You", { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(editRow(page)).toHaveCount(1);
    if (isPhone(page)) {
      await expect(editRow(page)).toContainText(`${m.name} · he/him`);
    }
    await shot(page, testInfo, "settings-edit-profile-row");
  },
);

test("Confirm Edit profile's summary is just the member's name when they have no pronouns", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMember(null);
  await signIn(context, m.email);
  await page.goto("/settings");
  await expect(editRow(page)).toContainText(m.name);
  await expect(editRow(page)).not.toContainText("·");
  await shot(page, testInfo, "settings-edit-profile-no-pronouns");
});

test(
  "Confirm choosing Edit profile opens the member's own Edit profile page, and it is not the current item in the sub-navigation",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const m = await makeMember("they/them");
    await signIn(context, m.email);
    await page.goto("/settings");
    await expect(editRow(page)).toBeVisible();
    if (!isPhone(page)) {
      // Settings shows Account here; Edit profile is never marked current.
      await expect(
        page.getByRole("heading", { name: "Account", level: 2 }),
      ).toBeVisible();
      await expect(editRow(page)).not.toHaveAttribute("aria-current", /.+/);
    }
    await click(editRow(page));
    await expect(page).toHaveURL(new RegExp(`/members/${m.id}/edit$`));
    await expect(
      page.getByRole("heading", { name: "Edit profile" }).first(),
    ).toBeVisible();
    await shot(page, testInfo, "settings-edit-profile-opened");
  },
);

test("Confirm Settings does not show the line Your name, pronouns and photo are on your profile.", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeMember(null);
  await signIn(context, m.email);
  await page.goto("/settings");
  await expect(editRow(page)).toBeVisible();
  await expect(
    page.getByText("Your name, pronouns and photo are on your profile."),
  ).toHaveCount(0);
  await shot(page, testInfo, "settings-no-profile-line");
});
