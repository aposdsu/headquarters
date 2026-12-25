import type { Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { accounts, members, outbox } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { tag } from "./roster-helpers";
import {
  PASSWORD,
  confirmPathFor,
  connectGoogle,
  makeChanger,
  makeWithPassword,
  newAddress,
} from "./sign-in-email-change-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

// Changing a sign-in email, screens: Settings > Account's Email row and the
// Change email page, the link that confirms it, and an officer changing it for
// a member from the member's profile. The rules (who may, the audit entry, the
// emails, expiry) are in sign-in-email-change.test.ts; the switched-off server
// is in sign-in-email-change.switches-off.spec.ts.
//
// SHARED STATE: every spec runs in parallel against one seeded database, so
// each test makes its own members and looks only at them.

needsDatabase();

const ACCOUNT = "/settings/account";
const CHANGE = "/settings/account/email";

const emailRow = (page: Page) => page.getByRole("link", { name: /^Email/ });

async function sendLink(page: Page, address: string, password = PASSWORD) {
  await page.getByLabel("New email").fill(address);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page.getByRole("button", { name: "Send link" }));
}

test("Confirm a member changes their own email from Account: Send link shows the toast and the waiting flash, and opening the emailed link signs them in with the new address", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const m = await makeWithPassword(`Own${t}`);
  const address = newAddress();
  await signIn(context, m.email);
  await page.goto(ACCOUNT);
  await click(emailRow(page));
  await expect(page).toHaveURL(new RegExp(`${CHANGE}$`));
  await shot(page, testInfo, "change-email-form");

  await sendLink(page, address);
  await expect(page).toHaveURL(new RegExp(`${ACCOUNT}$`));
  await expect(page.getByText("Link sent.")).toBeVisible();
  await expect(page.getByText("Confirm your new email address.")).toBeVisible();
  await expect(
    page.getByText(`Changing to ${address}, waiting for you to confirm`),
  ).toBeVisible();
  await shot(page, testInfo, "change-email-waiting");

  await page.goto(await confirmPathFor(address));
  await expect(page).toHaveURL(new RegExp(`${ACCOUNT}$`));
  await expect(page.getByText("Email changed.")).toBeVisible();
  await expect(page.getByText(address).first()).toBeVisible();
});

test("Confirm Cancel the change drops a waiting change with the toast Change cancelled., and Send it again keeps one waiting", async ({
  context,
  page,
}) => {
  const t = tag();
  const m = await makeWithPassword(`Cancel${t}`);
  const address = newAddress();
  await signIn(context, m.email);
  await page.goto(CHANGE);
  await sendLink(page, address);
  await expect(page.getByText("Confirm your new email address.")).toBeVisible();

  await click(
    page
      .getByRole("button", { name: "Send it again" })
      .or(page.getByRole("link", { name: "Send it again" })),
  );
  await expect(page.getByText(/waiting for you to confirm/)).toBeVisible();

  await click(
    page
      .getByRole("button", { name: "Cancel the change" })
      .or(page.getByRole("link", { name: "Cancel the change" })),
  );
  await expect(page.getByText("Change cancelled.")).toBeVisible();
  await expect(page.getByText("Confirm your new email address.")).toHaveCount(
    0,
  );
  await expect(page.getByText(/waiting for you to confirm/)).toHaveCount(0);
});

test("Confirm Change email shows its errors under the fields: the wrong password, an address another account uses and their own address", async ({
  context,
  page,
}) => {
  const t = tag();
  const m = await makeWithPassword(`Errs${t}`);
  const other = await makeWithPassword(`Taken${t}`);
  await signIn(context, m.email);
  await page.goto(CHANGE);

  await sendLink(page, newAddress(), "not-the-password");
  await expect(page.getByText("That's not your password.")).toBeVisible();
  await sendLink(page, other.email);
  await expect(
    page.getByText("Another account uses that address."),
  ).toBeVisible();
  await sendLink(page, m.email);
  await expect(page.getByText("That's already your email.")).toBeVisible();
});

test("Confirm with Google sign-in connected the Email row isn't a link and says to disconnect Google sign-in first", async ({
  context,
  page,
}) => {
  const t = tag();
  const m = await makeWithPassword(`Goog${t}`);
  await connectGoogle(m.accountId);
  await signIn(context, m.email);
  await page.goto(ACCOUNT);
  await expect(
    page.getByText("To change it, disconnect Google sign-in first."),
  ).toBeVisible();
  await expect(emailRow(page)).toHaveCount(0);
});

test("Confirm an officer changes a member's sign-in email from the profile menu: the dialog, the toast, the waiting line, and the member's link shows Email changed", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeChanger(t);
  const m = await makeWithPassword(`Target${t}`);
  const address = newAddress();
  await signIn(context, officer.email);
  await page.goto(`/members/${m.id}`);
  await click(page.getByRole("button", { name: "More actions" }));
  await click(page.getByRole("menuitem", { name: "Change sign-in email…" }));
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", {
      name: `Change Pat Target${t}'s sign-in email`,
    }),
  ).toBeVisible();
  await shot(page, testInfo, "change-sign-in-email-dialog");

  await dialog.getByLabel("New email").fill(address);
  await click(dialog.getByRole("button", { name: "Send link" }));
  await expect(page.getByText(`Link sent to ${address}.`)).toBeVisible();
  await expect(
    page.getByText(`Changing to ${address}, waiting for Pat to confirm`),
  ).toBeVisible();

  // The member opens the link on their own device, signed out.
  const theirs = await browser.newContext();
  const theirPage = await theirs.newPage();
  await theirPage.goto(await confirmPathFor(address));
  await expect(
    theirPage.getByRole("heading", { name: "Email changed" }),
  ).toBeVisible();
  await expect(
    theirPage.getByText(`You sign in with ${address} now.`),
  ).toBeVisible();
  await expect(
    theirPage
      .getByRole("link", { name: "Continue to APO App" })
      .or(theirPage.getByRole("button", { name: "Continue to APO App" })),
  ).toBeVisible();
  await theirs.close();
});

test("Confirm a link nobody sent opens a page that says This link has expired", async ({
  browser,
}) => {
  const fresh = await browser.newContext();
  const page = await fresh.newPage();
  await page.goto("/confirm-email/not-a-real-token-0123456789");
  await expect(
    page.getByRole("heading", { name: "This link has expired" }),
  ).toBeVisible();
  await fresh.close();
});

test("Confirm Edit profile shows the contact email read only: on their own the hint points to Settings, and an officer editing someone else's sees that they also sign in with it", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeChanger(t);
  const m = await makeWithPassword(`Edit${t}`);

  await signIn(context, m.email);
  await page.goto(`/members/${m.id}/edit`);
  await expect(page.getByLabel("Email")).toBeDisabled();
  await expect(
    page.getByText("Change it in Settings, under Account."),
  ).toBeVisible();

  await context.clearCookies();
  await signIn(context, officer.email);
  await page.goto(`/members/${m.id}/edit`);
  await expect(page.getByLabel("Email")).toBeDisabled();
  await expect(page.getByText(/^Pat also signs in with this/)).toBeVisible();
});

/** A member whose profile shows another address than the one they sign in with. */
async function makeDiffering(t: string) {
  const m = await makeWithPassword(`Differs${t}`);
  const shown = newAddress();
  await getDb()
    .update(members)
    .set({ email: shown })
    .where(eq(members.id, m.id));
  /** How many queued jobs mention them: saving their own address adds none. */
  const queued = async () =>
    (
      await getDb()
        .select({ id: outbox.id })
        .from(outbox)
        .where(
          sql`${outbox.payload}::text ilike ${"%" + m.email + "%"} or ${outbox.payload}::text ilike ${"%" + shown + "%"} or ${outbox.payload}::text ilike ${"%" + m.accountId + "%"}`,
        )
    ).length;
  return { ...m, shown, queued };
}

/** Both the profile and the sign-in now hold the sign-in address. */
async function expectKept(m: { id: string; accountId: string; email: string }) {
  const [record] = await getDb()
    .select({ email: members.email })
    .from(members)
    .where(eq(members.id, m.id));
  expect(record!.email).toBe(m.email);
  const [account] = await getDb()
    .select({ email: accounts.email })
    .from(accounts)
    .where(eq(accounts.id, m.accountId));
  expect(account!.email).toBe(m.email);
}

async function openChangeDialog(page: Page, memberId: string) {
  await page.goto(`/members/${memberId}`);
  await click(page.getByRole("button", { name: "More actions" }));
  await click(page.getByRole("menuitem", { name: "Change sign-in email…" }));
  return page.getByRole("dialog");
}

test("Confirm when a profile shows a different email from the one the member signs in with, Use the sign-in email puts it on the profile without a link", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeChanger(t);
  const m = await makeDiffering(t);
  const before = await m.queued();

  await signIn(context, officer.email);
  const dialog = await openChangeDialog(page, m.id);
  await expect(
    dialog.getByText(
      `Pat signs in with ${m.email}, but Pat's profile shows ${m.shown}.`,
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "To keep the sign-in email, use it on the profile too. It needs no link.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "profile-shows-another-email");
  await click(dialog.getByRole("button", { name: "Use the sign-in email" }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expectKept(m);
  expect(await m.queued()).toBe(before);
});

test("Confirm typing the sign-in address for a profile that shows another one turns Send link into Save, which sends no link", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const officer = await makeChanger(t);
  const m = await makeDiffering(t);
  const before = await m.queued();

  await signIn(context, officer.email);
  const dialog = await openChangeDialog(page, m.id);
  await expect(dialog.getByRole("button", { name: "Send link" })).toBeVisible();
  await dialog.getByLabel("New email").fill(m.email);
  await expect(dialog.getByRole("button", { name: "Send link" })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "keep-sign-in-email");
  await click(dialog.getByRole("button", { name: "Save", exact: true }));
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expectKept(m);
  expect(await m.queued()).toBe(before);
});

test("Confirm a member whose profile shows another email than they sign in with can put the sign-in address on it from their own Settings", async ({
  context,
  page,
}, testInfo) => {
  const m = await makeDiffering(tag());
  const before = await m.queued();

  await signIn(context, m.email);
  await page.goto(CHANGE);
  await sendLink(page, m.email);
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await shot(page, testInfo, "own-sign-in-email-used");
  await expectKept(m);
  await page.goto(`/members/${m.id}`);
  await expect(page.getByText(m.email).first()).toBeVisible();
  await expect(page.getByText(m.shown)).toHaveCount(0);
  expect(await m.queued()).toBe(before);
});

test("Confirm the officer's dialog for a member with Google sign-in connected says Google is disconnected first, when the link is opened", async ({
  context,
  page,
}) => {
  const t = tag();
  const officer = await makeChanger(t);
  const m = await makeWithPassword(`GoogOfficer${t}`);
  await connectGoogle(m.accountId);
  await signIn(context, officer.email);
  const dialog = await openChangeDialog(page, m.id);
  await expect(
    dialog.getByText(
      /When Pat opens the link, Google sign-in is disconnected first, because a connected Google account must use the sign-in email\./,
    ),
  ).toBeVisible();
});
