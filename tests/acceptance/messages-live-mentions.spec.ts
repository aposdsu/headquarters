// Mentions on the screens: picking a person from the list, how a mention looks
// to the one it names, the button that goes to one and the list's line. Between
// real members on the messages service.
import type { Browser, Locator, Page, TestInfo } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { members, messagesMemberVersion } from "../../server/db/schema.ts";
import { callMessages } from "../../server/messages/service.ts";
import { MESSAGES_SECRET, messagesURL } from "../support/messages-service";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import {
  box,
  browserFor,
  closeBrowsers,
  liveChat,
  log,
  openChat,
  row,
  write,
  type LiveMember,
} from "./messages-live-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { makeMember, tag } from "./signed-out-helpers";

needsDatabase();
test.skip(!switchOn("messages"), "Messages is off.");
test.beforeEach(() => test.setTimeout(120_000));
test.afterEach(closeBrowsers);

/** A member with this name, whom the messages service lets in. */
async function named(firstName: string, lastName: string) {
  const member = await makeMember();
  const last = `${lastName}${tag()}`;
  await getDb()
    .update(members)
    .set({ firstName, lastName: last })
    .where(eq(members.id, member.id));
  const name = `${firstName} ${last}`;
  const { rows } = (await getDb().execute(
    sql`select nextval(${messagesMemberVersion.seqName!}::regclass) as next`,
  )) as unknown as { rows: { next: string }[] };
  await callMessages(
    { address: messagesURL, secrets: { current: MESSAGES_SECRET } },
    "member",
    {
      about: member.id,
      body: {
        version: Number(rows[0]!.next),
        name,
        mayUse: true,
        maySend: true,
        showSeen: true,
        showOnline: true,
        blocked: [],
        devices: [],
        push: false,
      },
    },
  );
  return { ...member, lastName: last, name } satisfies LiveMember;
}

/** A group of Alex, who's looking, and three others. */
async function group(browser: Browser, testInfo: TestInfo) {
  const alex = await named("Alex", "Kim");
  const jordan = await named("Jordan", "Lee");
  const jose = await named("José", "Núñez");
  const hannah = await named("Hannah", "Park");
  const chat = await liveChat(alex, jordan, jose, hannah);
  const as = async (who: LiveMember) =>
    (await browserFor(browser, testInfo, who)).page;
  return {
    alex,
    jordan,
    jose,
    hannah,
    as,
    id: chat.id,
    name: chat.groupName,
  };
}

const people = (page: Page) =>
  page.getByRole("listbox", { name: "People to mention", exact: true });
const option = (page: Page, name: string) =>
  people(page).getByRole("option", { name, exact: true });
/** A mention in a message. */
const mention = (page: Page, name: string) =>
  log(page).getByRole("button", { name: `@${name}`, exact: true });

/** Empties the box and types, as a person does. */
async function type(input: Locator, text: string) {
  await input.fill("");
  await input.pressSequentially(text);
}

/** The option the box says is the active one. */
async function expectActive(input: Locator, active: Locator) {
  await expect(active).toHaveAttribute("id", /.+/);
  const id = (await active.getAttribute("id"))!;
  await expect(input).toHaveAttribute("aria-activedescendant", id);
}

test("Confirm typing @ and part of a first or last name lists who matches, the keyboard picks one, and a one-to-one lists nobody", async ({
  browser,
}, testInfo) => {
  const { alex, jordan, jose, hannah, as, id, name } = await group(
    browser,
    testInfo,
  );
  const page = await as(alex);
  await openChat(page, id, name);
  const input = box(page, name);
  const options = people(page).getByRole("option");

  await type(input, "@Jo");
  await expect(options).toHaveCount(2);
  await expect(option(page, jordan.name)).toBeVisible();
  await expect(option(page, jose.name)).toBeVisible();
  await expectActive(input, options.first());
  await page.keyboard.press("ArrowDown");
  await expectActive(input, options.nth(1));
  await page.keyboard.press("ArrowUp");
  await expectActive(input, options.first());
  await shot(page, testInfo, "messages-mention-list");
  await page.keyboard.press("Escape");
  await expect(people(page)).toHaveCount(0);
  await expect(input).toHaveValue("@Jo");

  // By last name, and without the accents.
  for (const [typed, found] of [
    ["@nunez", jose],
    ["@Jose", jose],
    ["@Par", hannah],
  ] as const) {
    await type(input, typed);
    await expect(options).toHaveCount(1);
    await expect(option(page, found.name)).toBeVisible();
  }
  await type(input, "@Alex");
  await expect(people(page)).toHaveCount(0);

  await type(input, "@Jor");
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue(`@${jordan.name} `);
  await expect(input).toBeFocused();
  await expect(people(page)).toHaveCount(0);

  // In the middle of what's written.
  await type(input, "Ask  today");
  await page.keyboard.press("Home");
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
  await input.pressSequentially("@Lee");
  await expect(option(page, jordan.name)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue(new RegExp(`^Ask @${jordan.name}\\s+today$`));
  await click(page.getByRole("button", { name: "Send", exact: true }));
  await expect(mention(page, jordan.name)).toBeVisible();

  const alone = await liveChat(alex, jordan);
  await openChat(page, alone.id, jordan.name);
  await type(box(page, jordan.name), "@Jor");
  await expect(box(page, jordan.name)).toHaveValue("@Jor");
  await expect(people(page)).toHaveCount(0);
});

test("Confirm a click or a tap picks a person, and the open list has no accessibility problems", async ({
  browser,
}, testInfo) => {
  const { alex, jordan, as, id, name } = await group(browser, testInfo);
  const page = await as(alex);
  await openChat(page, id, name);
  const input = box(page, name);
  await type(input, "Hi @Jo");
  await expect(option(page, jordan.name)).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `messages-mention-list-${colorScheme}`);
  }

  if (isPhone(page)) await option(page, jordan.name).tap();
  else await click(option(page, jordan.name));

  await expect(input).toHaveValue(`Hi @${jordan.name} `);
  await expect(people(page)).toHaveCount(0);
});

/** Whether it, or anything in it, has the background that marks your name. */
const marked = (target: Locator) =>
  target.evaluate((el) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--attention-muted)";
    document.body.append(probe);
    const want = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [el, ...el.querySelectorAll("*")].some(
      (node) => getComputedStyle(node).backgroundColor === want,
    );
  });

test("Confirm a mention of you is on the list until you open the chat, has a button while it's off screen, is marked and opens that person", async ({
  browser,
}, testInfo) => {
  const { alex, jordan, hannah, as, id, name } = await group(browser, testInfo);
  const mine = await as(alex);
  await mine.goto("/messages");
  const theirs = await as(hannah);
  await openChat(theirs, id, name);
  // Tall enough that what follows it is off the screen.
  await write(theirs, name, Array.from({ length: 60 }, () => ".").join("\n"));
  const input = box(theirs, name);
  await input.pressSequentially("Can @Alex");
  await expect(option(theirs, alex.name)).toBeVisible();
  await theirs.keyboard.press("Enter");
  await input.pressSequentially("and @Jor");
  await expect(option(theirs, jordan.name)).toBeVisible();
  await theirs.keyboard.press("Enter");
  await input.pressSequentially("bring chairs?");
  await click(theirs.getByRole("button", { name: "Send", exact: true }));
  await expect(mention(theirs, alex.name)).toBeVisible();

  await expect(row(mine, name)).toContainText("Hannah mentioned you");
  await shot(mine, testInfo, "messages-mentioned-row");
  await click(row(mine, name));
  const button = mine.getByRole("button", {
    name: "@ Hannah mentioned you",
    exact: true,
  });
  await expect(button).toBeVisible();
  await expect(mention(mine, alex.name)).not.toBeInViewport();
  await shot(mine, testInfo, "messages-mentioned-button");
  await click(button);
  await expect(mention(mine, alex.name)).toBeInViewport();
  await expect(button).toHaveCount(0);

  const you = mention(mine, alex.name);
  const other = mention(mine, jordan.name);
  for (const one of [you, other]) {
    await expect(one).toHaveCSS("font-weight", "600");
  }
  expect(await marked(you), "your own name is marked").toBe(true);
  expect(await marked(other), "another's name isn't").toBe(false);
  await shot(mine, testInfo, "messages-mention-marked");
  await click(other);
  await expect(mine.getByRole("dialog")).toContainText(jordan.name);
  await mine.keyboard.press("Escape");
  await expect(mine.getByRole("dialog")).toHaveCount(0);

  await mine.goto("/messages");
  await expect(row(mine, name)).toBeVisible();
  await expect(row(mine, name)).not.toContainText("mentioned you");
});
