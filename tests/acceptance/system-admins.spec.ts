import { createHmac, randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { checkAccessibility, expect, test } from "../support/test";
import { SEEDED, click, isPhone, shot } from "./shell-helpers";
import {
  codeAfter,
  confirmDialog,
  fillConfirmCode,
  makeSignInAdmin,
  markConfirmed,
  openMore,
  signInAndSetUp,
} from "./system-admin-passwords-helpers";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInSystemAdmin,
  withAdmin,
} from "./system-page-helpers";
import { signIn } from "../support/auth";

// The System admins page and the Admins page beside it: the same page with
// different people. Adding a system admin from the page's button, in a dialog,
// and that person setting their password from the link and then setting up
// two-step sign-in.
const PAGE = "/system/system-admins";
const ADMINS = "/system/admins";
const TITLE = "System admins";
const YOU = "You";
const NOT_SET_UP = "Not set up yet";
const ADD_BUTTON = "Add a system admin";
const ADD_SUBMIT = "Add system admin";
const ADD_ADMIN = "Add an admin";
const COPY_LINK = "Copy setup link";
const LINK_HEADING = "Setup link";
const LINK_LINE =
  /It works once, until .+\. This is the only time it's shown: if it's lost, make a new one from their row\./;
const ADD_WORDS =
  "They can turn features on and off, change every setting, and add or remove admins and system admins, you included. You get a setup link to send them yourself. Every system admin gets an email about it.";
const ALREADY = "That's already a system admin.";
const ADMINS_LINE =
  "Admins can change every member's permissions until the role is removed. The app itself is managed by System admins.";
const SYSTEM_ADMINS_LINE =
  "System admins manage the app itself and sign in separately from members. Keep at least two, so one can let the other back in.";
const INVITE_LINK = "Invite someone who isn't a member yet";
const SET_PASSWORD_HEADING = "Set up your account";
const SET_PASSWORD_BUTTON = "Set up account";
const EXPIRED = "This link has expired";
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
    // Someone who is set up needs no label.
    await expect(rowFor(page, me.email)).not.toContainText(NOT_SET_UP);
    // Someone not set up yet shows by name, with no email line.
    await expect(rowFor(page, waiting.fullName!)).not.toContainText(YOU);
    await expect(rowFor(page, waiting.fullName!)).toContainText(NOT_SET_UP);
    // Only other system admins have a menu; there are no Reset or Remove buttons.
    await expect(
      page.getByRole("button", { name: `More for ${waiting.fullName}` }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: `More for ${me.fullName}` }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Reset", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Remove", exact: true }),
    ).toHaveCount(0);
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
    await markConfirmed(me.id);
    await page.goto(PAGE);
    await click(page.getByRole("button", { name: ADD_BUTTON }));
    await page.getByRole("dialog").getByLabel("Email").fill(email);
    await click(
      page.getByRole("dialog").getByRole("button", { name: ADD_SUBMIT }),
    );

    const sent = page.getByRole("dialog");
    await expect(
      sent.getByRole("heading", { name: LINK_HEADING }),
    ).toBeVisible();
    await expect(sent).toContainText(
      `Send this link to ${email}. They choose their name and password with it, then set up two-step sign-in.`,
    );
    await expect(sent.getByText(LINK_LINE)).toBeVisible();
    await expect(sent.getByRole("button", { name: COPY_LINK })).toBeVisible();
    const link = (await page.locator("body").innerText()).match(
      /https?:\/\/\S+\/system\/set-up\/[\w-]+/,
    )?.[0];
    expect(link, "the setup link is shown as text").toBeTruthy();
    await shot(page, testInfo, "setup-link");
    await click(sent.getByRole("button", { name: "Done" }));
    await expect(
      page.getByText(
        "Added. They show as Not set up yet until they use the link.",
      ),
    ).toBeVisible();
    await expect(rowFor(page, email)).toContainText(NOT_SET_UP);

    // Their own browser: the link, then a password.
    const theirs = await fresh.newPage();
    await theirs.goto(new URL(link!).pathname);
    await expect(
      theirs.getByRole("heading", { name: SET_PASSWORD_HEADING }),
    ).toBeVisible();
    await theirs.getByLabel("First name").fill("Nia");
    await theirs.getByLabel("Last name").fill("Setup");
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
    const appLink = theirs.getByRole("link", {
      name: "Add to authenticator app",
    });
    const href =
      (await appLink.count()) > 0 ? await appLink.getAttribute("href") : null;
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
    await expect(theirs.getByRole("heading", { name: EXPIRED })).toBeVisible();

    // The first admin's list now says they're set up.
    await page.reload();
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
    await markConfirmed(me.id);
    await page.goto(PAGE);
    await click(page.getByRole("button", { name: ADD_BUTTON }));
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Email").fill(me.email.toUpperCase());
    await click(dialog.getByRole("button", { name: ADD_SUBMIT }));
    await expect(dialog.getByLabel("Email")).toHaveAccessibleDescription(
      new RegExp(ALREADY),
    );
    await expect(dialog.getByText(ALREADY)).toBeVisible();
    await expect(page.getByText(LINK_LINE)).toHaveCount(0);
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Remove system admin asks Confirm your identity, then asks first, removes the system admin and ends their sessions", async ({
  page,
  context,
}, testInfo) => {
  test.skip(isPhone(page), "A desktop screen");
  test.setTimeout(120_000);
  const me = await makeSignInAdmin();
  const other = await makeSystemAdmin();
  const otherContext = await context.browser()!.newContext({
    baseURL: testInfo.project.use.baseURL,
  });
  try {
    const auth = await signInAndSetUp(page, me);
    await signInSystemAdmin(otherContext, other.email);
    const theirs = await otherContext.newPage();
    await theirs.goto("/system");
    await expect(theirs).toHaveURL(/\/system$/);

    await page.goto(PAGE);
    await openMore(page, other.fullName!);
    await click(page.getByRole("menuitem", { name: "Remove system admin…" }));
    await expect(confirmDialog(page)).toBeVisible();
    const right = await codeAfter(auth.secret, auth.counter);
    await fillConfirmCode(page, right.code);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(other.fullName!);
    await shot(page, testInfo, "remove-asks");
    await click(dialog.getByRole("button", { name: "Remove system admin" }));
    await expect(
      page.getByText(`${other.fullName} was removed.`),
    ).toBeVisible();
    await expect(rowFor(page, other.email)).toHaveCount(0);

    await theirs.goto("/system");
    await expect(theirs).toHaveURL(/\/system\/sign-in/);
  } finally {
    await otherContext.close();
    await removeSystemAdminRow(me.id);
    await removeSystemAdminRow(other.id);
  }
});

// Resetting another system admin (Confirm your identity, then the question, the
// sessions ended and the setup link) is covered in full by system-admin-passwords.spec.ts.

// --- Admins and System admins as one design ---------------------------------

const boxTitled = (page: Page, title: string | RegExp) =>
  page.locator("section").filter({
    has: page.getByRole("heading", { level: 2, name: title }),
  });

type Look = {
  box: { x: number; y: number; width: number; height: number };
  fontSize: string;
  fontWeight: string;
  color: string;
  background: string;
  radius: string;
};

/** Where an element is and how it's drawn, so two pages' parts can be compared. */
async function lookOf(target: Locator): Promise<Look> {
  const box = (await target.boundingBox())!;
  const style = await target.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontSize: s.fontSize,
      fontWeight: s.fontWeight,
      color: s.color,
      background: s.backgroundColor,
      radius: s.borderTopLeftRadius,
    };
  });
  return { box, ...style };
}

function expectSameLook(
  a: Look,
  b: Look,
  what: string,
  sizes = true,
  // A button sits against the right edge, so its words set its left edge.
  edge: "left" | "right" = "left",
) {
  if (edge === "right")
    expect(a.box.x + a.box.width, `${what}: right edge`).toBeCloseTo(
      b.box.x + b.box.width,
      0,
    );
  else expect(a.box.x, `${what}: left edge`).toBeCloseTo(b.box.x, 0);
  if (sizes) {
    expect(a.box.width, `${what}: width`).toBeCloseTo(b.box.width, 0);
    expect(a.box.height, `${what}: height`).toBeCloseTo(b.box.height, 0);
  }
  expect(a.fontSize, `${what}: text size`).toBe(b.fontSize);
  expect(a.fontWeight, `${what}: text weight`).toBe(b.fontWeight);
  expect(a.color, `${what}: text color`).toBe(b.color);
  expect(a.background, `${what}: background`).toBe(b.background);
  expect(a.radius, `${what}: corners`).toBe(b.radius);
}

/** The round or square picture or initials at the start of a row: its size and distance from the row's left edge. */
async function pictureOf(row: Locator) {
  return row.evaluate((el) => {
    const left = el.getBoundingClientRect().left;
    for (const part of el.querySelectorAll<HTMLElement>("*")) {
      const r = part.getBoundingClientRect();
      if (
        r.width >= 24 &&
        r.width <= 64 &&
        Math.abs(r.width - r.height) < 1 &&
        r.left - left < 24
      )
        return { size: Math.round(r.width), inset: Math.round(r.left - left) };
    }
    return null;
  });
}

test("Confirm on a phone Add an admin and Add a system admin are full width, as wide as the content, with their name showing", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "The phone's own button");
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    for (const [url, name] of [
      [ADMINS, ADD_ADMIN],
      [PAGE, ADD_BUTTON],
    ]) {
      await page.goto(url);
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      await expect(button).toContainText(name);
      const content = page.getByRole("main").locator("section").first();
      await expect(content).toBeVisible();
      const b = await button.boundingBox();
      const c = await content.boundingBox();
      expect(b && c, `${name} and the content are drawn`).toBeTruthy();
      expect(b!.width, `${name} is as wide as the content`).toBeGreaterThan(
        c!.width - 2,
      );
      expect(b!.width).toBeLessThan(c!.width + 2);
      await shot(
        page,
        testInfo,
        `full-width-${name.toLowerCase().replace(/\W+/g, "-")}`,
      );
    }
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Add a system admin is the page's main button in the same place and style as Add an admin on Admins, and the email form isn't on the page until it's pressed", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(ADMINS);
    const onAdmins = page.getByRole("button", { name: ADD_ADMIN, exact: true });
    await expect(onAdmins).toBeVisible();
    const adminsLook = await lookOf(onAdmins);

    await page.goto(PAGE);
    const onSystem = page.getByRole("button", {
      name: ADD_BUTTON,
      exact: true,
    });
    await expect(onSystem).toBeVisible();
    // No form sits at the bottom of the page.
    await expect(page.getByLabel("Email")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Add", exact: true }),
    ).toHaveCount(0);
    const systemLook = await lookOf(onSystem);
    expect(systemLook.box.y, "same height on the page").toBeCloseTo(
      adminsLook.box.y,
      0,
    );
    expect(
      systemLook.box.x + systemLook.box.width,
      "same right edge",
    ).toBeCloseTo(adminsLook.box.x + adminsLook.box.width, 0);
    expect(systemLook.box.height).toBeCloseTo(adminsLook.box.height, 0);
    expect(systemLook.background).toBe(adminsLook.background);
    expect(systemLook.color).toBe(adminsLook.color);
    expect(systemLook.radius).toBe(adminsLook.radius);
    await shot(page, testInfo, "add-a-system-admin-button");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm the Add a system admin dialog is the same kind as Add an admin's (a sheet on phones), asks only for an email, says what a system admin can do and that a setup link follows, and refuses an empty or malformed email", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await markConfirmed(me.id);
    await page.goto(ADMINS);
    await click(page.getByRole("button", { name: ADD_ADMIN, exact: true }));
    const adminDialog = page.getByRole("dialog");
    await expect(adminDialog).toBeVisible();
    const adminBox = (await adminDialog.boundingBox())!;
    await page.keyboard.press("Escape");
    await expect(adminDialog).toBeHidden();

    await page.goto(PAGE);
    await click(page.getByRole("button", { name: ADD_BUTTON, exact: true }));
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: ADD_BUTTON }),
    ).toBeVisible();
    await expect(dialog.getByLabel("Email")).toBeVisible();
    // A system admin isn't a member, so there's nothing to pick.
    await expect(dialog.getByRole("combobox")).toHaveCount(0);
    await expect(dialog.getByText(ADD_WORDS)).toBeVisible();
    // The sheet slides in; measure only once it has stopped moving.
    let previous = "";
    await expect
      .poll(
        async () => {
          const now = JSON.stringify(await dialog.boundingBox());
          const settled = now === previous;
          previous = now;
          return settled;
        },
        { intervals: [100, 100, 250] },
      )
      .toBe(true);
    const box = (await dialog.boundingBox())!;
    const viewport = page.viewportSize()!;
    if (isPhone(page)) {
      expect(box.width, "a sheet, as wide as the screen").toBeCloseTo(
        viewport.width,
        0,
      );
      expect(box.y + box.height, "a sheet, resting on the bottom").toBeCloseTo(
        viewport.height,
        0,
      );
    } else {
      expect(box.width, "a 480px dialog").toBeCloseTo(480, 0);
    }
    expect(box.width, "as wide as Add an admin's").toBeCloseTo(
      adminBox.width,
      0,
    );
    await shot(page, testInfo, "add-a-system-admin-dialog");

    await click(dialog.getByRole("button", { name: ADD_SUBMIT }));
    await expect(
      dialog.getByText("Enter an email address, like name@example.com."),
    ).toBeVisible();
    await dialog.getByLabel("Email").fill("not an address");
    await click(dialog.getByRole("button", { name: ADD_SUBMIT }));
    await expect(
      dialog.getByText("Enter an email address, like name@example.com."),
    ).toBeVisible();
    await expect(page.getByText(LINK_LINE)).toHaveCount(0);

    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm the setup link's copy button copies the link and says Copied, and the dialog's Done closes it", async ({
  page,
  context,
}, testInfo) => {
  test.skip(
    testInfo.project.name.startsWith("phone"),
    "Clipboard permissions are Chromium desktop's",
  );
  const me = await makeSystemAdmin();
  const email = `copy-${randomUUID().slice(0, 8)}@example.test`;
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signInSystemAdmin(context, me.email);
    await markConfirmed(me.id);
    await page.goto(PAGE);
    await click(page.getByRole("button", { name: ADD_BUTTON }));
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Email").fill(email);
    await click(dialog.getByRole("button", { name: ADD_SUBMIT }));
    await expect(
      dialog.getByRole("heading", { name: LINK_HEADING }),
    ).toBeVisible();
    const shown = (await dialog.innerText()).match(
      /https?:\/\/\S+\/system\/set-up\/[\w-]+/,
    )?.[0];
    expect(shown).toBeTruthy();
    await click(dialog.getByRole("button", { name: COPY_LINK }));
    await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      shown,
    );
    await click(dialog.getByRole("button", { name: "Done" }));
    await expect(dialog).toBeHidden();
  } finally {
    await removeSystemAdminRow(me.id);
    await getDb().delete(systemAdmins).where(eq(systemAdmins.email, email));
  }
});

test("Confirm a system admin's row has their name, email and a small line with since when and who added them, You only on your own row, Not set up yet with the setup link's last day, and no label on someone set up", async ({
  page,
  context,
}, testInfo) => {
  const first = await makeSystemAdmin(undefined, {
    firstName: "Morgan",
    lastName: "Firstlast",
  });
  const second = await makeSystemAdmin(undefined, {
    firstName: "Sam",
    lastName: "Secondlast",
  });
  const waiting = await makeSystemAdmin();
  const day = 86_400_000;
  try {
    await getDb()
      .update(systemAdmins)
      .set({ createdAt: new Date("2026-08-24T15:00:00Z") })
      .where(eq(systemAdmins.id, first.id));
    await getDb()
      .update(systemAdmins)
      .set({
        createdAt: new Date("2026-09-02T15:00:00Z"),
        addedBySystemAdminId: first.id,
      })
      .where(eq(systemAdmins.id, second.id));
    await getDb()
      .update(systemAdmins)
      .set({
        twoFactorEnabled: false,
        createdAt: new Date(Date.now() - 3 * day),
        addedBySystemAdminId: first.id,
        setupLinkHash: randomUUID(),
        setupLinkExpiresAt: new Date(Date.now() + 4 * day),
      })
      .where(eq(systemAdmins.id, waiting.id));
    await signInSystemAdmin(context, first.email);
    await page.goto(PAGE);

    const mine = rowFor(page, first.email);
    await expect(mine).toContainText("Morgan Firstlast");
    await expect(mine).toContainText(YOU);
    await expect(mine).toContainText(
      /System admin since Aug 24, 2026 · The first system admin/,
    );
    const theirs = rowFor(page, second.email);
    await expect(theirs).toContainText("Sam Secondlast");
    await expect(theirs).not.toContainText(YOU);
    await expect(theirs).not.toContainText(NOT_SET_UP);
    await expect(theirs).toContainText(
      /System admin since Sep 2, 2026 · Added by Morgan Firstlast/,
    );
    const pending = rowFor(page, waiting.fullName!);
    await expect(pending).toContainText(NOT_SET_UP);
    await expect(pending).toContainText(
      /Added \w{3} \d{1,2}(, \d{4})? by Morgan Firstlast · Their setup link works until \w{3} \d{1,2}/,
    );
    await shot(page, testInfo, "system-admin-rows");
  } finally {
    await removeSystemAdminRow(waiting.id);
    await removeSystemAdminRow(second.id);
    await removeSystemAdminRow(first.id);
  }
});

test("Confirm another system admin's menu holds Reset password and two-step sign-in… and Remove system admin…, a new setup link takes the place of Reset for one not set up yet, and your own row has no menu", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  const other = await makeSystemAdmin();
  const waiting = await makeSystemAdmin();
  try {
    await getDb()
      .update(systemAdmins)
      .set({
        twoFactorEnabled: false,
        setupLinkHash: randomUUID(),
        setupLinkExpiresAt: new Date(Date.now() + 3 * 86_400_000),
      })
      .where(eq(systemAdmins.id, waiting.id));
    await signInSystemAdmin(context, me.email);
    await page.goto(PAGE);
    // A menu that has closed can still be in the page for a moment.
    const open = page.locator('[role="menu"][data-state="open"]');
    const names = async () => open.getByRole("menuitem").allInnerTexts();

    await click(
      page.getByRole("button", { name: `More for ${other.fullName}` }),
    );
    await expect(open).toBeVisible();
    expect((await names()).map((n) => n.trim())).toEqual([
      "Reset password and two-step sign-in…",
      "Remove system admin…",
    ]);
    await shot(page, testInfo, "system-admin-menu");
    await page.keyboard.press("Escape");

    await click(
      page.getByRole("button", { name: `More for ${waiting.fullName}` }),
    );
    await expect(open).toBeVisible();
    expect((await names()).map((n) => n.trim())).toEqual([
      "Make a new setup link…",
      "Remove system admin…",
    ]);
    await page.keyboard.press("Escape");

    await expect(
      page.getByRole("button", { name: `More for ${me.fullName}` }),
    ).toHaveCount(0);
  } finally {
    await removeSystemAdminRow(waiting.id);
    await removeSystemAdminRow(other.id);
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Admins and System admins are one page with different people: the same title, line, main button, box with its count and rows in the same place, size and style, and each line tells an admin from a system admin", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  const other = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    const read = async (
      path: string,
      title: string,
      line: string,
      who: string,
      add: string,
      count: RegExp,
    ) => {
      await page.goto(path);
      const main = page.getByRole("main");
      const heading = main.getByRole("heading", { level: 1, name: title });
      await expect(heading).toBeVisible();
      const words = main.getByText(line, { exact: true });
      await expect(words).toBeVisible();
      const button = main.getByRole("button", { name: add, exact: true });
      const section = boxTitled(page, count);
      await expect(section).toBeVisible();
      const row = section
        .getByRole("listitem")
        .filter({ hasText: who })
        .first();
      await expect(row).toBeVisible();
      const small = row.getByText(/since/).first();
      const name = row.getByText(who, { exact: true }).first();
      const rowBox = (await row.boundingBox())!;
      return {
        title: await lookOf(heading),
        words: await lookOf(words),
        button: await lookOf(button),
        section: await lookOf(section),
        sectionHeading: await lookOf(
          section.getByRole("heading", { level: 2, name: count }),
        ),
        row: await lookOf(row),
        name: await lookOf(name),
        nameInset: Math.round((await name.boundingBox())!.x - rowBox.x),
        small: await lookOf(small),
        picture: await pictureOf(row),
      };
    };
    const admins = await read(
      ADMINS,
      "Admins",
      ADMINS_LINE,
      "Riley Nguyen",
      ADD_ADMIN,
      /^Admins$/,
    );
    await shot(page, testInfo, "admins-page");
    const systemAdmins = await read(
      PAGE,
      TITLE,
      SYSTEM_ADMINS_LINE,
      other.fullName!,
      ADD_BUTTON,
      /^System admins$/,
    );
    await shot(page, testInfo, "system-admins-page");

    expectSameLook(admins.title, systemAdmins.title, "title", false);
    expect(admins.title.box.y, "title's place").toBeCloseTo(
      systemAdmins.title.box.y,
      0,
    );
    expectSameLook(
      admins.words,
      systemAdmins.words,
      "the line under it",
      false,
    );
    expect(admins.words.box.y, "the line's top").toBeCloseTo(
      systemAdmins.words.box.y,
      0,
    );
    expectSameLook(
      admins.button,
      systemAdmins.button,
      "main button",
      false,
      "right",
    );
    expect(admins.button.box.y, "main button's place").toBeCloseTo(
      systemAdmins.button.box.y,
      0,
    );
    expectSameLook(admins.section, systemAdmins.section, "box", false);
    expect(admins.section.box.width, "box width").toBeCloseTo(
      systemAdmins.section.box.width,
      0,
    );
    expectSameLook(
      admins.sectionHeading,
      systemAdmins.sectionHeading,
      "box heading",
      false,
    );
    // A named system admin's row carries their email too, so it is taller.
    expectSameLook(admins.row, systemAdmins.row, "row", false);
    expect(admins.row.box.width, "row width").toBeCloseTo(
      systemAdmins.row.box.width,
      0,
    );
    expectSameLook(admins.name, systemAdmins.name, "name", false);
    expect(admins.nameInset, "name's distance from the row's edge").toBe(
      systemAdmins.nameInset,
    );
    expectSameLook(admins.small, systemAdmins.small, "small line", false);
    expect(admins.picture, "a picture or initials starts each row").not.toBe(
      null,
    );
    expect(admins.picture).toEqual(systemAdmins.picture);
  } finally {
    await removeSystemAdminRow(other.id);
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Admins has one Add an admin and none of the boxes that gave admins System page access or feature switches", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(ADMINS);
    await expect(
      page.getByRole("heading", { level: 1, name: "Admins" }),
    ).toBeVisible();
    for (const title of [
      "Who else can see the System page",
      "Who else can change feature switches",
    ])
      await expect(
        page.getByRole("heading", { level: 2, name: title }),
      ).toHaveCount(0);
    await expect(
      page.getByRole("combobox", { name: "Find an admin by name" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: ADD_ADMIN, exact: true }),
    ).toHaveCount(1);
    await shot(page, testInfo, "admins-without-extra-access");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Admins opens with its title, a line with a link to System admins, Add an admin as the main button, the box with its count, and rows that say since when and have a menu in the order the design gives", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(60_000);
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await withAdmin({ twoStep: true }, async (admin) => {
      await page.goto(ADMINS);
      const main = page.getByRole("main");
      await expect(
        main.getByRole("heading", { level: 1, name: "Admins" }),
      ).toBeVisible();
      await expect(main.getByText(ADMINS_LINE, { exact: true })).toBeVisible();
      await expect(
        main.getByRole("link", { name: "System admins", exact: true }),
      ).toHaveAttribute("href", PAGE);
      await expect(
        main.getByRole("button", { name: ADD_ADMIN, exact: true }),
      ).toBeVisible();

      const section = boxTitled(page, /^Admins$/);
      await expect(section).toBeVisible();
      await expect(
        section.getByRole("heading", { level: 2, name: /^Admins$/ }),
      ).toBeVisible();
      const count = await section.getByRole("listitem").count();
      expect(count, "a row for each admin").toBeGreaterThanOrEqual(2);
      const row = section.getByRole("listitem").filter({ hasText: admin.name });
      await expect(row).toContainText(/Admin since \w{3} \d{1,2}, \d{4}/);

      await click(page.getByRole("button", { name: `More for ${admin.name}` }));
      const menu = page.locator('[role="menu"][data-state="open"]');
      await expect(menu).toBeVisible();
      expect(
        (await menu.getByRole("menuitem").allInnerTexts()).map((n) => n.trim()),
      ).toEqual([
        "Force password reset…",
        "Reset two-step sign-in…",
        "Remove admin role…",
      ]);
      await shot(page, testInfo, "admins-row-menu");
    });
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm Add an admin offers a member to pick or Invite someone who isn't a member yet, which swaps the dialog for Invite an admin with first name, last name and email and says what the invitation does", async ({
  page,
  context,
}, testInfo) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(ADMINS);
    await click(page.getByRole("button", { name: ADD_ADMIN, exact: true }));
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: ADD_ADMIN }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("combobox", { name: "Member" }),
    ).toBeVisible();
    await expect(dialog.getByText("Only members can be admins.")).toBeVisible();
    await expect(
      dialog.getByText(
        "Admins can change every permission in the chapter until you or another admin remove the role.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Add admin" }),
    ).toBeVisible();
    await shot(page, testInfo, "add-an-admin-dialog");

    const invite = dialog
      .getByRole("link", { name: INVITE_LINK })
      .or(dialog.getByRole("button", { name: INVITE_LINK }));
    await click(invite);
    await expect(
      dialog.getByRole("heading", { name: "Invite an admin" }),
    ).toBeVisible();
    await expect(dialog.getByLabel("First name")).toBeVisible();
    await expect(dialog.getByLabel("Last name")).toBeVisible();
    await expect(dialog.getByLabel("Email")).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "Member" })).toHaveCount(
      0,
    );
    await expect(
      dialog.getByText(
        "They get an email to join the chapter. Once they've set up their account, they're a member and an admin.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "invite-an-admin-dialog");

    await click(dialog.getByRole("button", { name: "Send invitation" }));
    await expect(dialog.getByText("Enter their first name.")).toBeVisible();
    await expect(dialog.getByText("Enter their last name.")).toBeVisible();
    await expect(
      dialog.getByText("Enter an email address, like name@example.com."),
    ).toBeVisible();
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toBeHidden();
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm neither Admins nor System admins, nor the dialogs that add from them, call the app HQ", async ({
  page,
  context,
}) => {
  const me = await makeSystemAdmin();
  const other = await makeSystemAdmin();
  const noHq = async () => {
    const text = await page.locator("body").innerText();
    expect(text, "the app is called by its own name or 'the app'").not.toMatch(
      /\bHQ\b/,
    );
  };
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto(ADMINS);
    await expect(
      page.getByRole("heading", { level: 1, name: "Admins" }),
    ).toBeVisible();
    await noHq();
    await click(page.getByRole("button", { name: ADD_ADMIN, exact: true }));
    await expect(page.getByRole("dialog")).toBeVisible();
    await noHq();
    await page.keyboard.press("Escape");

    await page.goto(PAGE);
    await expect(
      page.getByRole("heading", { level: 1, name: TITLE }),
    ).toBeVisible();
    await noHq();
    await click(page.getByRole("button", { name: ADD_BUTTON, exact: true }));
    await expect(page.getByRole("dialog")).toBeVisible();
    await noHq();
    await page.keyboard.press("Escape");
    await click(
      page.getByRole("button", { name: `More for ${other.fullName}` }),
    );
    await expect(page.getByRole("menu")).toBeVisible();
    await noHq();
  } finally {
    await removeSystemAdminRow(other.id);
    await removeSystemAdminRow(me.id);
  }
});

/** The words of a button that are drawn on screen, not only read out: text with room, not clipped to a pixel. */
const drawnWords = (button: Locator) =>
  button.evaluate((el) => {
    const words: string[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = (n.textContent ?? "").trim();
      if (!text) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const box = range.getBoundingClientRect();
      const style = getComputedStyle(n.parentElement!);
      if (box.width >= 20 && box.height >= 8 && style.visibility === "visible")
        words.push(text);
    }
    return words.join(" ");
  });

test("Confirm on a phone the add buttons on Admins and System admins show their words, not only an icon", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    for (const [path, name] of [
      [ADMINS, ADD_ADMIN],
      [PAGE, ADD_BUTTON],
    ] as const) {
      await page.goto(path);
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      expect(await drawnWords(button), `${path}: the words on the button`).toBe(
        name,
      );
    }
    await shot(page, testInfo, "add-buttons-with-words");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm on a phone a system admin who isn't set up yet has their whole email on screen, wrapped, not cut off", async ({
  page,
  context,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  const email = `${"waiting-for-their-setup-".repeat(3)}${randomUUID().slice(0, 8)}@example.test`;
  const me = await makeSystemAdmin();
  const waiting = await makeSystemAdmin(email);
  try {
    await getDb()
      .update(systemAdmins)
      .set({
        twoFactorEnabled: false,
        addedBySystemAdminId: me.id,
        setupLinkHash: randomUUID(),
        setupLinkExpiresAt: new Date(Date.now() + 4 * 86_400_000),
      })
      .where(eq(systemAdmins.id, waiting.id));
    await signInSystemAdmin(context, me.email);
    await page.goto(PAGE);
    const row = rowFor(page, waiting.fullName!).first();
    await expect(row).toContainText(NOT_SET_UP);
    const shown = row.getByText(email, { exact: true });
    await expect(shown).toBeVisible();
    const fit = await shown.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return {
        clipped: el.scrollWidth > el.clientWidth,
        right: box.right,
        left: box.left,
        window: window.innerWidth,
        page: document.documentElement.scrollWidth,
      };
    });
    expect(fit.clipped, "the email isn't cut off inside its own box").toBe(
      false,
    );
    expect(fit.left).toBeGreaterThanOrEqual(0);
    expect(fit.right, "the email ends inside the screen").toBeLessThanOrEqual(
      fit.window,
    );
    expect(fit.page, "the page doesn't scroll sideways").toBeLessThanOrEqual(
      fit.window,
    );
    await shot(page, testInfo, "pending-system-admin-long-email");
  } finally {
    await removeSystemAdminRow(waiting.id);
    await removeSystemAdminRow(me.id);
  }
});
