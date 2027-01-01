// Message yourself, on the test-only Messages page: the whole page on a
// stand-in service with made-up people and no sign-in (Alex Kim is "me").
//
// The interface these assume: in New message, Alex's own row is the first
// person listed, reads "Alex Kim (You)", and search finds it. Choosing it opens
// a chat titled "Alex Kim (You)" with "Message yourself" under the title, and
// its message box is named "Message Alex Kim (You)". The stand-in makes that
// chat itself when it's chosen, as HQ's start-chat does.
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
const YOU = "Alex Kim (You)";

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog").last();
const log = (page: Page) => page.getByRole("log");
const box = (page: Page) =>
  page.getByRole("textbox", { name: `Message ${YOU}`, exact: true });
const search = (page: Page) =>
  dialog(page)
    .getByRole("searchbox", { name: "Search members" })
    .or(dialog(page).getByRole("textbox", { name: "Search members" }))
    .or(dialog(page).getByRole("combobox", { name: "Search members" }));

async function openNewMessage(page: Page) {
  await page.goto(PAGE);
  await click(button(page, "New message"));
  await expect(dialog(page)).toBeVisible();
}

async function openOwnChat(page: Page) {
  await openNewMessage(page);
  await click(button(dialog(page), /^Alex Kim \(You\)/));
  await expect(box(page)).toBeVisible();
}

const myRow = (page: Page) =>
  page
    .getByRole("region", { name: "Messages", exact: true })
    .getByRole("link", { name: /Alex Kim \(You\)/ });

/** On a phone Back shows the list; beside the chat the list is already there. */
async function backToList(page: Page) {
  const back = button(page, /^Back/);
  if (await back.isVisible()) await click(back);
  await expect(button(page, "New message")).toBeVisible();
}

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await click(button(page, "Send"));
  await expect(log(page)).toContainText(text);
}

test("Confirm New message lists my own name first, marked (You), and search finds it", async ({
  page,
}, testInfo) => {
  await openNewMessage(page);
  const first = dialog(page)
    .getByRole("list", { name: "Members" })
    .getByRole("button")
    .first();
  await expect(first).toContainText(YOU);
  await shot(page, testInfo, "messages-yourself-listed");

  await search(page).fill("Alex");
  await expect(button(dialog(page), /^Alex Kim \(You\)/)).toBeVisible();
  await search(page).fill("(You)");
  await expect(button(dialog(page), /^Alex Kim \(You\)/)).toBeVisible();
});

test("Confirm choosing myself opens my chat, titled with my name and (You), with Message yourself under it", async ({
  page,
}, testInfo) => {
  await openOwnChat(page);
  await expect(
    page.getByRole("heading", { level: 2, name: /^Alex Kim \(You\)/ }).first(),
  ).toBeVisible();
  await expect(
    page
      .getByRole("heading", { level: 2 })
      .getByText("Message yourself", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "messages-yourself-opened");

  // It is in the list, and choosing myself again opens the same one.
  await backToList(page);
  await expect(myRow(page)).toHaveCount(1);
  await click(button(page, "New message"));
  await click(button(dialog(page), /^Alex Kim \(You\)/));
  await expect(box(page)).toBeVisible();
  await backToList(page);
  await expect(myRow(page)).toHaveCount(1);
});

test("Confirm text and links I send to myself stay in my chat, in the order I sent them", async ({
  page,
}, testInfo) => {
  await openOwnChat(page);
  await send(page, "Buy poster board");
  await send(page, "https://example.com/recipes");
  await send(page, "Call the printer");
  const text = await log(page).innerText();
  const at = [
    "Buy poster board",
    "example.com/recipes",
    "Call the printer",
  ].map((s) => text.indexOf(s));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  await shot(page, testInfo, "messages-yourself-sent");

  // Still there when I leave the chat and come back to it.
  await backToList(page);
  await click(myRow(page));
  await expect(log(page)).toContainText("Buy poster board");
  await expect(log(page)).toContainText("Call the printer");
});

test("Confirm a photo or file I send to myself stays in my chat", async ({
  page,
}, testInfo) => {
  await openOwnChat(page);
  await click(button(page, "Add photos, a file, an event or a poll"));
  const chooser = page.waitForEvent("filechooser");
  await click(
    page
      .getByRole("dialog", { name: "Add to your message" })
      .getByRole("button", { name: "File", exact: true }),
  );
  await (
    await chooser
  ).setFiles({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 remember this"),
  });
  await click(button(page, "Send"));
  await expect(log(page)).toContainText("notes.pdf");
  await shot(page, testInfo, "messages-yourself-file");
});

test("Confirm my chat with myself shows no typing or read status and has nothing to block or report", async ({
  page,
}, testInfo) => {
  await openOwnChat(page);
  await send(page, "Just for me");
  await expect(page.getByText(/^Seen\b/)).toHaveCount(0);
  await expect(page.getByText(/is typing|are typing/)).toHaveCount(0);
  await expect(page.getByText(/Online|Last active/)).toHaveCount(0);

  await click(button(page, /about this chat/));
  const about = page.getByRole("region", {
    name: "About this chat",
    exact: true,
  });
  await expect(about).toBeVisible();
  await expect(button(about, /^Block\b/)).toHaveCount(0);
  await expect(button(about, /^Report\b/)).toHaveCount(0);
  await expect(button(about, /^(Add people|Leave)/)).toHaveCount(0);
  await shot(page, testInfo, "messages-yourself-about");
});
