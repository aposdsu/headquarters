// Reacting to, editing and deleting messages between two signed-in members,
// each with a browser of their own, against the messages service running beside
// HQ.
import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import {
  box,
  browserFor,
  closeBrowsers,
  liveChat,
  liveMember,
  openChat,
  row,
  said,
  send,
} from "./messages-live-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.beforeEach(() => test.setTimeout(120_000));
test.afterEach(closeBrowsers);

/**
 * Opens a message's options and waits for them: a finger held on it on a phone,
 * a right-click on a computer.
 */
async function options(page: Page, words: string) {
  const target = said(page, words);
  const copy = page.getByRole("menuitem", { name: "Copy", exact: true });
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  if (!isPhone(page)) {
    await target.click({ button: "right" });
    await expect(copy).toBeVisible();
    return;
  }
  await target.scrollIntoViewIfNeeded();
  const at = (await target.boundingBox())!;
  const touches = await page.context().newCDPSession(page);
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: at.x + 12, y: at.y + at.height / 2 }],
  });
  await expect(copy).toBeVisible();
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touches.detach();
}

test("Confirm a reaction, an edit and a deletion reach the other member at once, and the words are gone after a reload", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(a.page, chat.id, bob.name);
  await openChat(b.page, chat.id, alice.name);

  const first = "Meet at the north pier";
  const second = "Meet by the south jetty";
  await send(a.page, bob.name, first);
  await expect(said(b.page, first)).toBeVisible();

  await options(b.page, first);
  await click(b.page.getByRole("button", { name: "React ❤️", exact: true }));
  await expect(
    a.page.getByRole("log").getByRole("button", { name: "❤️ 1", exact: true }),
  ).toBeVisible();
  await shot(a.page, testInfo, "messages-live-reaction");

  await options(a.page, first);
  await click(a.page.getByRole("menuitem", { name: "Edit", exact: true }));
  await expect(
    a.page.getByText("Editing your message", { exact: true }),
  ).toBeVisible();
  await box(a.page, bob.name).fill(second);
  await click(a.page.getByRole("button", { name: "Save", exact: true }));
  await expect(said(b.page, second)).toBeVisible();
  await expect(said(b.page, first)).toHaveCount(0);
  await expect(
    b.page.getByRole("log").getByText("Edited", { exact: true }),
  ).toBeVisible();
  // The list is beside the chat only on a computer.
  if (!isPhone(b.page))
    await expect(row(b.page, alice.name)).toContainText(second);
  await shot(b.page, testInfo, "messages-live-edited");

  await options(a.page, second);
  await click(a.page.getByRole("menuitem", { name: "Delete", exact: true }));
  const question = a.page.getByRole("dialog");
  await click(
    question.getByRole("button", { name: "Delete message", exact: true }),
  );
  await expect(question).toHaveCount(0);

  /** Neither wording is anywhere on the page, hidden parts included. */
  const wordsGone = async () => {
    for (const words of [first, second])
      await expect(b.page.getByText(words)).toHaveCount(0);
  };
  const inChat = async () => {
    await expect(said(b.page, "Message deleted")).toBeVisible();
    await wordsGone();
  };
  /** A phone shows the list in the chat's place. */
  const inList = async () => {
    if (isPhone(b.page))
      await click(b.page.getByRole("button", { name: /^Back/ }));
    await expect(row(b.page, alice.name)).toContainText("Message deleted");
    await wordsGone();
  };

  await inChat();
  await shot(b.page, testInfo, "messages-live-deleted");
  await inList();
  // Already on the list, though the chat that's sliding away still shows.
  if (isPhone(b.page)) {
    await click(row(b.page, alice.name));
    await expect(box(b.page, alice.name)).toBeVisible();
  }

  await b.page.reload();
  await inChat();
  await inList();
  await shot(b.page, testInfo, "messages-live-deleted-after-reload");
});
