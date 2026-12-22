// A member whose session ends under an open page: how to sign them in, end the
// session, and read and answer the "You're signed out" window.
import { randomUUID } from "node:crypto";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createAccount } from "../../server/accounts.ts";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  members,
  rolePermissions,
  roles,
  sessions,
} from "../../server/db/schema.ts";
import { sessionCookies } from "../support/auth";
import { expect } from "../support/test";
import { THIS_TERM } from "./roster-helpers";
import { click, control, isPhone } from "./shell-helpers";

export const PASSWORD = "a-long-made-up-password-for-tests";
export const SIGNED_OUT = "You're signed out";
export const SIGNED_OUT_TEXT =
  "Your session ended, so this wasn't saved. Sign in again and HQ brings you back here with what you typed.";
export const DOWNLOAD_REFUSED_TEXT =
  "Your session ended, so the file didn't download. Sign in again and HQ brings you back here to download it.";

export const COPY_REFUSED_TEXT =
  "Your session ended, so nothing was copied. Sign in again and HQ brings you back here to try again.";

export const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);

/** Sign-in attempts are limited per client address, so each test has its own. */
export async function useOwnClientAddress(context: BrowserContext) {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
}

/** A member who signs in with PASSWORD, with these permissions this term. */
export async function makeMember(...permissions: string[]) {
  const db = getDb();
  const t = tag();
  const email = `signed-out-${t}@example.test`;
  const { id: accountId } = await createAccount(db, {
    email,
    password: PASSWORD,
    name: `Pat ${t}`,
  });
  const [member] = await db
    .insert(members)
    .values({ firstName: "Pat", lastName: t, email, accountId })
    .returning({ id: members.id });
  let roleId: string | undefined;
  if (permissions.length) {
    const [role] = await db
      .insert(roles)
      .values({ name: `Signed out ${t}` })
      .returning({ id: roles.id });
    roleId = role!.id;
    await db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role!.id, permission })),
      );
    await db
      .insert(grants)
      .values({ roleId, termId: THIS_TERM, memberId: member!.id });
  }
  return { id: member!.id, accountId, email, lastName: t, roleId };
}

export type Member = Awaited<ReturnType<typeof makeMember>>;

/** Signs in without the form. The 5-minute cached session cookie is left out. */
export async function startSession(context: BrowserContext, member: Member) {
  const cookies = await sessionCookies(getDb(), member.email);
  await context.addCookies(cookies.filter((c) => !/session_data/.test(c.name)));
}

// The two ways a session ends under an open page.
export type Ending = {
  how: string;
  end: (context: BrowserContext, member: Member) => Promise<void>;
};
export const ENDINGS: Ending[] = [
  {
    how: "the session cookie is gone from the browser",
    end: async (context: BrowserContext) => {
      await context.clearCookies();
    },
  },
  {
    how: "the session was ended on the server",
    end: async (context: BrowserContext, member: Member) => {
      // The cached copy would otherwise answer for 5 more minutes.
      await context.clearCookies({ name: /session_data/ });
      await getDb()
        .delete(sessions)
        .where(eq(sessions.userId, member.accountId));
    },
  },
];
export const [COOKIE_GONE, ENDED_ON_SERVER] = ENDINGS as [Ending, Ending];

export const signedOutDialog = (page: Page) =>
  page
    .getByRole("dialog", { name: SIGNED_OUT })
    .or(page.getByRole("alertdialog", { name: SIGNED_OUT }));

/** The dialog, with its words and both buttons; a sheet along the bottom on phones. */
export async function expectSignedOut(
  page: Page,
  text = SIGNED_OUT_TEXT,
): Promise<Locator> {
  const dialog = signedOutDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(text);
  await expect(control(dialog, "Sign in")).toBeVisible();
  await expect(control(dialog, "Not now")).toBeVisible();
  if (isPhone(page)) {
    const { width, height } = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = (await dialog.boundingBox())!;
        return [Math.round(box.width), Math.round(box.y + box.height)];
      })
      .toEqual([width, height]);
  }
  return dialog;
}

/** Everything sessionStorage holds, names and values, as one piece of text. */
export const stored = (page: Page) =>
  page.evaluate(() => Object.entries(sessionStorage).flat().join("\n"));

export async function expectStored(page: Page, ...values: string[]) {
  for (const value of values) {
    await expect
      .poll(() => stored(page), { message: `"${value}" is kept` })
      .toContain(value);
  }
}

export async function expectNotStored(page: Page, ...values: string[]) {
  for (const value of values) {
    await expect
      .poll(() => stored(page), { message: `"${value}" is not kept` })
      .not.toContain(value);
  }
}

export async function fillSignIn(page: Page, member: Member) {
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}

/** From the dialog to the sign-in screen. */
export async function goToSignIn(page: Page) {
  await click(control(signedOutDialog(page), "Sign in"));
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
}

/**
 * Presses a save that is refused, signs in from "You're signed out" and lands
 * back on the same page. `whileSignedOut` runs before signing in.
 */
export async function saveRefusedThenSignIn(
  page: Page,
  member: Member,
  save: Locator,
  whileSignedOut?: () => Promise<unknown>,
) {
  const path = new URL(page.url()).pathname;
  await click(save);
  await expectSignedOut(page);
  await goToSignIn(page);
  await whileSignedOut?.();
  await fillSignIn(page, member);
  await expect(page).toHaveURL((url) => url.pathname === path);
}
