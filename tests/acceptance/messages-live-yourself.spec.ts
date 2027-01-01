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
  await shot(a.page, testInfo, "messages-yourself-live");
  // A phone's open chat covers the tab bar, so the count is read from Home.
  await a.page.goto("/");
  await expectCount(a.page, 0);

  await a.page.goto("/messages");
  await a.page.reload();
  await expect(log(a.page)).toContainText("First note");
  await expect(log(a.page)).toContainText("Second note");
  await a.page.goto("/");
  await expectCount(a.page, 0);
});

test("Confirm a PDF I send to myself stays in my chat after a reload", async ({
  browser,
}, testInfo) => {
  const me = await liveMember();
  const a = await browserFor(browser, testInfo, me);
  // No real browser sends the made-up client address, and the upload refuses it.
  await a.context.setExtraHTTPHeaders({});
  await a.page.goto("/messages");
  await click(a.page.getByRole("button", { name: "New message" }));
  await click(
    a.page
      .getByRole("dialog")
      .last()
      .getByRole("button", { name: new RegExp(`^${me.name} \\(You\\)`) }),
  );
  await expect(
    a.page.getByRole("textbox", {
      name: `Message ${me.name} (You)`,
      exact: true,
    }),
  ).toBeVisible();

  await click(
    a.page.getByRole("button", {
      name: "Add photos, a file, an event or a poll",
      exact: true,
    }),
  );
  const picker = a.page.waitForEvent("filechooser");
  await click(
    a.page
      .getByRole("dialog", { name: "Add to your message" })
      .getByRole("button", { name: "File", exact: true }),
  );
  await (
    await picker
  ).setFiles({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"),
  });
  const sendButton = a.page.getByRole("button", { name: "Send", exact: true });
  // Enabled only once the upload has arrived.
  await expect(sendButton).toBeEnabled({ timeout: 20_000 });
  await click(sendButton);
  await expect(a.page.getByText("Sending…")).toHaveCount(0);
  await expect(log(a.page)).toContainText("notes.pdf");
  await shot(a.page, testInfo, "messages-yourself-live-file");

  await a.page.reload();
  await expect(log(a.page)).toContainText("notes.pdf");
  await expect(log(a.page)).toContainText(/PDF · \d/);
});
