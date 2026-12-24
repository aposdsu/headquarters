// Who's online, typing and Seen between signed-in members, each with a browser
// of their own, against the messages service running beside HQ.
import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { switchOn } from "../support/switches";
import {
  anyBox,
  box,
  browserFor,
  closeBrowsers,
  liveChat,
  liveMember,
  log,
  openChat,
  row,
  send,
} from "./messages-live-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.skip(!switchOn("messages"), "Messages is off.");
test.beforeEach(() => test.setTimeout(120_000));
test.afterEach(closeBrowsers);

/** The chat's header, one button that opens the chat's page. */
const header = (page: Page) =>
  page.getByRole("button", { name: /about this chat/ });

/** Below the messages, where Seen and typing aren't read out as they change. */
const chatRegion = (page: Page) =>
  page.getByRole("region", { name: "Chat", exact: true });

/** The word a screen reader hears for the dot on this person's row. */
const dot = (page: Page, name: string) =>
  page
    .getByRole("region", { name: "Messages", exact: true })
    .getByRole("link")
    .filter({ hasText: name })
    .getByText("Online", { exact: true });

test("Confirm someone with HQ open on any page has the dot and says Online, until that page is closed", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);

  await a.page.goto("/messages");
  await expect(row(a.page, bob.name)).toBeVisible();
  await expect(dot(a.page, bob.name)).toHaveCount(0);
  await b.page.goto("/");
  await expect(dot(a.page, bob.name)).toHaveCount(1);
  await shot(a.page, testInfo, "messages-presence-dot");

  await openChat(a.page, chat.id, bob.name);
  await expect(header(a.page)).toContainText("Online");
  await shot(a.page, testInfo, "messages-presence-online");

  await b.context.close();
  await expect(header(a.page)).not.toContainText("Online");
  await a.page.goto("/messages");
  await expect(row(a.page, bob.name)).toBeVisible();
  await expect(dot(a.page, bob.name)).toHaveCount(0);
});

test("Confirm typing shows in the chat and the list until they stop, and a message they read says Seen", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);
  await openChat(a.page, chat.id, bob.name);
  await send(a.page, bob.name, "Are you nearly here");
  await openChat(b.page, chat.id, alice.name);
  await expect(header(a.page)).toContainText("Online");

  await box(b.page, alice.name).pressSequentially("Two minutes");
  const bubble = chatRegion(a.page).getByRole("img", {
    name: /^Pat\b.* is typing$/,
  });
  await expect(bubble).toBeVisible();
  // The list is beside the chat only on a computer.
  if (!isPhone(a.page))
    await expect(row(a.page, bob.name)).toContainText("typing…");
  await shot(a.page, testInfo, "messages-presence-typing");
  // About 12 seconds after they stop.
  await expect(bubble).toHaveCount(0, { timeout: 20_000 });
  if (!isPhone(a.page))
    await expect(row(a.page, bob.name)).not.toContainText("typing…");

  await send(a.page, bob.name, "Waiting by the door");
  await expect(
    chatRegion(a.page).getByText("Seen", { exact: true }),
  ).toBeVisible();
  await shot(a.page, testInfo, "messages-presence-seen");
});

test("Confirm a group says how many are online, People shows who, and Seen by names who read it", async ({
  browser,
}, testInfo) => {
  const [alice, bob, carol] = [
    await liveMember(),
    await liveMember(),
    await liveMember(),
  ];
  const group = await liveChat(alice, bob, carol);
  const a = await browserFor(browser, testInfo, alice);
  const b = await browserFor(browser, testInfo, bob);

  /** A group's box says how many read it, so it isn't found by the name. */
  const say = async (words: string) => {
    await anyBox(a.page).fill(words);
    await click(a.page.getByRole("button", { name: "Send", exact: true }));
    await expect(log(a.page).getByText(words, { exact: true })).toBeVisible();
  };

  await a.page.goto(`/messages/${group.id}`);
  await say("Practice moved to six");
  await b.page.goto(`/messages/${group.id}`);
  await expect(anyBox(b.page)).toBeVisible();
  await expect(header(a.page)).toContainText("3 people, 1 online");

  await click(header(a.page));
  const about = a.page.getByRole("region", {
    name: "About this chat",
    exact: true,
  });
  await click(about.getByRole("tab", { name: "People", exact: true }));
  const person = (name: string) =>
    about.getByRole("button", { name: new RegExp(`\\b${name}\\b`) });
  await expect(
    person(bob.name).getByText("Online", { exact: true }),
  ).toHaveCount(1);
  await expect(person(carol.name)).toBeVisible();
  await expect(
    person(carol.name).getByText("Online", { exact: true }),
  ).toHaveCount(0);
  await shot(a.page, testInfo, "messages-presence-people");
  await click(about.getByRole("button", { name: /^(Back|Close)$/ }));

  await say("Bring water");
  const seenBy = chatRegion(a.page).getByRole("button", {
    name: /^Seen by .*Pat/,
  });
  await expect(seenBy).toBeVisible();
  await click(seenBy);
  const who = a.page.getByRole("dialog", { name: "Seen by", exact: true });
  await expect(who.getByText(bob.name)).toBeVisible();
  await expect(who.getByText(carol.name)).toHaveCount(0);
  await shot(a.page, testInfo, "messages-presence-seen-by");
});
