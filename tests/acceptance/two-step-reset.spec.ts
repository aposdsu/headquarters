import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { grantRoster } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import {
  expectResetDialog,
  forceItem,
  makeResetter,
  makeTarget,
  moreActions,
  openResetDialog,
  resetDialog,
  resetEmailCount,
  resetItem,
  sessionCount,
  signInElsewhere,
  turnOnTwoStep,
  twoStepState,
} from "./two-step-reset-helpers";
import { makeAdminMember } from "./two-step-sign-in-helpers";

// Resetting two-step sign-in for someone who lost their phone and backup codes:
// from a member's profile for an officer, and from the System page's Admins for
// the system admin. What the dialog says when two-step sign-in is required is in
// two-step-sign-in.alone.spec.ts, which may change that setting.
//
// Each test makes its own people, so parallel tests share nothing.

needsDatabase();
// Making an admin can wait for another spec to let the admins go.
test.setTimeout(120_000);

const RESET = "Reset two-step sign-in";

async function adminRecord(email: string) {
  const [row] = await getDb()
    .select({ id: members.id, lastName: members.lastName })
    .from(members)
    .where(eq(members.email, email));
  return { id: row!.id, name: `Gwen ${row!.lastName}` };
}

test("Confirm an officer resets a member's two-step sign-in from More actions: the member is signed out everywhere, emailed, and the menu item goes", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const officer = await makeResetter();
  const target = await makeTarget();
  await signInElsewhere(browser, target.email);
  expect(await sessionCount(target.accountId)).toBeGreaterThan(0);

  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);
  await click(moreActions(page));
  await expect(resetItem(page)).toBeEnabled();
  const items = await page.getByRole("menuitem").allInnerTexts();
  const at = (start: string) =>
    items.findIndex((text) => text.trim().startsWith(start));
  expect(at(RESET)).toBe(at("Force password reset") + 1);
  await shot(page, testInfo, "reset-two-step-menu");

  await click(resetItem(page));
  const dialog = await expectResetDialog(page, target.name, "Pat");
  await expect(dialog.getByText(/bounce/)).toHaveCount(0);
  await shot(page, testInfo, "reset-two-step-dialog");

  await click(dialog.getByRole("button", { name: RESET }));
  await expect(
    page.getByText(`Two-step sign-in reset. ${target.name} was emailed.`),
  ).toBeVisible();
  await expect(dialog).toBeHidden();
  await shot(page, testInfo, "reset-two-step-done");

  expect(await sessionCount(target.accountId)).toBe(0);
  expect(await twoStepState(target.accountId)).toEqual({
    enabled: false,
    apps: 0,
  });
  expect(await resetEmailCount(target)).toBe(1);
  await click(moreActions(page));
  await expect(forceItem(page)).toBeVisible();
  await expect(resetItem(page)).toHaveCount(0);
});

test("Confirm Cancel in the reset two-step sign-in dialog changes nothing", async ({
  page,
  context,
  browser,
}) => {
  const officer = await makeResetter();
  const target = await makeTarget();
  await signInElsewhere(browser, target.email);
  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);
  await openResetDialog(page);
  await click(resetDialog(page).getByRole("button", { name: "Cancel" }));
  await expect(resetDialog(page)).toBeHidden();

  expect(await sessionCount(target.accountId)).toBeGreaterThan(0);
  expect(await twoStepState(target.accountId)).toEqual({
    enabled: true,
    apps: 1,
  });
  expect(await resetEmailCount(target)).toBe(0);
});

test("Confirm when a member's emails bounce, the reset dialog says to tell them yourself and the toast doesn't say they were emailed", async ({
  page,
  context,
}, testInfo) => {
  const officer = await makeResetter();
  const target = await makeTarget();
  await getDb()
    .update(members)
    .set({ emailBouncedAt: new Date() })
    .where(eq(members.id, target.id));

  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);
  await openResetDialog(page);
  const dialog = await expectResetDialog(page, target.name, "Pat");
  await expect(
    dialog.getByText(
      `Emails to ${target.email} bounce, so HQ can't tell them. Tell them yourself.`,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "reset-two-step-bouncing");

  await click(dialog.getByRole("button", { name: RESET }));
  await expect(
    page.getByText("Two-step sign-in reset.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/was emailed/)).toHaveCount(0);
  await expect(dialog).toBeHidden();
  expect(await twoStepState(target.accountId)).toEqual({
    enabled: false,
    apps: 0,
  });
});

test("Confirm Reset two-step sign-in isn't offered for a member who hasn't set it up, or on the officer's own profile", async ({
  page,
  context,
}) => {
  const officer = await makeResetter();
  await turnOnTwoStep(officer.accountId);
  const target = await makeTarget({ setUp: false });
  await signIn(context, officer.email);

  await page.goto(`/members/${target.id}`);
  await click(moreActions(page));
  await expect(forceItem(page)).toBeVisible();
  await expect(resetItem(page)).toHaveCount(0);

  await page.goto(`/members/${officer.id}`);
  await expect(
    page.getByRole("heading", { name: new RegExp(officer.lastName) }),
  ).toBeVisible();
  await expect(resetItem(page)).toHaveCount(0);
  if (await moreActions(page).count()) {
    await click(moreActions(page));
    await expect(resetItem(page)).toHaveCount(0);
  }
});

test("Confirm a member without the permission to force a password reset isn't offered Reset two-step sign-in", async ({
  page,
  context,
}) => {
  const officer = await makeResetter();
  const target = await makeTarget();
  // Another officer, who manages the roster and nothing else.
  const other = await makeTarget({ setUp: false });
  await grantRoster(other.id);
  await signIn(context, other.email);
  await page.goto(`/members/${target.id}`);
  await expect(
    page.getByRole("heading", { name: new RegExp(target.name.slice(4)) }),
  ).toBeVisible();
  await expect(resetItem(page)).toHaveCount(0);
  if (await moreActions(page).count()) {
    await click(moreActions(page));
    await expect(resetItem(page)).toHaveCount(0);
  }

  // The same profile does offer it to someone who may.
  await context.clearCookies();
  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);
  await click(moreActions(page));
  await expect(resetItem(page)).toBeVisible();
});

test("Confirm an officer finds Reset two-step sign-in disabled on an admin's profile, saying only the system admin can", async ({
  page,
  context,
}, testInfo) => {
  const officer = await makeResetter();
  const admin = await makeAdminMember();
  try {
    await turnOnTwoStep(admin.userId);
    const { id } = await adminRecord(admin.email);
    await signIn(context, officer.email);
    await page.goto(`/members/${id}`);
    await click(moreActions(page));
    await expect(resetItem(page)).toBeDisabled();
    await expect(
      page.getByText("Only the system admin can reset an admin's"),
    ).toBeVisible();
    await shot(page, testInfo, "reset-two-step-admin-profile");
    expect((await twoStepState(admin.userId)).enabled).toBe(true);
  } finally {
    await admin.release();
  }
});

test("Confirm the system admin resets an admin's two-step sign-in from Admins, offered only once that admin has set it up", async ({
  page,
  browser,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    const admin = await makeAdminMember();
    try {
      const { id, name } = await adminRecord(admin.email);
      const more = page
        .getByRole("main")
        .getByRole("button", { name: `More for ${name}` });

      await page.goto("/system/admins");
      await click(more);
      await expect(
        page.getByRole("menuitem", { name: "Remove admin role…" }),
      ).toBeVisible();
      await expect(resetItem(page)).toHaveCount(0);

      await turnOnTwoStep(admin.userId);
      await signInElsewhere(browser, admin.email);
      await page.reload();
      await click(more);
      await click(resetItem(page));
      const dialog = await expectResetDialog(page, name, "Gwen");
      await shot(page, testInfo, "reset-admin-two-step-dialog");
      await click(dialog.getByRole("button", { name: RESET }));
      await expect(
        page.getByText(`Two-step sign-in reset. ${name} was emailed.`),
      ).toBeVisible();
      await expect(dialog).toBeHidden();

      expect(await sessionCount(admin.userId)).toBe(0);
      expect(await twoStepState(admin.userId)).toEqual({
        enabled: false,
        apps: 0,
      });
      expect(
        await resetEmailCount({
          id,
          accountId: admin.userId,
          email: admin.email,
        }),
      ).toBe(1);
      await click(more);
      await expect(
        page.getByRole("menuitem", { name: "Remove admin role…" }),
      ).toBeVisible();
      await expect(resetItem(page)).toHaveCount(0);
    } finally {
      await admin.release();
    }
  });
});
