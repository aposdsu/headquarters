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
