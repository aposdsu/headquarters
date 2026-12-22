import type { BrowserContext, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { baseURL, githubURL } from "../support/ports";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeMember } from "./calendar-helpers";
import type { FakeIssue } from "./fake-github-server";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// "Report a bug", through the screens. The server rules are in
// bug-reports.test.ts. Every test that sends makes its own member (the limit is
// per member) and finds its issues by a unique string in the description, since
// tests share one fake GitHub.

needsDatabase();

const WARNING =
  "Reports are public. Anyone can read them on GitHub. Leave out names, phone numbers and anything private.";

/** A member of this test's own, signed in. */
async function newMember(context: BrowserContext) {
  const { email } = await makeMember();
  await signIn(context, email);
}

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Report a bug" });
const field = (page: Page) =>
  dialog(page).getByRole("textbox", { name: "What went wrong?" });
const sendButton = (page: Page) =>
  dialog(page).getByRole("button", { name: "Send report" });

/** Opens the dialog from the menu: the drawer on a phone, the sidebar on a desktop. */
async function openReport(page: Page) {
  const menu = await openMenu(page);
  await click(control(menu, "Report a bug"));
  await expect(dialog(page)).toBeVisible();
}

async function issuesWith(marker: string): Promise<FakeIssue[]> {
  const response = await fetch(`${githubURL}/__fake/issues`);
  const issues = (await response.json()) as FakeIssue[];
  return issues.filter((i) => i.body.includes(marker));
}

test("Confirm a member is told the report is public before they can send it", async ({
  context,
  page,
}, testInfo) => {
  await newMember(context);
  await page.goto("/events");
  await openReport(page);

  const warning = dialog(page).getByText("Anyone can read them on GitHub.");
  await expect(warning).toBeVisible();
  await expect(dialog(page)).toContainText(WARNING);
  await expect(field(page)).toBeVisible();
  expect((await warning.boundingBox())!.y).toBeLessThan(
    (await field(page).boundingBox())!.y,
  );
  await expect(dialog(page)).toContainText(
    "What you did, what you expected, and what happened instead.",
  );
  // Outside the live site there's no recording to mention.
  await expect(dialog(page)).toContainText(
    /HQ adds this page's address and your device \(.+, .+\)\. It doesn't add your name or email\./,
  );
  await expect(dialog(page)).not.toContainText("recording");
  await expect(sendButton(page)).toBeEnabled();
  await shot(page, testInfo, "public-warning");

  await click(dialog(page).getByRole("button", { name: "Cancel" }));
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/events(\?|$)/);
});

test("Confirm a sent report files one bug issue with the page and device, and the toast links to it", async ({
  context,
  page,
}, testInfo) => {
  const marker = `report-${randomUUID()}`;
  await newMember(context);
  await page.goto(`/events?note=private-${marker.slice(7)}`);
  await openReport(page);
  const line = await dialog(page)
    .getByText(/HQ adds this page's address/)
    .innerText();
  const device = /your device \((.+?)\)/.exec(line)![1];
  if (isPhone(page)) expect(device).toBe("Android, Chrome");

  await field(page).fill(`The list is empty. ${marker}`);
  await click(sendButton(page));

  await expect(page.getByText("Report sent. Thanks.")).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await shot(page, testInfo, "report-sent");

  const issues = await issuesWith(marker);
  expect(issues).toHaveLength(1);
  const [issue] = issues;
  expect(issue.labels).toEqual(["bug"]);
  expect(issue.body).toContain(`${baseURL}/events`);
  expect(issue.body).not.toContain("note=private");
  expect(issue.body).toContain(device);
  expect(issue.body).not.toContain("example.test");

  const newTab = context.waitForEvent("page");
  await click(control(page, "View it"));
  await expect(await newTab).toHaveURL(issue.html_url);
});

test("Confirm a report that doesn't go through says so and keeps the member's text", async ({
  context,
  page,
}, testInfo) => {
  const text = `Nothing saves. [github-down] ${randomUUID()}`;
  await newMember(context);
  await page.goto("/events");
  await openReport(page);
  await field(page).fill(text);
  await click(sendButton(page));

  await expect(dialog(page)).toContainText(
    "Your report didn't go through. Your text is still here. Try again in a few minutes.",
  );
  await expect(field(page)).toHaveValue(text);
  await expect(sendButton(page)).toBeEnabled();
  await expect(page.getByText("Report sent. Thanks.")).toHaveCount(0);
  await shot(page, testInfo, "report-failed");
});

test("Confirm a member who sent 5 reports today is told they can send more tomorrow", async ({
  context,
  page,
}, testInfo) => {
  const marker = `limit-${randomUUID()}`;
  await newMember(context);
  await page.goto("/events");
  for (let i = 1; i <= 5; i++) {
    await openReport(page);
    await field(page).fill(`Report ${i}. ${marker}`);
    await click(sendButton(page));
    await expect(dialog(page)).toHaveCount(0);
  }

  await openReport(page);
  await expect(dialog(page)).toContainText(
    "You've sent 5 reports today. You can send more tomorrow.",
  );
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
  await expect(sendButton(page)).toHaveCount(0);
  await shot(page, testInfo, "five-today");
  expect(await issuesWith(marker)).toHaveLength(5);
  // The one with the word on it, not a corner icon of the same name.
  await click(
    dialog(page).getByRole("button", { name: "Close" }).filter({
      hasText: "Close",
    }),
  );
  await expect(dialog(page)).toHaveCount(0);
});

test("Confirm an empty or too long description is explained and not sent", async ({
  context,
  page,
}, testInfo) => {
  await newMember(context);
  await page.goto("/events");
  await openReport(page);

  await click(sendButton(page));
  await expect(dialog(page)).toContainText(
    "Describe what went wrong before sending.",
  );

  await field(page).fill("a".repeat(1850));
  await expect(dialog(page)).toContainText("1,850 of 2,000");

  await field(page).fill("a".repeat(2001));
  await click(sendButton(page));
  await expect(dialog(page)).toContainText("Shorten it to 2,000 characters.");
  await expect(field(page)).toHaveValue("a".repeat(2001));
  await expect(page.getByText("Report sent. Thanks.")).toHaveCount(0);
  await shot(page, testInfo, "too-long");
});

test("Confirm a report can't be sent while offline, and the dialog says why", async ({
  context,
  page,
}, testInfo) => {
  await newMember(context);
  await page.goto("/events");
  await openReport(page);
  await field(page).fill("The page froze.");

  await context.setOffline(true);
  await expect(sendButton(page)).toBeDisabled();
  await expect(dialog(page).getByText("You're offline.")).toBeVisible();
  await shot(page, testInfo, "report-offline");
  await context.setOffline(false);
  await expect(sendButton(page)).toBeEnabled();
});

test("Confirm Report a bug is at the bottom of the desktop sidebar and in the last group of the phone's menu", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/settings");
  const menu = await openMenu(page);
  const entry = control(menu, "Report a bug");
  await expect(entry).toBeVisible();
  const y = (await entry.boundingBox())!.y;
  const above = await menu
    .getByRole("link", { name: "Events", exact: true })
    .first()
    .boundingBox();
  expect(y).toBeGreaterThan(above!.y);
  if (isPhone(page)) {
    // The last group is the one with Help and Sign out.
    const help = await menu
      .getByRole("link", { name: "Help", exact: true })
      .boundingBox();
    expect(Math.abs(y - help!.y)).toBeLessThan(130);
  } else {
    const account = await control(page, /Avery/).first().boundingBox();
    expect(y).toBeLessThan(account!.y);
    expect(account!.y - y).toBeLessThan(100);
  }
  await shot(page, testInfo, "menu-entry");
});

test("Confirm a tablet opens Report a bug from More", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The tablet width is set from the desktop run");
  await page.setViewportSize({ width: 834, height: 1112 });
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  // Exactly "More": a full month on this page has "8 more" buttons too.
  await click(control(page, /^More$/));
  await click(control(page.getByRole("dialog"), "Report a bug"));
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText(WARNING);
  expect((await dialog(page).boundingBox())!.width).toBeCloseTo(480, -1);
  await shot(page, testInfo, "tablet-dialog");
});
