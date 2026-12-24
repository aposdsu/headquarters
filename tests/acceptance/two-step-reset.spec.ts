import type { Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts, members, outbox } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { grantRoster, tag } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { asSystemAdmin } from "./system-page-helpers";
import {
  PASSWORD,
  makeWithPassword,
  newAddress,
} from "./sign-in-email-change-helpers";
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
  whileChangingPermissions,
} from "./two-step-reset-helpers";
import { makeAdminMember } from "./two-step-sign-in-helpers";

// Resetting two-step sign-in for someone who lost their phone and backup codes:
// from a member's profile for an officer, and from the System page's Admins for
// the system admin. Also the day's wait between a reset and a change of sign-in
// email, in both orders. What the dialog says when two-step sign-in is required is in
// two-step-sign-in.alone.spec.ts, which may change that setting.
//
// Each test makes its own people, so parallel tests share nothing.

needsDatabase();
// Making an admin can wait for another spec to let the admins go.
test.setTimeout(120_000);

const RESET = "Reset two-step sign-in";
const CHANGE_EMAIL = "Change sign-in email…";

const anHourAgo = () => new Date(Date.now() - 60 * 60 * 1000);

// The end of the wait, such as "Wed, Dec 23 at 4:05 PM".
const UNTIL = String.raw`\w{3}, \w{3} \d{1,2} at \d{1,2}:\d{2}\s[AP]M`;

const officerEmailWait = new RegExp(
  `Pat's email can't change until ${UNTIL}, a day after Pat's two-step sign-in was reset\\. The wait stops someone pretending to be Pat from changing both at once\\.`,
);
const ownEmailWait = new RegExp(
  `Your email can't change until ${UNTIL}, a day after your two-step sign-in was reset\\. The wait stops someone who got into your account from changing both at once\\.`,
);

const emailsMentioning = async (address: string) =>
  (
    await getDb()
      .select({ id: outbox.id })
      .from(outbox)
      .where(sql`${outbox.payload}::text ilike ${"%" + address + "%"}`)
  ).length;

/** On a profile whose sign-ins only others may touch: both items are off, and say why. */
async function expectBothDisabled(page: Page) {
  await click(moreActions(page));
  await expect(resetItem(page)).toBeDisabled();
  await expect(
    page.getByText("Only the system admin can reset theirs"),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: CHANGE_EMAIL }),
  ).toBeDisabled();
  await expect(
    page.getByText("Only they can change it, in Settings"),
  ).toBeVisible();
  await expect(forceItem(page)).toBeEnabled();
}

/** Their Edit profile has the email read only, with no link to change it. */
async function expectNoEmailLinkOnEdit(page: Page, memberId: string) {
  await page.goto(`/members/${memberId}/edit`);
  await expect(page.getByLabel("Email")).toBeDisabled();
  await expect(page.getByText(/also signs in with this\./)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Change sign-in email" }),
  ).toHaveCount(0);
}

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
  expect(at("Change sign-in email")).toBe(at(RESET) + 1);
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
    .set({ emailBouncedAt: new Date("2026-03-13T20:00:00Z") })
    .where(eq(members.id, target.id));

  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);

  // Change sign-in email says so too. Marking the address as working takes a
  // permission this officer doesn't have, so neither place offers it.
  await click(moreActions(page));
  const changeItem = page.getByRole("menuitem", { name: CHANGE_EMAIL });
  await expect(changeItem).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: /^Mark email as working/ }),
  ).toHaveCount(0);
  await click(changeItem);
  const change = page.getByRole("dialog");
  await expect(change).toContainText(
    `Emails to ${target.email} have bounced since Mar 13.`,
  );
  await expect(change).toContainText(
    "If Pat says the address works, there's no need to change it.",
  );
  await expect(
    change.getByRole("button", { name: "Mark email as working" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(change).toHaveCount(0);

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

test("Confirm an officer finds Reset two-step sign-in and Change sign-in email disabled on an admin's profile, each saying why", async ({
  page,
  context,
}, testInfo) => {
  const officer = await makeResetter();
  await grantRoster(officer.id);
  const admin = await makeAdminMember();
  try {
    await turnOnTwoStep(admin.userId);
    const { id } = await adminRecord(admin.email);
    await signIn(context, officer.email);
    await page.goto(`/members/${id}`);
    await expectBothDisabled(page);
    await shot(page, testInfo, "reset-two-step-admin-profile");
    await expectNoEmailLinkOnEdit(page, id);
    expect((await twoStepState(admin.userId)).enabled).toBe(true);
  } finally {
    await admin.release();
  }
});

test("Confirm both are disabled too for someone who can change permissions without being an admin", async ({
  page,
  context,
}, testInfo) => {
  const officer = await makeResetter();
  await grantRoster(officer.id);
  const target = await makeTarget();
  await whileChangingPermissions([target.id], async () => {
    await signIn(context, officer.email);
    await page.goto(`/members/${target.id}`);
    await expectBothDisabled(page);
    await shot(page, testInfo, "reset-two-step-permissions-profile");
    await expectNoEmailLinkOnEdit(page, target.id);
  });
});

test("Confirm the system admin resets two-step sign-in for someone who can change permissions without being an admin, listed under Others once they've set it up", async ({
  page,
  browser,
}, testInfo) => {
  const target = await makeTarget();
  const notSetUp = await makeTarget({ setUp: false });
  await signInElsewhere(browser, target.email);
  await asSystemAdmin(page, async () => {
    await whileChangingPermissions([target.id, notSetUp.id], async () => {
      const main = page.getByRole("main");
      const ITEM = "Reset two-step sign-in…";
      const resetFor = (name: string) =>
        main
          .getByRole("listitem")
          .filter({ hasText: name })
          .getByRole("button", { name: ITEM });
      await page.goto("/system/admins");
      await expect(
        main.getByRole("heading", {
          name: "Others who can change permissions",
        }),
      ).toBeVisible();
      await expect(
        main.getByText(
          "They aren't admins, but a role or position lets them change permissions, so only you can reset their two-step sign-in. People who haven't set it up aren't listed.",
        ),
      ).toBeVisible();
      await expect(main.getByText(notSetUp.name)).toHaveCount(0);
      await expect(
        main.getByRole("button", { name: `More for ${target.name}` }),
      ).toHaveCount(0);
      await shot(page, testInfo, "others-who-can-change-permissions");

      await click(resetFor(target.name));
      const dialog = await expectResetDialog(page, target.name, "Pat");
      await click(dialog.getByRole("button", { name: RESET }));
      await expect(
        page.getByText(`Two-step sign-in reset. ${target.name} was emailed.`),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      // Nothing left to reset, so they're no longer listed.
      await expect(main.getByText(target.name)).toHaveCount(0);

      expect(await sessionCount(target.accountId)).toBe(0);
      expect(await twoStepState(target.accountId)).toEqual({
        enabled: false,
        apps: 0,
      });
      expect(await resetEmailCount(target)).toBe(1);
    });
  });
});

test("Confirm an officer can't change a member's sign-in email within 24 hours of their two-step sign-in being reset", async ({
  page,
  context,
}, testInfo) => {
  const officer = await makeResetter();
  await grantRoster(officer.id);
  const target = await makeTarget({ setUp: false });
  await getDb()
    .update(accounts)
    .set({ twoStepResetAt: anHourAgo() })
    .where(eq(accounts.id, target.accountId));
  const address = newAddress();

  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);
  await click(moreActions(page));
  await click(page.getByRole("menuitem", { name: CHANGE_EMAIL }));
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New email").fill(address);
  await click(dialog.getByRole("button", { name: "Send link" }));
  await expect(dialog.getByText(officerEmailWait)).toBeVisible();
  await shot(page, testInfo, "change-email-after-reset");
  expect(await emailsMentioning(address)).toBe(0);
});

test("Confirm a member can't change their own email within 24 hours of their two-step sign-in being reset", async ({
  page,
  context,
}, testInfo) => {
  const member = await makeWithPassword(`Waits${tag()}`);
  await getDb()
    .update(accounts)
    .set({ twoStepResetAt: anHourAgo() })
    .where(eq(accounts.id, member.accountId));
  const address = newAddress();

  await signIn(context, member.email);
  await page.goto("/settings/account/email");
  await page.getByLabel("New email").fill(address);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Send link" }));
  await expect(page.getByText(ownEmailWait)).toBeVisible();
  await shot(page, testInfo, "own-email-after-reset");
  expect(await emailsMentioning(address)).toBe(0);
});

test("Confirm two-step sign-in can't be reset within 24 hours of an officer changing the member's sign-in email", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const officer = await makeResetter();
  const target = await makeTarget();
  await getDb()
    .update(accounts)
    .set({ emailChangedByOfficerAt: anHourAgo() })
    .where(eq(accounts.id, target.accountId));
  await signInElsewhere(browser, target.email);

  await signIn(context, officer.email);
  await page.goto(`/members/${target.id}`);
  await openResetDialog(page);
  const dialog = resetDialog(page);
  await expect(
    dialog.getByText(
      new RegExp(
        `Pat's two-step sign-in can't be reset until ${UNTIL}, a day after an officer changed Pat's sign-in email\\.`,
      ),
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "The wait stops someone pretending to be Pat from changing both at once.",
    ),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: RESET })).toBeDisabled();
  // Nothing to check with them while it can't be done.
  await expect(dialog.getByText(/Check it's really/)).toHaveCount(0);
  await shot(page, testInfo, "reset-after-email-change");

  expect(await sessionCount(target.accountId)).toBeGreaterThan(0);
  expect(await twoStepState(target.accountId)).toEqual({
    enabled: true,
    apps: 1,
  });
  expect(await resetEmailCount(target)).toBe(0);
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
