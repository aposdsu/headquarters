// The chapter's chats on screen, where no messages service is needed: what
// someone without "Manage chapter chats" is offered, on the test-only Messages
// page, and the "Chat" box on a group's page in Groups and positions, signed
// in. Making a chat from New message, "Chat permissions", deleting one and
// "Chapter chats" in Message settings need members and chats the service knows,
// so they're in messages-live.spec.ts.
//
// On the test-only page, Alex Kim is "me", doesn't hold the permission, and is
// in "Whole chapter", the made-up chat for the whole chapter. No new test-page
// event or made-up chat is needed.
//
// Assumed: the box on a group's page is a region named "Chat"; "Make a chat"
// opens a dialog titled "New chapter chat" with the group already chosen, a
// "Name" field, radio buttons to choose a "Group admin" when the maker won't be
// in it, and "Create chat". The group's page is only the group admin's choice
// away from the rest, so nothing else is assumed about it.
import type { Locator, Page, TestInfo } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  grants,
  groups,
  positionHolders,
  positions,
  rolePermissions,
  roles,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { main, makeMember, tag, THIS_TERM } from "./roster-helpers";
import { click, needsDatabase, SEEDED, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";

const dialog = (page: Page) => page.getByRole("dialog").last();
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });

async function bothSchemes(page: Page, testInfo: TestInfo, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `${name}-${colorScheme}`);
  }
}

test("Confirm someone without the permission finds the chat for all current members first in New message, and is offered nothing that makes or changes a chapter chat", async ({
  page,
}, testInfo) => {
  await page.goto(PAGE);
  await click(button(page, "New message"));
  const everyone = button(dialog(page), /Whole chapter\s*All current members/);
  const newGroup = button(dialog(page), /^New group/);
  await expect(everyone).toBeVisible();
  await expect(newGroup).toBeVisible();
  // Both measured in one go: on a phone the sheet may still be sliding up.
  const [everyoneTop, newGroupTop] = await page.evaluate(
    (rows) => rows.map((row) => row!.getBoundingClientRect().top),
    [await everyone.elementHandle(), await newGroup.elementHandle()],
  );
  expect(everyoneTop).toBeLessThan(newGroupTop!);
  await expect(button(dialog(page), /New chapter chat/)).toHaveCount(0);
  await bothSchemes(page, testInfo, "new-message-everyone-first");

  await click(everyone);
  await click(button(page, /about this chat/));
  const about = page.getByRole("region", {
    name: "About this chat",
    exact: true,
  });
  await expect(about.getByRole("heading", { level: 2 })).toHaveText(
    "Whole chapter",
  );
  // Alumni are on record too, so it never says everyone in the chapter.
  await expect(about).toContainText("All current members.");
  await expect(about).not.toContainText("Everyone in the chapter");
  const settings = about.getByRole("tab", { name: "Settings", exact: true });
  if (await settings.count()) await click(settings);
  await expect(button(about, /^Leave/)).toHaveCount(0);
  await expect(button(about, /^Chat permissions/)).toHaveCount(0);
});

/** A group whose one position three members hold this term. */
async function committee() {
  const t = tag();
  const [group] = await getDb()
    .insert(groups)
    .values({ name: `Committee ${t}` })
    .returning();
  const [position] = await getDb()
    .insert(positions)
    .values({ groupId: group!.id, name: `Helper ${t}` })
    .returning();
  const people = [];
  for (const first of ["Ab", "Cd", "Ef"]) {
    const member = await makeMember({ lastName: `${first}${t}`, signIn: true });
    people.push(member);
    await getDb().insert(positionHolders).values({
      memberId: member.id,
      positionId: position!.id,
      termId: THIS_TERM,
    });
  }
  return { id: group!.id, name: group!.name, people, t };
}

/** A signed-in member whose role holds exactly these permissions. */
async function memberWith(page: Page, ...permissions: string[]) {
  const t = tag();
  const member = await makeMember({ lastName: `Gh${t}`, signIn: true });
  const [role] = await getDb()
    .insert(roles)
    .values({ name: `Made ${t}` })
    .returning();
  await getDb()
    .insert(rolePermissions)
    .values(
      permissions.map((permission) => ({ roleId: role!.id, permission })),
    );
  await getDb()
    .insert(grants)
    .values({ roleId: role!.id, termId: THIS_TERM, memberId: member.id });
  await signIn(page.context(), member.email!);
  return member;
}

const chatBox = (page: Page) =>
  main(page).getByRole("region", { name: "Chat", exact: true });

test("Confirm someone with Manage chapter chats makes a chat from a group's page, sees how many people it has, and the box then names it and who can write", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const group = await committee();
  await signIn(context, SEEDED.admin);
  await page.goto(`/groups/${group.id}`);
  const box = chatBox(page);
  if (!switchOn("messages")) {
    await expect(
      page.getByRole("heading", { name: group.name }).first(),
    ).toBeVisible();
    await expect(box).toHaveCount(0);
    await expect(button(page, "Make a chat")).toHaveCount(0);
    return;
  }
  await expect(box).toContainText(
    "Make a chat for whoever is in this group. It keeps up as people join and leave.",
  );
  await bothSchemes(page, testInfo, "group-chat-box-empty");

  await click(button(box, "Make a chat"));
  const form = dialog(page);
  await expect(form).toContainText("New chapter chat");
  await expect(form.getByText(/\b3 people\b/).first()).toBeVisible();
  const name = `Chat ${group.t}`;
  await form.getByLabel("Name").fill("");
  await click(button(form, "Create chat"));
  await expect(form.getByText("Enter a name.")).toBeVisible();
  await form.getByLabel("Name").fill(name);

  // Riley, the admin, holds none of the group's positions, so chooses who runs it.
  await expect(form).toContainText(
    "You won't be in this chat, so choose someone in it to run it.",
  );
  await click(button(form, "Create chat"));
  await expect(form.getByText("Choose a group admin.")).toBeVisible();
  await click(
    form.getByRole("radio", { name: new RegExp(group.people[0]!.lastName) }),
  );
  await bothSchemes(page, testInfo, "group-chat-new");
  await click(button(form, "Create chat"));
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await expect(box).toContainText(name);
  await expect(box).toContainText("3 people · Everyone can write");
  await expect(button(box, "Make a chat")).toHaveCount(0);
  await bothSchemes(page, testInfo, "group-chat-box");

  // Not being in it, the box opens its settings and never its messages.
  await click(
    box
      .getByRole("link", { name: new RegExp(name) })
      .or(box.getByRole("button", { name: new RegExp(name) }))
      .first(),
  );
  await expect(dialog(page)).toContainText(
    /You aren.t in this chat, so you can.t read it\. You can change who can do what\./,
  );
  await expect(page.getByRole("log")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Nobody else is in the chat, so deleting the group says what becomes of it.
  await page.goto(`/groups/${group.id}`);
  await click(button(page, /^Delete group/).first());
  await expect(dialog(page)).toContainText("Its chat");
  await expect(dialog(page)).toContainText(
    /Its people can read it for 30 more days, then it.s deleted\./,
  );
});

test("Confirm a group's page offers Make a chat with Manage chapter chats and never with only Manage groups and positions", async ({
  page,
  browser,
}, testInfo) => {
  const group = await committee();
  await memberWith(page, "manage-groups-and-positions", "manage-chapter-chats");
  await page.goto(`/groups/${group.id}`);
  if (switchOn("messages")) {
    await expect(button(chatBox(page), "Make a chat")).toBeVisible();
  } else {
    await expect(
      page.getByRole("heading", { name: group.name }).first(),
    ).toBeVisible();
    await expect(chatBox(page)).toHaveCount(0);
    await expect(button(page, "Make a chat")).toHaveCount(0);
  }

  const other = await browser.newContext({ ...testInfo.project.use });
  const theirs = await other.newPage();
  await memberWith(theirs, "manage-groups-and-positions");
  await theirs.goto(`/groups/${group.id}`);
  await expect(
    theirs.getByRole("heading", { name: group.name }).first(),
  ).toBeVisible();
  await expect(button(theirs, "Make a chat")).toHaveCount(0);
  if (!switchOn("messages")) await expect(chatBox(theirs)).toHaveCount(0);
  await other.close();
});
