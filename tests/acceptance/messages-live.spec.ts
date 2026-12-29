// Messages between real signed-in members, against the messages service running
// beside HQ. Each member has a browser of their own.
import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page, TestInfo } from "@playwright/test";
import { and, eq, isNull } from "drizzle-orm";
import { CLOSED } from "../../lib/messages/contract.ts";
import { getDb } from "../../server/db/index.ts";
import {
  chatMembers,
  chats,
  events as eventTable,
  eventSignUps,
  eventWaitlist,
  grants,
  groups,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  sessions,
} from "../../server/db/schema.ts";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { AUDIENCE_PICKER } from "./audience-picker-helpers";
import { makeAudienceEvent } from "./events-helpers";
import {
  anyBox,
  box,
  browserFor,
  changePeople,
  closeBrowsers,
  controlAttention,
  deliverAccessEnded,
  expectCount,
  follow,
  gate,
  liveChat,
  liveMember,
  log,
  madeUpService,
  messagesLink,
  openChat,
  row,
  said,
  send,
  setAttention,
  shown,
  startsWith,
  switchTo,
  tellChat,
  tokenRequests,
  watch,
  write,
} from "./messages-live-helpers";
import { sql } from "./message-reports-helpers";
import { signIn } from "../support/auth";
import { THIS_TERM } from "./roster-helpers";
import { enlarge } from "./large-text-helpers";
import {
  SEEDED,
  click,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";
import { confirmPathFor, newAddress } from "./sign-in-email-change-helpers";
import {
  expectGone,
  expectNotOnScreen,
  signInHeading,
  signOut,
} from "./sign-out-helpers";
import {
  PASSWORD,
  expectNotStored,
  expectStored,
  fillSignIn,
} from "./signed-out-helpers";

needsDatabase();
test.beforeEach(() => test.setTimeout(120_000));
test.afterEach(closeBrowsers);

const SIGNED_OUT_BAND = "You're signed out.";
const LOST = "Couldn't reconnect.";
const tryAgain = (page: Page) =>
  page
    .getByRole("button", { name: "Try again", exact: true })
    .filter({ visible: true })
    .first();

/** Moves the page's clock on in steps until this holds, letting the network answer between them. */
const advanceUntil = (page: Page, holds: () => Promise<boolean>, step = 500) =>
  expect
    .poll(
      async () => {
        await page.clock.runFor(step);
        return holds();
      },
      { timeout: 60_000, intervals: [100] },
    )
    .toBe(true);

const signOutHere = (page: Page, lastName: string) =>
  signOut(
    page,
    isPhone(page) ? "the menu drawer" : "the account menu",
    lastName,
  );

test("Confirm a message reaches the other member at once, with its count on the menu, and arrives in every tab of whoever sent it", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);

  await b.page.goto("/");
  await expectCount(b.page, 0);
  await a.page.goto("/messages");
  await click(a.page.getByRole("button", { name: "New message", exact: true }));
  const dialog = a.page.getByRole("dialog");
  await dialog
    .getByRole("searchbox", { name: "Search members" })
    .or(dialog.getByRole("textbox", { name: "Search members" }))
    .or(dialog.getByRole("combobox", { name: "Search members" }))
    .fill(bob.lastName);
  await click(dialog.getByRole("button", { name: startsWith(bob.name) }));
  await expect(box(a.page, bob.name)).toBeVisible();
  await expect(a.page).toHaveURL(/\/messages\/[0-9a-f-]{36}$/);
  const second = await a.context.newPage();
  await second.goto(a.page.url());
  await expect(box(second, bob.name)).toBeVisible();

  await send(a.page, bob.name, "Are you coming on Saturday?");
  await expect(said(second, "Are you coming on Saturday?")).toBeVisible();
  await expect(said(a.page, "Are you coming on Saturday?")).toHaveCount(1);
  await expectCount(b.page, 1);
  await shot(b.page, testInfo, "messages-live-count-on-home");

  await follow(b.page, "Messages");
  await expect(row(b.page, alice.name)).toContainText(
    "Are you coming on Saturday?",
  );
  await expect(row(b.page, alice.name)).toHaveAccessibleName(/1 unread/);
  await click(row(b.page, alice.name));
  await expect(said(b.page, "Are you coming on Saturday?")).toBeVisible();
  await send(b.page, alice.name, "Yes, I'll drive.");
  for (const tab of [a.page, second]) {
    await expect(said(tab, "Yes, I'll drive.")).toBeVisible();
  }
  await shot(a.page, testInfo, "messages-live-reply");
});

test("Confirm the count is of chats with something unread, on the tab, the rail and the menu row", async ({
  browser,
}, testInfo) => {
  const [bob, alice, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const first = await liveChat(alice, bob);
  const other = await liveChat(carol, bob);
  const b = await browserFor(browser, testInfo, bob);
  await b.page.goto("/");
  await expectCount(b.page, 0);

  const a = await browserFor(browser, testInfo, alice);
  await openChat(a.page, first.id, bob.name);
  await send(a.page, bob.name, "One");
  await send(a.page, bob.name, "Two");
  await expectCount(b.page, 1);
  const c = await browserFor(browser, testInfo, carol);
  await openChat(c.page, other.id, bob.name);
  await send(c.page, bob.name, "Three");
  await expectCount(b.page, 2);

  if (isPhone(b.page)) {
    const drawer = await openMenu(b.page);
    await expect(drawer.getByRole("link", { name: /^Messages/ })).toContainText(
      "2",
    );
  } else {
    await expect(messagesLink(b.page)).toContainText("2");
    await b.page.setViewportSize({ width: 768, height: 900 });
    await expect(
      b.page
        .getByRole("navigation", { name: "Main pages" })
        .getByRole("link", { name: /^Messages/ }),
    ).toHaveAccessibleName("Messages, 2 unread");
  }
  await shot(b.page, testInfo, "messages-live-count");
});

test("Confirm no count shows until it's known, and more than 99 chats show 99+", async ({
  browser,
}, testInfo) => {
  const bob = await liveMember();
  const b = await browserFor(browser, testInfo, bob);
  const service = await madeUpService(b.page, bob.id, 100, [{ unread: 1 }]);
  await b.page.goto("/");
  await expect.poll(service.asked).toBe(true);
  await expect(messagesLink(b.page)).toHaveAccessibleName("Messages");
  await expect(messagesLink(b.page)).not.toContainText(/\d/);
  service.answer();
  await expectCount(b.page, "99+");
  await expect(messagesLink(b.page)).toContainText("99+");

  const again = await b.context.newPage();
  const fewer = await madeUpService(again, bob.id, 99, [{ unread: 1 }]);
  fewer.answer();
  await again.goto("/");
  await expectCount(again, 99);
});

test("Confirm a muted chat, archived or not, never adds to the count", async ({
  browser,
}, testInfo) => {
  const bob = await liveMember();
  const b = await browserFor(browser, testInfo, bob);
  const service = await madeUpService(b.page, bob.id, 1, [
    { unread: 1 },
    { unread: 3, muted: true },
    { unread: 2, muted: true, archived: true },
    { unread: 0 },
  ]);
  service.answer();
  await b.page.goto("/");
  await expectCount(b.page, 1);
  service.message(1);
  service.message(2);
  // A later one that does count shows the two before it were taken in.
  service.message(3);
  await expectCount(b.page, 2);
});

test("Confirm Try again on a message that wasn't answered never puts it there twice", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);

  let lost = false;
  line.lose = (event) => {
    if (event.type !== "sent" || lost) return false;
    return (lost = true);
  };
  await write(a.page, bob.name, "Only once, please");
  await expect(said(b.page, "Only once, please")).toBeVisible();
  await advanceUntil(a.page, () => a.page.getByText("Not sent.").isVisible());
  await click(tryAgain(a.page));
  await expect(a.page.getByText("Not sent.")).toHaveCount(0);
  await expect(a.page.getByText("Sending…")).toHaveCount(0);

  const sends = line.sent.filter((frame) => frame.type === "send");
  expect(sends).toHaveLength(2);
  expect(sends[1]!.messageId).toBe(sends[0]!.messageId);
  for (const page of [a.page, b.page]) {
    await expect(said(page, "Only once, please")).toHaveCount(1);
    await page.reload();
    await expect(said(page, "Only once, please")).toHaveCount(1);
  }
});

test("Confirm a message is marked read only while its chat is open, the page visible and its window focused", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  await openChat(a.page, chat.id, bob.name);
  // Bob's other computer, which only shows the count.
  const elsewhere = await browserFor(browser, testInfo, bob);
  await elsewhere.page.goto("/");
  const b = await browserFor(browser, testInfo, bob);
  await controlAttention(b.page);
  const mine = watch(b.page);
  await openChat(b.page, chat.id, alice.name);
  const reads = () => mine.sent.filter((frame) => frame.type === "read").length;

  await setAttention(b.page, { visible: false, focused: false });
  await send(a.page, bob.name, "While it's hidden");
  await expect(said(b.page, "While it's hidden")).toBeVisible();
  await expectCount(elsewhere.page, 1);
  await setAttention(b.page, { visible: true, focused: false });
  await send(a.page, bob.name, "While another window has focus");
  await expect(said(b.page, "While another window has focus")).toBeVisible();
  expect(reads(), "nothing was marked read").toBe(0);
  await expectCount(elsewhere.page, 1);

  await setAttention(b.page, { visible: true, focused: true });
  await expect.poll(reads).toBeGreaterThan(0);
  await expectCount(elsewhere.page, 0);

  if (isPhone(b.page)) {
    await click(b.page.getByRole("button", { name: /^Back/ }));
  } else {
    await b.page.goto("/messages");
  }
  await expect(row(b.page, alice.name)).toBeVisible();
  const before = reads();
  await send(a.page, bob.name, "While it isn't open");
  await expect(row(b.page, alice.name)).toContainText("While it isn't open");
  await expectCount(elsewhere.page, 1);
  expect(reads()).toBe(before);
});

test("Confirm with no connection the band shows, and messages wait and go in order on reconnecting", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);

  line.hold();
  await a.context.setOffline(true);
  await line.drop(1001);
  await expect(
    shown(a.page, "You're offline. Messages send when you reconnect."),
  ).toBeVisible();
  await write(a.page, bob.name, "First while offline");
  await write(a.page, bob.name, "Second while offline");
  await expect(
    a.page.getByRole("log").getByText("Waiting to send"),
  ).toHaveCount(2);
  await expect(said(b.page, "First while offline")).toHaveCount(0);
  await shot(a.page, testInfo, "messages-live-offline");

  await line.allow();
  await a.context.setOffline(false);
  await expect(said(b.page, "Second while offline")).toBeVisible({
    timeout: 20_000,
  });
  await expect(a.page.getByText("Waiting to send")).toHaveCount(0);
  await expect(a.page.getByText(/You.re offline/)).toHaveCount(0);
  for (const page of [a.page, b.page]) {
    await expect(said(page, "First while offline")).toHaveCount(1);
    await expect(said(page, "Second while offline")).toHaveCount(1);
    await expect(page.getByRole("log")).toContainText(
      /First while offline[\s\S]*Second while offline/,
    );
  }
});

// Everyone in a chat sees messages in the order they reached the service, for
// good, so one that was on its way when the connection broke has to get there
// before those written while it was gone.
for (const { what, arrived } of [
  { what: "one that never arrived", arrived: false },
  { what: "one that arrived with its answer lost", arrived: true },
]) {
  test(`Confirm ${what} and those written while the connection was gone are there once each, in the order written`, async ({
    browser,
  }, testInfo) => {
    const [alice, bob] = [await liveMember(), await liveMember()];
    const chat = await liveChat(alice, bob);
    const b = await browserFor(browser, testInfo, bob);
    await openChat(b.page, chat.id, alice.name);
    const a = await browserFor(browser, testInfo, alice);
    const line = await gate(a.page);
    await openChat(a.page, chat.id, bob.name);
    const texts = [
      "Number one, on its way",
      "Number two, written offline",
      "Number three, written offline",
    ] as const;
    const [one, two, three] = texts;

    // Lost on the way there, or lost on the way back.
    let lost = false;
    const once = (matches: boolean) => {
      if (!matches || lost) return false;
      return (lost = true);
    };
    if (arrived) line.lose = (event) => once(event.type === "sent");
    else line.loseSent = (command) => once(command.type === "send");
    await write(a.page, bob.name, one);
    await expect.poll(() => lost, "it was lost").toBe(true);
    await expect(said(b.page, one)).toHaveCount(arrived ? 1 : 0);

    line.hold();
    await a.context.setOffline(true);
    await line.drop(1001);
    await expect(
      shown(a.page, "You're offline. Messages send when you reconnect."),
    ).toBeVisible();
    await write(a.page, bob.name, two);
    await write(a.page, bob.name, three);
    await expect(
      a.page.getByRole("log").getByText("Waiting to send"),
    ).toHaveCount(3);
    await expect(said(b.page, two)).toHaveCount(0);

    await line.allow();
    await a.context.setOffline(false);
    await expect(said(b.page, three)).toBeVisible({ timeout: 20_000 });
    await expect(a.page.getByText("Waiting to send")).toHaveCount(0);
    await expect(a.page.getByText("Sending…")).toHaveCount(0);

    // The one not answered goes again, as itself, ahead of the others.
    const sends = line.sent.filter((frame) => frame.type === "send");
    expect(sends.map((frame) => frame.text)).toEqual([one, one, two, three]);
    expect(sends[1]!.messageId).toBe(sends[0]!.messageId);

    const inOrder = new RegExp(texts.join("[\\s\\S]*"));
    const check = async () => {
      for (const page of [a.page, b.page]) {
        for (const text of texts) {
          await expect(said(page, text)).toHaveCount(1);
        }
        await expect(page.getByRole("log")).toContainText(inOrder);
      }
    };
    await check();
    await shot(b.page, testInfo, "messages-live-order-after-a-break");
    await a.page.reload();
    await b.page.reload();
    await check();
  });
}

test("Confirm a message still waiting to be sent survives a reload and goes once", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);

  line.hold();
  await line.drop(1001);
  await write(a.page, bob.name, "Kept over a reload");
  await expect(
    a.page.getByRole("log").getByText("Waiting to send"),
  ).toBeVisible();
  await a.page.reload();
  await line.allow();
  await expect(said(b.page, "Kept over a reload")).toBeVisible({
    timeout: 20_000,
  });
  await expect(said(a.page, "Kept over a reload")).toHaveCount(1);
  await b.page.reload();
  await expect(said(b.page, "Kept over a reload")).toHaveCount(1);
});

test("Confirm a connection closed as lost is opened again at once, and Reconnecting shows only after 3 seconds", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);
  await a.page.clock.pauseAt(new Date(Date.now() + 2_000));

  line.hold();
  const before = line.attempts.length;
  await line.drop(1001);
  await advanceUntil(a.page, async () => line.attempts.length > before, 50);
  await send(b.page, alice.name, "Said during the gap");
  await a.page.clock.runFor(2_000);
  await expect(a.page.getByText("Reconnecting…")).toHaveCount(0);
  await a.page.clock.runFor(1_500);
  await expect(shown(a.page, "Reconnecting…")).toBeVisible();
  await shot(a.page, testInfo, "messages-live-reconnecting");

  await line.allow();
  await advanceUntil(a.page, () =>
    said(a.page, "Said during the gap").isVisible(),
  );
  await expect(a.page.getByText("Reconnecting…")).toHaveCount(0);
  await expect(said(a.page, "Said during the gap")).toHaveCount(1);
});

test("Confirm a hidden tab whose connection drops reconnects only once it's visible", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  await controlAttention(a.page);
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);

  await setAttention(a.page, { visible: false, focused: false });
  const before = line.attempts.length;
  await line.drop(1001);
  await a.page.clock.runFor(10 * 60_000);
  await send(b.page, alice.name, "While you were away");
  expect(line.attempts.length, "tried while hidden").toBe(before);

  await setAttention(a.page, { visible: true, focused: true });
  await advanceUntil(a.page, () =>
    said(a.page, "While you were away").isVisible(),
  );
  expect(line.open()).toBe(1);
});

test("Confirm a tab the service keeps refusing tries 5 times, asks HQ for at most 5 tokens in an hour, never says you're signed out, and Try again works once it's let in", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  const tokens = tokenRequests(a.page);
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);

  line.refuse();
  const before = line.attempts.length;
  await line.drop(1001);
  await advanceUntil(a.page, () => shown(a.page, LOST).isVisible(), 5_000);
  await expect(tryAgain(a.page)).toBeVisible();
  const tried = line.attempts.length - before;
  expect(tried).toBeGreaterThanOrEqual(5);
  expect(tried).toBeLessThanOrEqual(6);
  await shot(a.page, testInfo, "messages-live-lost");

  await a.page.clock.runFor(60 * 60_000);
  await expect(shown(a.page, LOST)).toBeVisible();
  expect(line.attempts.length - before, "it stopped").toBe(tried);
  expect(tokens.length, "tokens asked for").toBeLessThanOrEqual(5);
  await expect(a.page.getByText(/You.re signed out/)).toHaveCount(0);
  await expect(signInHeading(a.page)).toHaveCount(0);

  await send(b.page, alice.name, "Still there?");
  await line.allow();
  await click(tryAgain(a.page));
  await advanceUntil(a.page, () => said(a.page, "Still there?").isVisible());
  await expect(a.page.getByText(LOST)).toHaveCount(0);
});

test("Confirm while messages are paused a tab waits until they're back, keeping what was typed, and connects by itself", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  const tokens = tokenRequests(a.page);
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);
  await box(a.page, bob.name).fill("Typed before the pause");

  const until = Date.now() + 30 * 60_000;
  await a.page.route("**/v1/status", (route) =>
    route.fulfill({
      json: { ok: true, pausedUntil: until },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  line.say({ type: "paused", until });
  line.refuse();
  await line.drop(4005);
  const paused =
    /Messages are paused until \d{1,2}:\d{2} [AP]M\. HQ reached today.s limit for messages\. What you typed is kept\./;
  await expect(shown(a.page, paused)).toBeVisible();
  await expect(anyBox(a.page)).toHaveCount(0);
  const [attempts, asked] = [line.attempts.length, tokens.length];
  await a.page.clock.runFor(28 * 60_000);
  await expect(shown(a.page, paused)).toBeVisible();
  await expect(a.page.getByText(LOST)).toHaveCount(0);
  expect(line.attempts.length, "tried while paused").toBe(attempts);
  expect(tokens.length, "asked HQ while paused").toBe(asked);
  await shot(a.page, testInfo, "messages-live-paused");

  await send(b.page, alice.name, "Back again");
  await a.page.unroute("**/v1/status");
  await line.allow();
  await advanceUntil(
    a.page,
    () => said(a.page, "Back again").isVisible(),
    10_000,
  );
  await expect(box(a.page, bob.name)).toHaveValue("Typed before the pause");
});

test("Confirm what's typed and not sent is still there after moving to another chat or page, and goes when the tab is closed or the member signs out", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const chat = await liveChat(alice, bob);
  await liveChat(alice, carol);
  const a = await browserFor(browser, testInfo, alice);
  const typed = `Not sent yet ${randomUUID()}`;
  await openChat(a.page, chat.id, bob.name);
  await box(a.page, bob.name).fill(typed);

  await switchTo(a.page, carol.name);
  await expect(box(a.page, carol.name)).toHaveValue("");
  await switchTo(a.page, bob.name);
  await expect(box(a.page, bob.name)).toHaveValue(typed);

  if (isPhone(a.page)) {
    await click(a.page.getByRole("button", { name: /^Back/ }));
  }
  await follow(a.page, "Events");
  await expect(a.page).toHaveURL(/\/events/);
  await follow(a.page, "Messages");
  await expect(row(a.page, bob.name)).toContainText("Draft:");
  await click(row(a.page, bob.name));
  await expect(box(a.page, bob.name)).toHaveValue(typed);
  await a.page.reload();
  await expect(box(a.page, bob.name)).toHaveValue(typed);
  await shot(a.page, testInfo, "messages-live-draft");

  await a.page.close();
  const next = await a.context.newPage();
  await openChat(next, chat.id, bob.name);
  await expect(box(next, bob.name)).toHaveValue("");

  await box(next, bob.name).fill(typed);
  await next.goto("/");
  await signOutHere(next, alice.lastName);
  await expectGone(next, [typed]);
  await fillSignIn(next, alice);
  await expect(signInHeading(next)).toHaveCount(0);
  await openChat(next, chat.id, bob.name);
  await expect(box(next, bob.name)).toHaveValue("");
});

test("Confirm signing out in one tab closes every tab's connection, clears what was typed and takes the messages off screen, while another device stays connected", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const first = await liveChat(alice, bob);
  const other = await liveChat(alice, carol);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, first.id, alice.name);
  await send(b.page, alice.name, "Private words from Bob");

  const here = await browserFor(browser, testInfo, alice);
  const phone = await browserFor(browser, testInfo, alice);
  const stays = watch(phone.page);
  await openChat(phone.page, first.id, bob.name);

  const one = here.page;
  const two = await here.context.newPage();
  const tabs = [await gate(one), await gate(two)];
  const typed = [
    `Typed in one ${randomUUID()}`,
    `Typed in two ${randomUUID()}`,
  ];
  await openChat(two, other.id, carol.name);
  await box(two, carol.name).fill(typed[1]!);
  await openChat(one, first.id, bob.name);
  await box(one, bob.name).fill(typed[0]!);
  // To Home inside the app, so the tab keeps the one connection it has.
  if (isPhone(one)) {
    await click(one.getByRole("button", { name: /^Back/ }));
  }
  await follow(one, "Home");
  await expect(one).toHaveURL((url) => url.pathname === "/");
  for (const tab of tabs) {
    expect(tab.attempts).toHaveLength(1);
    expect(tab.open()).toBe(1);
    expect(await tab.closedByPage()).toBe(0);
  }

  // The service closes a signed-out session's connections too. Kept from these
  // tabs, so that only their own closing counts.
  for (const tab of tabs) tab.deafen();
  await signOutHere(one, alice.lastName);
  await expect(signInHeading(two)).toBeVisible();
  for (const tab of tabs) {
    await expect.poll(tab.closedByPage).toBe(1);
    // A connection given up on would have been closed too, then tried again.
    expect(tab.attempts).toHaveLength(1);
  }
  for (const page of [one, two]) {
    await expectGone(page, typed);
    await expectNotOnScreen(page, [...typed, "Private words from Bob"]);
  }
  await two.goBack();
  await expectNotOnScreen(two, [...typed, "Private words from Bob"]);
  expect(tabs[1]!.open()).toBe(0);
  await shot(two, testInfo, "messages-live-signed-out-other-tab");

  await send(b.page, alice.name, "Still reaching your phone");
  await expect(said(phone.page, "Still reaching your phone")).toBeVisible();
  expect(stays.sockets).toHaveLength(1);
  expect(stays.open()).toBe(1);
});

/** Alice on a chat with something typed, whose session then ends under her. */
async function endedUnderPage(
  browser: Parameters<typeof browserFor>[0],
  testInfo: Parameters<typeof browserFor>[1],
) {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  const tokens = tokenRequests(a.page);
  const line = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);
  const typed = `Kept for me ${randomUUID()}`;
  await box(a.page, bob.name).fill(typed);

  await a.context.clearCookies({ name: /session_data/ });
  await getDb().delete(sessions).where(eq(sessions.userId, alice.accountId));
  const asked = tokens.length;
  line.say({ type: "ended", askAgainAt: Date.now() });
  await line.drop(4001);
  await advanceUntil(a.page, () => shown(a.page, SIGNED_OUT_BAND).isVisible());
  return { alice, bob, chat, a, typed, tokens, asked, line };
}

test("Confirm when HQ refuses a token after the session ended, the tab stops trying and says You're signed out, and the same member gets the chat and what was typed back", async ({
  browser,
}, testInfo) => {
  const { alice, bob, chat, a, typed, tokens, asked, line } =
    await endedUnderPage(browser, testInfo);
  await shot(a.page, testInfo, "messages-live-session-ended");
  const attempts = line.attempts.length;
  await a.page.clock.runFor(10 * 60_000);
  expect(tokens.length - asked, "tokens asked for once it ended").toBe(1);
  expect(line.attempts.length).toBe(attempts);
  await expectStored(a.page, typed);

  await a.page.goto(`/session-ended?next=/messages/${chat.id}`);
  await fillSignIn(a.page, alice);
  await expect(a.page).toHaveURL(new RegExp(`/messages/${chat.id}$`));
  await expect(box(a.page, bob.name)).toHaveValue(typed);
});

test("Confirm someone else signing in on a tab whose session ended gets neither the chat nor what was typed", async ({
  browser,
}, testInfo) => {
  const { chat, a, typed } = await endedUnderPage(browser, testInfo);
  const other = await liveMember();
  await a.page.goto(`/session-ended?next=/messages/${chat.id}`);
  await fillSignIn(a.page, other);
  await expect(shown(a.page, "You can't open this chat.")).toBeVisible();
  await expectNotStored(a.page, typed);
  await expectNotOnScreen(a.page, [typed]);
});

test("Confirm what was typed isn't given back more than 30 minutes after being signed out", async ({
  browser,
}, testInfo) => {
  const { alice, bob, chat, a, typed } = await endedUnderPage(
    browser,
    testInfo,
  );
  await a.page.clock.fastForward(31 * 60_000);
  await a.page.goto(`/session-ended?next=/messages/${chat.id}`);
  await fillSignIn(a.page, alice);
  await expect(box(a.page, bob.name)).toBeVisible();
  await expect(box(a.page, bob.name)).toHaveValue("");
  await expectNotStored(a.page, typed);
});

/**
 * Alice types without sending and leaves HQ in that tab, her session ends while
 * no page of HQ's is open to notice, and the tab comes back to the sign-in
 * screen. The page's clock carries on across all of it.
 */
async function endedWhileAway(
  browser: Parameters<typeof browserFor>[0],
  testInfo: Parameters<typeof browserFor>[1],
) {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.clock.install();
  await openChat(a.page, chat.id, bob.name);
  const typed = `Left behind ${randomUUID()}`;
  await box(a.page, bob.name).fill(typed);
  await expectStored(a.page, typed);

  // The tab keeps what it stored for HQ while it's somewhere else.
  await a.page.goto("about:blank");
  await a.context.clearCookies({ name: /session_data/ });
  await getDb().delete(sessions).where(eq(sessions.userId, alice.accountId));
  await a.page.goto(`/messages/${chat.id}`);
  await expect(signInHeading(a.page)).toBeVisible();

  // The screen starts the half hour by itself, with nobody signing in.
  await expect
    .poll(
      () =>
        a.page.evaluate(
          (words) =>
            Object.values(sessionStorage).some(
              (value) => value.includes(words) && /"until":\d/.test(value),
            ),
          typed,
        ),
      { message: "what was typed has a time limit" },
    )
    .toBe(true);
  return { alice, bob, chat, a, typed };
}

/** Moves the tab's clock on, and checks it's the clock the page reads. */
async function passes(page: Page, minutes: number) {
  const before = await page.evaluate(() => Date.now());
  await page.clock.fastForward(minutes * 60_000);
  expect(await page.evaluate(() => Date.now())).toBeGreaterThanOrEqual(
    before + minutes * 60_000,
  );
}

test("Confirm what was typed before a session ended unnoticed comes back to whoever signs in within half an hour", async ({
  browser,
}, testInfo) => {
  const { alice, bob, chat, a, typed } = await endedWhileAway(
    browser,
    testInfo,
  );
  await passes(a.page, 29);
  await expectStored(a.page, typed);
  await fillSignIn(a.page, alice);
  await expect(signInHeading(a.page)).toHaveCount(0);
  await openChat(a.page, chat.id, bob.name);
  await expect(box(a.page, bob.name)).toHaveValue(typed);
});

test("Confirm what was typed before a session ended unnoticed is gone after half an hour on the sign-in screen", async ({
  browser,
}, testInfo) => {
  const { alice, bob, chat, a, typed } = await endedWhileAway(
    browser,
    testInfo,
  );
  await passes(a.page, 31);
  // By itself: nothing on the screen has been touched.
  await expect(signInHeading(a.page)).toBeVisible();
  await expectNotStored(a.page, typed);
  await shot(a.page, testInfo, "messages-live-left-on-sign-in");

  await fillSignIn(a.page, alice);
  await expect(signInHeading(a.page)).toHaveCount(0);
  await openChat(a.page, chat.id, bob.name);
  await expect(box(a.page, bob.name)).toHaveValue("");
  await expectNotStored(a.page, typed);
});

test("Confirm when someone else signs in without the first member signing out, the first one's open tab loads again once and shows only the new member's messages", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol, dana] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const chat = await liveChat(alice, bob);
  const theirs = await liveChat(dana, carol);
  const d = await browserFor(browser, testInfo, dana);
  await openChat(d.page, theirs.id, carol.name);
  await send(d.page, carol.name, "For Carol alone");

  const a = await browserFor(browser, testInfo, alice);
  const one = a.page;
  const line = await gate(one);
  const tokens = tokenRequests(one);
  await openChat(one, chat.id, bob.name);
  const written = `From Alice ${randomUUID()}`;
  await send(one, bob.name, written);
  const typed = `Not sent yet ${randomUUID()}`;
  await box(one, bob.name).fill(typed);
  await expectStored(one, typed);

  // Carol signs in on the same computer. Nobody signs Alice out first.
  const two = await a.context.newPage();
  await two.goto("/sign-in");
  await fillSignIn(two, carol);
  await expect(two).toHaveURL((url) => url.pathname === "/");

  // The first tab only finds out when it next asks HQ who it is, which it does
  // when the service closes its connection for signing in again.
  await expect(box(one, bob.name)).toHaveValue(typed);
  let loads = 0;
  one.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === one.mainFrame()) {
      loads++;
    }
  });
  await one.bringToFront();
  await line.drop(CLOSED.signInAgain);

  await expect(shown(one, "You can't open this chat.")).toBeVisible({
    timeout: 20_000,
  });
  await expect(anyBox(one)).toHaveCount(0);
  await expectNotOnScreen(one, [typed, written, bob.name]);
  await expectNotStored(one, typed, written);
  expect(loads, "times the tab loaded").toBe(1);
  await shot(one, testInfo, "messages-live-someone-else-signed-in");

  // It's Carol's from here: asking HQ again doesn't load the page again.
  await expect.poll(line.open).toBe(1);
  const asked = tokens.length;
  const attempts = line.attempts.length;
  await line.drop(CLOSED.signInAgain);
  await expect
    .poll(() => line.attempts.length, { timeout: 20_000 })
    .toBeGreaterThan(attempts);
  expect(tokens.length, "asked HQ again").toBeGreaterThan(asked);
  await click(one.getByRole("link", { name: "Go to Messages" }));
  await expect(row(one, dana.name)).toContainText("For Carol alone");
  await expect(row(one, bob.name)).toHaveCount(0);
  await expectNotStored(one, typed, written);
  expect(loads, "times the tab loaded").toBe(1);
});

test("Confirm a chat that can't be opened says so, whether it isn't there or isn't yours", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const own = await liveChat(alice, bob);
  const theirs = await liveChat(bob, carol);
  const a = await browserFor(browser, testInfo, alice);
  await openChat(a.page, own.id, bob.name);
  for (const id of [theirs.id, randomUUID()]) {
    await a.page.goto(`/messages/${id}`);
    await expect(shown(a.page, "You can't open this chat.")).toBeVisible();
    await expect(anyBox(a.page)).toHaveCount(0);
  }
  await shot(a.page, testInfo, "messages-live-cannot-open");
});

test("Confirm a page with the list, the count and a chat has one connection, kept from page to page", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const chat = await liveChat(alice, bob);
  await liveChat(alice, carol);
  const a = await browserFor(browser, testInfo, alice);
  const mine = await gate(a.page);
  await openChat(a.page, chat.id, bob.name);
  await switchTo(a.page, carol.name);
  if (isPhone(a.page)) {
    await click(a.page.getByRole("button", { name: /^Back/ }));
  }
  await follow(a.page, "Events");
  await expect(a.page).toHaveURL(/\/events/);
  await follow(a.page, "Messages");
  await expect(row(a.page, bob.name)).toBeVisible();
  expect(mine.attempts).toHaveLength(1);
  expect(await mine.closedByPage()).toBe(0);
  expect(mine.open()).toBe(1);
});

test("Confirm when someone is back in a chat they were out of, the open chat is loaded again", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const chat = await liveChat(alice, bob, carol);
  const a = await browserFor(browser, testInfo, alice);
  await openChat(a.page, chat.id, chat.groupName);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, chat.groupName);
  // Only whoever started a chat hears of it before anything is written there.
  await send(a.page, chat.groupName, "Is everyone here?");
  await expect(said(b.page, "Is everyone here?")).toBeVisible();

  await changePeople(chat.id, {
    remove: { memberIds: [bob.id], how: "removed" },
    by: alice.id,
  });
  await tellChat(chat.id);
  await expect(anyBox(b.page)).toHaveCount(0);

  // Added in HQ, and something is said before the service has heard.
  await changePeople(chat.id, { add: [bob.id], by: alice.id });
  await send(a.page, chat.groupName, "Said before the service knew");
  await expect(said(b.page, "Said before the service knew")).toHaveCount(0);
  await tellChat(chat.id);
  await expect(said(b.page, "Said before the service knew")).toBeVisible();
  await expect(box(b.page, chat.groupName)).toBeVisible();
});

/**
 * Alice signed in on two devices with a chat open on each. `change` is done on
 * the first, which HQ keeps signed in, and ends the other's session.
 */
async function closesAndComesBack(
  browser: Parameters<typeof browserFor>[0],
  testInfo: Parameters<typeof browserFor>[1],
  change: (settings: Page) => Promise<void>,
) {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, chat.id, alice.name);
  const kept = await browserFor(browser, testInfo, alice);
  const line = await gate(kept.page);
  await openChat(kept.page, chat.id, bob.name);
  const gone = await browserFor(browser, testInfo, alice);
  const other = await gate(gone.page);
  await openChat(gone.page, chat.id, bob.name);

  // Without its cached copy of the session, so HQ looks it up again.
  await gone.context.clearCookies({ name: /session_data/ });
  // Counted first: the connections may close as soon as the change is saved.
  const attempts = line.attempts.length;
  await change(await kept.context.newPage());
  await gone.context.clearCookies({ name: /session_data/ });
  await deliverAccessEnded(alice.id);

  const ended = () => line.received.find((event) => event.type === "ended");
  await expect.poll(ended).toBeTruthy();
  await expect
    .poll(() => line.attempts.length, { timeout: 20_000 })
    .toBeGreaterThan(attempts);
  expect(
    line.attempts[attempts],
    "connected before the wait was over",
  ).toBeGreaterThanOrEqual((ended()!.askAgainAt as number) - 250);
  await send(b.page, alice.name, "After the change");
  await expect(said(kept.page, "After the change")).toBeVisible();
  expect(line.open()).toBe(1);

  await expect(shown(gone.page, SIGNED_OUT_BAND)).toBeVisible({
    timeout: 20_000,
  });
  expect(other.open()).toBe(0);
  await expect(said(gone.page, "After the change")).toHaveCount(0);
}

test("Confirm after changing my password this browser waits and connects again by itself, and a browser that was signed out doesn't", async ({
  browser,
}, testInfo) => {
  await closesAndComesBack(browser, testInfo, async (page) => {
    const next = "another-made-up-password-for-tests";
    await page.goto("/settings/account/password");
    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill(next);
    await page.getByLabel("Confirm new password").fill(next);
    await click(page.getByRole("button", { name: "Change password" }));
    await expect(page.getByText(/^Password changed\./)).toBeVisible();
  });
});

test("Confirm after confirming a new email this browser waits and connects again by itself, and a browser that was signed out doesn't", async ({
  browser,
}, testInfo) => {
  await closesAndComesBack(browser, testInfo, async (page) => {
    const address = newAddress();
    await page.goto("/settings/account/email");
    await page.getByLabel("New email").fill(address);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await click(page.getByRole("button", { name: "Send link" }));
    await expect(page.getByText("Link sent.")).toBeVisible();
    await page.goto(await confirmPathFor(address));
    await expect(page.getByText("Email changed.")).toBeVisible();
  });
});

/**
 * Which of HQ's own bars and the menu rail a tap would land on: whichever is
 * drawn, on screen and with nothing over it. A chat's message box is marked as
 * a bottom bar too, so the tab bar is found by its name as well.
 */
const barsInReach = (page: Page) =>
  page.evaluate(() =>
    ["data-app-bar", "data-rail", "data-bottom-bar"].filter((mark) => {
      const bar = document.querySelector(
        mark === "data-bottom-bar"
          ? "nav[data-bottom-bar][aria-label='Main pages']"
          : `[${mark}]`,
      );
      if (!bar) return false;
      const box = bar.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      const x = (Math.max(box.left, 0) + Math.min(box.right, innerWidth)) / 2;
      const y = (Math.max(box.top, 0) + Math.min(box.bottom, innerHeight)) / 2;
      return bar.contains(document.elementFromPoint(x, y));
    }),
  );

test("Confirm a tablet with large text shows Messages one thing at a time, and at normal text the list beside the chat", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Sets its own widths");
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const { page } = await browserFor(browser, testInfo, alice);
  // A chat is in the list once something is written in it.
  await openChat(page, chat.id, bob.name);
  await send(page, bob.name, "See you on Saturday.");

  const back = page.getByRole("button", { name: /^Back/ });
  for (const width of [768, 1023]) {
    await page.setViewportSize({ width, height: 900 });

    await page.goto("/messages");
    await expect(page.getByText("Pick a chat")).toBeVisible();
    await click(row(page, bob.name));
    await expect(box(page, bob.name)).toBeVisible();
    await expect(row(page, bob.name)).toBeVisible();
    await expect(back).toHaveCount(0);
    const list = (await page
      .getByRole("region", { name: "Messages", exact: true })
      .boundingBox())!;
    expect(
      (await box(page, bob.name).boundingBox())!.x,
      `the chat is beside the list at ${width}px`,
    ).toBeGreaterThanOrEqual(list.x + list.width);

    await page.goto("/messages");
    await enlarge(page, "page");
    // The list alone.
    await expect(row(page, bob.name)).toBeVisible();
    await expect(page.getByText("Pick a chat")).toBeHidden();
    await expect(anyBox(page)).toHaveCount(0);
    await expect.poll(() => barsInReach(page)).toContain("data-rail");

    // The chat alone, over HQ's own bars and rail.
    await click(row(page, bob.name));
    await expect(box(page, bob.name)).toBeVisible();
    await expect(back).toBeVisible();
    await expect(row(page, bob.name)).toHaveCount(0);
    await expect
      .poll(() => barsInReach(page), `bars in reach at ${width}px`)
      .toEqual([]);
    await shot(page, testInfo, `messages-tablet-large-${width}`);

    await click(back);
    await expect(row(page, bob.name)).toBeVisible();
    await expect(anyBox(page)).toHaveCount(0);
    await expect.poll(() => barsInReach(page)).toContain("data-rail");
  }
});

test("Confirm on a phone HQ's own bars are back on the page you go to from an open chat", async ({
  browser,
}, testInfo) => {
  test.skip(
    !testInfo.project.name.startsWith("phone"),
    "A phone's chat takes the whole screen",
  );
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const { page } = await browserFor(browser, testInfo, alice);
  // A chat is in the list once something is written in it.
  await openChat(page, chat.id, bob.name);
  await send(page, bob.name, "See you on Saturday.");
  await page.goto("/");

  // Every move from here is inside the app. A page stays in the document,
  // hidden, after it's left, and a reload would drop it along with whatever it
  // still does to the bars.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await follow(page, "Messages");
  await click(row(page, bob.name));
  await expect(box(page, bob.name)).toBeVisible();
  await expect
    .poll(() => barsInReach(page), "bars in reach under a chat")
    .toEqual([]);

  // Straight from the chat back to Home, without passing the list.
  await page.evaluate(() => history.go(-2));
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await expect(anyBox(page)).toBeHidden();
  await expect
    .poll(() => barsInReach(page), "bars in reach on Home")
    .toEqual(["data-app-bar", "data-bottom-bar"]);
  expect(
    await page.evaluate(() => "notReloaded" in window),
    "the page wasn't loaded again",
  ).toBe(true);
  await shot(page, testInfo, "messages-bars-back");
});

/** The chats this member is in, as HQ has them. */
const chatsOf = (memberId: string) =>
  getDb().select().from(chatMembers).where(eq(chatMembers.memberId, memberId));

const onlyTheTwoOfYou =
  "Only the two of you can read this. Messages are deleted after 12 months.";

test("Confirm an address naming who to write to only opens New message searched for them, and starts nothing until they're chosen", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const { page } = await browserFor(browser, testInfo, alice);
  await page.goto(`/messages?with=${bob.id}`);

  const dialog = page.getByRole("dialog", { name: "New message" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog
      .getByRole("searchbox", { name: "Search members" })
      .or(dialog.getByRole("textbox", { name: "Search members" }))
      .or(dialog.getByRole("combobox", { name: "Search members" })),
  ).toHaveValue(bob.name);
  const them = dialog.getByRole("button", { name: startsWith(bob.name) });
  await expect(them).toBeVisible();
  // Counted though the dialog hides what's behind it.
  await expect(
    page.getByRole("textbox", { name: /^Message /, includeHidden: true }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(
    (url) => url.pathname === "/messages" && !url.searchParams.has("with"),
  );
  expect(await chatsOf(bob.id), "no chat is made yet").toEqual([]);
  await shot(page, testInfo, "messages-with-someone");

  await click(them);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(box(page, bob.name)).toBeVisible();
  await expect(page.getByRole("log")).toHaveText(onlyTheTwoOfYou);
  expect(await chatsOf(bob.id)).toHaveLength(1);
});

test("Confirm Message on a profile does the same thing each time it's pressed", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const { page } = await browserFor(browser, testInfo, alice);
  const profile = `/members/${bob.id}`;
  // At 1024px and up, Message opens the small window instead of the page.
  if (!isPhone(page)) {
    await page.setViewportSize({ width: 1000, height: 800 });
  }
  await page.goto(profile);
  const main = page.getByRole("main");
  const message = main
    .getByRole("button", { name: "Message", exact: true })
    .or(main.getByRole("link", { name: "Message", exact: true }));
  const aChat = /^\/messages\/[0-9a-f-]{36}$/;

  // Messages stays in the document, hidden, after it's left, with whatever it
  // remembered. A reload would drop it.
  await page.evaluate(() => Object.assign(window, { notReloaded: true }));
  await click(message);
  await expect(box(page, bob.name)).toBeVisible();
  await expect(page).toHaveURL((url) => aChat.test(url.pathname));
  const chat = new URL(page.url()).pathname;

  // Back, as often as it takes to be on the profile again.
  for (let i = 0; i < 3 && new URL(page.url()).pathname !== profile; i++) {
    await page.goBack();
  }
  await expect(page).toHaveURL((url) => url.pathname === profile);
  await expect(box(page, bob.name)).toBeHidden();

  await click(message);
  await expect(page).toHaveURL((url) => url.pathname === chat);
  await expect(box(page, bob.name)).toBeVisible();
  expect(
    await page.evaluate(() => "notReloaded" in window),
    "the page wasn't loaded again",
  ).toBe(true);
  await shot(page, testInfo, "messages-profile-button-again");
});

// ---- An event shared in a chat ----

/** How many sign-ups this member holds for the event. */
const signedUp = async (eventId: string, memberId: string) =>
  (
    await getDb()
      .select()
      .from(eventSignUps)
      .where(
        and(
          eq(eventSignUps.eventId, eventId),
          eq(eventSignUps.memberId, memberId),
          isNull(eventSignUps.cancelledAt),
        ),
      )
  ).length;

/** A button by its whole name, or by a pattern. */
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });

/** Two members, a chat between them, and the first one's browser open on it. */
async function inAChat(browser: Browser, testInfo: TestInfo) {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const { page } = await browserFor(browser, testInfo, alice);
  await openChat(page, chat.id, bob.name);
  return { alice, bob, chat, page };
}

test("Confirm an event chosen in a chat is sent as a card, signing up from it can be undone, and the event's page says the same", async ({
  browser,
}, testInfo) => {
  const title = `Shared cleanup ${randomUUID().slice(0, 8)}`;
  const id = await makeAudienceEvent({ title });
  const { alice, bob, chat, page } = await inAChat(browser, testInfo);
  const theirs = (await browserFor(browser, testInfo, bob)).page;
  await openChat(theirs, chat.id, alice.name);
  const dialog = page.getByRole("dialog");

  await click(button(page, "Add photos, a file, an event or a poll"));
  await click(button(dialog, "Event"));
  await expect(
    page.getByRole("heading", { name: "Share an event" }),
  ).toBeVisible();
  await dialog
    .getByRole("searchbox", { name: "Search upcoming events" })
    .fill(title);
  await shot(page, testInfo, "share-an-event");
  await checkAccessibility(page);
  await click(button(dialog, new RegExp(title)));
  await expect(dialog).toHaveCount(0);
  await expect(button(page, `Remove ${title}`)).toBeVisible();
  await shot(page, testInfo, "event-above-the-box");
  await click(button(page, "Send"));

  const card = page.getByRole("log");
  await expect(card.getByRole("link", { name: title })).toHaveAttribute(
    "href",
    `/events/${id}`,
  );
  await expect(card.getByText("0 signed up")).toBeVisible();
  await expect(button(page, `Remove ${title}`)).toHaveCount(0);

  // It arrives on the other member's screen as a card too, with no reload.
  const arrived = theirs.getByRole("log");
  await expect(arrived.getByRole("link", { name: title })).toHaveAttribute(
    "href",
    `/events/${id}`,
  );
  await expect(arrived.getByText("0 signed up")).toBeVisible();
  await expect(button(arrived, "Sign up")).toBeVisible();
  await shot(theirs, testInfo, "event-card-arrives");

  await click(button(card, "Sign up"));
  await expect(page.getByText("Signed up.", { exact: true })).toBeVisible();
  await expect(card.getByText("You're signed up")).toBeVisible();
  await expect.poll(() => signedUp(id, alice.id)).toBe(1);
  await expect(card.getByText("1 signed up")).toBeVisible();
  await shot(page, testInfo, "event-card-signed-up");
  await click(button(page, "Undo"));
  await expect(button(card, "Sign up")).toBeVisible();
  await expect(card.getByText("0 signed up")).toBeVisible();
  await expect.poll(() => signedUp(id, alice.id)).toBe(0);

  await click(button(card, "Sign up"));
  await expect(card.getByText("You're signed up")).toBeVisible();
  await click(card.getByRole("link", { name: title }));
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
  await expect(
    page
      .getByRole("main")
      .getByText("You're signed up")
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
});

test("Confirm signing up from a card after the last spot has gone says the event is full, and the card shows it", async ({
  browser,
}, testInfo) => {
  const title = `Last spot ${randomUUID().slice(0, 8)}`;
  const id = await makeAudienceEvent({ title });
  await getDb()
    .update(eventTable)
    .set({ attendanceLimit: 1 })
    .where(eq(eventTable.id, id));
  const { alice, bob, page } = await inAChat(browser, testInfo);
  await box(page, bob.name).fill(`${new URL(page.url()).origin}/events/${id}`);
  await expect(button(page, `Remove ${title}`)).toBeVisible();
  await click(button(page, "Send"));
  const card = page.getByRole("log");
  await expect(card.getByText("0 of 1 spots")).toBeVisible();
  await expect(button(card, "Sign up")).toBeVisible();

  await getDb().insert(eventSignUps).values({ eventId: id, memberId: bob.id });
  await click(button(card, "Sign up"));

  await expect(
    page.getByText("This event is full.", { exact: true }),
  ).toBeVisible();
  await expect(
    card.getByText("This event is full", { exact: true }),
  ).toBeVisible();
  await expect(card.getByText("1 of 1 spots")).toBeVisible();
  await expect(button(card, "Sign up")).toHaveCount(0);
  expect(await signedUp(id, alice.id)).toBe(0);
});

test("Confirm signing up from a card while in line takes them off the list, and Undo leaves them on neither", async ({
  browser,
}, testInfo) => {
  test.skip(!switchOn("waiting-list"), "Waiting lists are off.");
  const room = "There's room now, so you can sign up.";
  const title = `Room again ${randomUUID().slice(0, 8)}`;
  const id = await makeAudienceEvent({ title });
  await getDb()
    .update(eventTable)
    .set({ attendanceLimit: 2 })
    .where(eq(eventTable.id, id));
  const { alice, bob, page } = await inAChat(browser, testInfo);
  // No action leaves someone waiting while there is room.
  await getDb()
    .insert(eventWaitlist)
    .values({ eventId: id, memberId: alice.id });
  const waiting = async () =>
    (
      await getDb()
        .select()
        .from(eventWaitlist)
        .where(
          and(
            eq(eventWaitlist.eventId, id),
            eq(eventWaitlist.memberId, alice.id),
          ),
        )
    ).length;
  await box(page, bob.name).fill(`${new URL(page.url()).origin}/events/${id}`);
  await expect(button(page, `Remove ${title}`)).toBeVisible();
  await click(button(page, "Send"));

  const card = page.getByRole("log");
  await expect(card.getByText("You're 1st in line")).toBeVisible();
  await expect(card.getByText(room)).toBeVisible();
  await click(button(card, "Sign up"));
  await expect(card.getByText("You're signed up")).toBeVisible();
  await expect.poll(() => signedUp(id, alice.id)).toBe(1);
  await expect.poll(waiting).toBe(0);
  await expect(card.getByText(room)).toHaveCount(0);

  await click(button(page, "Undo"));
  await expect(button(card, "Sign up")).toBeVisible();
  await expect(card.getByText("0 of 2 spots")).toBeVisible();
  await expect(card.getByText(/in line/)).toHaveCount(0);
  await expect(card.getByText(room)).toHaveCount(0);
  expect(await signedUp(id, alice.id)).toBe(0);
  expect(await waiting()).toBe(0);
});

/** Presses Block in whatever is open, and answers the question that follows. */
async function confirmBlock(page: Page, name: string, from: Locator) {
  await click(from.getByRole("button", { name: /^Block\b/ }));
  const question = page.getByRole("dialog").last();
  await expect(question).toContainText(`Block ${name}?`);
  await click(question.getByRole("button", { name: "Block", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const aboutChat = async (page: Page) => {
  await click(page.getByRole("button", { name: /about this chat/ }));
  const about = page.getByRole("region", {
    name: "About this chat",
    exact: true,
  });
  await expect(about.getByRole("heading", { level: 2 })).toBeVisible();
  return about;
};

const leaveAbout = (about: Locator) =>
  click(about.getByRole("button", { name: /^(Back|Close)$/ }));

test("Confirm blocking someone closes your chat for you both without telling them, and Unblock opens it again", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(a.page, chat.id, bob.name);
  // Until someone writes, only whoever started it has it.
  await send(a.page, bob.name, "Before the block");
  await openChat(b.page, chat.id, alice.name);
  await send(b.page, alice.name, "An answer before it");
  await expect(said(a.page, "An answer before it")).toBeVisible();

  const about = await aboutChat(a.page);
  const settings = about.getByRole("tab", { name: "Settings", exact: true });
  if (await settings.count()) await click(settings);
  await confirmBlock(a.page, bob.name, about);
  await leaveAbout(about);

  const aliceChat = a.page.getByRole("region", { name: "Chat", exact: true });
  await expect(aliceChat.getByText(/^You blocked Pat\./)).toBeVisible();
  await expect(anyBox(a.page)).toHaveCount(0);
  await expect(said(a.page, "An answer before it")).toBeVisible();
  await expect(
    shown(b.page, /^Pat can.t get messages right now\.$/),
  ).toBeVisible();
  await expect(anyBox(b.page)).toHaveCount(0);
  await expect(b.page.getByText(/blocked/i)).toHaveCount(0);
  await shot(b.page, testInfo, "messages-live-blocked");

  await a.page.goto("/messages");
  await expect(row(a.page, bob.name)).toContainText("You blocked Pat.");
  await expect(row(a.page, bob.name)).not.toContainText("An answer before it");
  await a.page.goto(`/messages/${chat.id}`);
  await expect(said(a.page, "An answer before it")).toBeVisible();

  await click(aliceChat.getByRole("button", { name: "Unblock", exact: true }));
  await expect(box(a.page, bob.name)).toBeVisible();
  await expect(box(b.page, alice.name)).toBeVisible();
  await send(b.page, alice.name, "Back again");
  await expect(said(a.page, "Back again")).toBeVisible();
});

test("Confirm in a group, what someone you blocked writes is hidden from you alone and isn't counted", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const group = await liveChat(alice, bob, carol);
  const theirs = await liveChat(bob, alice);
  const direct = await liveChat(carol, alice);
  const a = await browserFor(browser, testInfo, alice);
  await a.page.goto(`/messages/${group.id}`);
  // Until someone writes, only whoever started it has it.
  await anyBox(a.page).fill("Rides on Saturday");
  await click(a.page.getByRole("button", { name: "Send", exact: true }));
  await expect(said(a.page, "Rides on Saturday")).toBeVisible();
  await expect(a.page.getByText("Sending…")).toHaveCount(0);
  await a.page.goto("/");
  await expectCount(a.page, 0);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(b.page, theirs.id, alice.name);
  await send(b.page, alice.name, "Unread before the block");
  await expectCount(a.page, 1);

  await a.page.goto(`/messages/${group.id}`);
  const about = await aboutChat(a.page);
  await click(
    about.getByRole("button", { name: new RegExp(`\\b${bob.name}\\b`) }),
  );
  await confirmBlock(a.page, bob.name, a.page.getByRole("dialog").last());
  await a.page.goto("/");
  // Their one-to-one, still unread, no longer counts.
  await expectCount(a.page, 0);

  const c = await browserFor(browser, testInfo, carol);
  for (const { page } of [b, c]) {
    await page.goto(`/messages/${group.id}`);
    await expect(anyBox(page)).toBeVisible();
  }
  await anyBox(b.page).fill("From the blocked one");
  await click(b.page.getByRole("button", { name: "Send", exact: true }));
  await expect(said(c.page, "From the blocked one")).toBeVisible();
  // A second chat with something unread: the group would make it two.
  await openChat(c.page, direct.id, alice.name);
  await send(c.page, alice.name, "Only this counts");
  await expectCount(a.page, 1);

  await a.page.goto(`/messages/${group.id}`);
  await expect(
    a.page.getByRole("log").getByText(/^Message from someone you blocked\./),
  ).toBeVisible();
  await expect(a.page.getByText("From the blocked one")).toHaveCount(0);
  await shot(a.page, testInfo, "messages-live-blocked-group");
});

test("Confirm a gray line about what someone you blocked did says neither who nor what, and the group keeps the name they gave it", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const group = await liveChat(alice, bob, carol);
  const name = `Unkind ${group.id.slice(0, 8)}`;
  const usual = `${bob.name} named the group ${name}`;
  const unsaid = "The group's name was changed";
  const a = await browserFor(browser, testInfo, alice);
  await a.page.goto(`/messages/${group.id}`);
  await expect(anyBox(a.page)).toBeVisible();

  // Nobody writes: a row shows a gray line only until someone has. Until then
  // only Alice, who started the group, has it in her list, and the others can
  // still open it by its address.
  const b = await browserFor(browser, testInfo, bob);
  await b.page.goto(`/messages/${group.id}`);
  await expect(anyBox(b.page)).toBeVisible();
  const bobs = await aboutChat(b.page);
  await click(bobs.getByRole("tab", { name: "Settings", exact: true }));
  await click(
    bobs.getByRole("button", { name: "Edit name, photo and description" }),
  );
  const editing = b.page.getByRole("dialog");
  await editing.getByLabel(/^Name/).fill(name);
  await click(editing.getByRole("button", { name: "Save", exact: true }));
  await expect(b.page.getByRole("dialog")).toHaveCount(0);

  const line = (words: string) =>
    a.page.getByRole("log").getByText(words, { exact: true });
  const header = a.page.getByRole("button", { name: /about this chat/ });
  /** The group's row says this under the name, which stays as it was given. */
  const rowSays = async (words: string) => {
    await a.page.goto("/messages");
    await expect(
      row(a.page, name).getByText(words, { exact: true }),
    ).toBeVisible();
  };
  /** Presses this in the sheet Bob's row opens, from the group. */
  const onBob = async (press: (sheet: Locator) => Promise<void>) => {
    await a.page.goto(`/messages/${group.id}`);
    const about = await aboutChat(a.page);
    await click(
      about.getByRole("button", { name: new RegExp(`\\b${bob.name}\\b`) }),
    );
    await press(a.page.getByRole("dialog").last());
    await expect(a.page.getByRole("dialog")).toHaveCount(0);
    await leaveAbout(about);
  };

  await expect(line(usual)).toBeVisible();
  await expect(header).toContainText(name);
  await rowSays(usual);

  await onBob((sheet) => confirmBlock(a.page, bob.name, sheet));
  await expect(line(unsaid)).toBeVisible();
  const log = a.page.getByRole("log");
  await expect(log).not.toContainText("named the group");
  await expect(log).not.toContainText(name);
  // Nothing is missing, so there's nothing to show.
  await expect(log.getByRole("button", { name: "Show" })).toHaveCount(0);
  await expect(header).toContainText(name);
  await shot(a.page, testInfo, "messages-live-blocked-line");
  await rowSays(unsaid);
  await expect(row(a.page, name)).not.toContainText(bob.name);
  await expect(row(a.page, name)).not.toContainText("named the group");

  await onBob((sheet) =>
    click(sheet.getByRole("button", { name: /^Unblock\b/ })),
  );
  await expect(line(usual)).toBeVisible();
  await rowSays(usual);
});

// ---- The chapter's chats ----
//
// Each chat here is made through the app, for a group made for the test, so
// none is for the whole chapter, which only one chat can be for.
//
// Assumed: "New chapter chat" opens a dialog of that name with a "Name" field,
// a checkbox for each account type, group and position (or the picker, when
// there are many), radio buttons for the group admin, and "Create chat". "Who
// can do what" is a button under the chat page's Settings, opening a dialog
// whose rows are buttons named by what they say, and "New people see earlier
// messages" is a switch. "Who's in this chat" opens with what's chosen, and
// "Save". "Chapter chats" is a button in Message settings, opening a dialog
// with a button for each chat. A sheet opened from the chat's page closes back
// to that page, so a test goes back to the chat before reading it.

/** A live member whose role holds "Manage chapter chats". */
async function chatManager() {
  const member = await liveMember();
  const [role] = await getDb()
    .insert(roles)
    .values({ name: `Chats ${member.lastName}` })
    .returning();
  await getDb()
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-chapter-chats" });
  await getDb()
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

/** A group whose one position these members hold this term. */
async function heldGroup(...holders: { id: string }[]) {
  const t = randomUUID().slice(0, 8);
  const [group] = await getDb()
    .insert(groups)
    .values({ name: `Crew ${t}` })
    .returning();
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: group!.id, name: `Crew lead ${t}` })
    .returning();
  await getDb()
    .insert(positionHolders)
    .values(
      holders.map((h) => ({
        memberId: h.id,
        positionId: position!.id,
        termId: THIS_TERM,
      })),
    );
  return group!.name;
}

const lastDialog = (page: Page) => page.getByRole("dialog").last();

async function inBothSchemes(page: Page, testInfo: TestInfo, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `${name}-${colorScheme}`);
  }
}

/** Ticks a group in "Who's in it", however the choices are laid out. */
async function chooseGroup(page: Page, name: string) {
  const dialog = lastDialog(page);
  const tick = dialog.getByRole("checkbox", {
    name: new RegExp(`^${name}\\b`),
  });
  const picker = dialog.getByPlaceholder(AUDIENCE_PICKER);
  await expect(tick.or(picker).first()).toBeVisible();
  if (await tick.count()) return click(tick);
  await click(picker);
  await picker.fill(name);
  await click(page.getByRole("option", { name: new RegExp(`^${name}\\b`) }));
  // Closes the results, which would otherwise cover the buttons.
  await picker.press("Escape");
}

/** Takes a chosen group out again. */
async function unchooseGroup(page: Page, name: string) {
  const dialog = lastDialog(page);
  const tick = dialog.getByRole("checkbox", {
    name: new RegExp(`^${name}\\b`),
  });
  const remove = dialog.getByRole("button", {
    name: new RegExp(`Remove.*${name}`),
  });
  await expect(tick.or(remove).first()).toBeVisible();
  await click((await tick.count()) ? tick : remove);
}

async function openNewChapterChat(page: Page) {
  await page.goto("/messages");
  await click(page.getByRole("button", { name: "New message", exact: true }));
  await click(
    lastDialog(page).getByRole("button", { name: /^New chapter chat/ }),
  );
  await expect(lastDialog(page).getByLabel("Name")).toBeVisible();
}

async function chatIdNamed(name: string) {
  const [chat] = await getDb().select().from(chats).where(eq(chats.name, name));
  return chat!.id;
}

/** Makes a chat from New message; its maker is in the first group. */
async function makeChapterChat(page: Page, ...groupNames: string[]) {
  const name = `Chapter ${randomUUID().slice(0, 8)}`;
  await openNewChapterChat(page);
  await lastDialog(page).getByLabel("Name").fill(name);
  for (const group of groupNames) await chooseGroup(page, group);
  await click(
    lastDialog(page).getByRole("button", { name: "Create chat", exact: true }),
  );
  await expect(box(page, name)).toBeVisible();
  return { id: await chatIdNamed(name), name };
}

async function openWhoCanDo(page: Page) {
  const about = await aboutChat(page);
  const settings = about.getByRole("tab", { name: "Settings", exact: true });
  if (await settings.count()) await click(settings);
  await click(about.getByRole("button", { name: /^Who can do what/ }));
  const sheet = lastDialog(page);
  await expect(
    sheet.getByRole("button", { name: /^Who.s in this chat/ }),
  ).toBeVisible();
  return sheet;
}

async function deleteForEveryone(page: Page, name: string) {
  const sheet = await openWhoCanDo(page);
  await click(
    sheet.getByRole("button", { name: /^Delete this chat for everyone/ }),
  );
  const question = lastDialog(page);
  await expect(question).toContainText(`Delete ${name} for everyone?`);
  await expect(question).toContainText("Nobody can write in it from now on.");
  await expect(question).toContainText(
    /Its \d+ people can read it for 30 more days, then it.s deleted for good\./,
  );
  await click(
    question.getByRole("button", { name: "Delete chat", exact: true }),
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backFromAbout(page);
}

/** From the chat's page to the chat. */
const backFromAbout = (page: Page) =>
  leaveAbout(
    page.getByRole("region", { name: "About this chat", exact: true }),
  );

test("Confirm someone with Manage chapter chats makes a chat from New message, seeing how many people it has, and its people have it at once with no way to leave", async ({
  browser,
}, testInfo) => {
  const [maker, ben] = [await chatManager(), await liveMember()];
  const group = await heldGroup(maker, ben);
  const a = await browserFor(browser, testInfo, maker);

  await openNewChapterChat(a.page);
  const form = lastDialog(a.page);
  await click(form.getByRole("button", { name: "Create chat", exact: true }));
  await expect(form.getByText("Enter a name.")).toBeVisible();
  const name = `Chapter ${randomUUID().slice(0, 8)}`;
  await form.getByLabel("Name").fill(name);
  await click(form.getByRole("button", { name: "Create chat", exact: true }));
  await expect(form.getByText("Choose at least one.")).toBeVisible();
  await chooseGroup(a.page, group);
  await expect(form.getByText(/\b2 people\b/).first()).toBeVisible();
  await inBothSchemes(a.page, testInfo, "messages-live-new-chapter-chat");
  await click(form.getByRole("button", { name: "Create chat", exact: true }));
  await expect(box(a.page, name)).toBeVisible();

  const b = await browserFor(browser, testInfo, ben);
  await b.page.goto("/messages");
  await click(row(b.page, name));
  const about = await aboutChat(b.page);
  await expect(about).toContainText(
    "People are added and taken out as HQ's groups, positions and account types change.",
  );
  await expect(about).toContainText(group);
  const settings = about.getByRole("tab", { name: "Settings", exact: true });
  if (await settings.count()) await click(settings);
  await expect(about.getByRole("button", { name: /^Leave/ })).toHaveCount(0);
  await expect(
    about.getByRole("button", { name: /^Who can do what/ }),
  ).toHaveCount(0);
  await inBothSchemes(b.page, testInfo, "messages-live-chapter-chat-member");
});

test("Confirm someone who makes a chat they aren't part of chooses who runs it, and it isn't in their list", async ({
  browser,
}, testInfo) => {
  const [maker, ben] = [await chatManager(), await liveMember()];
  const group = await heldGroup(ben);
  const a = await browserFor(browser, testInfo, maker);
  const name = `Chapter ${randomUUID().slice(0, 8)}`;

  await openNewChapterChat(a.page);
  const form = lastDialog(a.page);
  await form.getByLabel("Name").fill(name);
  await chooseGroup(a.page, group);
  await expect(form).toContainText(
    "You won't be in this chat, so choose someone in it to run it.",
  );
  await click(form.getByRole("button", { name: "Create chat", exact: true }));
  await expect(form.getByText("Choose a group admin.")).toBeVisible();
  await click(form.getByRole("radio", { name: new RegExp(ben.lastName) }));
  await click(form.getByRole("button", { name: "Create chat", exact: true }));

  await expect(
    a.page.getByText("Chat created. Pat runs it, and you aren't in it."),
  ).toBeVisible();
  await expect(row(a.page, name)).toHaveCount(0);
});

test("Confirm changing who a chat is for says how many people leave before saving, and leaves a line everyone sees", async ({
  browser,
}, testInfo) => {
  const [maker, ben] = [await chatManager(), await liveMember()];
  const [cal, dee] = [await liveMember(), await liveMember()];
  const first = await heldGroup(maker, ben);
  const second = await heldGroup(cal, dee);
  const a = await browserFor(browser, testInfo, maker);
  await makeChapterChat(a.page, first);

  const sheet = await openWhoCanDo(a.page);
  await expect(sheet).toContainText("Group admins");
  const earlier = sheet.getByRole("switch", {
    name: /New people see earlier messages/,
  });
  await expect(earlier).not.toBeChecked();
  await expect(sheet).toContainText(
    "They see a note that earlier messages are hidden.",
  );
  await inBothSchemes(a.page, testInfo, "messages-live-who-can-do-what");
  await click(earlier);
  await expect(earlier).toBeChecked();
  await expect(sheet).toContainText(
    /From [A-Z][a-z]{2} \d{1,2} on\. Older ones stay hidden\./,
  );

  const whoRow = sheet.getByRole("button", { name: /^Who.s in this chat/ });
  await expect(whoRow).toContainText("2 people");
  await click(whoRow);
  await chooseGroup(a.page, second);
  await expect(lastDialog(a.page).getByText(/\b4 people\b/)).toBeVisible();
  await click(
    lastDialog(a.page).getByRole("button", { name: "Save", exact: true }),
  );
  await expect(whoRow).toContainText("4 people");

  await click(whoRow);
  await unchooseGroup(a.page, second);
  await expect(lastDialog(a.page)).toContainText(
    "2 people. 2 people leave this chat.",
  );
  await inBothSchemes(a.page, testInfo, "messages-live-who-is-in-leaving");
  await click(
    lastDialog(a.page).getByRole("button", { name: "Save", exact: true }),
  );
  await expect(whoRow).toContainText("2 people");
  await a.page.keyboard.press("Escape");
  await expect(a.page.getByRole("dialog")).toHaveCount(0);
  await backFromAbout(a.page);

  await expect(log(a.page)).toContainText(
    new RegExp(`added ${second} to this chat`),
  );
  await expect(log(a.page)).toContainText(
    new RegExp(`took ${second} out of this chat`),
  );
});

test("Confirm deleting a chat for everyone asks first, can be undone, and afterwards says until when it can be read", async ({
  browser,
}, testInfo) => {
  const [maker, ben] = [await chatManager(), await liveMember()];
  const group = await heldGroup(maker, ben);
  const a = await browserFor(browser, testInfo, maker);
  const chat = await makeChapterChat(a.page, group);
  await send(a.page, chat.name, "Before it went");
  const gone = /This chat was deleted\. You can read it until [A-Z][a-z]{2} \d/;

  await deleteForEveryone(a.page, chat.name);
  await expect(shown(a.page, gone)).toBeVisible();
  await expect(box(a.page, chat.name)).toHaveCount(0);
  await click(a.page.getByRole("button", { name: "Undo", exact: true }));
  await expect(box(a.page, chat.name)).toBeVisible();

  await deleteForEveryone(a.page, chat.name);
  const b = await browserFor(browser, testInfo, ben);
  await b.page.goto(`/messages/${chat.id}`);
  await expect(said(b.page, "Before it went")).toBeVisible();
  await expect(shown(b.page, gone)).toBeVisible();
  await expect(anyBox(b.page)).toHaveCount(0);
  await inBothSchemes(b.page, testInfo, "messages-live-chapter-chat-deleted");
});

test("Confirm Chapter chats in Message settings lists every chat and opens only who can do what, for people with Manage chapter chats and nobody else", async ({
  browser,
}, testInfo) => {
  const [maker, ben] = [await chatManager(), await liveMember()];
  const manager = await chatManager();
  const group = await heldGroup(maker, ben);
  const a = await browserFor(browser, testInfo, maker);
  const chat = await makeChapterChat(a.page, group);
  await send(a.page, chat.name, "Only for the crew");
  const deleted = await makeChapterChat(a.page, group);
  await deleteForEveryone(a.page, deleted.name);

  const c = await browserFor(browser, testInfo, manager);
  await c.page.goto("/messages");
  await click(
    c.page.getByRole("button", { name: "Message settings", exact: true }),
  );
  await click(
    lastDialog(c.page).getByRole("button", { name: /^Chapter chats/ }),
  );
  const list = lastDialog(c.page);
  await expect(
    list.getByRole("button", { name: /New chapter chat/ }),
  ).toBeVisible();
  const entry = list.getByRole("button", { name: new RegExp(chat.name) });
  await expect(entry).toContainText("2 people");
  await expect(entry).toContainText("Everyone can write");
  await expect(entry).toContainText("You aren't in it");
  await expect(list).toContainText(deleted.name);
  await expect(list).toContainText(
    /Deleted\. Readable until [A-Z][a-z]{2} \d{1,2}\./,
  );
  await expect(
    list.getByRole("button", { name: new RegExp(deleted.name) }),
  ).toHaveCount(0);
  await inBothSchemes(c.page, testInfo, "messages-live-chapter-chats");

  await click(entry);
  const sheet = lastDialog(c.page);
  await expect(sheet).toContainText(
    "You aren't in this chat, so you can't read it. You can change who can do what.",
  );
  await expect(
    sheet.getByRole("button", { name: /^Who.s in this chat/ }),
  ).toBeVisible();
  await expect(c.page.getByText("Only for the crew")).toHaveCount(0);
  await expect(anyBox(c.page)).toHaveCount(0);

  const b = await browserFor(browser, testInfo, ben);
  await b.page.goto("/messages");
  await click(
    b.page.getByRole("button", { name: "Message settings", exact: true }),
  );
  await expect(lastDialog(b.page)).toBeVisible();
  await expect(
    lastDialog(b.page).getByRole("button", { name: /^Chapter chats/ }),
  ).toHaveCount(0);
});

test("Confirm a chat left with nobody by deleting its group says until when its people can read it", async ({
  browser,
}, testInfo) => {
  const [maker, ben] = [await chatManager(), await liveMember()];
  const groupName = await heldGroup(ben);
  const [role] = await getDb()
    .insert(roles)
    .values({ name: `Groups ${maker.lastName}` })
    .returning();
  await getDb()
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-groups-and-positions" });
  await getDb()
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: maker.id });
  const [group] = await getDb()
    .select()
    .from(groups)
    .where(eq(groups.name, groupName));
  const a = await browserFor(browser, testInfo, maker);
  const name = `Chapter ${randomUUID().slice(0, 8)}`;
  await openNewChapterChat(a.page);
  await lastDialog(a.page).getByLabel("Name").fill(name);
  await chooseGroup(a.page, groupName);
  await click(
    lastDialog(a.page).getByRole("radio", { name: new RegExp(ben.lastName) }),
  );
  await click(
    lastDialog(a.page).getByRole("button", {
      name: "Create chat",
      exact: true,
    }),
  );
  await expect(a.page.getByRole("dialog")).toHaveCount(0);
  const chatId = await chatIdNamed(name);

  await a.page.goto(`/groups/${group!.id}`);
  await click(a.page.getByRole("button", { name: /^Delete group/ }).first());
  await click(
    lastDialog(a.page).getByRole("button", {
      name: "Delete group",
      exact: true,
    }),
  );
  await expect(a.page.getByRole("dialog")).toHaveCount(0);

  const b = await browserFor(browser, testInfo, ben);
  await b.page.goto(`/messages/${chatId}`);
  await expect(
    shown(
      b.page,
      /This chat.s group was deleted\. You can read it until [A-Z][a-z]{2} \d/,
    ),
  ).toBeVisible();
  await expect(anyBox(b.page)).toHaveCount(0);
});

/** What can be done with someone else's message: under it on a phone, beside it on a computer. */
async function messageOptions(page: Page, words: string) {
  const log = page.getByRole("log");
  if (isPhone(page)) {
    await click(said(page, words));
    await click(log.getByRole("button", { name: "Options", exact: true }));
    return;
  }
  await said(page, words).hover();
  const theirs = /^Options for .+ message/;
  await click(
    log
      .locator("div")
      .filter({ has: page.getByText(words, { exact: true }) })
      .filter({ has: page.getByRole("button", { name: theirs }) })
      .last()
      .getByRole("button", { name: theirs }),
  );
}

test("Confirm sending a report with no answer from the app says to check the connection", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const words = `Offline report ${randomUUID().slice(0, 8)}`;
  try {
    const b = await browserFor(browser, testInfo, bob);
    await openChat(b.page, chat.id, alice.name);
    const a = await browserFor(browser, testInfo, alice);
    await openChat(a.page, chat.id, bob.name);
    await send(a.page, bob.name, words);
    await expect(said(b.page, words)).toBeVisible();

    await messageOptions(b.page, words);
    await click(b.page.getByRole("menuitem", { name: "Report", exact: true }));
    const report = b.page.getByRole("dialog");
    await expect(report).toHaveAccessibleName("Report this message?");
    await click(
      report.getByRole("radio", {
        name: "Harassment or bullying",
        exact: true,
      }),
    );
    await b.page.route("**/*", (route) => {
      const request = route.request();
      return request.headers()["next-action"] &&
        request.postData()?.includes(chat.id)
        ? route.abort("failed")
        : route.fallback();
    });
    await click(
      report.getByRole("button", { name: "Send report", exact: true }),
    );
    await expect(
      b.page
        .getByText(
          "Couldn't send the report. Check your connection and try again.",
          { exact: true },
        )
        .first(),
    ).toBeVisible();
    await expect(report).toHaveAccessibleName("Report this message?");
  } finally {
    await sql("delete from message_reports where chat_id = $1", [chat.id]);
  }
});

test("Confirm a reported message reaches an officer with its words, and removing it shows it removed in both members' open chats", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const words = `Nobody wants your zindle here ${randomUUID().slice(0, 8)}`;
  try {
    const b = await browserFor(browser, testInfo, bob);
    await openChat(b.page, chat.id, alice.name);
    const a = await browserFor(browser, testInfo, alice);
    await openChat(a.page, chat.id, bob.name);
    await send(a.page, bob.name, words);

    await expect(said(b.page, words)).toBeVisible();
    await messageOptions(b.page, words);
    await click(b.page.getByRole("menuitem", { name: "Report", exact: true }));
    const report = b.page.getByRole("dialog");
    await expect(report).toHaveAccessibleName("Report this message?");
    await click(
      report.getByRole("radio", {
        name: "Harassment or bullying",
        exact: true,
      }),
    );
    await click(
      report.getByRole("button", { name: "Send report", exact: true }),
    );
    await expect(report).toHaveAccessibleName("Report sent");
    await click(report.getByRole("button", { name: "Done", exact: true }));
    await expect(report).toHaveCount(0);

    // The president is on the executive board.
    await signIn(context, SEEDED.exec);
    await page.goto("/message-reports");
    await click(
      page.getByRole("main").getByRole("link").filter({ hasText: bob.name }),
    );
    await expect(
      page.getByRole("heading", {
        name: `Report about ${alice.name}`,
        level: 1,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("main").getByText(words, { exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "messages-live-report");
    await click(
      page.getByRole("button", { name: "Remove the message", exact: true }),
    );
    const confirm = page.getByRole("dialog");
    await click(
      confirm.getByRole("button", { name: "Remove message", exact: true }),
    );
    await expect(confirm).toHaveCount(0);
    await expect(
      page.getByText(/You removed this message from the chat today\./),
    ).toBeVisible();

    await expect(said(b.page, "Message removed")).toBeVisible();
    await expect(said(a.page, "This message was removed.")).toBeVisible();
    for (const tab of [a.page, b.page]) {
      await expect(said(tab, words)).toHaveCount(0);
    }
    await shot(a.page, testInfo, "messages-live-removed");
  } finally {
    // Every officer sees every report, so this one doesn't stay.
    const made = await sql<{ id: string }>(
      "delete from message_reports where chat_id = $1 returning id",
      [chat.id],
    );
    await sql("delete from notifications where href = any($1::text[])", [
      made.map((one) => `/message-reports/${one.id}`),
    ]);
  }
});
