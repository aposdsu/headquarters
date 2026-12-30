// Chat permissions in a chapter chat, on screen and against the messages
// service: the president makes a chat announcements only, adds a group admin,
// who takes a message down. Each member has a browser of their own.
//
// Assumed: "Chat permissions" opens a sheet with a button for each setting, then
// radio buttons and "Save"; "Group admins" opens a sheet with "Add a group
// admin", a button for each person, and "Stop <first name> being a group admin"
// once there are two.
import { randomUUID } from "node:crypto";
import type { Page, TestInfo } from "@playwright/test";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  auditLog,
  chatMembers,
  chats,
  grants,
  groups,
  messagesMemberVersion,
  positionHolders,
  positions,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { callMessages } from "../../server/messages/service.ts";
import { MESSAGES_SECRET, messagesURL } from "../support/messages-service";
import { baseURL } from "../support/ports";
import { checkAccessibility, expect, test } from "../support/test";
import { AUDIENCE_PICKER } from "./audience-picker-helpers";
import {
  anyBox,
  box,
  browserFor,
  closeBrowsers,
  liveMember,
  log,
  openChat,
  said,
  send,
  shown,
} from "./messages-live-helpers";
import { THIS_TERM } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
test.beforeEach(() => test.setTimeout(150_000));
test.afterEach(closeBrowsers);

/** Tells the service where HQ is, which it calls after a removal. */
async function tellWhereAppIs() {
  const { rows } = (await getDb().execute(
    sql`select nextval(${messagesMemberVersion.seqName!}::regclass) as next`,
  )) as unknown as { rows: { next: string }[] };
  await callMessages(
    { address: messagesURL, secrets: { current: MESSAGES_SECRET } },
    "settings",
    {
      body: {
        version: Number(rows[0]!.next),
        appUrl: baseURL,
        appName: "HQ",
      },
    },
  );
}

async function president() {
  const member = await liveMember();
  const [role] = await getDb()
    .insert(roles)
    .values({ name: `President ${member.lastName}` })
    .returning();
  await getDb()
    .insert(rolePermissions)
    .values({ roleId: role!.id, permission: "manage-chapter-chats" });
  await getDb()
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  return member;
}

async function heldGroup(called: string, ...holders: { id: string }[]) {
  const t = randomUUID().slice(0, 8);
  const [group] = await getDb()
    .insert(groups)
    .values({ name: `${called} ${t}` })
    .returning();
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: group!.id, name: `${called} lead ${t}` })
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
  await picker.press("Escape");
}

/** Makes a chat from New message; its maker is in the first group. */
async function makeChapterChat(page: Page, ...groupNames: string[]) {
  const name = `Chapter ${randomUUID().slice(0, 8)}`;
  await page.goto("/messages");
  await click(page.getByRole("button", { name: "New message", exact: true }));
  await click(
    lastDialog(page).getByRole("button", { name: /^New chapter chat/ }),
  );
  await lastDialog(page).getByLabel("Name").fill(name);
  for (const group of groupNames) await chooseGroup(page, group);
  await click(
    lastDialog(page).getByRole("button", { name: "Create chat", exact: true }),
  );
  await expect(box(page, name)).toBeVisible();
  const [chat] = await getDb().select().from(chats).where(eq(chats.name, name));
  return { id: chat!.id, name };
}

async function openWhoCanDo(page: Page) {
  await click(
    page.getByRole("button", { name: /about this chat/ }).filter({
      visible: true,
    }),
  );
  const about = page.getByRole("region", {
    name: "About this chat",
    exact: true,
  });
  // On a phone the page is still hidden just after the tap, so anything counted
  // then reads as missing.
  await expect(about.getByRole("heading", { level: 2 })).toBeVisible();
  await click(about.getByRole("tab", { name: "Settings", exact: true }));
  await click(about.getByRole("button", { name: /^Chat permissions/ }));
  const sheet = lastDialog(page);
  await expect(
    sheet.getByRole("button", { name: /^Write messages/ }),
  ).toBeVisible();
  return sheet;
}

/** Opens a message's options: a finger held on it on a phone, else a right click. */
async function options(page: Page, words: string) {
  const target = said(page, words);
  const copy = page.getByRole("menuitem", { name: "Copy", exact: true });
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  if (!isPhone(page)) {
    await target.click({ button: "right" });
  } else {
    await target.scrollIntoViewIfNeeded();
    const at = (await target.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const point = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point],
    });
    await expect(copy).toBeVisible();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  await expect(copy).toBeVisible();
}

const menuItem = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });

test("Confirm the president makes a chat announcements only, and a chair made its group admin takes down a message that the audit log puts their name to", async ({
  browser,
}, testInfo) => {
  await tellWhereAppIs();
  const [boss, chair, ben] = [
    await president(),
    await liveMember(),
    await liveMember(),
  ];
  const board = await heldGroup("Board", boss);
  const crew = await heldGroup("Crew", chair, ben);
  const a = await browserFor(browser, testInfo, boss);
  const chat = await makeChapterChat(a.page, board, crew);

  // Open before anything changes, so it has to change in front of them.
  const b = await browserFor(browser, testInfo, ben);
  await openChat(b.page, chat.id, chat.name);

  const sheet = await openWhoCanDo(a.page);
  for (const [setting, now] of [
    ["Write messages", "Everyone in the chat"],
    ["React and vote", "Everyone in the chat"],
    ["Add photos, files, events and polls", "Everyone in the chat"],
    ["Pin a message", "Only group admins"],
    ["Remove other people's messages", "Only group admins"],
    ["Edit the name, photo and description", "Only group admins"],
  ]) {
    await expect(
      sheet.getByRole("button", {
        name: new RegExp(`^${setting!.replaceAll("'", ".")}`),
      }),
    ).toContainText(now!);
  }
  await inBothSchemes(a.page, testInfo, "permissions-who-can-do-what");

  await click(sheet.getByRole("button", { name: /^Write messages/ }));
  const choice = lastDialog(a.page);
  await expect(choice).toContainText(
    "For announcements: everyone reads, admins write.",
  );
  await click(
    choice.getByRole("radio", { name: /^Group admins and some people/ }),
  );
  await expect(choice).toContainText("Only counts for people in this chat.");
  await click(choice.getByRole("button", { name: "Save", exact: true }));
  await expect(choice.getByText("Choose at least one.")).toBeVisible();
  await chooseGroup(a.page, board);
  await inBothSchemes(a.page, testInfo, "permissions-who-can-write");
  await click(choice.getByRole("button", { name: "Save", exact: true }));
  await expect(shown(a.page, "Saved.")).toBeVisible();
  await expect(
    lastDialog(a.page).getByRole("button", { name: /^Write messages/ }),
  ).toContainText("Group admins and");

  // One paragraph in place of the box, and the match is on its whole text.
  await expect(
    shown(
      b.page,
      "Only some people can write here. You can still react and vote.",
    ),
  ).toBeVisible();
  await expect(anyBox(b.page)).toHaveCount(0);
  await inBothSchemes(b.page, testInfo, "permissions-cannot-write");

  await click(
    lastDialog(a.page).getByRole("button", { name: /^Group admins/ }),
  );
  await click(
    lastDialog(a.page).getByRole("button", { name: /^Add a group admin/ }),
  );
  await click(
    lastDialog(a.page).getByRole("button", {
      name: new RegExp(chair.lastName),
    }),
  );
  await expect(shown(a.page, /is a group admin now\./)).toBeVisible();
  await expect(
    lastDialog(a.page).getByRole("button", {
      name: /^Stop .*being a group admin$/,
    }),
  ).toHaveCount(2);
  await inBothSchemes(a.page, testInfo, "permissions-group-admins");

  const words = `Meet at the pier ${randomUUID().slice(0, 6)}`;
  const later = `Bring a coat ${randomUUID().slice(0, 6)}`;
  await openChat(a.page, chat.id, chat.name);
  await send(a.page, chat.name, words);
  await send(a.page, chat.name, later);

  await expect(said(b.page, words)).toBeVisible();
  await options(b.page, words);
  for (const name of ["Reply", "Pin", "Remove for everyone"]) {
    await expect(menuItem(b.page, name)).toHaveCount(0);
  }
  await b.page.keyboard.press("Escape");

  const c = await browserFor(browser, testInfo, chair);
  await openChat(c.page, chat.id, chat.name);
  await options(c.page, words);
  await click(menuItem(c.page, "Remove for everyone"));
  const question = lastDialog(c.page);
  await expect(question).toContainText("Remove this message?");
  await expect(question).toContainText(
    /Everyone sees .Message removed. in its place\. Pat sees that it was removed\./,
  );
  await expect(question).toContainText(
    "The audit log records that you did, not what it said.",
  );
  await inBothSchemes(c.page, testInfo, "permissions-remove-question");
  await click(
    question.getByRole("button", { name: "Remove message", exact: true }),
  );

  await expect(said(b.page, "Message removed")).toBeVisible();
  await expect(said(a.page, "This message was removed.")).toBeVisible();
  for (const page of [a.page, b.page, c.page]) {
    await expect(page.getByText(words)).toHaveCount(0);
  }
  await expect(log(b.page)).not.toContainText(chair.lastName);
  await inBothSchemes(b.page, testInfo, "permissions-message-removed");

  const entries = () =>
    getDb()
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "chapter-chats.remove-message"),
          eq(auditLog.recordId, chat.id),
        ),
      );
  await expect
    .poll(async () => (await entries()).length, { timeout: 30_000 })
    .toBe(1);
  const [entry] = await entries();
  expect(entry!.actorMemberId).toBe(chair.id);
  expect(JSON.stringify(entry)).not.toContain("Meet at the pier");
});

test("Confirm a chat left with no group admin gets one from someone with Manage chapter chats who isn't in it", async ({
  browser,
}, testInfo) => {
  const [maker, ben, outside] = [
    await president(),
    await liveMember(),
    await president(),
  ];
  const group = await heldGroup("Crew", maker, ben);
  const a = await browserFor(browser, testInfo, maker);
  const chat = await makeChapterChat(a.page, group);
  await send(a.page, chat.name, "Only for the crew");
  await getDb()
    .update(chatMembers)
    .set({ isAdmin: false })
    .where(eq(chatMembers.chatId, chat.id));

  const c = await browserFor(browser, testInfo, outside);
  await c.page.goto("/messages");
  await click(
    c.page.getByRole("button", { name: "Message settings", exact: true }),
  );
  await click(
    lastDialog(c.page).getByRole("button", { name: /^Chapter chats/ }),
  );
  await click(
    lastDialog(c.page).getByRole("button", { name: new RegExp(chat.name) }),
  );
  const sheet = lastDialog(c.page);
  await expect(sheet).toContainText(
    'Not assigned. People with "Manage chapter chats" can assign someone.',
  );
  await click(sheet.getByRole("button", { name: /^Group admins/ }));
  await click(
    lastDialog(c.page).getByRole("button", { name: /^Add a group admin/ }),
  );
  await click(
    lastDialog(c.page).getByRole("button", { name: new RegExp(ben.lastName) }),
  );
  await expect(shown(c.page, /is a group admin now\./)).toBeVisible();
  await expect(c.page.getByText("Only for the crew")).toHaveCount(0);
  await expect(anyBox(c.page)).toHaveCount(0);
  await inBothSchemes(c.page, testInfo, "permissions-admin-from-outside");
});

test("Confirm Save pressed before the list of people has loaded shows it's working, then says to choose at least one, or that the list didn't load", async ({
  browser,
}, testInfo) => {
  test.skip(
    !testInfo.project.name.startsWith("phone"),
    "the same at every width",
  );
  await tellWhereAppIs();
  const boss = await president();
  const board = await heldGroup("Board", boss);
  // Without the service worker, which could let a request past the hold.
  const { page } = await browserFor(browser, testInfo, boss, {
    serviceWorkers: "block",
  });
  const chat = await makeChapterChat(page, board);
  const permissions = async () => {
    const [saved] = await getDb()
      .select()
      .from(chats)
      .where(eq(chats.id, chat.id));
    return saved!.permissions;
  };
  const before = await permissions();
  const sheet = await openWhoCanDo(page);

  // From here the next question about this chat is who it can be, which waits
  // until it's told to arrive or to fail. Only that first one can arrive: Save
  // has to use its answer, so any asking again fails.
  let asked = 0;
  let answer: (arrives: boolean) => void = () => {};
  let held = new Promise<boolean>((resolve) => (answer = resolve));
  await page.route("**/*", async (route) => {
    const request = route.request();
    const asks =
      request.headers()["next-action"] && request.postData()?.includes(chat.id);
    if (!asks) return route.fallback();
    const first = ++asked === 1;
    return first && (await held) ? route.fallback() : route.abort("failed");
  });

  /** Picks "some people" and saves, with the list of them not here yet. */
  async function saveEarly() {
    await click(sheet.getByRole("button", { name: /^Write messages/ }));
    const choice = lastDialog(page);
    await click(
      choice.getByRole("radio", { name: /^Group admins and some people/ }),
    );
    await expect(
      choice.getByRole("status", { name: "Loading…" }),
    ).toBeVisible();
    const save = choice.getByRole("button", { name: /^Sav/ });
    await click(save);
    await expect(save, "Save shows it's working").toHaveAttribute(
      "aria-busy",
      "true",
    );
    return { choice, save };
  }

  const arriving = await saveEarly();
  answer(true);
  await expect(arriving.choice.getByText("Choose at least one.")).toBeVisible();
  await expect(arriving.save).not.toHaveAttribute("aria-busy", "true");
  await shot(page, testInfo, "permissions-saved-early");
  await click(
    arriving.choice.getByRole("button", { name: "Cancel", exact: true }),
  );

  held = new Promise<boolean>((resolve) => (answer = resolve));
  asked = 0;
  const failing = await saveEarly();
  answer(false);
  await expect(
    failing.choice.getByText("Couldn't load who can be in it."),
  ).toBeVisible();
  await expect(failing.save).not.toHaveAttribute("aria-busy", "true");
  await shot(page, testInfo, "permissions-list-did-not-load");
  expect(await permissions()).toEqual(before);
});
