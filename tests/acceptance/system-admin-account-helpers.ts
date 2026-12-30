// Helpers for the specs about Your account, changing your own email, Forgot
// password and Confirm your identity. Not a test file.
//
// Assumptions the build must meet, on top of the other system admin specs':
// - Your account is /system/account, opened from the account menu's "Your
//   account" item (the menu's avatar on phones).
// - Every link in an email the app sends (a new address's link, Forgot
//   password's link) is an address under /system/ on the app's own host, so a
//   test finds it as the first such address in the queued email.
// - The page a Forgot password link opens asks for "New password" and "Confirm
//   new password", with one button whose name has "password" in it.
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { getDb } from "../../server/db/index.ts";
import { systemAdminLinkEmail } from "../../server/email/system-admin-link.ts";
import { sendSystemAdminSignInEmail } from "../../server/email/system-admin-sign-in.ts";
import { auditLog } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { expectHydrated } from "./people-import-helpers";
import { click } from "./shell-helpers";
import { accountButton } from "./system-admin-names-helpers";
import {
  ACCOUNT,
  codeAfter,
  emailsFor,
  fillConfirmCode,
} from "./system-admin-passwords-helpers";

export { ACCOUNT };

export const TEN_WRONG =
  "After 10 wrong codes in a row, every code is refused for 15 minutes, as at sign-in.";
export const BAD_CODE =
  "That code didn't work. Try the newest code in your app.";
export const NAME_ERROR = "Enter an email address, like name@example.com.";
export const SETUP_LINK = /https?:\/\/\S+\/system\/set-up\/[\w-]+/;

/** Presses the name in the menu (the avatar on phones) and chooses Your account. */
export async function openAccountFromMenu(page: Page, fullName: string) {
  const item = page.getByRole("menuitem", { name: "Your account" });
  // The menu can be pressed before the page is ready for it, and pressing it
  // again while it is open would close it, so press only while it isn't open.
  await expectHydrated(accountButton(page, fullName));
  await expect(async () => {
    if (!(await item.isVisible())) await accountButton(page, fullName).click();
    await expect(item).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
  await click(item);
  await expect(page).toHaveURL(/\/system\/account$/);
}

/**
 * Types the next right authenticator code into Confirm your identity, and
 * returns the window it used, for the next call.
 */
export async function confirmIdentity(
  page: Page,
  secret: string,
  after: number,
): Promise<number> {
  const next = await codeAfter(secret, after);
  await fillConfirmCode(page, next.code);
  return next.counter;
}

/** Every address in an email's text that opens under /system/. */
export function systemLinks(email: string): string[] {
  return (email.match(/https?:\/\/[^\s"\\<>]+/g) ?? []).filter((u) =>
    /\/system\//.test(u),
  );
}

/**
 * Every email queued for this address, newest first, as a person would read
 * it: an email about their sign-in rendered by the app's own email writer
 * into its subject and lines (the outbox holds only what happened), and any
 * other kind as the data it holds, which has its link in it. The fake Google
 * takes no email, so the outbox is where they stay.
 */
export async function mailTo(address: string): Promise<string[]> {
  const rows = await emailsFor(address);
  const out: string[] = [];
  for (const raw of rows) {
    let payload: { to?: string } | undefined;
    try {
      payload = JSON.parse(raw);
    } catch {
      out.push(raw);
      continue;
    }
    if (payload?.to?.toLowerCase() !== address.toLowerCase()) {
      out.push(raw);
      continue;
    }
    if ("what" in (payload as object)) {
      const p = payload as {
        what: "email" | "password";
        firstName: string | null;
        url: string;
      };
      const { subject, lines } = systemAdminLinkEmail(
        p,
        appName(await getChapterSettings(getDb())),
      );
      const [greeting, what, after] = lines;
      out.push(`${subject}\n${greeting}\n\n${what}\n${p.url}\n\n${after}\n`);
      continue;
    }
    out.push(raw);
    if (!("news" in (payload as object))) continue;
    await sendSystemAdminSignInEmail(async ({ emails }) => {
      for (const e of emails) out.push(`${e.subject}\n${e.text}`);
    })({ payload, db: getDb(), step: undefined as never });
  }
  return out;
}

/** The first system link in the newest email queued for this address that has one, or undefined. */
export async function linkSentTo(address: string): Promise<string | undefined> {
  for (const e of await mailTo(address))
    for (const l of systemLinks(e)) if (!/\/system\/set-up\//.test(l)) return l;
  return undefined;
}

/** Polls until an email to this address has a link, then returns it. */
export async function waitForLinkTo(address: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(async () => (link = await linkSentTo(address)), {
      message: `an email with a link queued for ${address}`,
    })
    .toBeTruthy();
  return link!;
}

/** Whether any email for these addresses holds all of these words. */
export async function hasEmail(address: string, ...words: string[]) {
  return (await mailTo(address)).some((e) => words.every((w) => e.includes(w)));
}

/** Polls until such an email is queued. */
export async function expectEmail(address: string, ...words: string[]) {
  await expect
    .poll(() => hasEmail(address, ...words), {
      message: `an email to ${address} with: ${words.join(" | ")}`,
    })
    .toBe(true);
}

/** No email to this address holds the word. */
export async function expectNoEmailWith(address: string, word: string) {
  for (const e of await mailTo(address)) expect(e).not.toContain(word);
}

/** Audit entries about a record, by the system admin's name on them. */
export async function auditAbout(recordId: string) {
  return getDb().select().from(auditLog).where(eq(auditLog.recordId, recordId));
}
