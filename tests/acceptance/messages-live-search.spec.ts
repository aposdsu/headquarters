// Searching a chat and opening its links between real signed-in members,
// against the messages service running beside HQ.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/test";
import {
  box,
  browserFor,
  closeBrowsers,
  liveChat,
  liveMember,
  log,
  openChat,
  said,
  send,
  write,
} from "./messages-live-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.beforeEach(() => test.setTimeout(120_000));
test.afterEach(closeBrowsers);

const TARGET = "Bring the zebrawood oars";

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const about = (page: Page) =>
  page.getByRole("region", { name: "About this chat", exact: true });
const field = (page: Page) =>
  page.getByRole("searchbox", { name: "Search this chat", exact: true });
const found = (page: Page) =>
  page
    .getByRole("list", { name: "Search results", exact: true })
    .getByRole("button");
const wentTo = (page: Page) => log(page).locator("[data-row][data-went-to]");

async function openSearch(page: Page) {
  await click(button(page, /about this chat/));
  await click(button(about(page), "Search"));
  await expect(field(page)).toBeFocused();
}

/** Writes a link, which shows as more than its words. */
async function sendLink(page: Page, chat: string) {
  await write(page, chat, "Map at https://made-up.test/pier");
  await expect(
    log(page).getByRole("link", { name: /made-up\.test\/pier/ }),
  ).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

test("Confirm a member finds another's message, goes to it and back to the results, and finds their link under Media", async ({
  browser,
}, testInfo) => {
  // Three, so that it's a group.
  const [alice, bob, cat] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const chat = await liveChat(alice, bob, cat);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(a.page, chat.id, chat.groupName);
  await send(a.page, chat.groupName, TARGET);
  await sendLink(a.page, chat.groupName);
  await send(a.page, chat.groupName, "See you at ten");
  await openChat(b.page, chat.id, chat.groupName);

  await openSearch(b.page);
  await field(b.page).fill("ZEBRAWOOD");
  await expect(found(b.page)).toHaveCount(1);
  await expect(found(b.page)).toContainText(alice.name);
  await click(found(b.page));
  await expect(wentTo(b.page)).toContainText(TARGET);
  await shot(b.page, testInfo, "messages-live-search-went-to");
  await click(button(b.page, 'Back to results for "ZEBRAWOOD"'));
  await expect(found(b.page)).toContainText(TARGET);
  await click(button(b.page, "Cancel"));
  await expect(box(b.page, chat.groupName)).toBeVisible();

  await click(button(b.page, /about this chat/));
  await click(about(b.page).getByRole("tab", { name: "Media", exact: true }));
  await click(button(b.page, "Links"));
  const item = b.page
    .getByRole("list", { name: "Links", exact: true })
    .getByRole("listitem");
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("made-up.test");
  await expect(item).toContainText(alice.name.split(" ")[0]!);
  await click(button(item, "Show in chat"));
  await expect(wentTo(b.page)).toContainText("Map at");
  await shot(b.page, testInfo, "messages-live-media-went-to");
});

test("Confirm a chat in the small window on a computer can be searched", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Computers only");
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  await openChat(a.page, chat.id, bob.name);
  await send(a.page, bob.name, TARGET);

  const b = await browserFor(browser, testInfo, bob);
  await b.page.goto("/");
  await click(button(b.page, /^Messages(, \d+ unread)?$/));
  // Privacy settings has a region named Messages too; this one has Close.
  const small = b.page
    .getByRole("region", { name: "Messages", exact: true })
    .filter({ has: b.page.getByRole("button", { name: "Close", exact: true }) })
    .first();
  const name = new RegExp(`^${alice.name}`);
  await click(
    small.getByRole("link", { name }).or(small.getByRole("button", { name })),
  );
  await expect(said(b.page, TARGET)).toBeVisible();

  await openSearch(b.page);
  await field(b.page).fill("zebrawood");
  await expect(found(b.page)).toHaveCount(1);
  await click(found(b.page));
  await expect(wentTo(b.page)).toContainText(TARGET);
  await expect(button(small, 'Back to results for "zebrawood"')).toBeVisible();
  await expect(b.page, "still on the page it was").toHaveURL(/\/$/);
  await shot(b.page, testInfo, "messages-window-search");
});
