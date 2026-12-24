import { createHmac, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { checkAccessibility, expect, test } from "../support/test";
import { SEEDED, click, shot } from "./shell-helpers";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInSystemAdmin,
} from "./system-page-helpers";
import { signIn } from "../support/auth";

// The System admins page, adding a system admin from it, and that person
// setting their password from the link and then setting up two-step sign-in.
// Copy marked (placeholder) in the build's interface may change: it is one
// constant each.
const PAGE = "/system/system-admins";
const TITLE = "System admins"; // placeholder
const YOU = "You"; // placeholder
const NOT_SET_UP = "Not set up yet"; // placeholder
const SET_UP = "Set up"; // placeholder
const ADD_HEADING = "Add a system admin"; // placeholder
const COPY_LINK = "Copy link"; // placeholder
const LINK_LINE = /Send this link to them\. It works once, until .+\./; // placeholder
const SET_PASSWORD_HEADING = "Set your password"; // placeholder
const SET_PASSWORD_BUTTON = "Set password"; // placeholder
const EXPIRED =
  "This link has expired or was already used. Ask another system admin for a new one."; // placeholder
const LAST_ADMIN = "There has to be at least one system admin who can sign in."; // placeholder
const PASSWORD = "a-long-made-up-password-for-tests";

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

function totp(secret: string): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const rowFor = (page: Page, email: string) =>
  page
    .getByRole("listitem")
    .or(page.getByRole("row"))
    .filter({ hasText: email });

test.beforeEach(() => {
  if (!process.env.DATABASE_URL) {
    if (process.env.CI) throw new Error("CI must set DATABASE_URL");
    test.skip(true, "Needs DATABASE_URL (a seeded Postgres).");
  }
});

test("Confirm only a signed-in system admin opens the System admins page, and it lists them with You on their own row and whether two-step sign-in is set up", async ({
  page,
  context,
}, testInfo) => {
  await page.goto(PAGE);
  await expect(page).toHaveURL(/\/system\/sign-in/);
  await signIn(context, SEEDED.admin);
  expect((await page.goto(PAGE))?.status()).toBe(404);
  await context.clearCookies();

  const me = await makeSystemAdmin();
  const waiting = await makeSystemAdmin();
  await getDb()
    .update(systemAdmins)
    .set({ twoFactorEnabled: false })
    .where(eq(systemAdmins.id, waiting.id));
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(PAGE);
    await expect(
      page.getByRole("heading", { level: 1, name: TITLE }),
    ).toBeVisible();
    await expect(rowFor(page, me.email)).toContainText(YOU);
    await expect(rowFor(page, me.email)).toContainText(SET_UP);
    await expect(rowFor(page, waiting.email)).not.toContainText(YOU);
    await expect(rowFor(page, waiting.email)).toContainText(NOT_SET_UP);
    for (const email of [me.email, waiting.email]) {
      await expect(
        rowFor(page, email).getByRole("button", { name: "Reset" }),
      ).toBeVisible();
      await expect(
        rowFor(page, email).getByRole("button", { name: "Remove" }),
      ).toBeVisible();
    }
    await checkAccessibility(page);
    await shot(page, testInfo, "system-admins");
  } finally {
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(waiting.id);
  }
});

test("Confirm adding a system admin shows a setup link that the new person uses to set their password and then set up two-step sign-in, and the link works once", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  const email = `new-${randomUUID().slice(0, 8)}@example.test`;
  const fresh = await context.browser()!.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: page.viewportSize(),
  });
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(PAGE);
    await expect(
      page.getByRole("heading", { name: ADD_HEADING }),
    ).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await click(page.getByRole("button", { name: "Add", exact: true }));

    await expect(rowFor(page, email)).toContainText(NOT_SET_UP);
    await expect(page.getByText(LINK_LINE)).toBeVisible();
    await expect(page.getByRole("button", { name: COPY_LINK })).toBeVisible();
    const link = (await page.locator("body").innerText()).match(
      /https?:\/\/\S+\/system\/set-up\/[\w-]+/,
    )?.[0];
    expect(link, "the setup link is shown as text").toBeTruthy();
    await shot(page, testInfo, "setup-link");

    // Their own browser: the link, then a password.
    const theirs = await fresh.newPage();
    await theirs.goto(new URL(link!).pathname);
    await expect(
      theirs.getByRole("heading", { name: SET_PASSWORD_HEADING }),
    ).toBeVisible();
    await theirs.getByLabel("New password", { exact: true }).fill(PASSWORD);
    await theirs.getByLabel("Confirm new password").fill(PASSWORD);
    await click(theirs.getByRole("button", { name: SET_PASSWORD_BUTTON }));
    await expect(theirs).toHaveURL(/\/system\/sign-in/);

    // Two-step sign-in is set up at their first sign-in.
    await theirs.getByLabel("Email").fill(email);
    await theirs.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await click(theirs.getByRole("button", { name: "Sign in", exact: true }));
    await expect(
      theirs.getByRole("heading", { name: "Set up two-step sign-in" }),
    ).toBeVisible();
    const href = await theirs
      .getByRole("link", { name: "Add to authenticator app" })
      .getAttribute("href")
      .catch(() => null);
    const secret = href
      ? new URL(href).searchParams.get("secret")!
      : (await theirs.locator("body").innerText()).match(
          /\b[A-Z2-7]{16,}\b/,
        )![0];
    await theirs.getByLabel("Code", { exact: true }).fill(totp(secret));
    await click(theirs.getByRole("button", { name: "Verify" }));
    await theirs
      .getByRole("checkbox", { name: "I've saved my backup codes" })
      .check();
    await click(theirs.getByRole("button", { name: "Continue" }));
    await expect(theirs).toHaveURL(/\/system$/);

    // The link worked once.
    await theirs.goto(new URL(link!).pathname);
    await expect(theirs.getByText(EXPIRED)).toBeVisible();

    // The first admin's list now says they're set up.
    await page.reload();
    await expect(rowFor(page, email)).toContainText(SET_UP);
    await expect(rowFor(page, email)).not.toContainText(NOT_SET_UP);
  } finally {
    await fresh.close();
    await removeSystemAdminRow(me.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, email));
  }
});

test("Confirm adding an email that already has a system admin is refused on the Email field", async ({
  page,
  context,
}) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(PAGE);
    await page.getByLabel("Email").fill(me.email.toUpperCase());
    await click(page.getByRole("button", { name: "Add", exact: true }));
    await expect(page.getByLabel("Email")).toHaveAccessibleDescription(/.+/);
    await expect(page.getByText(LINK_LINE)).toHaveCount(0);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Remove asks first, removes the system admin and ends their sessions, and the last one who can sign in can't be removed", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  const other = await makeSystemAdmin();
  const otherContext = await context.browser()!.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  try {
    await signInSystemAdmin(context, me.email);
    await signInSystemAdmin(otherContext, other.email);
    const theirs = await otherContext.newPage();
    await theirs.goto("/system");
    await expect(theirs).toHaveURL(/\/system$/);

    await page.goto(PAGE);
    await click(
      rowFor(page, other.email).getByRole("button", { name: "Remove" }),
    );
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await shot(page, testInfo, "remove-asks");
    await click(dialog.getByRole("button", { name: "Remove" }));
    await expect(rowFor(page, other.email)).toHaveCount(0);

    await theirs.goto("/system");
    await expect(theirs).toHaveURL(/\/system\/sign-in/);

    // Only one is left, so it can't be removed.
    await click(rowFor(page, me.email).getByRole("button", { name: "Remove" }));
    await click(
      page.getByRole("dialog").getByRole("button", { name: "Remove" }),
    );
    await expect(page.getByText(LAST_ADMIN)).toBeVisible();
    await expect(rowFor(page, me.email)).toBeVisible();
    await shot(page, testInfo, "last-admin");
  } finally {
    await otherContext.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(other.id);
  }
});

test("Confirm Reset asks first, signs the system admin out everywhere and shows a new setup link", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  const other = await makeSystemAdmin();
  const otherContext = await context.browser()!.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  try {
    await signInSystemAdmin(context, me.email);
    await signInSystemAdmin(otherContext, other.email);
    const theirs = await otherContext.newPage();
    await theirs.goto("/system");
    await expect(theirs).toHaveURL(/\/system$/);

    await page.goto(PAGE);
    await click(
      rowFor(page, other.email).getByRole("button", { name: "Reset" }),
    );
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await click(dialog.getByRole("button", { name: "Reset" }));
    await expect(page.getByText(LINK_LINE)).toBeVisible();
    await expect(rowFor(page, other.email)).toContainText(NOT_SET_UP);
    await shot(page, testInfo, "reset-link");

    await theirs.goto("/system");
    await expect(theirs).toHaveURL(/\/system\/sign-in/);
  } finally {
    await otherContext.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(other.id);
  }
});
