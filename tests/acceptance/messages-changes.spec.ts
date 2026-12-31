// Reacting to, editing, deleting and copying messages, on the test-only page that
// draws the whole Messages page on a stand-in service (Alex Kim is "me"). A
// "messages-test" event on the window makes other people do things.
import type { Locator, Page } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
const BEACH = "Beach cleanup at Mission Bay";
const REACTIONS = ["👍", "❤️", "😂", "🎉", "😮", "😢"];
const OFFLINE =
  /You.re offline, so that didn.t save\. Try again once you.re back\./;
const TOO_LATE =
  /It.s been more than 5 minutes, so that message can.t be changed\. You can send this as a new one\./;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const startsWith = (text: string) => new RegExp(`^${escaped(text)}`);

const list = (page: Page) =>
  page.getByRole("region", { name: "Messages", exact: true });
const rows = (page: Page) => list(page).getByRole("link");
const row = (page: Page, chat: string) =>
  list(page).getByRole("link", { name: startsWith(chat) });
const log = (page: Page) => page.getByRole("log");
/** A message's words in the open chat. */
const said = (page: Page, words: string) =>
  log(page).getByText(words, { exact: true });
const box = (page: Page, chat: string) =>
  page.getByRole("textbox", { name: `Message ${chat}`, exact: true });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const item = (page: Page, name: "Edit" | "Copy" | "Delete") =>
  page.getByRole("menuitem", { name, exact: true });
/** One of the six reactions, among a message's options. */
const choice = (page: Page, emoji: string) => {
  const named = { name: `React ${emoji}`, exact: true };
  return page
    .getByRole("menuitem", named)
    .or(page.getByRole("menuitemradio", named))
    .or(page.getByRole("button", named));
};
/** A reaction under a message: "❤️ 2", or "❤️ 2, including you". */
const pill = (page: Page, emoji: string, count: number, yours = false) =>
  button(log(page), `${emoji} ${count}${yours ? ", including you" : ""}`);
const pills = (page: Page) =>
  button(log(page), new RegExp(`^(${REACTIONS.join("|")}) \\d+`, "u"));
const whoReacted = (page: Page) =>
  page.getByRole("dialog", { name: "Reactions" });
const editing = (page: Page) =>
  page.getByText("Editing your message", { exact: true });
const edited = (page: Page) => log(page).getByText("Edited", { exact: true });

async function open(page: Page, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();
  await page.goto(search ? `${PAGE}?${search}` : PAGE);
}

/** Makes something happen in the stand-in service. */
const happen = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("messages-test", { detail: d }));
  }, detail);

/** Writes a message of your own and waits for the service to take it. */
async function send(page: Page, chat: string, text: string) {
  await box(page, chat).fill(text);
  await click(button(page, "Send"));
  await expect(said(page, text)).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

async function receive(page: Page, chat: string, from: string, text: string) {
  await happen(page, { kind: "receive", chat, from, text });
  await expect(said(page, text)).toBeVisible();
}

const outline = (target: Locator) =>
  target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });

/** A real finger held on a message until its options are there. */
async function hold(page: Page, target: Locator) {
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

/** A message's options: press and hold on a phone, a right-click on a computer. */
async function options(page: Page, words: string) {
  const target = said(page, words);
  if (isPhone(page)) await hold(page, target);
  else {
    await outline(target);
    await target.click({ button: "right" });
  }
  await expect(item(page, "Copy")).toBeVisible();
}

async function closeOptions(page: Page) {
  await page.keyboard.press("Escape");
  await expect(item(page, "Copy")).toHaveCount(0);
}

async function react(page: Page, words: string, emoji: string) {
  await options(page, words);
  await click(choice(page, emoji));
  await expect(item(page, "Copy")).toHaveCount(0);
}

async function edit(page: Page, words: string) {
  await options(page, words);
  await click(item(page, "Edit"));
  await expect(editing(page)).toBeVisible();
}

async function deleteMessage(page: Page, words: string) {
  await options(page, words);
  await click(item(page, "Delete"));
  await click(button(page.getByRole("dialog"), "Delete message"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** The list, which a phone shows in the chat's place. */
async function toList(page: Page) {
  if (isPhone(page)) await click(button(page, /^Back/));
  await expect(list(page)).toBeVisible();
}

test("Confirm a message's options open from the message on a phone and on a computer, with the six reactions and only what you may do", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet at five");
  const offered = async (mine: boolean) => {
    await expect(item(page, "Copy")).toBeVisible();
    for (const emoji of REACTIONS)
      await expect(choice(page, emoji)).toBeVisible();
    await expect(item(page, "Edit")).toHaveCount(mine ? 1 : 0);
    await expect(item(page, "Delete")).toHaveCount(mine ? 1 : 0);
  };
  /** The other way in: "Options" after a tap, or "…" beside the message. */
  const byButton = async (words: string, whose: string) => {
    const target = said(page, words);
    await outline(target);
    if (isPhone(page)) {
      await target.tap();
      await click(button(log(page), "Options"));
    } else {
      await target.hover();
      await click(button(log(page), startsWith(`Options for ${whose}`)).last());
    }
  };

  await options(page, "Meet at five");
  await offered(true);
  await shot(page, testInfo, "messages-options-yours");
  await closeOptions(page);
  await byButton("Meet at five", "your message");
  await offered(true);
  await closeOptions(page);

  await receive(page, "jl", "jl", "Bring sunscreen");
  await options(page, "Bring sunscreen");
  await offered(false);
  await shot(page, testInfo, "messages-options-theirs");
  await closeOptions(page);
  await byButton("Bring sunscreen", "Jordan Lee's message");
  await offered(false);
});

test("Confirm every option can be reached with Tab and the arrow keys, and Escape returns to the message", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "For a keyboard, on a computer");
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet at five");
  const trigger = button(log(page), /^Options for your message/).last();
  const focused = () => trigger.evaluate((el) => el === document.activeElement);
  await box(page, "Jordan Lee").focus();
  for (let i = 0; i < 20 && !(await focused()); i++)
    await page.keyboard.press("Shift+Tab");
  await expect(trigger).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(item(page, "Copy")).toBeVisible();
  const reached = new Set<string>();
  for (const key of ["ArrowDown", "ArrowUp"]) {
    for (let i = 0; i < 12; i++) {
      reached.add(
        await page.evaluate(() => {
          const el = document.activeElement!;
          return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
        }),
      );
      await page.keyboard.press(key);
    }
  }
  for (const name of [
    ...REACTIONS.map((emoji) => `React ${emoji}`),
    "Edit",
    "Copy",
    "Delete",
  ])
    expect([...reached], name).toContain(name);
  await shot(page, testInfo, "messages-options-keyboard");
  await closeOptions(page);
  await expect(trigger).toBeFocused();
});

test("Confirm your reaction shows under the message with its count, another replaces it and the same one takes it back", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");

  await react(page, "Bring sunscreen", "❤️");
  await expect(pill(page, "❤️", 1, true)).toBeVisible();
  const bubble = (await said(page, "Bring sunscreen").boundingBox())!;
  const under = (await pill(page, "❤️", 1, true).boundingBox())!;
  expect(
    Math.abs(under.y - (bubble.y + bubble.height)),
    "the reaction sits at the bubble's lower edge",
  ).toBeLessThanOrEqual(30);
  await shot(page, testInfo, "messages-reaction");

  await react(page, "Bring sunscreen", "😂");
  await expect(pill(page, "😂", 1, true)).toBeVisible();
  await expect(pills(page)).toHaveCount(1);

  await react(page, "Bring sunscreen", "😂");
  await expect(pills(page)).toHaveCount(0);
});

test("Confirm double-tapping a message on a phone adds a heart", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "For a finger, on a phone");
  await open(page, { chat: "jl" });
  await receive(page, "jl", "jl", "Bring sunscreen");
  const target = said(page, "Bring sunscreen");
  await outline(target);
  const at = (await target.boundingBox())!;
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  await expect(pill(page, "❤️", 1, true)).toBeVisible();
  await shot(page, testInfo, "messages-double-tap");
});

test("Confirm more than four kinds of reaction show as the three most used, yours among them, and how many more", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "beach" });
  await receive(page, "beach", "nw", "Bring sunscreen");
  const others = async (emoji: string, ...from: string[]) => {
    for (const one of from)
      await happen(page, {
        kind: "react",
        chat: "beach",
        from: one,
        message: "Bring sunscreen",
        emoji,
      });
  };
  await others("❤️", "df", "pr", "gl");
  await others("😂", "mc", "hp");
  await others("🎉", "en", "am");
  await react(page, "Bring sunscreen", "👍");
  // Four kinds all show.
  await expect(pills(page)).toHaveCount(4);
  await expect(pill(page, "❤️", 3)).toContainText("3");
  await expect(pill(page, "😂", 2)).toBeVisible();
  await expect(pill(page, "🎉", 2)).toBeVisible();
  await expect(pill(page, "👍", 1, true)).toBeVisible();

  await others("😮", "nw");
  const more = button(log(page), "+2, all 5 kinds of reaction");
  await expect(more).toHaveText("+2");
  await expect(pills(page)).toHaveCount(3);
  await expect(pill(page, "❤️", 3)).toBeVisible();
  await expect(pill(page, "👍", 1, true)).toBeVisible();
  await shot(page, testInfo, "messages-many-reactions");
});

test("Confirm tapping a reaction shows who reacted by name, and you can add it or remove yours there", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "beach" });
  await receive(page, "beach", "nw", "Bring sunscreen");
  for (const [from, emoji] of [
    ["df", "❤️"],
    ["pr", "❤️"],
    ["mc", "😂"],
  ] as const) {
    await happen(page, {
      kind: "react",
      chat: "beach",
      from,
      message: "Bring sunscreen",
      emoji,
    });
  }

  await click(pill(page, "❤️", 2));
  await expect(whoReacted(page)).toContainText("Diego");
  await expect(whoReacted(page)).toContainText("Priya");
  await expect(whoReacted(page)).not.toContainText("Maya");
  await shot(page, testInfo, "messages-who-reacted");
  await click(button(whoReacted(page), "React with ❤️"));
  await expect(whoReacted(page)).toHaveCount(0);
  await expect(pill(page, "❤️", 3, true)).toBeVisible();

  await click(pill(page, "❤️", 3, true));
  await click(button(whoReacted(page), "Remove yours"));
  await expect(whoReacted(page)).toHaveCount(0);
  await expect(pill(page, "❤️", 2)).toBeVisible();
});

test("Confirm editing your message keeps what you had typed, shows the new words with Edited, and the list says Editing", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  const field = box(page, "Jordan Lee");
  await send(page, "Jordan Lee", "Meet at five");
  await field.fill("Half a thought");

  await edit(page, "Meet at five");
  await expect(field).toHaveValue("Meet at five");
  await expect(button(page, "Cancel")).toBeVisible();
  await field.fill("Meet at six");
  await shot(page, testInfo, "messages-editing");
  await toList(page);
  await expect(row(page, "Jordan Lee")).toContainText("Editing: Meet at six");
  if (isPhone(page)) await click(row(page, "Jordan Lee"));
  await expect(editing(page)).toBeVisible();
  await expect(field).toHaveValue("Meet at six");

  await click(button(page, "Save"));
  await expect(said(page, "Meet at six")).toBeVisible();
  await expect(said(page, "Meet at five")).toHaveCount(0);
  await expect(edited(page)).toBeVisible();
  await expect(editing(page)).toHaveCount(0);
  await expect(field).toHaveValue("Half a thought");
  await shot(page, testInfo, "messages-edited");
  await toList(page);
  // The list leaves out the draft of the chat that's open beside it.
  if (!isPhone(page)) await click(row(page, "Priya Raman"));
  await expect(row(page, "Jordan Lee")).toContainText("Draft: Half a thought");
});

test("Confirm cancelling an edit, or saving the same words, changes nothing and shows no Edited", async ({
  page,
}) => {
  await open(page, { chat: "jl" });
  const field = box(page, "Jordan Lee");
  await send(page, "Jordan Lee", "Meet at five");
  await field.fill("Half a thought");

  await edit(page, "Meet at five");
  await field.fill("Meet at six");
  await click(button(page, "Cancel"));
  await expect(editing(page)).toHaveCount(0);
  await expect(field).toHaveValue("Half a thought");
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(edited(page)).toHaveCount(0);

  await edit(page, "Meet at five");
  await click(button(page, "Save"));
  await expect(editing(page)).toHaveCount(0);
  await expect(field).toHaveValue("Half a thought");
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(edited(page)).toHaveCount(0);
});

test("Confirm Edit is offered for your own message only while it's under 5 minutes old", async ({
  page,
}) => {
  await page.clock.install();
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet at five");
  await page.clock.fastForward("04:00");
  await options(page, "Meet at five");
  await expect(item(page, "Edit")).toBeVisible();
  await closeOptions(page);

  await page.clock.fastForward("01:01");
  await options(page, "Meet at five");
  await expect(item(page, "Edit")).toHaveCount(0);
  await expect(item(page, "Delete")).toBeVisible();
});

test("Confirm an edit saved after the 5 minutes run out is refused, and the words stay in the box to send as a new message", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await open(page, { chat: "jl" });
  const field = box(page, "Jordan Lee");
  await send(page, "Jordan Lee", "Meet at five");
  await edit(page, "Meet at five");
  await field.fill("Meet at six");
  await page.clock.fastForward("05:01");
  await click(button(page, "Save"));

  await expect(page.getByText(TOO_LATE)).toBeVisible();
  await expect(editing(page)).toHaveCount(0);
  await expect(field).toHaveValue("Meet at six");
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(said(page, "Meet at six")).toHaveCount(0);
  await expect(edited(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-edit-too-late");

  await click(button(page, "Send"));
  await expect(said(page, "Meet at six")).toBeVisible();
  await expect(said(page, "Meet at five")).toBeVisible();
});

test("Confirm the up arrow in an empty box edits your last message on a computer", async ({
  page,
}) => {
  test.skip(isPhone(page), "For a keyboard, on a computer");
  await open(page, { chat: "jl" });
  const field = box(page, "Jordan Lee");
  await send(page, "Jordan Lee", "Meet at five");
  await send(page, "Jordan Lee", "By the pier");
  await receive(page, "jl", "jl", "Bring sunscreen");
  await field.press("ArrowUp");
  await expect(editing(page)).toBeVisible();
  await expect(field).toHaveValue("By the pier");
});

test("Confirm deleting your message asks first, then says you deleted it, and its words leave the chat and the list", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet at five");
  const question = page.getByRole("dialog");

  await options(page, "Meet at five");
  await click(item(page, "Delete"));
  await expect(question).toContainText("Delete this message?");
  await expect(question).toContainText(
    /It.s deleted for everyone in the chat, and they see .Message deleted. in its place\. Someone may already have read it\./,
  );
  await expect(question).toContainText(
    "The app keeps it out of sight for 14 days in case someone reports it, then erases it.",
  );
  await shot(page, testInfo, "messages-delete-question");
  await click(button(question, "Cancel"));
  await expect(question).toHaveCount(0);
  await expect(said(page, "Meet at five")).toBeVisible();

  await deleteMessage(page, "Meet at five");
  await expect(said(page, "You deleted this message.")).toBeVisible();
  await expect(said(page, "Meet at five")).toHaveCount(0);
  await shot(page, testInfo, "messages-deleted");
  await toList(page);
  await expect(row(page, "Jordan Lee")).not.toContainText("Meet at five");
});

test("Confirm your own message can be deleted however old it is", async ({
  page,
}) => {
  await open(page, { chat: "jl" });
  // Sent three days ago.
  const old = "Are you taking photos on Thursday?";
  await options(page, old);
  await expect(item(page, "Edit")).toHaveCount(0);
  await closeOptions(page);
  await deleteMessage(page, old);
  await expect(said(page, "You deleted this message.")).toBeVisible();
  await expect(said(page, old)).toHaveCount(0);
});

test("Confirm Copy puts a message's words on the clipboard", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, { chat: "jl" });
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await receive(page, "jl", "jl", "Bring sunscreen");
  for (const words of ["Bring sunscreen", "I count three so far."]) {
    await options(page, words);
    await click(item(page, "Copy"));
    await expect.poll(copied).toBe(words);
  }
});

test("Confirm where you can't write there's no reaction or Edit, and you can still copy and delete your own message", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet at five");
  await happen(page, { kind: "sending-off" });
  await expect(
    page.getByText(/Sending messages is turned off for you\./),
  ).toBeVisible();

  await options(page, "Meet at five");
  await expect(item(page, "Edit")).toHaveCount(0);
  for (const emoji of REACTIONS)
    await expect(choice(page, emoji)).toHaveCount(0);
  await expect(item(page, "Delete")).toBeVisible();
  await shot(page, testInfo, "messages-options-cannot-write");
  await closeOptions(page);
  await deleteMessage(page, "Meet at five");
  await expect(said(page, "You deleted this message.")).toBeVisible();
});

test("Confirm a reaction, an edit or a deletion made offline isn't saved and says why", async ({
  page,
}, testInfo) => {
  const startOver = async () => {
    await open(page, { chat: "jl" });
    await send(page, "Jordan Lee", "Meet at five");
  };
  const toast = page.getByText(OFFLINE);

  await startOver();
  await happen(page, { kind: "offline" });
  await react(page, "Meet at five", "❤️");
  await expect(toast).toBeVisible();
  await expect(pills(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-change-offline");

  await startOver();
  await edit(page, "Meet at five");
  await box(page, "Jordan Lee").fill("Meet at six");
  await happen(page, { kind: "offline" });
  await click(button(page, "Save"));
  await expect(toast).toBeVisible();
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(said(page, "Meet at six")).toHaveCount(0);
  await expect(edited(page)).toHaveCount(0);

  await startOver();
  await happen(page, { kind: "offline" });
  await options(page, "Meet at five");
  await click(item(page, "Delete"));
  // It may say so at once, or once the question is answered.
  const confirm = button(page.getByRole("dialog"), "Delete message");
  await expect(toast.or(confirm).first()).toBeVisible();
  if (await confirm.isVisible()) await click(confirm);
  await expect(toast).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(said(page, "You deleted this message.")).toHaveCount(0);
});

test("Confirm a reaction, an edit or a deletion the service refuses isn't shown and says it failed", async ({
  page,
}, testInfo) => {
  const startOver = async () => {
    await open(page, { chat: "jl", moment: "change-failed" });
    await send(page, "Jordan Lee", "Meet at five");
  };

  await startOver();
  await react(page, "Meet at five", "❤️");
  await expect(
    page.getByText(/Couldn.t add your reaction\. Try again\./),
  ).toBeVisible();
  await expect(pills(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-reaction-refused");

  await startOver();
  await edit(page, "Meet at five");
  await box(page, "Jordan Lee").fill("Meet at six");
  await click(button(page, "Save"));
  await expect(
    page.getByText(/Couldn.t save your change\. Try again\./),
  ).toBeVisible();
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(said(page, "Meet at six")).toHaveCount(0);
  await expect(edited(page)).toHaveCount(0);

  await startOver();
  await deleteMessage(page, "Meet at five");
  await expect(
    page.getByText(/Couldn.t delete the message\. Try again\./),
  ).toBeVisible();
  await expect(said(page, "Meet at five")).toBeVisible();
  await expect(said(page, "You deleted this message.")).toHaveCount(0);
});

test("Confirm someone else reacting, editing or deleting changes what's on screen, moves no chat and makes none unread", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "formal" });
  await receive(page, "formal", "mc", "Tickets are twelve dollars");
  // A newer message elsewhere, so a chat that moved up would show.
  await happen(page, {
    kind: "receive",
    chat: "pr",
    from: "pr",
    text: "Found the minutes",
  });
  const change = (detail: Record<string, string>) =>
    happen(page, { chat: "formal", ...detail });
  const unmoved = async () => {
    for (const [i, name] of [
      "Priya Raman",
      "Spring formal",
      BEACH,
      "Jordan Lee",
    ].entries())
      await expect(rows(page).nth(i)).toHaveAccessibleName(startsWith(name));
    await expect(row(page, "Spring formal")).not.toHaveAccessibleName(/unread/);
  };

  await change({
    kind: "react",
    from: "hp",
    message: "Tickets are twelve dollars",
    emoji: "👍",
  });
  await expect(pill(page, "👍", 1)).toBeVisible();
  await change({
    kind: "edit",
    from: "mc",
    message: "Tickets are twelve dollars",
    text: "Tickets are ten dollars",
  });
  await expect(said(page, "Tickets are ten dollars")).toBeVisible();
  await expect(said(page, "Tickets are twelve dollars")).toHaveCount(0);
  await expect(edited(page)).toBeVisible();
  const reaction = (await pill(page, "👍", 1).boundingBox())!;
  const note = (await edited(page).boundingBox())!;
  expect(
    note.y,
    "the reaction doesn't cover the word Edited",
  ).toBeGreaterThanOrEqual(reaction.y + reaction.height - 1);
  await shot(page, testInfo, "messages-changed-by-another");

  await toList(page);
  await expect(row(page, "Spring formal")).toContainText(
    "Maya: Tickets are ten dollars",
  );
  await unmoved();

  // The same once the chat is no longer the one open.
  if (!isPhone(page)) await click(row(page, "Priya Raman"));
  await change({
    kind: "delete",
    from: "mc",
    message: "Tickets are ten dollars",
  });
  await expect(row(page, "Spring formal")).toContainText("Message deleted");
  await expect(row(page, "Spring formal")).not.toContainText(
    "Tickets are ten dollars",
  );
  await unmoved();
  await click(row(page, "Spring formal"));
  await expect(said(page, "Message deleted")).toBeVisible();
  await expect(said(page, "Tickets are ten dollars")).toHaveCount(0);
});

test("Confirm the options, the list of who reacted and editing have no accessibility problems", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await send(page, "Jordan Lee", "Meet at five");

  await options(page, "Meet at five");
  await checkAccessibility(page);
  await shot(page, testInfo, "messages-options-accessible");
  await click(choice(page, "❤️"));

  await click(pill(page, "❤️", 1, true));
  await expect(whoReacted(page)).toBeVisible();
  await checkAccessibility(page);
  await page.keyboard.press("Escape");
  await expect(whoReacted(page)).toHaveCount(0);

  await edit(page, "Meet at five");
  await checkAccessibility(page);
});
