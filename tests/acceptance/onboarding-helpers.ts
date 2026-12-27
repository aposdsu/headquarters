// Helpers for the onboarding specs (accepting an invitation and the steps
// after it). Not a test file. Every test invites its own person, through the
// real invite action, and gives the invitation a link it knows.
//
// SHARED STATE: the profile fields a chapter asks during onboarding apply to
// every new member, so a test that turns one on would add a step to every
// other test's onboarding. Tests that walk onboarding import `test` from here
// (a shared database lock: they run side by side). Tests that turn a field on
// import `changingFieldsTest` (the same lock, exclusive), which also turns
// everything off again when the test ends, and go in *.alone.spec.ts files.
//
// Assumed markup (the tests find things by role and visible text):
// - a field with an error has aria-invalid="true";
// - "Pronouns", "Month" and "Day" are native selects.
import pg from "pg";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts } from "../../server/db/schema.ts";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { newInvitationToken } from "../../server/invitations.ts";
import { expect, test as base } from "../support/test";
import {
  makeAccountType,
  makeInviter,
  seedInvitation,
  tag,
} from "./invitations-helpers";
import { cleanUpFields } from "./profile-fields-helpers";
import { click } from "./shell-helpers";

const LOCK = 40_000_071;

/** Asks for the built-in Birthday field during onboarding (off to start). */
export const askForBirthday = () =>
  getDb().$client.query(
    "update profile_fields set ask_during_onboarding = true where key = 'birthday'",
  );

const locked = (lockFunction: string, restore: () => Promise<void>) =>
  base.extend<{ onboardingFields: void }>({
    onboardingFields: [
      async ({}, use) => {
        if (!process.env.DATABASE_URL) {
          if (process.env.CI) throw new Error("CI must set DATABASE_URL");
          base.skip(true, "Needs DATABASE_URL (a seeded Postgres).");
        }
        // A connection of its own: the app's pool only has two.
        const lock = new pg.Client({
          connectionString: process.env.DATABASE_URL,
        });
        await lock.connect();
        try {
          await lock.query(`select ${lockFunction}($1)`, [LOCK]);
          try {
            await use();
          } finally {
            await restore();
          }
        } finally {
          // Closing the connection lets the lock go.
          await lock.end();
        }
      },
      // Waiting for the lock counts as set-up time, not the test's.
      { auto: true, timeout: 600_000 },
    ],
  });

export const test = locked("pg_advisory_lock_shared", async () => {});
export const changingFieldsTest = locked("pg_advisory_lock", async () => {
  // Also turns off a field made on the settings screen by a test that failed.
  await getDb().$client.query(
    "update profile_fields set ask_during_onboarding = false where key is null or key = 'birthday'",
  );
  await cleanUpFields();
});

export const PASSWORD = "a-long-made-up-password-for-tests";

/** Gives a member's invitation a new link and returns its token. Older links stop working. */
export async function newLinkFor(memberId: string) {
  const { token, tokenHash } = newInvitationToken();
  await getDb().$client.query(
    "update invitations set token_hash = $2 where member_id = $1",
    [memberId, tokenHash],
  );
  return token;
}

/** A newly invited person and the address of their link. */
export async function invitePerson() {
  const officer = await makeInviter(`Inviter${tag()}`);
  const type = await makeAccountType(`Invitee ${tag()}`);
  const invited = await seedInvitation(officer, {
    lastName: `Newcomer${tag()}`,
    typeId: type.id,
  });
  const token = await newLinkFor(invited.memberId);
  return { ...invited, link: `/invite/${token}` };
}

export async function memberState(memberId: string) {
  const { rows } = await getDb().$client.query<{
    first_name: string;
    middle_name: string | null;
    last_name: string;
    preferred_first_name: string | null;
    pronouns: string | null;
    phone: string | null;
    email: string;
    birthday_month: number | null;
    birthday_day: number | null;
    account_id: string | null;
    onboarding_step: number | null;
  }>("select * from members where id = $1", [memberId]);
  return rows[0]!;
}

export const accountsFor = (email: string) =>
  getDb()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.email, email.toLowerCase()));

export async function acceptedAt(memberId: string) {
  const { rows } = await getDb().$client.query<{ accepted_at: Date | null }>(
    "select accepted_at from invitations where member_id = $1",
    [memberId],
  );
  return rows[0]!.accepted_at;
}

export const passwordField = (page: Page) =>
  page.getByLabel("Password", { exact: true });

export const createAccountButton = (page: Page) =>
  page.getByRole("button", { name: "Create account" });

/** Opens a working link: the page with the password field. */
export async function openLink(page: Page, link: string) {
  await page.goto(link);
  await expect(passwordField(page)).toBeVisible();
}

const STEPS = {
  about: "About you",
  contact: "Contact",
  details: "Chapter details",
} as const;

/** The browser is on this onboarding step, at its own address. */
export async function expectStep(page: Page, step: keyof typeof STEPS) {
  await expect(page).toHaveURL(new RegExp(`/welcome/${step}$`));
  await expect(
    page.getByRole("heading", { name: STEPS[step], level: 1 }),
  ).toBeVisible();
}

/** Opens the link, sets the password and waits for the first onboarding step. */
export async function acceptInvitation(page: Page, link: string) {
  await openLink(page, link);
  await passwordField(page).fill(PASSWORD);
  await click(createAccountButton(page));
  await expectStep(page, "about");
}

export const field = (page: Page, label: RegExp) => page.getByLabel(label);
export const firstName = (page: Page) => field(page, /^First name/);
export const middleName = (page: Page) => field(page, /^Middle name/);
export const lastName = (page: Page) => field(page, /^Last name/);
export const preferredName = (page: Page) =>
  field(page, /^Preferred first name/);
export const pronouns = (page: Page) => field(page, /^Pronouns/);
export const ownPronouns = (page: Page) => field(page, /^Your pronouns/);
export const phone = (page: Page) => field(page, /^Phone/);
export const email = (page: Page) => field(page, /^Email/);

export const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
/**
 * The last onboarding step's button. A signed-in page goes by the app name the
 * chapter has saved in settings, not the one the app was built with.
 */
export const goToAppButton = async (page: Page) =>
  button(page, `Go to ${appName(await getChapterSettings(getDb()))}`);
/** A button, or a link styled as one. */
export const buttonOrLink = (page: Page, name: string) =>
  button(page, name).or(page.getByRole("link", { name, exact: true }));

/** Loads the page in dark and then light mode; every load is checked with axe. */
export async function checkBothModes(page: Page, path: string) {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(path);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(path);
}

export const heading = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { name });
