// What the Messages page shows when a change to a message (a reaction, an edit,
// a delete) or a link's preview is refused for a limit, on the test-only page
// with its stand-in service. Sending still works at these moments; the page
// builds to these moments in app/test/components/messages/moments.ts:
//   "change-too-fast"  reactions, edits and deletes are refused "too-fast"
//   "change-day-limit" they are refused "day-limit", until the next UTC midnight
//   "links-day-limit"  reading a link for its preview is refused "links-day-limit"
import type { Locator, Page } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
// In winter the chapter's time zone is 8 hours behind the reset: 5:00 PM.
const WINTER = "2027-01-15T20:00:00Z";
const WORDS = "Meet at five";

const CHANGES = [
  {
    moment: "change-too-fast",
    line: "You're making changes too quickly. Wait a minute and try again.",
  },
  {
    moment: "change-day-limit",
    line: "You've reached today's limit for changes. You can make more after 4:00 PM.",
  },
] as const;

const log = (page: Page) => page.getByRole("log");
const said = (page: Page, words: string) =>
  log(page).getByText(words, { exact: true });
const box = (page: Page) =>
  page.getByRole("textbox", { name: "Message Jordan Lee", exact: true });
const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
const item = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });
const pills = (page: Page) =>
  log(page).getByRole("button", { name: /^(👍|❤️|😂|🎉|😮|😢) \d+/u });

const outline = (target: Locator) =>
  target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });

async function options(page: Page) {
  const target = said(page, WORDS);
  await outline(target);
  if (isPhone(page)) {
    await target.scrollIntoViewIfNeeded();
    const at = (await target.boundingBox())!;
    const touches = await page.context().newCDPSession(page);
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: at.x + 12, y: at.y + at.height / 2 }],
    });
    await expect(item(page, "Copy")).toBeVisible();
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await touches.detach();
  } else {
    await target.click({ button: "right" });
  }
  await expect(item(page, "Copy")).toBeVisible();
}

async function openAt(page: Page, moment: string, time = WINTER) {
  await page.clock.install({ time: new Date(time) });
  await page.goto(`${PAGE}?${new URLSearchParams({ chat: "jl", moment })}`);
  await box(page).fill(WORDS);
  await click(button(page, "Send"));
  await expect(said(page, WORDS)).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

async function react(page: Page) {
  await options(page);
  await click(page.getByRole("menuitem", { name: "React ❤️", exact: true }));
}

async function startEdit(page: Page) {
  await options(page);
  await click(item(page, "Edit"));
  await expect(
    page.getByText("Editing your message", { exact: true }),
  ).toBeVisible();
  await box(page).fill("Meet at six");
}

async function deleteIt(page: Page) {
  await options(page);
  await click(item(page, "Delete"));
  await click(button(page.getByRole("dialog"), "Delete message"));
}

for (const { moment, line } of CHANGES) {
  test(`Confirm a reaction, an edit and a delete refused at the ${moment.replace("change-", "")} limit say why, change nothing, and keep the edit's text in the box`, async ({
    page,
  }, testInfo) => {
    await openAt(page, moment);
    const why = page.getByText(line, { exact: true });
    // Never the generic failure line.
    const generic = page.getByText(
      /^Couldn.t (add your reaction|save your change|delete the message)/,
    );

    await react(page);
    await expect(why).toBeVisible();
    await expect(generic).toHaveCount(0);
    await expect(pills(page)).toHaveCount(0);
    await shot(page, testInfo, `message-change-${moment}`);

    await openAt(page, moment);
    await startEdit(page);
    await click(button(page, "Save"));
    await expect(why).toBeVisible();
    await expect(generic).toHaveCount(0);
    // Still editing, with what was typed; the message shows its old words.
    await expect(
      page.getByText("Editing your message", { exact: true }),
    ).toBeVisible();
    await expect(box(page)).toHaveValue("Meet at six");
    await expect(said(page, WORDS)).toBeVisible();

    await openAt(page, moment);
    await deleteIt(page);
    await expect(why).toBeVisible();
    await expect(generic).toHaveCount(0);
    await expect(said(page, WORDS)).toBeVisible();
    await expect(said(page, "You deleted this message.")).toHaveCount(0);
  });
}

test("Confirm a limit's change line names the day's reset in summer time too", async ({
  page,
}) => {
  await openAt(page, "change-day-limit", "2027-07-15T20:00:00Z");
  await react(page);
  await expect(
    page.getByText(
      "You've reached today's limit for changes. You can make more after 5:00 PM.",
      { exact: true },
    ),
  ).toBeVisible();
});

test("Confirm the change limit lines pass accessibility checks in light and dark", async ({
  page,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const { moment, line } of CHANGES) {
      await openAt(page, moment);
      await react(page);
      await expect(page.getByText(line, { exact: true })).toBeVisible();
      await checkAccessibility(page);
    }
  }
});

const PAUSED =
  "Link previews are paused for today. You can still send the link. Previews return after 4:00 PM.";
const LINK = "https://news.test/article";

test("Confirm when link previews are refused for the day a quiet line above the box says so, and the message still sends as a plain link", async ({
  page,
}, testInfo) => {
  await openAt(page, "links-day-limit");
  await box(page).fill(`Read this ${LINK}`);
  const line = page.getByText(PAUSED, { exact: true });
  await expect(line).toBeVisible();
  await shot(page, testInfo, "message-links-paused");
  await checkAccessibility(page);

  await click(button(page, "Send"));
  await expect(said(page, `Read this ${LINK}`)).toBeVisible();
  await expect(page.getByText("Not sent.")).toHaveCount(0);
  await expect(
    log(page).getByRole("link", { name: /news\.test/ }),
  ).toBeVisible();
});

test("Confirm without a link in the box the paused-previews line isn't shown", async ({
  page,
}) => {
  await openAt(page, "links-day-limit");
  await box(page).fill("No link here");
  await expect(page.getByText(PAUSED, { exact: true })).toHaveCount(0);
});
