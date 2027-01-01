// The Messages page. Most tests use the test-only page that draws the whole page
// on a stand-in service with made-up people and no sign-in (Alex Kim is "me").
// Its query picks the chat to start in and the moment to show, and a
// "messages-test" event on the window makes things happen. The menu, profile
// and settings tests use the signed-in app.
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { checkAccessibility, expect, test } from "../support/test";
import { cutShort, enlarge } from "./large-text-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { makeMember as makeSettingsMember } from "./notifications-helpers";
import { makeMember, tag } from "./roster-helpers";
import {
  SEEDED,
  click,
  expectMenuOrder,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { expectCameUpOver, places, settle } from "./toast-still-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
const BEACH = "Beach cleanup at Mission Bay";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const startsWith = (text: string) => new RegExp(`^${escaped(text)}`);

const list = (page: Page) =>
  page.getByRole("region", { name: "Messages", exact: true });
const rows = (page: Page) => list(page).getByRole("link");
const row = (page: Page, chat: string) =>
  list(page).getByRole("link", { name: startsWith(chat) });
const log = (page: Page) => page.getByRole("log");
const box = (page: Page, chat: string) =>
  page.getByRole("textbox", { name: `Message ${chat}`, exact: true });
const anyBox = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog");

/** Opens the stand-in page, as `open(page, { chat: "jl", moment: "offline" })`. */
async function open(page: Page, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();
  await page.goto(search ? `${PAGE}?${search}` : PAGE);
}

/** Makes something happen in the stand-in service. */
const happen = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("messages-test", { detail: d }));
  }, detail);

async function send(page: Page, chat: string, text: string) {
  await box(page, chat).fill(text);
  await click(button(page, "Send"));
}

/**
 * Scrolls whatever scrolls the messages: to the top, the bottom, or this far up
 * from the bottom. Returns where it ended up.
 */
const scrollLog = (page: Page, to: "top" | "bottom" | "stay" | number) =>
  log(page).evaluate((el, where) => {
    const scrolls = (n: Element) =>
      n.scrollHeight > n.clientHeight + 1 &&
      /auto|scroll/.test(getComputedStyle(n).overflowY);
    let target: Element | null = el;
    while (target && !scrolls(target)) target = target.parentElement;
    target ??=
      [...el.querySelectorAll("*")].find(scrolls) ?? document.scrollingElement!;
    const bottom = target.scrollHeight - target.clientHeight;
    if (where === "top") target.scrollTop = 0;
    else if (where === "bottom") target.scrollTop = bottom;
    else if (where !== "stay") target.scrollTop = bottom - where;
    return target.scrollTop;
  }, to);

/**
 * Sends messages that never go through to a chat, and gives back the button
 * that deletes the first of them, which raises a toast.
 */
async function unsentMessages(page: Page, chat: string, texts: string[]) {
  await page.clock.install();
  await open(page, { chat, moment: "no-answer" });
  for (const text of texts) {
    await anyBox(page).fill(text);
    await click(button(page, "Send"));
  }
  await page.clock.runFor(16_000);
  await expect(page.getByText("Not sent.")).toHaveCount(texts.length);
  await page.mouse.move(0, 0);
  return button(page, "Delete").first();
}

const yOf = async (target: Locator) => (await target.boundingBox())!.y;

test("Confirm Messages ends the menu's top group, is the fifth tab on phones and in the tablet's rail, and has its own page", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    link("What I owe"),
    link("Messages"),
    heading("Chapter"),
  ]);
  await page.goto("/messages");
  await expect(
    page.getByRole("heading", { name: "Messages", level: 1 }),
  ).toBeVisible();
  const pages = page.getByRole("navigation", { name: "Main pages" });
  if (isPhone(page)) {
    const names: string[] = [];
    for (const tab of await pages.getByRole("link").all()) {
      if (!(await tab.isVisible())) continue;
      names.push(
        (
          (await tab.getAttribute("aria-label")) ?? (await tab.innerText())
        ).trim(),
      );
    }
    expect(names).toEqual([
      "Home",
      "Events",
      "Requirements",
      "What I owe",
      "Messages",
    ]);
  } else {
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(pages.getByRole("link", { name: /^Messages/ })).toBeVisible();
  }
  await shot(page, testInfo, "messages-in-the-menu");
});

test("Confirm another member's profile has a Message button and your own doesn't", async ({
  context,
  page,
}, testInfo) => {
  const other = await makeMember({ lastName: `Msg${tag()}`, signIn: true });
  await signIn(context, SEEDED.plain);
  const message = page
    .getByRole("main")
    .getByRole("button", { name: "Message", exact: true })
    .or(
      page
        .getByRole("main")
        .getByRole("link", { name: "Message", exact: true }),
    );
  await page.goto(`/members/${other.id}`);
  await expect(message).toBeVisible();
  await shot(page, testInfo, "messages-profile-button");
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(message).toHaveCount(0);
});

test("Confirm each row of the Messages box in Privacy settings is saved when it's changed", async ({
  context,
  page,
}, testInfo) => {
  const member = await makeSettingsMember();
  await signIn(context, member.email);
  await page.goto("/settings/privacy");
  const settings = page.getByRole("region", { name: "Messages", exact: true });
  const changes = [
    {
      name: "Read receipts and typing",
      before: true,
      after: /Nobody sees when you.ve read a message or are typing/,
      was: "Not shown in groups of more than 20 people. If you turn this off, you don't see other people's either.",
      becomes:
        "Nobody sees when you've read a message or are typing, and you don't see it for them.",
    },
    {
      name: "Online status",
      before: true,
      after: /Nobody sees when you have the app open/,
      was: "People you can message see a green dot while you have the app open. If you turn this off, you don't see it for other people either.",
      becomes:
        "Nobody sees when you have the app open, and you don't see it for them.",
    },
    {
      name: "Join event chats automatically",
      before: false,
      after: /You.re added when you sign up\. You can leave any time\./,
      was: "You choose Join chat on each event.",
      becomes: "You're added when you sign up. You can leave any time.",
    },
  ];
  for (const { name, before, after, was, becomes } of changes) {
    const toggle = settings.getByRole("switch", { name });
    await expect(toggle).toBeChecked({ checked: before });
    await expect(toggle).toHaveAccessibleDescription(was);
    await click(toggle);
    await expect(
      page.getByText("Saved.", { exact: true }).first(),
    ).toBeVisible();
    await expect(settings.getByText(after)).toBeVisible();
    await expect(toggle).toHaveAccessibleDescription(becomes);
    await page.reload();
    await expect(toggle).toBeChecked({ checked: !before });
    await expect(toggle).toHaveAccessibleDescription(becomes);
  }
  // Computers have one more, for the Messages bar; phones don't have the bar.
  const forTheBar = testInfo.project.name.startsWith("phone") ? 0 : 1;
  await expect(settings.getByRole("switch")).toHaveCount(
    changes.length + forTheBar,
  );
  await expect(
    settings.getByRole("switch", {
      name: "Show the Messages bar on every page",
    }),
  ).toHaveCount(forTheBar);
  await shot(page, testInfo, "messages-privacy-box");
});

test("Confirm the list shows each chat's name, last message, time and unread count, newest first, and a new message moves its chat up", async ({
  page,
}, testInfo) => {
  await open(page);
  const names = [
    BEACH,
    "Jordan Lee",
    "Spring formal",
    "Priya Raman",
    "Whole chapter",
  ];
  for (const [i, name] of names.entries()) {
    await expect(rows(page).nth(i)).toHaveAccessibleName(startsWith(name));
  }
  await expect(row(page, BEACH)).toHaveAccessibleName(/3 unread/);
  await expect(row(page, "Jordan Lee")).toHaveAccessibleName(/2 unread/);
  await expect(row(page, "Whole chapter")).toHaveAccessibleName(/1 unread/);
  await expect(row(page, "Spring formal")).not.toHaveAccessibleName(/unread/);
  await expect(row(page, "Jordan Lee")).toContainText(/\d{1,2}:\d{2} [AP]M/);
  await expect(row(page, "Spring formal")).toContainText(
    "Maya: The deposit is paid.",
  );
  await expect(row(page, "Aisha Mohammed")).toContainText(
    "That workshop was so good.",
  );
  const trio = rows(page).filter({ hasText: "See you there" });
  await expect(trio).toContainText("You: See you there");
  await expect(trio).toContainText("Yesterday");
  await expect(trio).toHaveAccessibleName(/Noah.*Grace.*Hannah/);
  await expect(row(page, "Maya Chen")).toHaveAccessibleName(/Muted/);
  await expect(row(page, "Maya Chen")).toContainText(
    /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/,
  );
  await expect(row(page, "Diego Flores")).toContainText(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/,
  );
  await shot(page, testInfo, "messages-list");

  await happen(page, {
    kind: "receive",
    chat: "pr",
    from: "pr",
    text: "Found the minutes, thanks.",
  });
  await expect(rows(page).first()).toHaveAccessibleName(
    startsWith("Priya Raman"),
  );
  await expect(rows(page).first()).toContainText("Found the minutes, thanks.");
  await expect(rows(page).first()).toHaveAccessibleName(/unread/);
});

test("Confirm the list can be narrowed to unread chats or groups, and searched for chats and people", async ({
  page,
}, testInfo) => {
  await open(page);
  await click(button(page, "Unread"));
  await expect(row(page, "Jordan Lee")).toBeVisible();
  await expect(row(page, "Spring formal")).toHaveCount(0);
  await click(button(page, "Groups"));
  await expect(row(page, "Spring formal")).toBeVisible();
  await expect(row(page, "Jordan Lee")).toHaveCount(0);
  await click(button(page, "All"));

  const search = page.getByRole("searchbox", {
    name: "Search chats and people",
  });
  await search.fill("jordan");
  await expect(row(page, "Jordan Lee")).toBeVisible();
  await expect(row(page, BEACH)).toHaveCount(0);
  await search.fill("Noah Williams");
  await expect(
    list(page).getByRole("heading", { name: "People" }),
  ).toBeVisible();
  await expect(
    list(page)
      .getByRole("button", { name: /^Noah Williams/ })
      .or(row(page, "Noah Williams")),
  ).toBeVisible();
  await search.fill("zzzz");
  await expect(
    page.getByText(/No chats or people match .zzzz.\./),
  ).toBeVisible();
  await shot(page, testInfo, "messages-search-nothing");
});

test("Confirm the list loads 30 chats at a time as it scrolls", async ({
  page,
}) => {
  await open(page);
  await expect(rows(page)).toHaveCount(30);
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect.poll(() => rows(page).count()).toBeGreaterThanOrEqual(42);
});

test("Confirm a phone shows one thing at a time and a wider screen shows the list beside the chat", async ({
  page,
}, testInfo) => {
  await open(page);
  await expect(row(page, "Jordan Lee")).toBeVisible();
  if (isPhone(page)) {
    await expect(anyBox(page)).toHaveCount(0);
    await click(row(page, "Jordan Lee"));
    await expect(box(page, "Jordan Lee")).toBeVisible();
    await expect(list(page)).toBeHidden();
    // Two other chats are still unread.
    await expect(button(page, /^Back/)).toContainText("2");
    await click(button(page, /^Back/));
    await expect(list(page)).toBeVisible();
  } else {
    await expect(page.getByText("Choose a chat")).toBeVisible();
    await expect(page.getByText("Or start a new one.")).toBeVisible();
    for (const [width, listWidth] of [
      [1280, 320],
      [768, 280],
    ] as const) {
      await page.setViewportSize({ width, height: 800 });
      await click(row(page, "Jordan Lee"));
      await expect(box(page, "Jordan Lee")).toBeVisible();
      await expect(list(page)).toBeVisible();
      const left = (await list(page).boundingBox())!;
      expect(Math.abs(left.width - listWidth), "list width").toBeLessThan(3);
      expect((await box(page, "Jordan Lee").boundingBox())!.x).toBeGreaterThan(
        left.x + left.width,
      );
    }
  }
  await shot(page, testInfo, "messages-layout");

  await open(page);
  await click(button(page, "Message settings"));
  for (const [name, href] of [
    [/Privacy/, "/settings/privacy"],
    [/Notifications/, "/settings/notifications"],
  ] as const) {
    await expect(dialog(page).getByRole("link", { name })).toHaveAttribute(
      "href",
      href,
    );
  }
});

test("Confirm a chat shows its header, who can read it, days, runs, gray lines and the New line", async ({
  page,
}, testInfo) => {
  await open(page);
  await click(row(page, "Jordan Lee"));
  await expect(button(page, /^Jordan Lee/)).toContainText("Historian");
  const messages = log(page);
  await expect(messages).toContainText(
    "Only the two of you can read this. Messages are deleted after 12 months.",
  );
  await expect(messages).toContainText(/Today \d{1,2}:\d{2} [AP]M/);
  const mine = messages.getByText("I count three so far.");
  const first = messages.getByText("Do we have enough drivers?");
  const theirs = messages.getByText("Four with Noah, so everyone has a seat.");
  const area = (await messages.boundingBox())!;
  const middle = area.x + area.width / 2;
  const mineBox = (await mine.boundingBox())!;
  const theirsBox = (await theirs.boundingBox())!;
  const firstBox = (await first.boundingBox())!;
  expect(mineBox.x + mineBox.width / 2, "mine on the right").toBeGreaterThan(
    middle,
  );
  expect(theirsBox.x, "theirs on the left").toBeLessThan(area.x + 80);
  expect(
    mineBox.y - (firstBox.y + firstBox.height),
    "one run sits close together",
  ).toBeLessThanOrEqual(20);
  const unread = messages.getByText("New", { exact: true });
  expect(await yOf(unread)).toBeGreaterThan(mineBox.y);
  expect(await yOf(unread)).toBeLessThan(theirsBox.y);
  await shot(page, testInfo, "messages-chat");

  await open(page, { chat: "beach" });
  await expect(button(page, startsWith(BEACH))).toContainText("15 people");
  await expect(box(page, BEACH)).toBeVisible();
  // One to three emoji and nothing else are drawn large.
  await expect(log(page).getByText("🎉🙌")).toHaveCSS("font-size", "40px");

  await open(page, { chat: "formal" });
  await expect(log(page)).toContainText(
    "Only the people in this group can read it.",
  );
  await expect(log(page)).toContainText("Hannah Park added Aisha Mohammed");
});

test("Confirm a message that arrives is added without moving your place, and a button counts the new ones and goes to them", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await expect(anyBox(page)).toBeVisible();
  const messages = log(page);
  await scrollLog(page, 600);
  const place = await scrollLog(page, "stay");
  // Marks what is already there, to see it isn't drawn again.
  await messages.evaluate((el) => {
    el.firstElementChild!.setAttribute("data-was-here", "");
  });
  for (const text of ["First new one", "Second new one"]) {
    await happen(page, { kind: "receive", chat: "long", from: "jl", text });
  }
  const counter = button(page, /2 new messages/);
  await expect(counter).toBeVisible();
  expect(Math.abs((await scrollLog(page, "stay")) - place)).toBeLessThan(2);
  await expect(messages.locator("[data-was-here]")).toHaveCount(1);
  await expect(messages).toContainText("Jordan Lee");
  await shot(page, testInfo, "messages-new-while-scrolled-up");
  const newest = messages.getByText("Second new one");
  // First to where you stopped reading, then to the newest.
  await click(counter);
  await expect(messages.getByText("First new one")).toBeInViewport();
  const still = page.getByRole("button", { name: /new message(s)?$/ });
  if (await still.isVisible()) await click(still);
  await expect(newest).toBeInViewport();
});

test("Confirm long messages fold, addresses are links, nothing else is formatted and the browser loads nothing from them", async ({
  page,
}, testInfo) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.hostname !== "localhost") {
      elsewhere.push(request.url());
    }
  });
  await open(page, { chat: "long" });
  await expect(anyBox(page)).toBeVisible();
  const messages = log(page);
  const top = messages.getByText(
    /Only (the two of you|the people in this group) can read/,
  );
  await expect
    .poll(async () => {
      await scrollLog(page, "top");
      return top.count();
    })
    .toBe(1);

  await click(button(messages, "Read more"));
  await expect(button(messages, "Read more")).toHaveCount(0);

  const written = messages.getByText("<b>not bold</b>");
  await expect(written).toBeVisible();
  expect(await written.innerText(), "line breaks are kept").toContain("\n");
  await expect(messages.locator("b", { hasText: "not bold" })).toHaveCount(0);

  const links = await messages.getByRole("link").evaluateAll((all) =>
    all.map((a) => ({
      href: a.getAttribute("href") ?? "",
      target: a.getAttribute("target"),
    })),
  );
  const web = links.filter((a) => /^https?:/.test(a.href));
  expect(web.length, "a web address is a link").toBeGreaterThan(0);
  for (const a of web) expect(a.target, a.href).toBe("_blank");
  expect(links.some((a) => a.href.startsWith("mailto:"))).toBe(true);
  expect(links.some((a) => a.href.startsWith("tel:"))).toBe(true);
  expect(elsewhere).toEqual([]);
  await shot(page, testInfo, "messages-links");

  await open(page, { chat: "bc" });
  await expect(
    log(page).getByRole("link", { name: "(619) 555-0142" }),
  ).toHaveAttribute("href", /^tel:/);
});

test("Confirm older messages load as you scroll up, and a failure to load them can be tried again", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long" });
  await expect(anyBox(page)).toBeVisible();
  const top = log(page).getByText(
    /Only (the two of you|the people in this group) can read/,
  );
  await expect(top).toHaveCount(0);
  await expect
    .poll(async () => {
      await scrollLog(page, "top");
      return top.count();
    })
    .toBe(1);

  await open(page, { chat: "long", moment: "older-failed" });
  await expect(anyBox(page)).toBeVisible();
  await scrollLog(page, "top");
  await expect(page.getByText(/Couldn.t load older messages\./)).toBeVisible();
  await expect(button(page, "Try again")).toBeVisible();
  await shot(page, testInfo, "messages-older-failed");
});

/** How tall everything that scrolls with the messages is. */
const logHeight = (page: Page) =>
  log(page).evaluate((el) => {
    let target: Element | null = el;
    while (
      target &&
      !(
        target.scrollHeight > target.clientHeight + 1 &&
        /auto|scroll/.test(getComputedStyle(target).overflowY)
      )
    ) {
      target = target.parentElement;
    }
    return (target ?? document.scrollingElement!).scrollHeight;
  });

test("Confirm older messages load above the one you're reading without moving it, and say they're loading", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long", moment: "older-slow" });
  await expect(anyBox(page)).toBeVisible();
  await scrollLog(page, "top");
  await expect(page.getByText("Loading older messages…")).toBeVisible();

  // Marks a message partway down the screen: not a day or time line, which
  // moves when earlier messages from the same hour arrive.
  await log(page).evaluate((el) => {
    const area = el.getBoundingClientRect();
    const from = Math.max(area.top, 0) + 200;
    const message = [...el.querySelectorAll<HTMLElement>("*")].find((node) => {
      const box = node.getBoundingClientRect();
      const words = node.textContent?.trim() ?? "";
      return (
        node.children.length === 0 &&
        words.length > 3 &&
        !/\d{1,2}:\d{2} [AP]M|Loading older/.test(words) &&
        box.height > 10 &&
        box.width > 20 &&
        box.top >= from &&
        box.bottom <= window.innerHeight
      );
    });
    message!.setAttribute("data-reading", "");
  });
  const reading = log(page).locator("[data-reading]");
  await expect(reading).toBeInViewport();
  const place = await yOf(reading);
  const height = await logHeight(page);
  await shot(page, testInfo, "messages-older-loading");

  // Asked for again each time, in case the request wasn't waiting yet.
  await expect
    .poll(async () => {
      await happen(page, { kind: "answer" });
      return logHeight(page);
    })
    .toBeGreaterThan(height + 200);
  await expect(reading).toHaveCount(1);
  await expect
    .poll(async () => Math.abs((await yOf(reading)) - place))
    .toBeLessThanOrEqual(2);
  await shot(page, testInfo, "messages-older-loaded");
});

test("Confirm a sent message shows at once, Enter sends only on a computer, and a message over 2,000 characters can't be sent", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  const field = box(page, "Jordan Lee");
  await field.click();
  await page.keyboard.type("First line");
  if (isPhone(page)) {
    // The keyboard's return key starts a new line.
    await page.keyboard.press("Enter");
    await page.keyboard.type("Second line");
    await expect(field).toHaveValue("First line\nSecond line");
    await click(button(page, "Send"));
  } else {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Second line");
    await expect(field).toHaveValue("First line\nSecond line");
    await page.keyboard.press("Enter");
  }
  await expect(field).toHaveValue("");
  await expect(log(page).getByText(/First line\s+Second line/)).toBeVisible();
  await shot(page, testInfo, "messages-sent");

  await field.fill("a".repeat(2143));
  await expect(
    page.getByText(
      "Messages can be up to 2,000 characters. This one is 2,143.",
    ),
  ).toBeVisible();
  await expect(button(page, "Send")).toBeDisabled();
});

test("Confirm a message says Sending, then Not sent after 15 seconds, and can be tried again without sending twice, or deleted", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await open(page, { chat: "jl", moment: "no-answer" });
  await send(page, "Jordan Lee", "Are you still there?");
  const sent = log(page).getByText("Are you still there?");
  await expect(sent).toBeVisible();
  await expect(page.getByText("Sending…")).toBeVisible();
  await page.clock.runFor(14_000);
  await expect(page.getByText("Not sent.")).toHaveCount(0);
  await page.clock.runFor(2_000);
  await expect(page.getByText("Not sent.")).toBeVisible();
  await expect(page.getByText("Sending…")).toHaveCount(0);
  await shot(page, testInfo, "messages-not-sent");
  await click(button(page, "Try again"));
  await happen(page, { kind: "answer" });
  await expect(page.getByText("Sending…")).toHaveCount(0);
  await expect(page.getByText("Not sent.")).toHaveCount(0);
  await expect(sent).toHaveCount(1);

  await open(page, { chat: "jl", moment: "no-answer" });
  await send(page, "Jordan Lee", "Never mind this one");
  await page.clock.runFor(16_000);
  const unsent = log(page).getByText("Never mind this one");
  await click(button(page, "Delete"));
  await expect(unsent).toHaveCount(0);
  await click(button(page, "Undo"));
  await expect(unsent).toBeVisible();
});

test("Confirm being offline, reconnecting, unable to reconnect and paused each show their own state", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  await open(page, { moment: "offline" });
  await expect(
    page.getByText(/You.re offline\. These may be out of date\./),
  ).toBeVisible();
  await shot(page, testInfo, "messages-list-offline");

  await open(page, { chat: "jl" });
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await happen(page, { kind: "offline" });
  await expect(
    page.getByText(/You.re offline\. Messages send when you reconnect\./),
  ).toBeVisible();
  await send(page, "Jordan Lee", "Written without a connection");
  // The list's row says it too where it's beside the chat.
  await expect(
    log(page).getByText("Waiting to send", { exact: true }),
  ).toBeVisible();
  await shot(page, testInfo, "messages-chat-offline");
  await happen(page, { kind: "online" });
  await expect(page.getByText("Waiting to send")).toHaveCount(0);
  await expect(page.getByText(/You.re offline/)).toHaveCount(0);

  await happen(page, { kind: "reconnecting" });
  await page.clock.runFor(3_500);
  // The chat says it, and so does the list where it's beside the chat.
  await expect(
    page.getByText("Reconnecting…").filter({ visible: true }),
  ).toHaveCount(isPhone(page) ? 1 : 2);
  await shot(page, testInfo, "messages-reconnecting");

  await open(page, { moment: "lost" });
  await expect(page.getByText(/Couldn.t reconnect\./)).toBeVisible();
  await expect(button(page, "Try again")).toBeVisible();
  await shot(page, testInfo, "messages-lost");

  await open(page, { moment: "paused" });
  await expect(
    page.getByText(
      /Messages are paused until [45]:00 PM\. The app reached today.s limit\. Nothing you sent is lost\./,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "messages-list-paused");
  await open(page, { chat: "jl", moment: "paused" });
  await expect(
    page.getByText(
      /Messages are paused until [45]:00 PM\. The app reached today.s limit for messages\. What you typed is kept\./,
    ),
  ).toBeVisible();
  await expect(log(page)).toContainText("Do we have enough drivers?");
  await expect(anyBox(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-chat-paused");
});

test("Confirm a slow, failed, empty or unopenable list or chat shows its own state", async ({
  page,
}, testInfo) => {
  await page.clock.install();
  for (const query of [
    { moment: "loading" },
    { chat: "jl", moment: "chat-loading" },
  ] as Record<string, string>[]) {
    await open(page, query);
    await shot(page, testInfo, `messages-${query.moment}`);
    await page.clock.runFor(10_500);
    await expect(page.getByText("Still loading…")).toBeVisible();
  }

  for (const [query, words] of [
    [{ moment: "failed" }, /Couldn.t load your messages\./],
    [{ chat: "jl", moment: "chat-failed" }, /Couldn.t load this chat\./],
  ] as [Record<string, string>, RegExp][]) {
    await open(page, query);
    await expect(page.getByText(words)).toBeVisible();
    await expect(page.getByText("Check your connection.")).toBeVisible();
    await expect(button(page, "Try again")).toBeVisible();
    await shot(page, testInfo, `messages-${query.moment}`);
  }

  await open(page, { moment: "empty" });
  await expect(page.getByText("No messages yet.")).toBeVisible();
  await expect(
    page.getByText("Message anyone in the chapter, or start a group."),
  ).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await shot(page, testInfo, "messages-empty");

  await open(page, { chat: "jl", moment: "cannot-open" });
  await expect(page.getByText(/You can.t open this chat\./)).toBeVisible();
  await expect(
    page.getByText(
      /You may have left it or deleted it, or it.s no longer there\./,
    ),
  ).toBeVisible();
  await shot(page, testInfo, "messages-cannot-open");
  await click(
    page
      .getByRole("link", { name: "Go to Messages" })
      .or(button(page, "Go to Messages")),
  );
  await expect(row(page, "Jordan Lee")).toBeVisible();
});

test("Confirm typing / lists the commands built features offer, and no others", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl", commands: "1" });
  await box(page, "Jordan Lee").pressSequentially("/");
  await expect(page.getByText("/wave", { exact: true })).toBeVisible();
  await expect(page.getByText("Wave at everyone")).toBeVisible();
  await shot(page, testInfo, "messages-commands");

  await open(page, { chat: "jl" });
  await box(page, "Jordan Lee").pressSequentially("/");
  await expect(box(page, "Jordan Lee")).toHaveValue("/");
  await expect(page.getByText("/event", { exact: true })).toBeVisible();
  await expect(page.getByText("/silent", { exact: true })).toBeVisible();
  await expect(page.getByText("Send without a notification")).toBeVisible();
  await expect(page.getByText("/poll", { exact: true })).toBeVisible();
  await expect(page.getByText("/wave", { exact: true })).toHaveCount(0);
});

const memberSearch = (page: Page) =>
  dialog(page)
    .getByRole("searchbox", { name: "Search members" })
    .or(dialog(page).getByRole("textbox", { name: "Search members" }))
    .or(dialog(page).getByRole("combobox", { name: "Search members" }));

test("Confirm New message opens a chat with the one person chosen, or the whole chapter's chat", async ({
  page,
}, testInfo) => {
  await open(page);
  await click(button(page, "New message"));
  await expect(button(dialog(page), /^New group/)).toBeVisible();
  await shot(page, testInfo, "messages-new-message");
  await memberSearch(page).fill("zzzz");
  await expect(
    dialog(page).getByText(/No members match .zzzz.\./),
  ).toBeVisible();
  await memberSearch(page).fill("Ethan");
  await click(button(dialog(page), /^Ethan Nguyen/));
  await expect(dialog(page)).toHaveCount(0);
  await expect(box(page, "Ethan Nguyen")).toBeVisible();

  await open(page);
  await click(button(page, "New message"));
  await memberSearch(page).fill("Jordan Lee");
  await click(button(dialog(page), /^Jordan Lee/));
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await expect(log(page)).toContainText("Do we have enough drivers?");

  await open(page);
  await click(button(page, "New message"));
  await click(button(dialog(page), /Whole chapter\s*All current members/));
  await expect(box(page, "Whole chapter")).toBeVisible();
});

test("Confirm a new group starts from two people, and people who already share a chat open that one instead", async ({
  page,
}, testInfo) => {
  const choose = async (name: string) => {
    await memberSearch(page).fill(name);
    await click(dialog(page).getByRole("checkbox", { name: startsWith(name) }));
  };
  const newGroup = async () => {
    await open(page);
    await click(button(page, "New message"));
    await click(button(dialog(page), /^New group/));
  };
  const start = () => dialog(page).getByRole("button", { name: "Start group" });

  await newGroup();
  await choose("Ethan Nguyen");
  await expect(
    dialog(page).getByRole("button", { name: "Start group", disabled: false }),
  ).toHaveCount(0);
  await choose("Aisha Mohammed");
  await dialog(page)
    .getByRole("textbox", { name: /^Group name/ })
    .fill("Road trip");
  await shot(page, testInfo, "messages-new-group");
  await click(start());
  await expect(box(page, "Road trip")).toBeVisible();

  await newGroup();
  for (const name of ["Noah Williams", "Grace Liu", "Hannah Park"]) {
    await choose(name);
  }
  await expect(
    dialog(page).getByText("You already have a chat with these people"),
  ).toBeVisible();
  await shot(page, testInfo, "messages-already-a-chat");
  await click(button(dialog(page), /^Open (that )?chat/));
  await expect(anyBox(page)).toBeVisible();
  await expect(log(page)).toContainText("See you there");
});

test("Confirm on a phone Back closes a chat's page, the chat and a sheet one at a time", async ({
  page,
}) => {
  test.skip(!isPhone(page), "A phone shows one thing at a time");
  await open(page);
  await click(row(page, "Jordan Lee"));
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await click(button(page, /^Jordan Lee/));
  await expect(anyBox(page)).toHaveCount(0);
  await page.goBack();
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await page.goBack();
  await expect(row(page, "Jordan Lee")).toBeVisible();
  await expect(anyBox(page)).toHaveCount(0);

  for (const name of ["New message", "Message settings"]) {
    await click(button(page, name));
    await expect(dialog(page)).toBeVisible();
    await page.goBack();
    await expect(dialog(page)).toHaveCount(0);
    await expect(row(page, "Jordan Lee")).toBeVisible();
  }
});

test("Confirm the list, a chat and New message pass accessibility checks in light and dark, with places to tap big enough", async ({
  page,
}) => {
  const bigEnough = async (target: Locator) => {
    const size = (await target.boundingBox())!;
    expect(size.height).toBeGreaterThanOrEqual(44);
    expect(size.width).toBeGreaterThanOrEqual(44);
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page);
    await expect(row(page, "Jordan Lee")).toBeVisible();
    await checkAccessibility(page);
    if (isPhone(page)) {
      await bigEnough(button(page, "Message settings"));
      await bigEnough(button(page, "New message"));
    }
    await click(button(page, "New message"));
    await expect(dialog(page)).toBeVisible();
    await checkAccessibility(page);
    await open(page, { chat: "beach" });
    await expect(box(page, BEACH)).toBeVisible();
    await checkAccessibility(page);
    if (isPhone(page)) {
      await bigEnough(button(page, /^Back/));
      await bigEnough(button(page, "Send"));
    }
  }
});

test("Confirm a chat can be opened, written in and left by keyboard, with focus where it helps", async ({
  page,
}) => {
  await open(page);
  await expect(row(page, "Jordan Lee")).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    if (
      await row(page, "Jordan Lee").evaluate(
        (el) => el === document.activeElement,
      )
    )
      break;
  }
  await expect(row(page, "Jordan Lee")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(box(page, "Jordan Lee")).toBeVisible();
  if (isPhone(page)) {
    // The chat's name, so the phone's keyboard doesn't cover the chat.
    await expect(button(page, /^Jordan Lee/)).toBeFocused();
    await expect(box(page, "Jordan Lee")).not.toBeFocused();
  } else {
    await expect(box(page, "Jordan Lee")).toBeFocused();
    await page.keyboard.type("Sent from the keyboard");
    await page.keyboard.press("Enter");
    await expect(log(page)).toContainText("Sent from the keyboard");
  }

  await open(page);
  await button(page, "New message").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, "New message")).toBeFocused();
});

/** Waits for whatever is sliding to arrive. */
const arrived = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );

/**
 * The words cut off by their own box or one around it, up to this list. Rows
 * still to be scrolled to don't count, as they would against the whole page,
 * which can't scroll behind a dialog.
 */
const cutInList = (list: Locator) =>
  list.evaluate((root) => {
    const cut: string[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const words = node.textContent!.trim();
      if (!words) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        let at = node.parentElement;
        let out = rect.left < 0 || rect.right > window.innerWidth + 1;
        while (at && at !== root.parentElement) {
          const style = getComputedStyle(at);
          const box = at.getBoundingClientRect();
          out ||=
            (style.overflowX !== "visible" &&
              (rect.left < box.left - 1 || rect.right > box.right + 1)) ||
            ((style.overflowY === "hidden" || style.overflowY === "clip") &&
              (rect.top < box.top - 3 || rect.bottom > box.bottom + 3));
          at = at.parentElement;
        }
        if (out) cut.push(words);
      }
    }
    return cut;
  });

test("Confirm the list, a chat and New message fit at 320px and with text twice the size, without scrolling sideways", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Sets its own narrow widths");
  for (const [width, large] of [
    [320, false],
    [390, true],
    [320, true],
  ] as const) {
    await page.setViewportSize({ width, height: 700 });
    const fits = async (what: string) => {
      if (large) await enlarge(page, "page");
      // A dialog or a chat may still be sliding in.
      await arrived(page);
      expect(await sidewaysScroll(page), `${what} at ${width}px`).toBe(0);
      await shot(
        page,
        testInfo,
        `messages-${what}-${width}${large ? "-large" : ""}`,
      );
    };
    await open(page);
    await expect(row(page, "Jordan Lee")).toBeVisible();
    await fits("list");
    if (large) {
      // The name has a line of its own, apart from the time.
      const name = (await row(page, "Jordan Lee")
        .getByText("Jordan Lee", { exact: true })
        .boundingBox())!;
      const time = (await row(page, "Jordan Lee")
        .getByText(/^\d{1,2}:\d{2} [AP]M$/)
        .boundingBox())!;
      expect(
        time.y >= name.y + name.height - 1 ||
          time.y + time.height <= name.y + 1,
      ).toBe(true);
    }
    await click(button(page, "New message"));
    await expect(dialog(page)).toBeVisible();
    const members = dialog(page).getByRole("list", { name: "Members" });
    await expect(members).toBeVisible();
    await fits("new-message");
    // Names go on to more lines rather than being cut off.
    if (large) expect(await cutInList(members)).toEqual([]);
    await open(page, { chat: "long" });
    await expect(anyBox(page)).toBeVisible();
    await fits("chat");
    expect(await cutShort(log(page))).toEqual([]);
    await expect(button(page, "Send")).toBeInViewport();
  }
});

test("Confirm chats slide in and sent messages rise, and with reduced motion nothing moves", async ({
  page,
}) => {
  // Notes how long every animation and transition that runs lasts.
  await page.addInitScript(() => {
    const seen: number[] = [];
    Object.assign(window, { movements: seen });
    const look = () => {
      for (const animation of document.getAnimations()) {
        const timing = animation.effect?.getTiming();
        if (timing && timing.iterations !== Infinity) {
          seen.push(Number(timing.duration));
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const longest = () =>
    page.evaluate(() =>
      Math.max(0, ...(window as unknown as { movements: number[] }).movements),
    );
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    await page.emulateMedia({ reducedMotion });
    await open(page);
    await click(row(page, "Jordan Lee"));
    await expect(box(page, "Jordan Lee")).toBeVisible();
    await send(page, "Jordan Lee", "On my way");
    await expect(log(page)).toContainText("On my way");
    if (reducedMotion === "reduce") {
      await click(button(page, /^Back/).or(row(page, BEACH)).first());
      expect(await longest()).toBeLessThanOrEqual(1);
    } else {
      // A sent message rises in 240ms; a phone's chat slides in over 300ms.
      await expect.poll(longest).toBeGreaterThanOrEqual(240);
    }
  }
});

test("Confirm the page without JavaScript says the page needs it", async ({
  browser,
  viewport,
}) => {
  // A context of its own: the shared page is checked with axe, which can't run
  // where scripts are off.
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport,
  });
  try {
    const page = await context.newPage();
    await page.goto(PAGE);
    // Found by tag: text locators skip everything inside <noscript>.
    const note = page.locator("noscript p").filter({ visible: true });
    await expect(note, "one note").toHaveCount(1);
    await expect(note).toHaveText(
      "This page needs JavaScript. Turn it on in your browser.",
    );
    // Nothing in the list can load, so it isn't drawn.
    await expect(list(page)).toBeHidden();
  } finally {
    await context.close();
  }
});

test("Confirm on a phone a chat opened by tapping puts focus on its name", async ({
  page,
}) => {
  test.skip(!isPhone(page), "A phone's chat takes the list's place");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await row(page, "Jordan Lee").tap();
  await expect(button(page, /^Jordan Lee/)).toBeFocused();
});

/**
 * A finger put down at the left edge of what `on` is part of and drawn to the
 * right. Returns how to move it (to a share of the screen's width) and lift it.
 */
async function finger(page: Page, on: Locator) {
  const target = (await on.elementHandle())!;
  const size = (await on.boundingBox())!;
  const width = page.viewportSize()!.width;
  let x = 5;
  const touch = (type: string) =>
    target.evaluate(
      (el, at) => {
        el.dispatchEvent(
          new PointerEvent(at.type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
            button: at.type === "pointermove" ? -1 : 0,
            buttons: at.type === "pointerup" ? 0 : 1,
            clientX: at.x,
            clientY: at.y,
          }),
        );
      },
      { type, x, y: size.y + size.height / 2 },
    );
  const start = await page.evaluate(() => performance.now());
  await touch("pointerdown");
  return {
    async to(share: number) {
      const end = width * share;
      const from = x;
      for (let step = 1; step <= 5; step++) {
        x = from + ((end - from) * step) / 5;
        await touch("pointermove");
      }
    },
    async lift() {
      // How fast the finger went counts too, so a whole second has to have
      // passed: then only how far it went decides.
      await page.waitForFunction(
        (since) => performance.now() - since >= 1_000,
        start,
      );
      await touch("pointerup");
    },
  };
}

test("Confirm on a phone swiping back from the left edge shows what's underneath and closes one thing at a time", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only a phone has the back swipe");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const width = page.viewportSize()!.width;
  // What's underneath counts though it can't be used yet.
  const under = {
    // Not counting hidden parts: with them, the row's name starts with the
    // photo's initials, not the person's name.
    row: row(page, "Jordan Lee"),
    box: page.getByRole("textbox", {
      name: "Message Jordan Lee",
      exact: true,
      includeHidden: true,
    }),
  };
  /** Swipes a little, which springs back, then far enough to close. */
  const swipeBack = async (
    header: Locator,
    beneath: Locator,
    stillOpen: () => Promise<void>,
    what: string,
  ) => {
    await arrived(page);
    // Followed as an element: what's underneath can have a button of the
    // same name once it shows.
    const held = (await header.elementHandle())!;
    const x = async () => (await held.boundingBox())!.x;
    const place = await x();

    const short = await finger(page, header);
    await short.to(0.2);
    await short.lift();
    await arrived(page);
    await expect.poll(x, `${what} springs back`).toBe(place);
    await stillOpen();

    const long = await finger(page, header);
    await long.to(0.5);
    await expect(beneath, `under ${what}`).toBeVisible();
    await expect
      .poll(x, `${what} follows the finger`)
      .toBeGreaterThan(place + width * 0.3);
    await shot(page, testInfo, `messages-swiping-${what.replaceAll(" ", "-")}`);
    await long.lift();
  };

  await open(page);
  await click(row(page, "Jordan Lee"));
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await click(button(page, /^Jordan Lee/));
  await expect(anyBox(page)).toHaveCount(0);

  await swipeBack(
    button(page, /^Back/),
    under.box,
    () => expect(anyBox(page)).toHaveCount(0),
    "the chat's page",
  );
  // Only the page closed: the chat is there, and the list isn't yet.
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await expect(row(page, "Jordan Lee")).toHaveCount(0);

  await swipeBack(
    button(page, /^Jordan Lee/),
    under.row,
    () => expect(box(page, "Jordan Lee")).toBeVisible(),
    "the chat",
  );
  await expect(row(page, "Jordan Lee")).toBeVisible();
  await expect(anyBox(page)).toHaveCount(0);
});

test("Confirm in New group only the members scroll, and ticking someone leaves their row where it was", async ({
  page,
}, testInfo) => {
  await open(page);
  await click(button(page, "New message"));
  await click(button(dialog(page), /^New group/));
  const members = dialog(page).getByRole("list", { name: "Members" });
  const tick = (name: string) =>
    members.getByRole("checkbox", { name: startsWith(name) });

  // Two from part-way down: the first brings the chosen people in above the
  // list, the second the group's name below it.
  await expect(tick("Member AE")).toBeVisible();
  await tick("Member AE").evaluate((el) =>
    el.scrollIntoView({ block: "center" }),
  );
  for (const name of ["Member AE", "Member AF"]) {
    await expect(tick(name)).toBeInViewport({ ratio: 1 });
    const place = await yOf(tick(name));
    await click(tick(name));
    await expect(tick(name)).toBeChecked();
    await expect
      .poll(async () => Math.abs((await yOf(tick(name))) - place), name)
      .toBeLessThanOrEqual(2);
  }
  const chosen = dialog(page).getByRole("list", { name: "Chosen" });
  const groupName = dialog(page).getByRole("textbox", { name: /^Group name/ });
  await expect(chosen.getByRole("listitem")).toHaveCount(2);
  await expect(groupName).toBeVisible();

  // Scrolls whatever scrolls the members, to its end.
  await members.evaluate((el) => {
    let target: Element | null = el;
    while (
      target &&
      !(
        target.scrollHeight > target.clientHeight + 1 &&
        /auto|scroll/.test(getComputedStyle(target).overflowY)
      )
    ) {
      target = target.parentElement;
    }
    target!.scrollTop = target!.scrollHeight;
  });
  await expect(members.getByRole("checkbox").last()).toBeInViewport();
  for (const stays of [
    chosen,
    memberSearch(page),
    groupName,
    dialog(page).getByRole("button", { name: "Start group" }),
  ]) {
    await expect(stays).toBeInViewport({ ratio: 0.99 });
  }
  await shot(page, testInfo, "messages-new-group-scrolled");
});

test("Confirm on a phone turned sideways the whole list scrolls, search and all", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "phone",
    "Sets a phone's size on its side",
  );
  await page.setViewportSize({ width: 844, height: 390 });
  await open(page);
  await expect(row(page, "Jordan Lee")).toBeVisible();
  const search = page.getByRole("searchbox", {
    name: "Search chats and people",
  });
  await expect(search).toBeInViewport();

  /** Scrolls whatever scrolls the list's rows to its end. */
  const toEnd = () =>
    rows(page)
      .last()
      .evaluate((el) => {
        let target: Element | null = el;
        while (
          target &&
          !(
            target.scrollHeight > target.clientHeight + 1 &&
            /auto|scroll/.test(getComputedStyle(target).overflowY)
          )
        ) {
          target = target.parentElement;
        }
        target ??= document.scrollingElement!;
        target.scrollTop = target.scrollHeight;
      });
  // Reaching the end loads more chats, until there are none.
  await expect
    .poll(async () => {
      await toEnd();
      return page.getByText("Loading more chats…").count();
    })
    .toBe(0);
  await toEnd();
  await expect(rows(page).last()).toBeInViewport();
  await expect(search).not.toBeInViewport();
  await shot(page, testInfo, "messages-sideways");
});

test("Confirm when older messages fail to load, the floating day never covers that or its Try again", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "long", moment: "older-failed" });
  await expect(anyBox(page)).toBeVisible();
  const failed = log(page).getByRole("alert");
  await expect
    .poll(async () => {
      await scrollLog(page, "top");
      return failed.count();
    })
    .toBe(1);
  await expect(failed).toContainText("Couldn't load older messages.");

  // From further down, where the day floats, back up to the top a little at a
  // time, looking at each place for the day over the line. The day lets taps
  // through, so it's where it's drawn that tells.
  const seen = await page
    .getByRole("group", { name: "Messages in this chat" })
    .evaluate(async (scroller) => {
      const drawn = () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => setTimeout(done)),
          ),
        );
      const covered: number[] = [];
      let floated = false;
      for (let top = 400; top >= 0; top -= 4) {
        scroller.scrollTop = top;
        await drawn();
        const line = scroller
          .querySelector('[role="log"] [role="alert"]')!
          .getBoundingClientRect();
        // The floating day is drawn beside what scrolls, not in it.
        const day = scroller.parentElement!.querySelector(
          ":scope > span[aria-hidden]",
        );
        if (!day) continue;
        floated = true;
        const over = day.getBoundingClientRect();
        const inSight = Math.max(
          line.top,
          scroller.getBoundingClientRect().top,
        );
        if (over.top < line.bottom && over.bottom > inSight) covered.push(top);
      }
      return { covered, floated };
    });
  expect(seen.floated, "the day floated on the way").toBe(true);
  expect(seen.covered, "scroll positions where the day covers it").toEqual([]);

  const again = button(failed, "Try again");
  await expect(again).toBeInViewport({ ratio: 1 });
  await shot(page, testInfo, "messages-older-failed-top");
  await click(again);
  await expect(failed).toContainText("Couldn't load older messages.");
});

test("Confirm on a tablet a toast coming and going moves nothing while the chat's messages have the focus", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Sets its own screen size.");
  await page.setViewportSize({ width: 834, height: 1112 });
  const remove = await unsentMessages(page, "jl", ["Never mind this one"]);
  const messages = page.getByRole("group", { name: "Messages in this chat" });
  await messages.focus();
  const watched = [messages, anyBox(page)];
  const start = (await messages.boundingBox())!;
  const before = await places(page, watched);

  // Clicked from the page, which leaves the focus where it is.
  await remove.evaluate((el: HTMLElement) => el.click());
  const shown = page.locator("[data-sonner-toast]");
  await expect(shown).toBeVisible();
  await settle(page, shown);
  await expect(messages).toBeFocused();
  await expectCameUpOver(shown, start);
  expect(await places(page, watched)).toEqual(before);

  await expect(shown).toHaveCount(0, { timeout: 15_000 });
  await settle(page);
  expect(await places(page, watched)).toEqual(before);
});

test("Confirm on a phone a toast over a button in the open chat, which a dialog has just given the focus back to, doesn't scroll the page behind the chat", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "The chat covers the page.");
  // A chat long enough that its last message is at the bottom of the screen.
  const remove = await unsentMessages(page, "long", [
    "Never mind this one",
    "Or this one",
  ]);
  const retry = button(page, "Try again").last();
  await retry.focus();
  const covered = await retry.elementHandle();
  const start = (await retry.boundingBox())!;
  const scrollY = () => page.evaluate(() => window.scrollY);
  const before = await scrollY();

  // The toast comes as soon as the focus is back, from a click in the page.
  await retry.evaluate(
    (el, del) => {
      el.addEventListener("focus", () => (del as HTMLElement).click(), {
        once: true,
      });
    },
    await remove.elementHandle(),
  );
  await button(page, "Add photos, a file, an event or a poll").evaluate(
    (el: HTMLElement) => el.click(),
  );
  const sheet = page.getByRole("dialog", { name: "Add to your message" });
  await expect(sheet).toBeVisible();
  // Asked of the button itself: the sheet hides what's behind it from roles.
  await expect
    .poll(() => covered!.evaluate((el) => el === document.activeElement))
    .toBe(false);
  await page.keyboard.press("Escape");
  const shown = page.locator("[data-sonner-toast]");
  await expect(shown).toBeVisible();
  await settle(page, shown);

  await expect(retry).toBeFocused();
  await expectCameUpOver(shown, start);
  // The page behind the chat had somewhere to scroll to.
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight -
        document.documentElement.clientHeight,
    ),
  ).toBeGreaterThan(before);
  expect(await scrollY()).toBe(before);
});

// ---- Reporting ----

const REPORTED = "Four with Noah, so everyone has a seat.";
const REASONS = [
  "Harassment or bullying",
  "Someone may be unsafe",
  "Spam or a scam",
  "Something else",
];
const HELP =
  "In danger: call 911. To talk to someone at any hour, about yourself or a friend, call or text 988.";

const menuitem = (page: Page, name: "Report" | "Reported") =>
  page.getByRole("menuitem", { name, exact: true });

/**
 * The button that opens what can be done with someone else's message: under it
 * after a tap on a phone, and beside it on a computer.
 */
async function optionsButton(page: Page, words: string) {
  const message = log(page).getByText(words, { exact: true });
  if (isPhone(page)) {
    const under = button(log(page), "Options");
    // A second tap would put it away again.
    if (!(await under.isVisible())) await click(message);
    return under;
  }
  await message.hover();
  const theirs = /^Options for .+ message/;
  return log(page)
    .locator("div")
    .filter({ has: page.getByText(words, { exact: true }) })
    .filter({ has: page.getByRole("button", { name: theirs }) })
    .last()
    .getByRole("button", { name: theirs });
}

async function report(page: Page, words: string) {
  await click(await optionsButton(page, words));
  await click(menuitem(page, "Report"));
  await expect(dialog(page)).toHaveAccessibleName("Report this message?");
}

const reason = (page: Page, name: string) =>
  dialog(page).getByRole("radio", { name, exact: true });
const note = (page: Page) =>
  dialog(page).getByRole("textbox", { name: /^Anything they should know/ });

test("Confirm someone else's message can be reported with one of four reasons, and then says Reported", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await report(page, REPORTED);
  await expect(dialog(page)).toContainText(REPORTED);
  await expect(dialog(page)).toContainText(/What.s wrong\?/);
  await expect(dialog(page).getByRole("radio")).toHaveCount(REASONS.length);
  for (const name of REASONS) await expect(reason(page, name)).toBeVisible();
  await expect(dialog(page)).toContainText(
    /The executive board and admins get this message, the 10 before it \(yours included\), any photos and files in them, and your name\. Jordan isn.t told, even if they.re on the board\. If someone is in danger, call 911\./,
  );
  await expect(dialog(page).getByText("Help right now")).toHaveCount(0);
  await shot(page, testInfo, "messages-report");

  await click(button(dialog(page), "Send report"));
  await expect(dialog(page).getByText(/Choose what.s wrong\./)).toBeVisible();
  await expect(dialog(page)).toHaveAccessibleName("Report this message?");

  await click(reason(page, "Someone may be unsafe"));
  await expect(dialog(page).getByText("Help right now")).toBeVisible();
  await expect(dialog(page)).toContainText(HELP);
  await shot(page, testInfo, "messages-report-unsafe");
  await click(reason(page, "Harassment or bullying"));
  await expect(dialog(page).getByText("Help right now")).toHaveCount(0);
  await note(page).fill("Third zindle this week");
  await click(button(dialog(page), "Send report"));

  await expect(dialog(page)).toHaveAccessibleName("Report sent");
  await expect(dialog(page)).toContainText(
    "The executive board and admins were told. One of them will look at it and may contact you.",
  );
  await shot(page, testInfo, "messages-report-sent");
  await click(button(dialog(page), "Done"));
  await expect(dialog(page)).toHaveCount(0);

  await click(await optionsButton(page, REPORTED));
  await expect(menuitem(page, "Report")).toHaveCount(0);
  await click(menuitem(page, "Reported"));
  await expect(dialog(page)).toHaveAccessibleName("You reported this message");
  await expect(dialog(page)).toContainText(
    "The executive board and admins have it. One of them will look at it and may contact you.",
  );
  await expect(dialog(page).getByRole("radio")).toHaveCount(0);
  await shot(page, testInfo, "messages-already-reported");
  await click(button(dialog(page), "Done"));
  await expect(dialog(page)).toHaveCount(0);
});

test("Confirm after reporting a message you can block its sender, and aren't asked about someone already blocked", async ({
  page,
}, testInfo) => {
  const blockToo = () => button(dialog(page), "Block Jordan too");
  const sendReport = async () => {
    await click(reason(page, "Spam or a scam"));
    await click(button(dialog(page), "Send report"));
    await expect(dialog(page)).toHaveAccessibleName("Report sent");
    await expect(button(dialog(page), "Done")).toBeVisible();
  };
  await open(page, { chat: "jl" });
  await report(page, REPORTED);
  await sendReport();
  await expect(blockToo()).toBeVisible();
  await shot(page, testInfo, "messages-report-sent-block");

  await click(blockToo());
  await expect(dialog(page)).toContainText("Block Jordan Lee?");
  await expect(button(dialog(page), "Cancel")).toBeVisible();
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByText(
      "Blocked Jordan. You can unblock them in Settings, under Privacy.",
      { exact: true },
    ),
  ).toBeVisible();

  // A phone still has the options out under the first message.
  if (isPhone(page) && (await button(log(page), "Options").isVisible())) {
    await click(log(page).getByText(REPORTED, { exact: true }));
  }
  await report(page, "Yep, bringing the good camera.");
  await sendReport();
  await expect(blockToo()).toHaveCount(0);
});

test("Confirm your own message has no Report among its options", async ({
  page,
}) => {
  await open(page, { chat: "jl" });
  // Someone else's has it.
  await click(await optionsButton(page, REPORTED));
  await expect(menuitem(page, "Report")).toBeVisible();

  await open(page, { chat: "jl" });
  const own = log(page).getByText("I count three so far.", { exact: true });
  let options: Locator;
  if (isPhone(page)) {
    await click(own);
    options = button(log(page), "Options");
  } else {
    await own.hover();
    options = button(log(page), /^Options for your message/).last();
  }
  if ((await options.count()) > 0) {
    await click(options);
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(menuitem(page, "Report")).toHaveCount(0);
  }
});

test("Confirm someone else's deleted message can still be reported without showing its words, and your own deleted one has no options", async ({
  page,
}, testInfo) => {
  const remove = (from: string, message: string) =>
    happen(page, { kind: "delete", chat: "jl", from, message });
  const gone = log(page).getByText("Message deleted", { exact: true });
  await open(page, { chat: "jl" });
  await expect(log(page).getByText(REPORTED, { exact: true })).toBeVisible();
  await remove("jl", REPORTED);
  await expect(gone).toBeVisible();

  await click(await optionsButton(page, "Message deleted"));
  await expect(page.getByRole("menuitem")).toHaveText(["Report"]);
  // Nor any reactions, which the same menu holds as buttons.
  await expect(page.getByRole("menu")).not.toContainText("👍");
  await click(menuitem(page, "Report"));
  await expect(dialog(page)).toHaveAccessibleName("Report this message?");
  await expect(dialog(page)).toContainText(
    "This message was deleted. It can still be sent with your report.",
  );
  await expect(dialog(page)).not.toContainText(REPORTED);
  await shot(page, testInfo, "messages-report-deleted");
  await click(reason(page, "Harassment or bullying"));
  await click(button(dialog(page), "Send report"));
  await expect(dialog(page)).toHaveAccessibleName("Report sent");
  await click(button(dialog(page), "Done"));
  await expect(dialog(page)).toHaveCount(0);
  await click(await optionsButton(page, "Message deleted"));
  await expect(menuitem(page, "Reported")).toBeVisible();
  await expect(menuitem(page, "Report")).toHaveCount(0);

  await open(page, { chat: "jl" });
  const mine = "I count three so far.";
  await expect(log(page).getByText(mine, { exact: true })).toBeVisible();
  await remove("ak", mine);
  const deleted = log(page).getByText("You deleted this message.", {
    exact: true,
  });
  await expect(deleted).toBeVisible();
  if (isPhone(page)) {
    await click(deleted);
    await expect(button(log(page), "Options")).toHaveCount(0);
  } else {
    await deleted.click({ button: "right" });
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("Confirm a report that can't be sent says so and keeps what was chosen and typed", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl", moment: "report-fails" });
  await report(page, REPORTED);
  await click(reason(page, "Spam or a scam"));
  await note(page).fill("It keeps selling me gloop");
  await click(button(dialog(page), "Send report"));
  await expect(
    page.getByText(/Couldn.t send the report\. Try again\./),
  ).toBeVisible();
  await expect(dialog(page)).toHaveAccessibleName("Report this message?");
  await expect(reason(page, "Spam or a scam")).toBeChecked();
  await expect(note(page)).toHaveValue("It keeps selling me gloop");
  await expect(button(dialog(page), "Send report")).toBeEnabled();
  await shot(page, testInfo, "messages-report-failed");
});

test("Confirm a group's name, photo and description can be reported from its page", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "formal" });
  await click(button(page, /^Spring formal/));
  await click(page.getByRole("tab", { name: "Settings", exact: true }));
  await click(button(page, /^Report( the name, photo or description)?$/));
  await expect(dialog(page)).toHaveAccessibleName("Report this group?");
  await expect(dialog(page)).toContainText("Spring formal");
  await expect(dialog(page)).toContainText(
    "Venue, music and tickets for April 17.",
  );
  await expect(dialog(page).getByRole("radio")).toHaveCount(REASONS.length);
  await expect(dialog(page)).toContainText(
    "The executive board and admins get",
  );
  await checkAccessibility(page);
  await shot(page, testInfo, "messages-report-group");
  await click(button(dialog(page), "Send report"));
  await expect(dialog(page).getByText(/Choose what.s wrong\./)).toBeVisible();
  await click(reason(page, "Something else"));
  await click(button(dialog(page), "Send report"));
  await expect(dialog(page)).toHaveAccessibleName("Report sent");
  await expect(button(dialog(page), /^Block /)).toHaveCount(0);
  await click(button(dialog(page), "Done"));
  await expect(dialog(page)).toHaveCount(0);
});

test("Confirm the report dialog passes accessibility checks in light and dark, and fits with a very long word and large text", async ({
  page,
}, testInfo) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, { chat: "jl" });
    await report(page, REPORTED);
    await click(reason(page, "Someone may be unsafe"));
    await checkAccessibility(page);
    await click(button(dialog(page), "Send report"));
    await expect(dialog(page)).toHaveAccessibleName("Report sent");
    await checkAccessibility(page);
  }

  const word = "zindleblorp".repeat(16);
  await open(page, { chat: "jl" });
  await expect(box(page, "Jordan Lee")).toBeVisible();
  await happen(page, { kind: "receive", chat: "jl", from: "jl", text: word });
  await report(page, word);
  const fits = async (what: string) => {
    expect(await sidewaysScroll(page), what).toBe(0);
    expect(
      await dialog(page).evaluate((el) => el.scrollWidth - el.clientWidth),
      what,
    ).toBeLessThanOrEqual(0);
    await shot(page, testInfo, what);
  };
  await fits("messages-report-long-word");
  if (isPhone(page)) {
    await page.setViewportSize({ width: 320, height: 700 });
    await enlarge(page, "page");
    await fits("messages-report-320-large");
    expect(await cutShort(dialog(page))).toEqual([]);
    await button(dialog(page), "Send report").scrollIntoViewIfNeeded();
    await expect(button(dialog(page), "Send report")).toBeInViewport();
  }
});

test("Confirm a message can be reported by keyboard, and Escape puts focus back", async ({
  page,
}) => {
  test.skip(isPhone(page), "A keyboard is used with a computer");
  await open(page, { chat: "jl" });
  const options = await optionsButton(page, REPORTED);
  const openByKeyboard = async () => {
    await options.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    const item = menuitem(page, "Report");
    await expect(item).toBeVisible();
    for (let i = 0; i < 10; i++) {
      if (await item.evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveAccessibleName("Report this message?");
  };
  const tabTo = async (target: Locator) => {
    for (let i = 0; i < 15; i++) {
      if (await target.evaluate((el) => el === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    await expect(target).toBeFocused();
  };

  await openByKeyboard();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(options).toBeFocused();

  await openByKeyboard();
  await tabTo(reason(page, REASONS[0]!));
  await page.keyboard.press("Space");
  await expect(reason(page, REASONS[0]!)).toBeChecked();
  await tabTo(note(page));
  await page.keyboard.type("Typed without a mouse");
  await tabTo(button(dialog(page), "Send report"));
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveAccessibleName("Report sent");
});

test("Confirm New message shows No members match only once what was typed matches nobody, even when there is no one else to message", async ({
  page,
}, testInfo) => {
  // The stand-in's "no-one-else" moment leaves Alex Kim the only member, and
  // Alex is always listed in New message as "Alex Kim (You)".
  await open(page, { moment: "no-one-else" });
  await click(button(page, "New message"));
  await expect(memberSearch(page)).toBeVisible();
  await expect(button(dialog(page), /^New group/)).toBeVisible();
  const members = dialog(page).getByRole("list", { name: "Members" });
  await expect(members.getByRole("button")).toHaveCount(1);
  await expect(members.getByRole("button")).toContainText("Alex Kim (You)");
  await expect(dialog(page).getByText(/No members match/)).toHaveCount(0);
  await shot(page, testInfo, "messages-new-message-no-empty-search-text");

  await memberSearch(page).fill("zzzz");
  await expect(
    dialog(page).getByText(/No members match .zzzz.\./),
  ).toBeVisible();

  await memberSearch(page).fill("");
  await expect(dialog(page).getByText(/No members match/)).toHaveCount(0);
  await memberSearch(page).fill("   ");
  await expect(dialog(page).getByText(/No members match/)).toHaveCount(0);
});

test("Confirm the New message search field's whole focus ring shows, not cut off by the dialog's scrolling area", async ({
  page,
}, testInfo) => {
  await open(page);
  await click(button(page, "New message"));
  const search = memberSearch(page);
  await expect(search).toBeVisible();
  await search.focus();
  await expect(search).toBeFocused();

  const fit = await search.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const outline =
      style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth) || 0;
    const offset = outline ? parseFloat(style.outlineOffset) || 0 : 0;
    // The ring is at least the 2px the design draws, whether it is an
    // outline or a box shadow.
    const reach = Math.max(2, outline + Math.max(offset, 0));
    const ring = {
      top: box.top - reach,
      left: box.left - reach,
      right: box.right + reach,
      bottom: box.bottom + reach,
    };
    const clippers: {
      top: number;
      left: number;
      right: number;
      bottom: number;
    }[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) {
        const r = p.getBoundingClientRect();
        clippers.push({
          top: r.top,
          left: r.left,
          right: r.right,
          bottom: r.bottom,
        });
      }
      if (p.getAttribute("role") === "dialog") break;
    }
    return { ring, clippers };
  });

  for (const c of fit.clippers) {
    expect(fit.ring.top).toBeGreaterThanOrEqual(c.top);
    expect(fit.ring.left).toBeGreaterThanOrEqual(c.left);
    expect(fit.ring.right).toBeLessThanOrEqual(c.right);
    expect(fit.ring.bottom).toBeLessThanOrEqual(c.bottom);
  }
  await shot(page, testInfo, "messages-new-message-search-focus-ring");
});
