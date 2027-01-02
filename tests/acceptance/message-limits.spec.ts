// What the Messages page shows when a message is refused for a limit, on the
// test-only page with its stand-in service and made-up people. At each of these
// moments the next message sent in an open chat is refused for that reason.
import type { Page } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
const WRITTEN = "Saving you a seat by the door.";
const NEXT = "And one for Noah.";

const LIMITS = [
  {
    moment: "too-fast",
    chat: "jl",
    name: "Jordan Lee",
    // In winter the chapter's time zone is 8 hours behind the reset.
    time: "2027-01-15T20:00:00Z",
    line: "You're sending messages too quickly. Wait a minute and try again.",
    forTheDay: false,
  },
  {
    moment: "day-limit",
    chat: "jl",
    name: "Jordan Lee",
    time: "2027-01-15T20:00:00Z",
    line: "You've reached today's limit for messages. You can send more after 4:00 PM.",
    forTheDay: true,
  },
  {
    moment: "chat-day-limit",
    chat: "formal",
    name: "Spring formal",
    // In summer it's 7 hours behind.
    time: "2027-07-15T20:00:00Z",
    line: "This group has reached today's limit for messages. You can send more after 5:00 PM.",
    forTheDay: true,
  },
] as const;

type Limit = (typeof LIMITS)[number];

const box = (page: Page, chat: string) =>
  page.getByRole("textbox", { name: `Message ${chat}`, exact: true });
const sendButton = (page: Page) =>
  page.getByRole("button", { name: "Send", exact: true });

/** Opens the chat at the limit's moment and sends a message that's refused. */
async function beRefused(page: Page, { moment, chat, name, line }: Limit) {
  await page.goto(`${PAGE}?${new URLSearchParams({ moment, chat })}`);
  await box(page, name).fill(WRITTEN);
  await click(sendButton(page));
  await expect(page.getByText(line, { exact: true })).toBeVisible();
}

for (const limit of LIMITS) {
  test(`Confirm a message refused at the ${limit.moment} limit says why above the box and keeps what was written`, async ({
    page,
  }, testInfo) => {
    await page.clock.install({ time: new Date(limit.time) });
    await beRefused(page, limit);

    const log = page.getByRole("log");
    await expect(log.getByText(WRITTEN)).toBeVisible();
    await expect(log.getByText("Not sent.")).toBeVisible();
    await shot(page, testInfo, `message-limit-${limit.moment}`);

    await box(page, limit.name).fill(NEXT);
    const line = page.getByText(limit.line, { exact: true });
    if (limit.forTheDay) {
      // Nothing can be sent until the day starts again, whatever is typed.
      await expect(line).toBeVisible();
      await expect(sendButton(page)).toBeDisabled();
    } else {
      await expect(line).toHaveCount(0);
      await expect(sendButton(page)).toBeEnabled();
    }
    await expect(box(page, limit.name)).toHaveValue(NEXT);
    await expect(log.getByText(WRITTEN)).toBeVisible();
  });
}

test("Confirm each limit's line passes accessibility checks in light and dark", async ({
  page,
}, testInfo) => {
  // Each line names a time of day, which depends on the season.
  await page.clock.install({ time: new Date(LIMITS[0].time) });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const limit of LIMITS) {
      await page.clock.setSystemTime(new Date(limit.time));
      await beRefused(page, limit);
      await checkAccessibility(page);
      await shot(
        page,
        testInfo,
        `message-limit-${limit.moment}-${colorScheme}`,
      );
    }
  }
});

// ---- Starting chats and looking at chats ----

const STARTED_TOO_MANY =
  "You've started a lot of chats. Wait an hour and try again.";
const dialog = (page: Page) => page.getByRole("dialog").last();
const person = (page: Page, name: string) =>
  dialog(page).getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });

async function openNewMessage(page: Page) {
  await page.goto(`${PAGE}?moment=chats-hour-limit`);
  await click(page.getByRole("button", { name: "New message", exact: true }));
  await expect(dialog(page)).toBeVisible();
}

test(
  "Confirm a group started after 20 chats in an hour says so in the dialog and keeps the people chosen",
  { tag: "@both" },
  async ({ page }, testInfo) => {
    await openNewMessage(page);
    await click(dialog(page).getByRole("button", { name: /^New group/ }));
    await click(person(page, "Jordan Lee"));
    await click(person(page, "Noah"));
    await click(dialog(page).getByRole("button", { name: "Start group" }));

    await expect(dialog(page).getByText(STARTED_TOO_MANY)).toBeVisible();
    await expect(
      dialog(page).getByRole("heading", { name: "New group" }),
    ).toBeVisible();
    await expect(person(page, "Jordan Lee")).toBeChecked();
    await expect(person(page, "Noah")).toBeChecked();
    await expect(page.getByRole("textbox", { name: /^Message / })).toHaveCount(
      0,
    );
    await shot(page, testInfo, "chats-hour-limit-group");
    await checkAccessibility(page);
  },
);

test(
  "Confirm a one-person new message after 20 chats in an hour says so and stays open",
  { tag: "@both" },
  async ({ page }, testInfo) => {
    await openNewMessage(page);
    await click(dialog(page).getByRole("button", { name: /^Jordan Lee/ }));

    await expect(dialog(page).getByText(STARTED_TOO_MANY)).toBeVisible();
    await expect(
      dialog(page).getByRole("heading", { name: "New message" }),
    ).toBeVisible();
    await shot(page, testInfo, "chats-hour-limit-one");
    await checkAccessibility(page);
  },
);

test(
  "Confirm a one-person new message refused after tapping a name low in the list shows the line in view within the dialog",
  { tag: "@both" },
  async ({ page }, testInfo) => {
    await openNewMessage(page);
    const names = dialog(page)
      .getByRole("list", { name: "Members" })
      .getByRole("button");
    // The last name is the furthest down, so the dialog has scrolled to reach it.
    const last = names.last();
    await last.scrollIntoViewIfNeeded();
    await click(last);

    const line = dialog(page).getByText(STARTED_TOO_MANY);
    await expect(line).toBeVisible();
    await expect(line).toBeInViewport({ ratio: 1 });
    const inside = await line.boundingBox();
    const around = await dialog(page).boundingBox();
    expect(inside).not.toBeNull();
    expect(around).not.toBeNull();
    expect(inside!.y).toBeGreaterThanOrEqual(around!.y);
    expect(inside!.y + inside!.height).toBeLessThanOrEqual(
      around!.y + around!.height,
    );
    await shot(page, testInfo, "chats-hour-limit-one-low");
  },
);

test(
  "Confirm a one-person new message refused from the keyboard keeps the line pinned at the top of the dialog and the focused name in view beneath it, while the list scrolls",
  { tag: "@both" },
  async ({ page }, testInfo) => {
    const wide = page.viewportSize()!.width;
    await page.setViewportSize({ width: wide, height: 420 });
    await openNewMessage(page);
    const names = dialog(page)
      .getByRole("list", { name: "Members" })
      .getByRole("button");
    const last = names.last();
    await last.scrollIntoViewIfNeeded();
    await last.focus();
    await expect(last).toBeFocused();
    await page.keyboard.press("Enter");

    const line = dialog(page).getByText(STARTED_TOO_MANY);
    await expect(line).toBeVisible();
    const around = (await dialog(page).boundingBox())!;
    const lineBox = async () => (await line.boundingBox())!;
    const rowBox = async () => (await last.boundingBox())!;
    const inside = (b: { y: number; height: number }) =>
      b.y >= around.y && b.y + b.height <= around.y + around.height;

    await expect(last).toBeFocused();
    await expect(line).toBeInViewport({ ratio: 1 });
    await expect(last).toBeInViewport({ ratio: 1 });
    const first = await lineBox();
    const row = await rowBox();
    expect(inside(first), "the line is inside the dialog").toBe(true);
    expect(inside(row), "the focused name is inside the dialog").toBe(true);
    expect(
      row.y >= first.y + first.height - 1 || row.y + row.height <= first.y + 1,
      "the focused name isn't covered by the line",
    ).toBe(true);
    await shot(page, testInfo, "chats-hour-limit-one-keyboard");

    // Scrolling the list up and down leaves the line where it is.
    for (const to of ["top", "bottom"] as const) {
      await last.evaluate((el, to) => {
        let at: HTMLElement | null = el.parentElement;
        while (
          at &&
          !(
            at.scrollHeight > at.clientHeight + 1 &&
            /auto|scroll/.test(getComputedStyle(at).overflowY)
          )
        ) {
          at = at.parentElement;
        }
        if (at) at.scrollTop = to === "top" ? 0 : at.scrollHeight;
      }, to);
      await page.waitForTimeout(100);
      const now = await lineBox();
      expect(
        Math.abs(now.y - first.y),
        `the line with the list at ${to}`,
      ).toBeLessThan(1);
      await expect(line).toBeInViewport({ ratio: 1 });
    }
  },
);

test(
  "Confirm the list and a chat refused for too many opens say when more can be opened, not that they failed to load or that messages are paused",
  { tag: "@both" },
  async ({ page }, testInfo) => {
    // The line names a time of day: in winter the chapter is 8 hours behind the reset.
    await page.clock.install({ time: new Date("2027-01-15T20:00:00Z") });
    const more = "You can open more after 4:00 PM. Nothing you typed is lost.";
    const notAFailure = async () => {
      await expect(
        page.getByText(/Couldn't load|paused|limit for messages/i),
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(
        0,
      );
    };

    await page.goto(`${PAGE}?moment=looks-day-limit`);
    await expect(
      page.getByText(`You've opened a lot of chats today. ${more}`, {
        exact: true,
      }),
    ).toBeVisible();
    await notAFailure();
    await shot(page, testInfo, "looks-day-limit-list");
    await checkAccessibility(page);

    await page.goto(`${PAGE}?moment=looks-day-limit&chat=jl`);
    await expect(
      page.getByText("You can't open this chat right now."),
    ).toBeVisible();
    await expect(page.getByText(more, { exact: true })).toBeVisible();
    await notAFailure();
    await shot(page, testInfo, "looks-day-limit-chat");
    await checkAccessibility(page);
  },
);

test(
  "Confirm the list and a chat refused for too many opens come back by themselves once the day starts again",
  { tag: "@both" },
  async ({ page }) => {
    // Two page loads and two day-long clock jumps can pass the usual limit on a busy machine.
    test.slow();
    await page.clock.install({ time: new Date("2027-01-15T20:00:00Z") });
    const band = page.getByText(/You've opened a lot of chats today\./);
    const DAY = 24 * 60 * 60 * 1000;

    await page.goto(`${PAGE}?moment=looks-day-limit`);
    await expect(band).toBeVisible();
    await page.clock.runFor(DAY + 5000);
    await expect(band).toHaveCount(0);
    await expect(page.getByText("Jordan Lee").first()).toBeVisible();

    await page.goto(`${PAGE}?moment=looks-day-limit&chat=jl`);
    await expect(
      page.getByText("You can't open this chat right now."),
    ).toBeVisible();
    await page.clock.runFor(DAY + 5000);
    await expect(
      page.getByText("You can't open this chat right now."),
    ).toHaveCount(0);
    await expect(page.getByText(/You can open more after/)).toHaveCount(0);
    await expect(
      page.getByRole("log").getByText("Yep, bringing the good camera."),
    ).toBeVisible();
  },
);
