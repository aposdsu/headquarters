// What a member sees and does with blocking. Most tests use the test-only
// Messages page: the whole page on a stand-in service with made-up people and no
// sign-in (Alex Kim is "me"). Of its chats, "jl" is the one-to-one with Jordan
// Lee, "formal" is Spring formal, where Maya Chen wrote last, and the unnamed
// one that ends "See you there" has neither Maya nor Jordan in it. Blocking
// there is kept by the stand-in for as long as the page isn't loaded again. No
// new test-page event or made-up chat is needed.
//
// The Privacy settings tests use the signed-in app, and put blocks straight into
// the `message_blocks` table. They assume the list there is a region named
// "People you blocked" with a list item for each person.
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";
const HIDDEN = /^Message from someone you blocked\./;
const NOBODY =
  /^You haven.t blocked anyone\. You can block someone from your chat with them\.$/;

const list = (page: Page) =>
  page.getByRole("region", { name: "Messages", exact: true });
const rows = (page: Page) => list(page).getByRole("link");
const row = (page: Page, chat: string) =>
  list(page).getByRole("link", { name: new RegExp(`^${chat}`) });
const chat = (page: Page) =>
  page.getByRole("region", { name: "Chat", exact: true });
const about = (page: Page) =>
  page.getByRole("region", { name: "About this chat", exact: true });
const log = (page: Page) => page.getByRole("log");
const anyBox = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const dialog = (page: Page) => page.getByRole("dialog").last();
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const personRow = (page: Page, name: string) =>
  about(page).getByRole("button", { name: new RegExp(`\\b${name}\\b`) });
const choice = (page: Page, name: string) =>
  dialog(page).getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });

async function open(page: Page, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();
  await page.goto(search ? `${PAGE}?${search}` : PAGE);
}

const happen = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => {
    window.dispatchEvent(new CustomEvent("messages-test", { detail: d }));
  }, detail);

async function openAbout(page: Page) {
  await click(button(page, /about this chat/));
  await expect(about(page).getByRole("heading", { level: 2 })).toBeVisible();
}

async function backToChat(page: Page) {
  await click(button(about(page), /^(Back|Close)$/));
  await expect(log(page)).toBeVisible();
}

/** A phone shows one thing at a time, so goes back from a chat to the list. */
async function toList(page: Page) {
  if (isPhone(page)) await click(button(chat(page), /^Back/));
  await expect(list(page)).toBeVisible();
}

/** A button among a chat page's settings, under its tab when there are tabs. */
async function setting(page: Page, name: RegExp) {
  const tab = about(page).getByRole("tab", { name: "Settings", exact: true });
  if (await tab.count()) await click(tab);
  return button(about(page), name);
}

const BLOCK_JORDAN = /^Block Jordan$/;
const UNBLOCK_JORDAN = /^Unblock Jordan$/;
const BLOCKED_TOAST =
  "Blocked Jordan. You can unblock them in Settings, under Privacy.";

const toast = (page: Page, words: string) =>
  page.getByText(words, { exact: true });
/** The line in the box's place. The list says the same on the chat's row. */
const boxSays = (page: Page, name: string) =>
  chat(page).getByText(new RegExp(`^You blocked ${name}\\.`));

/** Blocks someone from their row in Spring formal, and ends back in that chat. */
async function blockInFormal(page: Page, name: string) {
  await open(page, { chat: "formal" });
  await openAbout(page);
  await click(personRow(page, name));
  await click(button(dialog(page), /^Block\b/));
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backToChat(page);
}

test("Confirm blocking from a chat's page asks first with what it does, and can be undone", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await openAbout(page);
  await click(await setting(page, BLOCK_JORDAN));
  await expect(dialog(page)).toContainText("Block Jordan Lee?");
  await expect(dialog(page).getByRole("listitem")).toHaveText([
    /^Jordan can.t message you or add you to a group\.$/,
    /^In groups you.re both in, Jordan.s messages are hidden from you\.$/,
    /^Jordan isn.t told, and you can unblock at any time\.$/,
  ]);
  await expect(dialog(page)).toContainText(
    "You still see each other in the rest of the app, such as events and Members.",
  );
  await shot(page, testInfo, "block-question");

  // Saying no changes nothing.
  await click(button(dialog(page), "Cancel"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(await setting(page, BLOCK_JORDAN)).toBeVisible();

  await click(await setting(page, BLOCK_JORDAN));
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(page, BLOCKED_TOAST)).toBeVisible();
  // An earlier toast fades out as the new one comes, with its own Undo.
  await expect(button(page, "Undo")).toHaveCount(1);
  await click(button(page, "Undo"));
  await expect(toast(page, "Unblocked Jordan.")).toBeVisible();
  await expect(button(page, "Undo")).toHaveCount(0);
  await expect(await setting(page, BLOCK_JORDAN)).toBeVisible();
  await backToChat(page);
  await expect(anyBox(page)).toBeVisible();
  await expect(page.getByText(/^You blocked Jordan\./)).toHaveCount(0);
});

test("Confirm the chat of someone you blocked keeps what was said, says so in the box and on its row, and Unblock can be undone", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "jl" });
  await openAbout(page);
  await click(await setting(page, BLOCK_JORDAN));
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(await setting(page, UNBLOCK_JORDAN)).toBeVisible();

  await backToChat(page);
  await expect(boxSays(page, "Jordan")).toBeVisible();
  await expect(anyBox(page)).toHaveCount(0);
  // Opened by choice, it still shows what was said before the block.
  await expect(log(page)).toContainText(
    "Four with Noah, so everyone has a seat.",
  );
  await expect(log(page).getByText(HIDDEN)).toHaveCount(0);
  await shot(page, testInfo, "blocked-box");
  await toList(page);
  await expect(row(page, "Jordan Lee")).toHaveAccessibleName(/Blocked/);
  await expect(row(page, "Jordan Lee")).toContainText("You blocked Jordan.");
  await expect(row(page, "Jordan Lee")).not.toContainText("parking map");

  await click(row(page, "Jordan Lee"));
  await click(button(chat(page), "Unblock"));
  // Nothing is asked first, and it can be taken back.
  await expect(toast(page, "Unblocked Jordan.")).toBeVisible();
  await expect(anyBox(page)).toBeVisible();
  // An earlier toast fades out as the new one comes, with its own Undo.
  await expect(button(page, "Undo")).toHaveCount(1);
  await click(button(page, "Undo"));
  await expect(toast(page, "Blocked Jordan.")).toBeVisible();
  await expect(button(page, "Undo")).toHaveCount(0);
  await expect(boxSays(page, "Jordan")).toBeVisible();

  await click(button(chat(page), "Unblock"));
  await expect(anyBox(page)).toBeVisible();
  await expect(page.getByText(/^You blocked Jordan\./)).toHaveCount(0);
  await toList(page);
  await expect(row(page, "Jordan Lee")).not.toHaveAccessibleName(/Blocked/);
});

test("Confirm someone can be blocked and unblocked from their name in a group", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "formal" });
  await openAbout(page);
  await click(personRow(page, "Grace Liu"));
  await expect(button(dialog(page), /^Block Grace\b/)).toContainText(
    "Hides their messages here too.",
  );
  await click(button(dialog(page), /^Block Grace\b/));
  await expect(dialog(page)).toContainText("Block Grace Liu?");
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await click(personRow(page, "Grace Liu"));
  await shot(page, testInfo, "blocked-person");
  await click(button(dialog(page), /^Unblock Grace\b/));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await click(personRow(page, "Grace Liu"));
  await expect(button(dialog(page), /^Block Grace\b/)).toBeVisible();
});

test("Confirm in a shared group the messages of someone you blocked are hidden until you choose Show, in the chat and the list", async ({
  page,
}, testInfo) => {
  await blockInFormal(page, "Maya Chen");
  await happen(page, {
    kind: "receive",
    chat: "formal",
    from: "mc",
    text: "Written after the block",
  });

  await expect(log(page).getByText(HIDDEN)).toHaveCount(2);
  await expect(page.getByText("The deposit is paid.")).toHaveCount(0);
  await expect(page.getByText("Written after the block")).toHaveCount(0);
  // What everyone else said is as it was.
  await expect(log(page)).toContainText("Thanks! There are 11 left.");
  await expect(anyBox(page)).toBeVisible();
  await shot(page, testInfo, "blocked-group");

  await click(button(log(page), "Show").first());
  await expect(log(page)).toContainText("The deposit is paid.");
  await expect(log(page)).not.toContainText("Written after the block");
  await expect(log(page).getByText(HIDDEN)).toHaveCount(1);

  // Opened again, it's out of sight again.
  await toList(page);
  if (!isPhone(page)) await click(row(page, "Jordan Lee"));
  await click(row(page, "Spring formal"));
  await expect(log(page).getByText(HIDDEN)).toHaveCount(2);
  await expect(log(page)).not.toContainText("The deposit is paid.");
});

test("Confirm the chat of someone you blocked stops counting as unread, and its row says only that you blocked them", async ({
  page,
}, testInfo) => {
  await open(page);
  await expect(row(page, "Jordan Lee")).toHaveAccessibleName(/2 unread/);
  // Blocked from a group, so their chat is never opened.
  await click(row(page, "Road trip planning"));
  await openAbout(page);
  await click(personRow(page, "Jordan Lee"));
  await click(button(dialog(page), /^Block Jordan\b/));
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backToChat(page);
  await toList(page);

  const jordan = row(page, "Jordan Lee");
  await expect(jordan).toContainText("You blocked Jordan.");
  await expect(jordan).not.toContainText("parking map");
  await expect(jordan).toHaveAccessibleName(/Blocked/);
  await expect(jordan).not.toHaveAccessibleName(/unread/);
  await shot(page, testInfo, "blocked-row");
});

test("Confirm what someone you blocked writes in a group never counts as unread", async ({
  page,
}, testInfo) => {
  await blockInFormal(page, "Maya Chen");
  // Somewhere else, so nothing is read as it arrives.
  await toList(page);
  if (!isPhone(page)) await click(row(page, "Jordan Lee"));

  await happen(page, {
    kind: "receive",
    chat: "formal",
    from: "mc",
    text: "Written after the block",
  });
  await expect(row(page, "Spring formal")).toContainText(
    "Message from someone you blocked",
  );
  await expect(page.getByText("Written after the block")).toHaveCount(0);
  await expect(row(page, "Spring formal")).not.toHaveAccessibleName(/unread/);
  await shot(page, testInfo, "blocked-list");

  await happen(page, {
    kind: "receive",
    chat: "formal",
    from: "gl",
    text: "From someone else",
  });
  await expect(row(page, "Spring formal")).toHaveAccessibleName(/1 unread/);
});

test("Confirm someone you blocked can't be chosen for a group, and choosing them opens the chat you have", async ({
  page,
}, testInfo) => {
  const why = /You blocked Maya\. Unblock them to add them\./;
  await blockInFormal(page, "Maya Chen");
  await toList(page);

  await click(button(page, "New message"));
  await click(button(dialog(page), /^New group/));
  await expect(choice(page, "Maya Chen")).toBeDisabled();
  await expect(choice(page, "Maya Chen")).toContainText(why);
  await expect(choice(page, "Jordan Lee")).toBeEnabled();
  await shot(page, testInfo, "blocked-new-group");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await click(rows(page).filter({ hasText: "See you there" }));
  await openAbout(page);
  await click(button(about(page), "Add people"));
  await expect(choice(page, "Maya Chen")).toBeDisabled();
  await expect(choice(page, "Maya Chen")).toContainText(why);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backToChat(page);
  await toList(page);

  await click(button(page, "New message"));
  await expect(button(dialog(page), /^Maya Chen\b/)).toContainText(
    "You blocked them",
  );
  await click(button(dialog(page), /^Maya Chen\b/));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(boxSays(page, "Maya")).toBeVisible();
  await expect(button(chat(page), "Unblock")).toBeVisible();
});

test("Confirm choosing someone you blocked and have no chat with says to unblock them, and then starts it", async ({
  page,
}, testInfo) => {
  await blockInFormal(page, "Grace Liu");
  await toList(page);
  await click(button(page, "New message"));
  const grace = button(dialog(page), /^Grace Liu\b/);
  await expect(grace).toContainText("You blocked them");
  await click(grace);
  await expect(dialog(page)).toContainText(
    "You blocked Grace. Unblock them to message them.",
  );
  await shot(page, testInfo, "blocked-new-message");

  await click(
    button(dialog(page), "Unblock").or(
      dialog(page).getByRole("link", { name: "Unblock", exact: true }),
    ),
  );
  await expect(toast(page, "Unblocked Grace.")).toBeVisible();
  await click(grace);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Message Grace Liu", exact: true }),
  ).toBeVisible();
});

test("Confirm the block question, a blocked chat and a group with hidden messages pass accessibility checks in light and dark", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const check = async (what: string) => {
      await checkAccessibility(page);
      await shot(page, testInfo, `blocking-${what}-${colorScheme}`);
    };

    await open(page, { chat: "jl" });
    await openAbout(page);
    await click(await setting(page, BLOCK_JORDAN));
    await check("question");
    await click(button(dialog(page), "Block"));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await check("page");
    await backToChat(page);
    await expect(boxSays(page, "Jordan")).toBeVisible();
    await check("box");

    await blockInFormal(page, "Maya Chen");
    await expect(log(page).getByText(HIDDEN)).toBeVisible();
    await check("group");
    await toList(page);
    await click(button(page, "New message"));
    await click(button(dialog(page), /^New group/));
    await expect(choice(page, "Maya Chen")).toBeDisabled();
    await check("new-group");
  }
});

// ---- Settings › Privacy ----

/** A member who can be signed in as, with a name no other test uses. */
async function someone() {
  const lastName = `Block${tag()}`;
  const email = `${lastName.toLowerCase()}@example.test`;
  const { id } = await makeMember({ lastName, email, signIn: true });
  return { id, email, name: `Pat ${lastName}` };
}

const putBlock = (blocker: string, blocked: string) =>
  getDb().$client.query(
    `insert into message_blocks (blocker_member_id, blocked_member_id, created_at)
     values ($1, $2, now())`,
    [blocker, blocked],
  );

const blockedBy = async (blocker: string) =>
  (
    (
      await getDb().$client.query(
        `select blocked_member_id as id from message_blocks
         where blocker_member_id = $1`,
        [blocker],
      )
    ).rows as { id: string }[]
  ).map((found) => found.id);

const blockedList = (page: Page) =>
  page.getByRole("region", { name: "People you blocked", exact: true });

test("Confirm Privacy settings lists the people you blocked, and Unblock takes each one off", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const [me, first, second, blocker] = [
    await someone(),
    await someone(),
    await someone(),
    await someone(),
  ];
  await putBlock(me.id, first.id);
  await putBlock(me.id, second.id);
  // Someone who blocked you isn't yours to see.
  await putBlock(blocker.id, me.id);
  await signIn(context, me.email);
  await page.goto("/settings/privacy");

  const people = blockedList(page);
  const item = (name: string) =>
    people.getByRole("listitem").filter({ hasText: name });
  await expect(people.getByRole("listitem")).toHaveCount(2);
  await expect(item(first.name)).toBeVisible();
  await expect(item(second.name)).toBeVisible();
  await expect(page.getByText(blocker.name)).toHaveCount(0);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `blocked-settings-${colorScheme}`);
  }

  await click(button(item(first.name), /^Unblock/));
  await expect(toast(page, "Unblocked Pat.")).toBeVisible();
  await expect(item(first.name)).toHaveCount(0);
  // An earlier toast fades out as the new one comes, with its own Undo.
  await expect(button(page, "Undo")).toHaveCount(1);
  await click(button(page, "Undo"));
  await expect(toast(page, "Blocked Pat.")).toBeVisible();
  await expect(button(page, "Undo")).toHaveCount(0);
  await expect(item(first.name)).toBeVisible();
  await expect
    .poll(async () => (await blockedBy(me.id)).sort())
    .toEqual([first.id, second.id].sort());

  // The new toast comes up under the pointer, where Undo was, and stays while
  // it's there. On a desktop it lies over the next Unblock, so move off it.
  await page.mouse.move(0, 0);
  await expect(toast(page, "Blocked Pat.")).toHaveCount(0);

  await click(button(item(first.name), /^Unblock/));
  await expect(item(first.name)).toHaveCount(0);
  await expect.poll(() => blockedBy(me.id)).toEqual([second.id]);
  await expect(item(second.name)).toBeVisible();
  await page.reload();
  await expect(people.getByRole("listitem")).toHaveCount(1);

  await click(button(item(second.name), /^Unblock/));
  await expect(people.getByText(NOBODY)).toBeVisible();
  await expect.poll(() => blockedBy(me.id)).toEqual([]);
  await expect.poll(() => blockedBy(blocker.id)).toEqual([me.id]);
});

test("Confirm Privacy settings says how to block someone when you haven't blocked anyone", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const me = await someone();
  await signIn(context, me.email);
  await page.goto("/settings/privacy");

  await expect(blockedList(page).getByText(NOBODY)).toBeVisible();
  await expect(button(blockedList(page), /^Unblock/)).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "blocked-settings-empty");
});

test("Confirm blocking someone takes their words and name off the list at once, and Unblock brings them back", async ({
  page,
}, testInfo) => {
  // Hers is already the last message, and nothing is sent afterwards.
  await blockInFormal(page, "Maya Chen");
  await toList(page);
  const formal = row(page, "Spring formal");
  await expect(formal).toContainText("Message from someone you blocked");
  await expect(formal).not.toContainText("The deposit is paid.");
  await expect(formal).not.toContainText("Maya");
  await shot(page, testInfo, "blocked-last-message");

  await click(formal);
  await openAbout(page);
  await click(personRow(page, "Maya Chen"));
  await click(button(dialog(page), /^Unblock Maya\b/));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backToChat(page);
  await toList(page);
  await expect(formal).toContainText("The deposit is paid.");
  await expect(formal).toContainText("Maya");
  await expect(formal).not.toContainText("Message from someone you blocked");
});

test("Confirm someone you blocked who is already in the group is listed in Add people as already in it", async ({
  page,
}) => {
  await open(page);
  await click(rows(page).filter({ hasText: "See you there" }));
  await openAbout(page);
  await click(personRow(page, "Grace Liu"));
  await click(button(dialog(page), /^Block Grace\b/));
  await click(button(dialog(page), "Block"));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await click(button(about(page), "Add people"));
  await expect(choice(page, "Grace Liu")).toBeDisabled();
  await expect(choice(page, "Grace Liu")).toContainText("Already in the group");
});

test("Confirm People you blocked is up to date each time Privacy settings is opened again", async ({
  context,
  page,
}) => {
  test.skip(!switchOn("messages"), "Messages is off.");
  const [me, them] = [await someone(), await someone()];
  await signIn(context, me.email);
  await page.goto("/settings/privacy");
  const people = blockedList(page);
  const item = people.getByRole("listitem").filter({ hasText: them.name });
  await expect(people.getByText(NOBODY)).toBeVisible();
  // Gone if the page is ever loaded again.
  await page.evaluate(() => Object.assign(window, { stayed: true }));

  /** To Settings by the account menu, so the app keeps the page just left. */
  const leave = async () => {
    const name = new RegExp(
      isPhone(page) ? `account|${me.name}` : me.name,
      "i",
    );
    await click(
      page
        .getByRole("button", { name })
        .or(page.getByRole("link", { name }))
        .filter({ visible: true })
        .first(),
    );
    await click(page.getByRole("menuitem", { name: "Settings", exact: true }));
    await expect(page).toHaveURL(/\/settings$/);
  };
  const comeBack = async () => {
    await click(
      page
        .getByRole("link", { name: /^Privacy(?! notice)/ })
        .filter({ visible: true })
        .first(),
    );
    await expect(page).toHaveURL(/\/settings\/privacy$/);
  };

  await leave();
  await putBlock(me.id, them.id);
  await comeBack();
  await expect(item).toBeVisible();
  await expect(button(item, /^Unblock/)).toBeVisible();

  await click(button(item, /^Unblock/));
  await expect(item).toHaveCount(0);
  await expect.poll(() => blockedBy(me.id)).toEqual([]);
  await leave();
  await putBlock(me.id, them.id);
  await comeBack();
  await expect(item).toBeVisible();
  await expect(button(item, /^Unblock/)).toBeVisible();
  expect(await page.evaluate(() => "stayed" in window)).toBe(true);
});
