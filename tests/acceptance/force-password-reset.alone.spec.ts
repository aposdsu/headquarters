// Forcing a password reset while HQ can or can't send email: the notice in the
// confirmation dialog, and the toast once it's done. Also what it says for a
// member whose email bounces and who can change permissions, since that depends
// on whether HQ can send. It runs alone, since it changes HQ's sending account,
// which every other spec shares. The rest of the screens are in
// force-password-reset.spec.ts.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { grantOnly, markBounced } from "./invitations-helpers";
import { connectSending } from "./sending-account-helpers";
import { grantRoster, makeMember, tag } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import { whileChangingPermissions } from "./two-step-reset-helpers";

needsDatabase();

const PASSWORD = "a-long-made-up-password-for-tests";

test.beforeEach(async () => {
  if (process.env.DATABASE_URL) await emailWorks();
});

test.afterEach(async () => {
  if (process.env.DATABASE_URL) await emailWorks();
});

/** The sending account connected, with nothing noted against it. */
async function emailWorks() {
  await clearNotes();
  await connectSending();
}

/** As before anyone has connected the sending account. */
async function neverConnected() {
  await clearNotes();
  await getDb().$client.query(
    "delete from google_connections where account = 'sending'",
  );
}

async function clearNotes() {
  await getDb().$client.query(
    `delete from rate_limit
     where key like 'stopped:sending:%' or key like 'gmail-limit:%'
        or key = 'asked-while-stopped|sending'`,
  );
}

async function plant(key: string, at: number) {
  await getDb().$client.query(
    `insert into rate_limit (id, key, count, last_request)
     values (gen_random_uuid()::text, $1, 1, $2)
     on conflict (key) do update set last_request = excluded.last_request`,
    [key, at],
  );
}

/** Gmail takes no more email from HQ for now. */
async function gmailFull() {
  await emailWorks();
  const hour = 60 * 60 * 1000;
  await plant("stopped:sending:limit", Date.now() - hour);
  await plant("gmail-limit:sending", Date.now() + hour);
  // Nothing asks Gmail, which would end the limit, during the test.
  await plant("asked-while-stopped|sending", Date.now() + hour);
}

/** Google ended HQ's access to the sending account. */
async function accountStopped() {
  await emailWorks();
  await getDb().$client.query(
    "update google_connections set broken_at = now() where account = 'sending'",
  );
}

/** An officer who may force a reset, and a member who signs in with a password. */
async function people() {
  const t = tag();
  const officer = await makeMember({ lastName: `Sender${t}`, signIn: true });
  await grantOnly(officer.id, "force-a-password-reset");
  await grantRoster(officer.id);
  return { officer, target: await withPassword(`Sendee${t}`) };
}

/** A member who signs in with an email and a password. */
async function withPassword(lastName: string) {
  const email = `reset-${randomUUID().slice(0, 8)}@example.test`;
  const { id: accountId } = await createAccount(getDb(), {
    email,
    password: PASSWORD,
    name: `Pat ${lastName}`,
  });
  const [m] = await getDb()
    .insert(members)
    .values({ firstName: "Pat", lastName, email, accountId })
    .returning({ id: members.id });
  return { id: m!.id, name: `Pat ${lastName}`, email };
}

const STOPPED = "HQ can't send email right now.";
const PAUSED = "Gmail isn't taking more email from HQ for now.";

const stoppedSecond =
  "Pat can't sign in until it's working again. If no link comes then, Forgot password sends one. If someone else may be using the account, reset it anyway: it signs them out at once.";
const pausedSecond =
  "The link may not get through, and Pat can't sign in until one does. If none comes, Forgot password sends another. If someone else may be using the account, reset it anyway: it signs them out at once.";

/**
 * Opens the member's profile and its reset dialog until the dialog shows what's
 * expected: HQ reads whether it can send at most half a minute late.
 */
async function openDialogUntil(
  page: Page,
  memberId: string,
  shows: (dialog: Locator) => Promise<void>,
): Promise<Locator> {
  const dialog = page.getByRole("dialog");
  await expect(async () => {
    await page.goto(`/members/${memberId}`);
    await click(page.getByRole("button", { name: "More actions" }));
    await click(page.getByRole("menuitem", { name: "Force password reset…" }));
    await expect(dialog).toBeVisible({ timeout: 3_000 });
    await shows(dialog);
  }).toPass({ timeout: 60_000, intervals: [5_000] });
  return dialog;
}

const ANYWAY =
  "If someone else may be using the account, reset it anyway: it signs them out at once.";
const ONLY_THEY =
  "Only Pat can change the email, in Settings, so ask them to do that first.";

/**
 * Opens the reset dialog of a member whose email bounces and who can change
 * permissions, so no officer can change that email, and checks what it says
 * about it. `notice` is the two lines about HQ not sending, when it can't.
 */
async function checkBouncingPermissionChanger(
  page: Page,
  notice?: { first: string; second: string },
) {
  const member = await withPassword(`Keys${tag()}`);
  await markBounced(member.id);
  // Somebody who can change permissions, only while this looks at them.
  await whileChangingPermissions([member.id], async () => {
    const bounces = `Emails to ${member.email} bounce, so the link may not arrive, and Pat can't sign in without it.`;
    // The last sentence is here only when the notice about HQ doesn't say it.
    const second = notice ? ONLY_THEY : `${ONLY_THEY} ${ANYWAY}`;
    const lines = notice
      ? [bounces, second, notice.first, notice.second]
      : [bounces, second];
    const dialog = await openDialogUntil(page, member.id, async (d) => {
      for (const line of lines) {
        await expect(d.getByText(line, { exact: true })).toBeVisible({
          timeout: 1_000,
        });
      }
      if (!notice) {
        await expect(d.getByText(STOPPED)).toHaveCount(0, { timeout: 1_000 });
        await expect(d.getByText(PAUSED)).toHaveCount(0, { timeout: 1_000 });
      }
    });
    await expect(dialog.getByText("Fix email")).toHaveCount(0);
    await expect(dialog.getByText("Fix their email first")).toHaveCount(0);
    await expect(
      dialog.getByText("If someone else may be using the account"),
    ).toHaveCount(1);
    await expect(
      dialog.getByRole("button", { name: "Reset password" }),
    ).toBeEnabled();
  });
}

async function reset(dialog: Locator) {
  const button = dialog.getByRole("button", { name: "Reset password" });
  await expect(button).toBeEnabled();
  await click(button);
}

test("Confirm while HQ can send email, the reset dialog says nothing about HQ's email and the toast says the member was emailed a link, and for a bouncing member who can change permissions it says only they can change the email, with no Fix email", async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const { officer, target } = await people();
  await signIn(context, officer.email);
  const dialog = await openDialogUntil(page, target.id, async (d) => {
    await expect(d.getByText(STOPPED)).toHaveCount(0, { timeout: 1_000 });
    await expect(d.getByText(PAUSED)).toHaveCount(0, { timeout: 1_000 });
  });
  await reset(dialog);
  await expect(
    page.getByText(`Password reset. ${target.name} was emailed a link.`, {
      exact: true,
    }),
  ).toBeVisible();

  await test.step("a bouncing member who can change permissions", () =>
    checkBouncingPermissionChanger(page));
});

const cannot = [
  {
    when: "Gmail takes no more email for now",
    set: gmailFull,
    first: PAUSED,
    second: pausedSecond,
    toast: (name: string) =>
      `Password reset. HQ will try to send ${name} a link.`,
    shotName: "force-reset-gmail-full",
  },
  {
    when: "no sending account was ever connected",
    set: neverConnected,
    first: STOPPED,
    second: stoppedSecond,
    toast: (name: string) =>
      `Password reset. ${name} can't sign in until HQ can send email again.`,
    shotName: "force-reset-never-connected",
    // One state is enough to show the two notices together.
    withBouncing: true,
  },
  {
    when: "Google ended HQ's access to the sending account",
    set: accountStopped,
    first: STOPPED,
    second: stoppedSecond,
    toast: (name: string) =>
      `Password reset. ${name} can't sign in until HQ can send email again.`,
    shotName: "force-reset-account-stopped",
  },
];

for (const state of cannot) {
  test(`Confirm while ${state.when}, the reset dialog says so, Reset password stays on, and the toast says what that means for the member`, async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const { officer, target } = await people();
    await state.set();
    await signIn(context, officer.email);
    const dialog = await openDialogUntil(page, target.id, async (d) => {
      await expect(d.getByText(state.first, { exact: true })).toBeVisible({
        timeout: 1_000,
      });
      await expect(d.getByText(state.second, { exact: true })).toBeVisible({
        timeout: 1_000,
      });
    });
    await shot(page, testInfo, state.shotName);
    await reset(dialog);
    await expect(
      page.getByText(state.toast(target.name), { exact: true }),
    ).toBeVisible();
    await expect(dialog).toBeHidden();

    if (state.withBouncing) {
      await test.step("a bouncing member who can change permissions has both notices, with when to reset anyway said once", () =>
        checkBouncingPermissionChanger(page, state));
    }
  });
}
