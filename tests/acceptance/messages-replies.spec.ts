// Replying to a message and pinning one, on the test-only page that draws the
// whole Messages page on a stand-in service (Alex Kim is "me"). A
// "messages-test" event on the window makes other people do things.
import type { Locator, Page } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
const STOP_1 = "Stop 1: coffee, then back on the road before it gets busy";
const LUNCH = "Where should we eat after?";
const GLOVES = "Can someone bring the gloves?";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const startsWith = (text: string) => new RegExp(`^${escaped(text)}`);

const log = (page: Page) => page.getByRole("log");
/** A message's words in the open chat. */
const said = (page: Page, words: string) =>
  log(page).getByText(words, { exact: true });
const box = (page: Page, chat: string) =>
  page.getByRole("textbox", { name: `Message ${chat}`, exact: true });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const item = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });
/** The quote above a message's words, which goes to the original. */
const quote = (page: Page, of: string) =>
  button(log(page), `In reply to ${of}`);
/** A quote found by how it starts, whatever its words are. */
const quoteStarting = (page: Page, of: string) =>
  button(log(page), startsWith(`In reply to ${of}`));
/** The pinned message's bar, under the header. */
const bar = (page: Page) => button(page, /^Pinned\b/);
const replying = (page: Page, to: string) =>
  page.getByText(`Replying to ${to}`, { exact: true });
const cancelReply = (page: Page) => button(page, "Cancel reply");
/** What's above the box while replying. */
const replyStrip = (page: Page) =>
  page
    .locator("div")
    .filter({ has: cancelReply(page) })
    .filter({ hasText: "Replying to" })
    .last();
const toast = (page: Page, words: string) =>
  page.getByRole("listitem").filter({ hasText: words });
const about = (page: Page) =>
  page.getByRole("region", { name: "About this chat", exact: true });
/** The row of the message that was just gone to. */
const wentTo = (page: Page) => log(page).locator("[data-row][data-went-to]");

async function open(page: Page, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();
  await page.goto(search ? `${PAGE}?${search}` : PAGE);
}

/** Makes something happen in the stand-in service. */
const happen = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("messages-test", { detail: d }));
  }, detail);

/** Sends what's in the box and waits for the service to take it. */
async function send(page: Page, chat: string, text: string) {
  await box(page, chat).fill(text);
  await click(button(page, "Send"));
  await expect(said(page, text)).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

async function receive(
  page: Page,
  chat: string,
  from: string,
  text: string,
  replyTo?: string,
) {
  await happen(page, {
    kind: "receive",
    chat,
    from,
    text,
    ...(replyTo && { replyTo }),
  });
  await expect(said(page, text)).toBeVisible();
}

const outline = (target: Locator) =>
  target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });

/**
 * A raw touch doesn't wait for what's on top, and an Undo toast stays for 8
 * seconds over the last message on a phone, so the touch would land on it.
 */
const toastsGone = (page: Page) =>
  expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
    timeout: 15_000,
  });

/** A real finger held on a message until its options are there. */
async function hold(page: Page, target: Locator) {
  await toastsGone(page);
  await outline(target);
  await target.scrollIntoViewIfNeeded();
  const at = (await target.boundingBox())!;
  const point = { x: at.x + 12, y: at.y + at.height / 2 };
  const touches = await page.context().newCDPSession(page);
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [point],
  });
  await expect(item(page, "Copy")).toBeVisible();
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touches.detach();
}

/** A real finger drawn to the right across a message. */
async function swipeRight(page: Page, target: Locator) {
  await toastsGone(page);
  await outline(target);
  await target.scrollIntoViewIfNeeded();
  const at = (await target.boundingBox())!;
  // From the middle: a swipe that starts near the screen's left edge goes back
  // to the list instead.
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  const touches = await page.context().newCDPSession(page);
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  for (let step = 1; step <= 12; step++) {
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + step * 12, y }],
    });
  }
  await touches.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await touches.detach();
}

/**
 * A message's options: press and hold on a phone, a right-click on a computer.
 * The first place the words are is the message itself, above any quote of it.
 */
async function options(page: Page, words: string) {
  const target = said(page, words).first();
  if (isPhone(page)) await hold(page, target);
  else {
    // A toast such as "Pinned for everyone" can sit over the newest message,
    // and the right-click would land on the toast instead. A toast under the
    // pointer never times out, so the pointer leaves it first.
    await page.mouse.move(0, 0);
    await toastsGone(page);
    await outline(target);
    await target.click({ button: "right" });
  }
  await expect(item(page, "Copy")).toBeVisible();
}

async function closeOptions(page: Page) {
  await page.keyboard.press("Escape");
  await expect(item(page, "Copy")).toHaveCount(0);
}

async function choose(page: Page, words: string, what: string) {
  await options(page, words);
  await click(item(page, what));
  await expect(item(page, "Copy")).toHaveCount(0);
}

async function deleteMessage(page: Page, words: string) {
  await choose(page, words, "Delete");
  await click(button(page.getByRole("dialog"), "Delete message"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function undo(page: Page, words: string) {
  await click(button(toast(page, words), "Undo"));
  await expect(toast(page, words)).toHaveCount(0);
}

/** The message gone to is outlined and near the middle of the chat. */
async function expectAt(page: Page, words: string) {
  const row = wentTo(page);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(words);
  await expect
    .poll(async () => {
      const view = (await log(page).boundingBox())!;
      const top = Math.max(view.y, 0);
      const bottom = Math.min(
        view.y + view.height,
        page.viewportSize()!.height,
      );
      const at = (await row.boundingBox())!;
      const middle = (at.y + at.height / 2 - top) / (bottom - top);
      return middle > 0.2 && middle < 0.8;
    })
    .toBe(true);
  await expect
    .poll(() =>
      row.evaluate((el) =>
        [el, ...el.querySelectorAll("*")].some((node) => {
          const style = getComputedStyle(node);
          return style.outlineStyle !== "none" && style.outlineWidth === "2px";
        }),
      ),
    )
    .toBe(true);
}

test("Confirm Reply says who you're answering, can be cancelled, and the sent message shows the quote", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");

  await choose(page, "Bring sunscreen", "Reply");
  await expect(replying(page, "Jordan Lee")).toBeVisible();
  await expect(replyStrip(page)).toContainText("Bring sunscreen");
  await shot(page, testInfo, "messages-replying");
  await click(cancelReply(page));
  await expect(replying(page, "Jordan Lee")).toHaveCount(0);
  await send(page, "Jordan Lee", "No quote on this");
  await expect(quoteStarting(page, "Jordan:")).toHaveCount(0);

  await choose(page, "Bring sunscreen", "Reply");
  await send(page, "Jordan Lee", "Packed already");
  await expect(replying(page, "Jordan Lee")).toHaveCount(0);
  await expect(quote(page, "Jordan: Bring sunscreen")).toBeVisible();

  await choose(page, "No quote on this", "Reply");
  await expect(replying(page, "yourself")).toBeVisible();
  await send(page, "Jordan Lee", "Or is there");
  await expect(quote(page, "You: No quote on this")).toBeVisible();
  await shot(page, testInfo, "messages-quotes");
});

test("Confirm swiping a message right on a phone replies to it", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "For a finger, on a phone");
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");

  await swipeRight(page, said(page, "Bring sunscreen"));

  await expect(replying(page, "Jordan Lee")).toBeVisible();
  await shot(page, testInfo, "messages-swipe-reply");
  await send(page, "Jordan Lee", "Packed already");
  await expect(quote(page, "Jordan: Bring sunscreen")).toBeVisible();
});

test("Confirm where you can't write there's no Reply and no Pin", async ({
  page,
}) => {
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");
  await happen(page, { kind: "sending-off" });
  await expect(
    page.getByText(/Sending messages is turned off for you\./),
  ).toBeVisible();

  await options(page, "Bring sunscreen");
  await expect(item(page, "Reply")).toHaveCount(0);
  await expect(item(page, "Pin for everyone")).toHaveCount(0);
});

test("Confirm where only admins pin you can reply but Pin isn't offered", async ({
  page,
}) => {
  await open(page, { chat: "chapter" });
  await options(page, "Save me a seat!");
  await expect(item(page, "Reply")).toBeVisible();
  await expect(item(page, "Pin for everyone")).toHaveCount(0);
  await closeOptions(page);
});

test("Confirm tapping a quote goes to the original and outlines it, and the newest button goes back", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await receive(page, "long", "nw", "Remember this?", STOP_1);
  // The original is far up the chat, and not loaded yet.
  const theQuote = quoteStarting(page, "Jordan: Stop 1: coffee");
  await expect(theQuote).toBeVisible();

  await click(theQuote);

  await expectAt(page, STOP_1);
  await shot(page, testInfo, "messages-went-to-original");
  await wentTo(page).evaluate((el) => el.setAttribute("data-seen", ""));

  await click(button(page, "Go to the newest message"));
  await expect(said(page, "Remember this?")).toBeInViewport();
  await expect(wentTo(page)).toHaveCount(0);
  expect(
    await page.locator("[data-seen]").evaluateAll((rows) =>
      rows
        .flatMap((row) => [row, ...row.querySelectorAll("*")])
        .some((node) => {
          const style = getComputedStyle(node);
          return style.outlineStyle !== "none" && style.outlineWidth === "2px";
        }),
    ),
    "the outline is gone",
  ).toBe(false);
});

test("Confirm a quote of a deleted message says so, without its words", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");
  await choose(page, "Bring sunscreen", "Reply");
  await send(page, "Jordan Lee", "Packed already");

  await happen(page, {
    kind: "delete",
    chat: "jl",
    from: "jl",
    message: "Bring sunscreen",
  });

  // Once where the message was, and once in the quote.
  await expect(said(page, "Message deleted")).toHaveCount(2);
  await expect(log(page).getByText("Bring sunscreen")).toHaveCount(0);
  await expect(
    button(log(page), /Bring sunscreen|Message deleted/),
  ).toHaveCount(0);
  await shot(page, testInfo, "messages-quote-deleted");
});

test("Confirm a quote of someone you blocked says only that", async ({
  page,
}, testInfo) => {
  const words = "The deposit is paid.";
  await open(page, { chat: "formal" });
  await receive(page, "formal", "hp", "Great news", words);
  await expect(quote(page, `Maya: ${words}`)).toBeVisible();

  await click(button(page, /about this chat/));
  await click(about(page).getByRole("button", { name: /\bMaya Chen\b/ }));
  await click(button(page.getByRole("dialog").last(), /^Block\b/));
  await click(button(page.getByRole("dialog").last(), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await click(button(about(page), /^(Back|Close)$/));

  await expect(said(page, "Message from someone you blocked")).toBeVisible();
  await expect(quoteStarting(page, "Maya:")).toHaveCount(0);
  await expect(log(page).getByText(words)).toHaveCount(0);
  await shot(page, testInfo, "messages-quote-blocked");
});

test("Confirm a quote of something said while you were out of the group says it's an earlier message", async ({
  page,
}, testInfo) => {
  const words = "Bring the blue banner";
  await open(page, { chat: "formal" });
  await expect(box(page, "Spring formal")).toBeVisible();
  await happen(page, { kind: "removed", chat: "formal" });
  await expect(box(page, "Spring formal")).toHaveCount(0);
  await happen(page, {
    kind: "receive",
    chat: "formal",
    from: "hp",
    text: words,
  });
  await happen(page, { kind: "added", chat: "formal" });
  await expect(box(page, "Spring formal")).toBeVisible();

  await receive(page, "formal", "mc", "Will do", words);

  await expect(said(page, "An earlier message")).toBeVisible();
  await expect(log(page).getByText(words)).toHaveCount(0);
  await expect(quoteStarting(page, "Hannah:")).toHaveCount(0);
  await shot(page, testInfo, "messages-quote-earlier");
});

test("Confirm pinning puts the message in the bar with who wrote it, replaces the last one and unpins, each with Undo", async ({
  page,
}, testInfo) => {
  // Each press waits out an Undo toast before it.
  test.slow();
  const pinned = "Pinned for everyone in the chat.";
  const replaced = "Pinned for everyone, in place of the last one.";
  const unpinned = "Unpinned for everyone.";
  await open(page, { chat: "beach" });
  await expect(said(page, LUNCH)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);

  await choose(page, LUNCH, "Pin for everyone");
  await expect(toast(page, pinned)).toBeVisible();
  await expect(bar(page)).toContainText("Grace");
  await expect(bar(page)).toContainText(LUNCH);
  await shot(page, testInfo, "messages-pinned");
  await undo(page, pinned);
  await expect(bar(page)).toHaveCount(0);

  await choose(page, LUNCH, "Pin for everyone");
  await expect(bar(page)).toContainText(LUNCH);
  await options(page, GLOVES);
  await expect(item(page, "Pin for everyone")).toHaveCount(0);
  await click(item(page, "Replace the pinned message"));
  await expect(toast(page, replaced)).toBeVisible();
  await expect(bar(page)).toContainText("Priya");
  await expect(bar(page)).toContainText(GLOVES);
  await expect(bar(page)).toHaveCount(1);
  await shot(page, testInfo, "messages-pin-replaced");
  await undo(page, replaced);
  await expect(bar(page)).toContainText(LUNCH);

  await choose(page, LUNCH, "Unpin for everyone");
  await expect(toast(page, unpinned)).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await undo(page, unpinned);
  await expect(bar(page)).toContainText(LUNCH);
});

test("Confirm a group says who pinned a message", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "beach" });
  await expect(said(page, LUNCH)).toBeVisible();

  await happen(page, {
    kind: "pin",
    chat: "beach",
    from: "nw",
    message: GLOVES,
  });
  await expect(said(page, "Noah Williams pinned a message")).toBeVisible();
  await expect(bar(page)).toContainText(GLOVES);

  await choose(page, LUNCH, "Replace the pinned message");
  await expect(said(page, "You pinned a message")).toBeVisible();
  await shot(page, testInfo, "messages-pin-lines");

  await happen(page, { kind: "pin", chat: "beach", from: "nw" });
  await expect(bar(page)).toHaveCount(0);
});

test("Confirm tapping the pinned message goes to it, however old", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await expect(box(page, "Road trip planning")).toBeVisible();
  await happen(page, {
    kind: "pin",
    chat: "long",
    from: "jl",
    message: STOP_1,
  });
  await expect(bar(page)).toContainText("Jordan");
  await expect(said(page, STOP_1)).toHaveCount(0);

  await click(bar(page));

  await expectAt(page, STOP_1);
  await shot(page, testInfo, "messages-went-to-pinned");
  await click(button(page, "Go to the newest message"));
  await expect(said(page, "Stop 128: sounds good")).toBeInViewport();
  await expect(wentTo(page)).toHaveCount(0);
});

test("Confirm deleting the pinned message takes it out of the bar", async ({
  page,
}) => {
  // Each press waits out an Undo toast before it.
  test.slow();
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet by the pier");
  await choose(page, "Meet by the pier", "Pin for everyone");
  await expect(bar(page)).toContainText("Meet by the pier");
  await deleteMessage(page, "Meet by the pier");
  await expect(bar(page)).toHaveCount(0);

  await receive(page, "jl", "jl", "Bring sunscreen");
  await choose(page, "Bring sunscreen", "Pin for everyone");
  await expect(bar(page)).toContainText("Bring sunscreen");
  await happen(page, {
    kind: "delete",
    chat: "jl",
    from: "jl",
    message: "Bring sunscreen",
  });
  await expect(bar(page)).toHaveCount(0);
});

test("Confirm a quote, the pinned bar and the reply above the box have no accessibility problems in light and dark", async ({
  page,
}, testInfo) => {
  // Each press waits out an Undo toast before it.
  test.slow();
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");
  await choose(page, "Bring sunscreen", "Reply");
  await send(page, "Jordan Lee", "Packed already");
  await receive(page, "jl", "jl", "Good", "Packed already");
  await choose(page, "Bring sunscreen", "Pin for everyone");
  await expect(bar(page)).toBeVisible();
  await choose(page, "Good", "Reply");
  await expect(replying(page, "Jordan Lee")).toBeVisible();

  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `messages-replies-${colorScheme}`);
  }
});
