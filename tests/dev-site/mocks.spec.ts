import { randomUUID } from "node:crypto";
import {
  expect,
  test as base,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { ownAccounts, signIn, systemAdmin } from "./google";

// The dev site's mocks of outside services, used the way a person uses them:
// an invitation goes out, is read in the mock inbox and is accepted, with no
// outside account. It invites people and stops HQ's email for a while, so it
// runs on a throwaway copy and never on the dev site itself.

/** An admin of the made-up chapter, who may invite and see the connections. */
const ADMIN = "riley.nguyen@example.test";
const HQ_SENDING = "hq-sending@example.test";

/**
 * Opens the way past Vercel's sign-in, and makes sure this is the dev site
 * before anything is typed. The secret goes only to the dev site itself, and a
 * failure is said without the headers, because the run's log is public.
 */
async function enter(context: BrowserContext) {
  const secret = process.env.VERCEL_BYPASS_SECRET;
  let site: unknown;
  try {
    const answer = await context.request.get("/api/version", {
      headers: secret
        ? {
            "x-vercel-protection-bypass": secret,
            "x-vercel-set-bypass-cookie": "true",
          }
        : {},
      timeout: 30_000,
    });
    if (answer.ok()) site = (await answer.json()).site;
  } catch {
    // Said below, without the error's own words.
  }
  expect(site, "/api/version says this is the dev site").toBe("dev");
}

const test = base.extend({
  context: async ({ context }, provide) => {
    await enter(context);
    await provide(context);
  },
});

const gmail = (page: Page) => page.getByRole("region", { name: "Gmail" });

async function openMocks(page: Page) {
  await page.goto("/test/mocks");
  await expect(
    page.getByRole("heading", { name: "Mocks", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "QStash" })).toBeVisible();
  await expect(
    page.getByText("Never type a real person's address here."),
  ).toBeVisible();
}

async function gmailAnswers(page: Page, answer: string) {
  // By role: each label is around its list, so to getByLabel its text goes on
  // with every choice, and an exact "For" matches nothing.
  await gmail(page)
    .getByRole("combobox", { name: "What it answers", exact: true })
    .selectOption({ label: answer });
  await gmail(page)
    .getByRole("combobox", { name: "For", exact: true })
    .selectOption({ label: "Every call until changed" });
  await gmail(page).getByRole("button", { name: "Set", exact: true }).click();
  await expect(
    gmail(page).getByText(
      answer === "Normal answers"
        ? "Now: Normal answers"
        : `Now: ${answer}, every call until changed`,
    ),
  ).toBeVisible();
}

const emailTo = (page: Page, address: string) =>
  gmail(page).getByRole("link", {
    name: new RegExp(`^Join .* to ${address.replaceAll(".", "\\.")}$`),
  });

async function invite(page: Page, lastName: string, email: string) {
  await page.goto("/members/invitations");
  await page.getByRole("button", { name: "Invite someone" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("First name", { exact: true }).fill("Morgan");
  await dialog.getByLabel("Last name", { exact: true }).fill(lastName);
  await dialog.getByLabel("Email", { exact: true }).fill(email);
  const type = dialog.getByRole("combobox", { name: "Account type" });
  if ((await type.evaluate((el) => el.tagName)) === "SELECT") {
    await type.selectOption({ label: "Active" });
  } else {
    await type.click();
    await page.getByRole("option", { name: "Active", exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog).toBeHidden();
}

// Before the one that turns Gmail off: until HQ asks again an hour later, it
// sends nothing, and wouldn't notice that its access ended.
test("Confirm when Google ends the sending account's access the System page names the command to run, email waits, and it goes out once there's new access", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const tag = randomUUID().slice(0, 8);
  const held = { last: `Wait${tag}`, email: `wait-${tag}@example.test` };
  const isNow = (state: string) =>
    expect(
      ownAccounts(page).getByText(`Sending account, ${HQ_SENDING}: ${state}`),
    ).toBeVisible();
  await signIn(page, ADMIN);
  await openMocks(page);
  await isNow("works");
  const system = await systemAdmin(browser, baseURL);
  try {
    await ownAccounts(page)
      .getByRole("button", { name: `End access for ${HQ_SENDING}` })
      .click();
    await isNow("access ended");
    await invite(page, held.last, held.email);
    await expect(async () => {
      await system.goto("/system");
      await expect(system.getByText("pnpm google-account sending")).toBeVisible(
        { timeout: 2_000 },
      );
    }).toPass({ timeout: 60_000 });
    await expect(
      system.getByText("GOOGLE_SENDING_ACCOUNT").first(),
    ).toBeVisible();
    await openMocks(page);
    await expect(emailTo(page, held.email)).toHaveCount(0);
  } finally {
    await openMocks(page);
    await ownAccounts(page)
      .getByRole("button", { name: `Give ${HQ_SENDING} access again` })
      .click();
    await isNow("works");
  }
  // Opening it tries the new access, and sends what waited.
  await system.goto("/system");
  await expect(system.getByText("pnpm google-account sending")).toHaveCount(0);
  await expect(async () => {
    await openMocks(page);
    await expect(emailTo(page, held.email)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await system.context().close();
});

test("Confirm an invitation can be sent, read in the mock inbox and accepted, and that the officer is told when Gmail is turned off", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(300_000);
  const tag = randomUUID().slice(0, 8);
  const first = { last: `Mock${tag}`, email: `mock-${tag}@example.test` };
  const second = { last: `Off${tag}`, email: `off-${tag}@example.test` };

  await signIn(page, ADMIN);

  await openMocks(page);
  try {
    await gmailAnswers(page, "Normal answers");
    await invite(page, first.last, first.email);

    await expect(async () => {
      await openMocks(page);
      await expect(emailTo(page, first.email)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await emailTo(page, first.email).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /^Join / }),
    ).toBeVisible();
    const accept = page
      .getByRole("list", { name: "Links in this email" })
      .getByRole("link", { name: "Accept invitation" });
    const address = await accept.getAttribute("href");
    expect(address).toContain("/invite/");

    const invitee = await browser.newContext({ baseURL });
    try {
      await enter(invitee);
      const theirs = await invitee.newPage();
      await theirs.goto(address!);
      await theirs
        .getByLabel("Password", { exact: true })
        .fill(`made-up-${tag}-password`);
      await theirs.getByRole("button", { name: "Create account" }).click();
      // Signed in, a new member is first asked about themselves.
      await expect(
        theirs.getByRole("heading", { level: 1, name: "About you" }),
      ).toBeVisible({ timeout: 30_000 });
    } finally {
      await invitee.close();
    }

    await page.goto("/members/invitations");
    const show = page.getByRole("combobox", { name: /^Show/ });
    if ((await show.evaluate((el) => el.tagName)) === "SELECT") {
      await show.selectOption({ label: "All" });
    } else {
      await show.click();
      await page.getByRole("option", { name: /^All/ }).click();
    }
    const row = page
      .getByRole("main")
      .getByRole("row")
      .or(page.getByRole("main").getByRole("listitem"))
      .filter({ hasText: first.last })
      .first();
    await expect(row.getByText("Accepted", { exact: true })).toBeVisible();

    await openMocks(page);
    await gmailAnswers(page, "Gmail turned off");
    await invite(page, second.last, second.email);
    // The app keeps whether it can send for half a minute.
    await expect(async () => {
      await page.goto("/members/invitations");
      await expect(
        page.getByText(/Email isn't working\. An admin needs to fix it\./),
      ).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await expect(page.getByText(/(hasn't|haven't) gone out yet/)).toBeVisible();

    // Nobody in the chapter can fix it, so admins are told who can.
    await expect(
      page.getByText(
        "Google Workspace has Gmail turned off for the sending account.",
      ),
    ).toBeVisible();

    await openMocks(page);
    await expect(emailTo(page, first.email)).toBeVisible();
    await expect(emailTo(page, second.email)).toHaveCount(0);
  } finally {
    await openMocks(page);
    await gmailAnswers(page, "Normal answers");
  }
});
