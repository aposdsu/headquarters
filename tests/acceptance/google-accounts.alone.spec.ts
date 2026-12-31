import { devices, type Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { googleAccess } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { ACCOUNT_SETTING } from "../support/google-accounts";
import { checkAccessibility } from "../support/test";
import {
  BROKEN_TEXT,
  FAKE,
  expect,
  queueNotCounted,
  queueWaiting,
  seedConnection,
} from "./google-connection-helpers";
import {
  cutShort,
  enlarge,
  largeTextBrowser,
  overlapping,
  seen,
  type Rect,
} from "./large-text-helpers";
import {
  asSystemAdmin,
  signInAsSystemAdmin,
  test,
} from "./system-page-helpers";
import { SEEDED, shot } from "./shell-helpers";

// HQ's own Google accounts, on screen. They are settings of the server, so
// nothing in the app adds or connects them: admins get a warning with no link,
// and the System page says what is wrong and, to the system admin, what to run.
// The server side is in google-accounts.test.ts. Google is the fake in
// fake-google-server.ts.
//
// Every test runs one at a time (google-connection-helpers.ts): HQ has one set
// of Google accounts. A broken account puts a warning on every admin's pages, so
// this file also runs apart from all other specs.

const ASK = "Ask the system admin to fix it. The System page tells them how.";
const ACCOUNTS = ["sending", "calendar", "files"] as const;
const command = (account: (typeof ACCOUNTS)[number]) =>
  `On a computer with the app's code, run pnpm google-account ${account}. It gives a new value for ${ACCOUNT_SETTING[account]}. Save it in the app's settings on Vercel, then redeploy.`;

const box = (page: Page) =>
  page.locator("section").filter({
    has: page.getByRole("heading", {
      level: 2,
      name: "Google accounts",
      exact: true,
    }),
  });

test("Confirm the old Google connection page and its return address answer Not found, also for an admin, and Settings has no row for them", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Google connection" }),
  ).toHaveCount(0);

  const screen = await page.goto("/settings/chapter/google");
  expect(screen?.status()).toBe(404);
  await expect(page.getByText("Continue with Google")).toHaveCount(0);

  const back = await page.request.get(
    "/api/google/callback?code=made-up&state=made-up",
    { maxRedirects: 0 },
  );
  expect(back.status()).toBe(404);
});

test("Confirm an ended access shows admins a warning with no link on every page, and other members see nothing", async ({
  context,
  page,
}, testInfo) => {
  await seedConnection("sending", true);
  await queueWaiting("sending", 3);
  await queueNotCounted("sending");
  await signIn(context, SEEDED.admin);

  for (const path of ["/", "/settings", "/events", "/search"]) {
    await page.goto(path);
    await expect(page.getByText("The app can't send email.")).toBeVisible();
    await expect(
      page.getByText(
        `Google ended its access to the sending account. 3 emails are waiting. ${ASK}`,
      ),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Reconnect" })).toHaveCount(0);
  }
  await page.goto("/settings");
  await checkAccessibility(page);
  await shot(page, testInfo, "admin-warning");

  await context.clearCookies();
  await signIn(context, SEEDED.exec);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByText("The app can't send email.")).toHaveCount(0);

  // Put right, the warning goes.
  await seedConnection("sending", false);
  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByText("The app can't send email.")).toHaveCount(0);
});

test("Confirm the warning is one for both accounts when sending and calendar have both stopped", async ({
  context,
  page,
}) => {
  await seedConnection("sending", true);
  await seedConnection("calendar", true);
  await signIn(context, SEEDED.admin);
  await page.goto("/settings");
  await expect(
    page.getByText("The app lost its Google connection."),
  ).toBeVisible();
  await expect(
    page.getByText(
      `Email and calendar changes are waiting until it's fixed. ${ASK}`,
    ),
  ).toBeVisible();
});

test("Confirm the System page shows the system admin each account that stopped with the command to run, and what's waiting", async ({
  context,
  page,
}, testInfo) => {
  for (const account of ACCOUNTS) await seedConnection(account, true);
  await queueWaiting("sending", 3);
  await queueWaiting("calendar", 2);
  await signInAsSystemAdmin(context);
  await page.goto("/system");

  const mine = box(page);
  await expect(mine.getByText("Disconnected", { exact: true })).toHaveCount(3);
  await expect(mine.getByText(BROKEN_TEXT).first()).toBeVisible();
  // The rows say use and state, never an account's address.
  await expect(mine).not.toContainText("@");
  await expect(mine.locator("#google-waiting")).toContainText(
    "3 emails, 2 calendar changes · oldest from ",
  );
  for (const account of ACCOUNTS)
    await expect(page.locator(`#google-${account}`)).toContainText(
      command(account),
    );
  await expect(mine).not.toContainText("The system admin can fix it.");
  await checkAccessibility(page);
  await shot(page, testInfo, "google-accounts-system-admin");
});

test("Confirm on a phone at 200% each account's row on the System page keeps its words at least 100px wide, with its state and command whole, nothing overlapping and no sideways scroll", async ({}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("desktop"), "Phone rules");
  for (const account of ACCOUNTS) await seedConnection(account, true);
  const { context, close } = await largeTextBrowser("browser", {
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    // The system admin's rows are the longest: they hold the command.
    await asSystemAdmin(page, async () => {
      for (const account of ACCOUNTS)
        await expect(page.locator(`#google-${account}`)).toContainText(
          command(account),
        );
      await enlarge(page, "browser");
      await shot(page, testInfo, "large-text-google-accounts");

      for (const account of ACCOUNTS) {
        const row = page.locator(`#google-${account}`);
        const title = `${account[0]!.toUpperCase()}${account.slice(1)} account`;
        const state = row.getByText("Disconnected", { exact: true });
        await expect(state).toBeVisible();
        const lines = await row
          .getByRole("paragraph")
          .filter({
            hasNotText: new RegExp(`^(${title}|Disconnected)$`),
          })
          .all();
        expect(lines.length, `${title}: its words`).toBeGreaterThan(0);

        const parts: [string, Rect][] = [
          [
            "the title",
            (await seen(row.getByText(title, { exact: true }), "text"))!,
          ],
          ["the state", (await seen(state))!],
        ];
        for (const [i, line] of lines.entries()) {
          // Words squeezed to a letter a line are still inside the page, so
          // their width is what's measured.
          expect
            .soft(
              (await line.boundingBox())!.width,
              `${title}: "${await line.textContent()}" width`,
            )
            .toBeGreaterThanOrEqual(100);
          parts.push([`line ${i + 1}`, (await seen(line, "text"))!]);
        }
        expect.soft(overlapping(parts), `${title}: overlap`).toEqual([]);
        expect.soft(await cutShort(row), `${title}: cut off`).toEqual([]);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        "no sideways scroll",
      ).toBeLessThanOrEqual(390);
    });
  } finally {
    await close();
  }
});

/** Has the fake Google refuse the account's token, or take it again. */
const endAtGoogle = (address: string, ended: boolean) =>
  fetch(`${FAKE}/__fake/ended`, {
    method: "POST",
    body: JSON.stringify({ address, ended }),
  });

test("Confirm opening the System page asks Google about an account whose token was never used, so it says at once that it was ended", async ({
  context,
  page,
}) => {
  await signInAsSystemAdmin(context);
  try {
    await endAtGoogle("files@example.test", true);
    // As right after a new value is deployed: HQ has noted nothing yet.
    await getDb().delete(googleAccess);
    await page.goto("/system");
    await expect(
      page.locator("#google-files").getByText("Disconnected", { exact: true }),
    ).toBeVisible();
    // The account HQ can still use has no row: the box shows only trouble.
    await expect(page.locator("#google-sending")).toHaveCount(0);
  } finally {
    await endAtGoogle("files@example.test", false);
  }
});
