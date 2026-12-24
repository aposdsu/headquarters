// Arranging your own chats: the row's menu and swipes, the Mute sheet, the
// Archived filter and Undo, then sending without a notification and the
// question about notifications. Mostly between real members on the messages
// service; what needs the page's clock runs on the stand-in service.
import type { Browser, Page, TestInfo } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { switchOn } from "../support/switches";
import {
  box,
  browserFor,
  closeBrowsers,
  expectCount,
  liveChat,
  liveMember,
  openChat,
  row,
  said,
  send,
  startsWith,
  write,
} from "./messages-live-helpers";
import { stubPush } from "./push-notifications-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.beforeEach(() => test.setTimeout(120_000));
test.afterEach(closeBrowsers);

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog");
const toast = (page: Page, text: string | RegExp) =>
  page.getByText(text, { exact: typeof text === "string" }).first();

/** Opens a chat's menu by keyboard, which works with or without a pointer. */
async function menu(page: Page, chat: string) {
  if (!isPhone(page)) await row(page, chat).hover();
  await button(page, `Options for ${chat}`).focus();
  await page.keyboard.press("Enter");
}
const item = (page: Page, name: RegExp) => {
  const open = page.getByRole("menu").or(dialog(page));
  return open
    .getByRole("menuitem", { name })
    .or(open.getByRole("button", { name }));
};
async function choose(page: Page, chat: string, name: RegExp) {
  await menu(page, chat);
  await click(item(page, name));
}

/** Maya's side and another member's, with this many groups between them. */
async function between(browser: Browser, testInfo: TestInfo, groups = 1) {
  const [me, bob] = [await liveMember(), await liveMember()];
  const chats: { id: string; name: string }[] = [];
  for (let i = 0; i < groups; i += 1) {
    // The same people can only have one group, so each gets its own third.
    const chat = await liveChat(me, bob, await liveMember());
    chats.push({ id: chat.id, name: chat.groupName });
  }
  const mine = await browserFor(browser, testInfo, me);
  const theirs = await browserFor(browser, testInfo, bob);
  await mine.page.goto("/messages");
  const writes = async (at: number, text: string) => {
    await openChat(theirs.page, chats[at]!.id, chats[at]!.name);
    await send(theirs.page, chats[at]!.name, text);
  };
  return { me, bob, chats, mine: mine.page, theirs: theirs.page, writes };
}

test("Confirm a chat can be pinned to the top on every device, and a sixth is refused", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const { me, chats, mine } = await between(browser, testInfo, 6);
  const other = await browserFor(browser, testInfo, me);
  await other.page.goto("/messages");
  const first = (page: Page) =>
    page
      .getByRole("region", { name: "Messages", exact: true })
      .getByRole("link")
      .first();

  await choose(mine, chats[0]!.name, /^Pin to the top/);
  await expect(toast(mine, "Pinned to the top of your list.")).toBeVisible();
  for (const page of [mine, other.page]) {
    await expect(first(page)).toHaveAccessibleName(startsWith(chats[0]!.name));
    await expect(first(page)).toHaveAccessibleName(/Pinned/);
  }
  for (const chat of chats.slice(1, 5)) {
    await choose(mine, chat.name, /^Pin to the top/);
    await expect(row(mine, chat.name)).toHaveAccessibleName(/Pinned/);
  }
  await choose(mine, chats[5]!.name, /^Pin to the top/);
  await expect(
    toast(mine, "You can pin up to 5. Unpin one first."),
  ).toBeVisible();
  await expect(row(mine, chats[5]!.name)).not.toHaveAccessibleName(/Pinned/);
  await choose(mine, chats[0]!.name, /^Unpin from the top/);
  await expect(toast(mine, "Unpinned.")).toBeVisible();
  await shot(mine, testInfo, "messages-pinned");
});

test("Confirm a muted chat doesn't count on the Messages tab, and unmuting can be undone", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const { chats, mine, writes } = await between(browser, testInfo);
  const { name } = chats[0]!;
  await choose(mine, name, /^Mute\b/);
  const sheet = dialog(mine);
  await expect(sheet.getByText(`Mute ${name}?`)).toBeVisible();
  await expect(
    sheet.getByRole("switch", { name: "Still tell me when I'm mentioned" }),
  ).toBeChecked();
  await checkAccessibility(mine);
  await shot(mine, testInfo, "messages-mute-sheet");
  await click(sheet.getByRole("button", { name: /^Until I unmute it/ }));
  await expect(toast(mine, "Muted.")).toBeVisible();
  await expect(row(mine, name)).toHaveAccessibleName(/Muted/);

  await writes(0, "Anyone there?");
  await expect(row(mine, name)).toHaveAccessibleName(/1 unread/);
  await expectCount(mine, 0);

  await choose(mine, name, /^Unmute/);
  await expect(toast(mine, "Unmuted.")).toBeVisible();
  await expectCount(mine, 1);
  await click(button(mine, "Undo"));
  await expect(row(mine, name)).toHaveAccessibleName(/Muted/);
  await expectCount(mine, 0);
});

test("Confirm a mute until tomorrow ends at 8 AM over a clock change, and a mute that's over goes by itself", async ({
  page,
}, testInfo) => {
  // The evening before the clocks move forward.
  await page.clock.install({ time: new Date("2027-03-14T04:00:00Z") });
  await page.goto("/test/components/messages");
  const chat = "Jordan Lee";

  await choose(page, chat, /^Mute\b/);
  await expect(dialog(page)).toContainText("Sun, Mar 14 at 8:00 AM");
  await click(dialog(page).getByRole("button", { name: /^Until tomorrow/ }));
  await expect(toast(page, "Muted until tomorrow at 8:00 AM.")).toBeVisible();
  await choose(page, chat, /^Unmute/);
  await expect(row(page, chat)).not.toHaveAccessibleName(/Muted/);

  await choose(page, chat, /^Mute\b/);
  await click(dialog(page).getByRole("button", { name: /^For 1 hour/ }));
  await expect(
    toast(page, /^Muted until \d{1,2}:\d{2} [AP]M\.$/),
  ).toBeVisible();
  await expect(row(page, chat)).toHaveAccessibleName(/Muted/);
  await page.clock.fastForward("01:01:00");
  await expect(row(page, chat)).not.toHaveAccessibleName(/Muted/);
  await shot(page, testInfo, "messages-mute-over");
});

test("Confirm an archived chat is under Archived until someone writes, or stays there while muted", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const { chats, mine, writes } = await between(browser, testInfo, 9);
  const { name } = chats[0]!;
  const archived = button(mine, /^Archived/);
  await expect(archived).toHaveCount(0);

  await choose(mine, name, /^Archive\b/);
  await expect(toast(mine, "Archived until someone writes.")).toBeVisible();
  await expect(row(mine, name)).toHaveCount(0);
  await click(button(mine, "Undo"));
  await expect(row(mine, name)).toBeVisible();

  await choose(mine, name, /^Archive\b/);
  await click(archived);
  await choose(mine, name, /^Unarchive/);
  await expect(toast(mine, "Back in your list.")).toBeVisible();
  await click(button(mine, "All"));

  await choose(mine, name, /^Archive\b/);
  await writes(0, "Come back");
  await expect(row(mine, name)).toHaveAccessibleName(/1 unread/);

  await choose(mine, name, /^Mute\b/);
  await click(dialog(mine).getByRole("button", { name: /^Until I unmute it/ }));
  await choose(mine, name, /^Archive\b/);
  await expect(
    toast(mine, "Archived. It stays there while it's muted."),
  ).toBeVisible();
  await writes(0, "Still muted");
  // Chats with something unread, not messages.
  await expect(archived).toContainText("1");
  await expect(row(mine, name)).toHaveCount(0);
  await shot(mine, testInfo, "messages-archived");
});

test("Confirm a chat can be marked unread and read, and Mark all read can be undone", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  // The filters show only with more than 8 chats.
  const { chats, mine, writes } = await between(browser, testInfo, 9);
  const [quiet, loud] = [chats[0]!.name, chats[1]!.name];
  await choose(mine, quiet, /^Mark as unread/);
  await expect(row(mine, quiet)).toHaveAccessibleName(/Marked as unread/);
  await expectCount(mine, 1);
  await choose(mine, quiet, /^Mark as read/);
  await expectCount(mine, 0);

  await choose(mine, quiet, /^Mark as unread/);
  await writes(1, "News");
  await expectCount(mine, 2);
  // It's offered only while the list shows what's unread.
  await expect(button(mine, "Mark all read")).toHaveCount(0);
  await click(button(mine, "Unread"));
  await click(button(mine, "Mark all read"));
  await expect(toast(mine, "All marked as read.")).toBeVisible();
  await expectCount(mine, 0);
  await click(button(mine, "Undo"));
  await expectCount(mine, 2);
  await expect(row(mine, loud)).toHaveAccessibleName(/unread/);
  await shot(mine, testInfo, "messages-mark-undone");
});

test("Confirm a deleted chat is gone on every device and comes back with only what's new, for you alone", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const { me, chats, mine, theirs, writes } = await between(browser, testInfo);
  const { id, name } = chats[0]!;
  await writes(0, "Before deleting");
  const other = await browserFor(browser, testInfo, me);
  await other.page.goto("/messages");

  await choose(mine, name, /^Delete chat/);
  await expect(dialog(mine)).toContainText("Delete this chat for you?");
  await click(dialog(mine).getByRole("button", { name: "Delete chat" }));
  await expect(toast(mine, "Chat deleted for you.")).toBeVisible();
  for (const page of [mine, other.page]) {
    await expect(row(page, name)).toHaveCount(0);
  }
  await expect(said(theirs, "Before deleting")).toBeVisible();

  await send(theirs, name, "After deleting");
  await openChat(mine, id, name);
  await expect(said(mine, "After deleting")).toBeVisible();
  await expect(said(mine, "Before deleting")).toHaveCount(0);
  await shot(mine, testInfo, "messages-deleted-back");
});

/** Drags a row sideways by this share of its width, as a finger does. */
async function swipe(page: Page, chat: string, share: number) {
  await row(page, chat).evaluate((el, by) => {
    const at = el.getBoundingClientRect();
    const x = at.left + at.width / 2;
    const touch = (type: string, dx: number) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: 1,
          pointerType: "touch",
          isPrimary: true,
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x + dx,
          clientY: at.top + at.height / 2,
        }),
      );
    touch("pointerdown", 0);
    for (let step = 1; step <= 8; step++) {
      touch("pointermove", (at.width * by * step) / 8);
    }
    touch("pointerup", at.width * by);
  }, share);
}

test("Confirm a swiped row shows its actions, and past halfway Unread or Archive happens at once", async ({
  browser,
  page,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  test.skip(!isPhone(page), "Swipes are for phones.");
  const { chats, mine } = await between(browser, testInfo);
  const { name } = chats[0]!;
  // The actions behind a row are for fingers, so they're found by their words.
  const action = (word: string) =>
    mine.locator("button", { hasText: new RegExp(`^${word}$`) });

  await swipe(mine, name, 0.4);
  await expect(action("Unread")).toBeVisible();
  await expect(action("Pin")).toBeVisible();
  await shot(mine, testInfo, "messages-swiped-right");
  await mine.reload();
  await swipe(mine, name, -0.4);
  await expect(action("Mute")).toBeVisible();
  await expect(action("Archive")).toBeVisible();
  await mine.reload();

  await swipe(mine, name, 0.7);
  await expect(row(mine, name)).toHaveAccessibleName(/Marked as unread/);
  await swipe(mine, name, -0.7);
  await expect(toast(mine, "Archived until someone writes.")).toBeVisible();
  await expect(row(mine, name)).toHaveCount(0);
});

test("Confirm /silent sends at once without a notification, and pressing and holding Send asks first", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const { chats, mine, theirs } = await between(browser, testInfo);
  const { id, name } = chats[0]!;
  await openChat(mine, id, name);
  const question = dialog(mine);
  const marked = mine.getByText("Sent without a notification", { exact: true });

  await write(mine, name, "/silent");
  await expect(
    mine.getByText("Write your message after /silent."),
  ).toBeVisible();

  await write(mine, name, "/silent Late night note");
  await expect(said(mine, "Late night note")).toBeVisible();
  await expect(marked).toBeVisible();
  await expect(question).toHaveCount(0);

  await box(mine, name).fill("Another quiet one");
  await button(mine, "Send").hover();
  await mine.mouse.down();
  await expect(question).toContainText("Send without a notification?");
  await mine.mouse.up();
  await shot(mine, testInfo, "messages-silent-question");
  await click(question.getByRole("button", { name: "Send quietly" }));
  await expect(said(mine, "Another quiet one")).toBeVisible();
  await expect(marked.last()).toBeVisible();

  await theirs.goto("/messages");
  await expect(row(theirs, name)).toHaveAccessibleName(/2 unread/);
});

test("Confirm the first message ever asks once whether to turn notifications on", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const [me, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(me, bob);
  const mine = await browserFor(browser, testInfo, me);
  await stubPush(mine.page);
  await openChat(mine.page, chat.id, bob.name);
  const question = mine.page.getByText("Get a notification when Pat answers?");
  await expect(question).toHaveCount(0);

  await send(mine.page, bob.name, "Hi there");
  await expect(question).toBeVisible();
  await expect(button(mine.page, "Turn on")).toBeVisible();
  await shot(mine.page, testInfo, "messages-push-question");
  await click(button(mine.page, "Not now"));
  await expect(
    toast(mine.page, "You can turn them on in Message settings."),
  ).toBeVisible();
  await expect(question).toHaveCount(0);

  await send(mine.page, bob.name, "And again");
  await mine.page.reload();
  await send(mine.page, bob.name, "Once more");
  await expect(question).toHaveCount(0);
});
