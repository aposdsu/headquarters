// Message yourself against the real messages service: what goes on when only
// one person is in the chat. Its test-only counterparts are in
// messages-yourself.spec.ts and messages-yourself.test.ts.
//
// The interface these assume: choosing "(You)" in New message starts the chat
// through HQ as any other chat, so the service knows it.
import { expect, test } from "../support/test";
import { switchOn } from "../support/switches";
import {
  browserFor,
  expectCount,
  liveMember,
  log,
  send,
} from "./messages-live-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.skip(!switchOn("messages"), "Messages is off.");
test.beforeEach(() => test.setTimeout(120_000));

test("Confirm a message to myself leaves no unread count, no typing and no Seen, and it is still there after a reload", async ({
  browser,
}, testInfo) => {
  const me = await liveMember();
  const a = await browserFor(browser, testInfo, me);
  await a.page.goto("/messages");
  await click(a.page.getByRole("button", { name: "New message" }));
  await click(
    a.page
      .getByRole("dialog")
      .last()
      .getByRole("button", { name: new RegExp(`^${me.name} \\(You\\)`) }),
  );
  const box = a.page.getByRole("textbox", {
    name: `Message ${me.name} (You)`,
    exact: true,
  });
  await expect(box).toBeVisible();

  await send(a.page, `${me.name} (You)`, "First note");
  await send(a.page, `${me.name} (You)`, "Second note");
  await expect(a.page.getByText(/^Seen\b/)).toHaveCount(0);
  await expect(a.page.getByText(/is typing/)).toHaveCount(0);
  await expectCount(a.page, 0);
  await shot(a.page, testInfo, "messages-yourself-live");

  await a.page.reload();
  await expect(log(a.page)).toContainText("First note");
  await expect(log(a.page)).toContainText("Second note");
  await expectCount(a.page, 0);
});
