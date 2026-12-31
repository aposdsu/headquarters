// Helpers for the two-step sign-in specs. Not a test file.
//
// Shared state: the members' two-step settings (and the kinds allowed) are one
// set for the whole e2e database, and the seed has one admin. Every test here
// signs in as a system admin of its own through asSystemAdmin, changes the
// settings through the System page's Settings, and puts them back in a
// finally. A test that adds an admin holds the admin role's lock and removes
// the row. Each test makes its own members, so nothing else is shared.
import { createHmac } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import pg from "pg";
import { sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { outbox } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { PASSWORD, makeMember } from "./google-sign-in-helpers";
import { choose } from "./roster-helpers";
import { click } from "./shell-helpers";
import { atPhoneWidth } from "./system-page-helpers";

export { PASSWORD, makeMember };

const ADMINS_LOCK = 40_000_078;
export const ACCOUNT = "/settings/account";
export const SYSTEM_SETTINGS = "/system/settings";
export const TWO_STEP = "/system/settings/two-step";

/** Settings lists its groups with their summary lines on a phone only. */
export async function expectSettingsSummary(page: Page, text: string) {
  await atPhoneWidth(page, async () => {
    await page.goto(SYSTEM_SETTINGS);
    await expect(
      page.getByText(text, { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
  });
}
export const AUTHENTICATOR = "An authenticator app (like Google Authenticator)";
export const EMAIL_KIND = "A code sent by email";

export type Level = "Off" | "Optional" | "Required";
export type Kinds = { authenticator: boolean; email: boolean };

// --- TOTP (RFC 6238, SHA-1, 6 digits, 30 seconds) ------------------------------------

function base32Decode(text: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of text.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8)
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totp(secret: string): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

export const wrongCode = (secret: string) =>
  totp(secret) === "000000" ? "111111" : "000000";

/** A code shaped like a backup code that isn't one of these. */
export const mistypedBackupCode = (codes: string[]) =>
  codes.includes("aaaaa-aaaaa") ? "bbbbb-bbbbb" : "aaaaa-aaaaa";

// --- a second browser for the member ------------------------------------------------

/** A fresh signed-out browser for the member, while the page holds the system admin. */
export async function memberBrowser(
  browser: Browser,
  like: Page,
  base: string,
) {
  const context = await browser.newContext({
    baseURL: base,
    viewport: like.viewportSize() ?? undefined,
    extraHTTPHeaders: {
      // Sign-ins are rate limited per client address.
      "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
    },
  });
  return { context, page: await context.newPage() };
}

// --- the system admin's settings ------------------------------------------------------

async function openTwoStepSettings(page: Page) {
  await page.goto(TWO_STEP);
  await expect(
    page.getByRole("combobox", { name: "For everyone" }),
  ).toBeVisible();
}

const kindBox = (page: Page, name: string) =>
  page.getByRole("checkbox", { name });

/** The summary line the Settings page shows for a pair of values. */
export function summaryLine(admins: Level, everyone: Level) {
  return admins === everyone
    ? `${admins} for admins and members`
    : `${admins} for admins, ${everyone.toLowerCase()} for members`;
}

/** Saves, and answers the confirmation if HQ asks one. Returns its heading. */
async function saveAndConfirm(page: Page): Promise<string | null> {
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog"))
    .first();
  const shown = await dialog
    .waitFor({ timeout: 2_000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return null;
  const heading = await dialog.getByRole("heading").first().innerText();
  await click(
    dialog.getByRole("button", {
      name: /^(Require it|Turn it on|Turn it off|Save changes)$/,
    }),
  );
  await expect(dialog).toBeHidden();
  return heading;
}

/**
 * Sets the two-step settings as the signed-in system admin on `page`, and
 * returns what was asked to confirm and a function that puts the settings and
 * kinds back as they were (callers run it in a finally).
 */
export async function configure(
  page: Page,
  want: { everyone: Level; admins?: Level; kinds?: Partial<Kinds> },
) {
  const admins = want.admins ?? want.everyone;
  await openTwoStepSettings(page);
  const before: Kinds = {
    authenticator: await kindBox(page, AUTHENTICATOR).isChecked(),
    email: await kindBox(page, EMAIL_KIND).isChecked(),
  };

  const apply = async (everyone: Level, adminLevel: Level, kinds: Kinds) => {
    await openTwoStepSettings(page);
    await choose(page, "For everyone", everyone);
    await choose(page, "For admins", adminLevel);
    await kindBox(page, AUTHENTICATOR).setChecked(kinds.authenticator);
    await kindBox(page, EMAIL_KIND).setChecked(kinds.email);
    const confirmed = await saveAndConfirm(page);
    await expectSettingsSummary(page, summaryLine(adminLevel, everyone));
    return confirmed;
  };

  const confirmed = await apply(want.everyone, admins, {
    ...before,
    ...want.kinds,
  });
  const restore = async () => {
    await apply("Off", "Off", before);
  };
  return { confirmed, restore };
}

// --- members -------------------------------------------------------------------------

/** A member with a password, and a system-admin-free admin role while `release` is not called. */
export async function makeAdminMember() {
  const m = await makeMember({ password: true });
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [ADMINS_LOCK]);
  const { rows } = await client.query(
    "select id from members where lower(email) = $1",
    [m.email.toLowerCase()],
  );
  const id = rows[0].id as string;
  await client.query("insert into admins (member_id) values ($1)", [id]);
  const release = async () => {
    try {
      await client.query("delete from admins where member_id = $1", [id]);
    } finally {
      await client.end();
    }
  };
  return { ...m, release };
}

/** Signs the member in with their password on the sign-in page at /. */
export async function submitPassword(
  page: Page,
  email: string,
  password = PASSWORD,
) {
  // Sign-ins are limited per client address (3 in 10 seconds), so each one comes from a new address.
  await page.context().setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page.getByRole("button", { name: "Sign in", exact: true }));
}

export const setupHeading = (page: Page) =>
  page.getByRole("heading", { name: "Set up two-step sign-in" });
export const stepHeading = (page: Page) =>
  page.getByRole("heading", { name: "Two-step sign-in", exact: true });

export async function enterCode(page: Page, code: string) {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await click(page.getByRole("button", { name: "Verify" }));
}

export const useBackupCode = async (page: Page, code: string) => {
  await click(
    page
      .getByRole("link", { name: "Use a backup code" })
      .or(page.getByRole("button", { name: "Use a backup code" })),
  );
  await page.getByLabel("Backup code").fill(code);
  await click(page.getByRole("button", { name: "Verify" }));
};

/** The setup step's key: the otpauth link on phones and tablets, the text on desktop. */
export async function readKey(page: Page): Promise<string> {
  const app = page.getByRole("link", { name: "Add to authenticator app" });
  if (await app.count()) {
    const href = (await app.getAttribute("href")) ?? "";
    expect(href).toMatch(/^otpauth:\/\/totp\//);
    return new URL(href).searchParams.get("secret")!;
  }
  const text = await page.locator("body").innerText();
  return text.match(/\b[A-Z2-7]{16,}\b/)![0];
}

export async function readBackupCodes(page: Page): Promise<string[]> {
  const text = await page.locator("body").innerText();
  return [...new Set(text.match(/\b[A-Za-z0-9]{5}-[A-Za-z0-9]{5}\b/g) ?? [])];
}

/** On the backup codes page: reads the ten codes, ticks the box and carries on. */
export async function saveBackupCodes(page: Page): Promise<string[]> {
  await expect(
    page.getByRole("heading", { name: /^Save your (new )?backup codes$/ }),
  ).toBeVisible();
  const codes = await readBackupCodes(page);
  expect(codes).toHaveLength(10);
  const go = page.getByRole("button", { name: /^(Continue|Done)$/ });
  await expect(go).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "I've saved my backup codes" })
    .check();
  await click(go);
  return codes;
}

/** At the sign-in page's setup step (authenticator): enters the code, saves the backup codes. */
export async function finishAuthenticatorSetup(page: Page) {
  await expect(setupHeading(page)).toBeVisible();
  const secret = await readKey(page);
  await enterCode(page, totp(secret));
  const backupCodes = await saveBackupCodes(page);
  return { secret, backupCodes };
}

export const twoStepBox = (page: Page) =>
  page.getByRole("region", { name: "Two-step sign-in" });

/** From Settings, Account (Optional): "Set up two-step sign-in", the steps, the backup codes. */
export async function setUpFromAccount(page: Page) {
  await page.goto(ACCOUNT);
  await click(
    twoStepBox(page).getByRole("button", { name: "Set up two-step sign-in" }),
  );
  // A dialog asks for the password first; the setup page itself doesn't.
  const field = page.getByLabel("Password", { exact: true });
  await expect(
    page.getByLabel("Code", { exact: true }).or(field),
  ).toBeVisible();
  if (await field.isVisible()) {
    await field.fill(PASSWORD);
    await click(
      page
        .getByRole("dialog")
        .getByRole("button", { name: /^(Continue|Set up)/ }),
    );
  }
  await expect(page.getByLabel("Code", { exact: true })).toBeVisible();
  // Phones and tablets open the authenticator app on the same device.
  if (page.viewportSize()!.width < 1024) {
    await expect(
      page.getByText(
        "Add your account to your authenticator app, such as Google Authenticator.",
      ),
    ).toBeVisible();
  }
  const secret = await readKey(page);
  await enterCode(page, totp(secret));
  const backupCodes = await saveBackupCodes(page);
  await expect(page).toHaveURL(new RegExp(ACCOUNT));
  await expect(twoStepBox(page).getByText("On", { exact: true })).toBeVisible();
  return { secret, backupCodes };
}

// --- emailed codes ---------------------------------------------------------------------

/**
 * Codes in emails HQ queued for this address, newest first. The email's text
 * holds the code as six digits standing on their own.
 */
async function queuedCodes(email: string): Promise<string[]> {
  const rows = await getDb()
    .select({ payload: sql<string>`${outbox.payload}::text` })
    .from(outbox)
    .where(sql`${outbox.payload}::text ilike ${"%" + email + "%"}`)
    .orderBy(sql`${outbox.createdAt} desc`);
  return rows.flatMap((r) => {
    const text = r.payload.replace(/\\\//g, "/");
    const found = text.match(/(?<![0-9A-Za-z-])\d{6}(?![0-9A-Za-z-])/);
    return found ? [found[0]] : [];
  });
}

/** Waits for a code email newer than the `known` ones and returns its code. */
export async function emailedCode(email: string, known = 0): Promise<string> {
  let codes: string[] = [];
  await expect
    .poll(async () => (codes = await queuedCodes(email)).length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(known);
  return codes[0]!;
}

export const emailedCodeCount = async (email: string) =>
  (await queuedCodes(email)).length;
