// What a member sees and does with a group, on the test-only Messages page: the
// whole page on a stand-in service with made-up people and no sign-in (Alex Kim
// is "me"). Of its chats, "formal" is Spring formal, where Hannah is the group
// admin and Alex isn't; the unnamed one that ends "See you there" is Alex's to
// run; "long" is Road trip planning; "chapter" has 46 people.
//
// Besides what the page already does for a "messages-test" event, two of these
// assume it takes:
//   { kind: "removed", chat }  Hannah removes Alex from that chat.
//   { kind: "added", chat }    Hannah adds Alex back to it.
// each changing who's in the chat, its periods and its gray line as HQ would.
import type { Locator, Page } from "@playwright/test";
import { checkAccessibility, expect, test } from "../support/test";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages";

const list = (page: Page) =>
  page.getByRole("region", { name: "Messages", exact: true });
const rows = (page: Page) => list(page).getByRole("link");
const about = (page: Page) =>
  page.getByRole("region", { name: "About this chat", exact: true });
const log = (page: Page) => page.getByRole("log");
const anyBox = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const dialog = (page: Page) => page.getByRole("dialog").last();
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
/** A person's row on a chat's page. */
const personRow = (page: Page, name: string) =>
  about(page).getByRole("button", { name: new RegExp(`\\b${name}\\b`) });
/** A person's checkbox in New message or Add people. */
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

/** Opens the chat's page from its header. */
async function openAbout(page: Page) {
  await click(button(page, /about this chat/));
  await expect(about(page).getByRole("heading", { level: 2 })).toBeVisible();
}

/** From the chat's page back to the chat. */
async function backToChat(page: Page) {
  await click(button(about(page), /^(Back|Close)$/));
  await expect(log(page)).toBeVisible();
}

const tab = (page: Page, name: "People" | "Settings") =>
  click(about(page).getByRole("tab", { name, exact: true }));

/** Where each of these starts down the page, to check their order. */
async function tops(targets: Locator[]) {
  const found: number[] = [];
  for (const target of targets) {
    await expect(target).toBeVisible();
    found.push((await target.boundingBox())!.y);
  }
  return found;
}

async function inThisOrder(targets: Locator[]) {
  const found = await tops(targets);
  expect(found).toEqual([...found].sort((a, b) => a - b));
}

/** The unnamed group Alex runs: Noah, Grace, Hannah and Alex. */
async function openOwnGroup(page: Page) {
  await open(page);
  await click(rows(page).filter({ hasText: "See you there" }));
  await expect(log(page)).toContainText("Carpool leaves from the library");
  await openAbout(page);
}

async function startGroup(page: Page, names: string[], called?: string) {
  await click(button(page, "New message"));
  await click(button(dialog(page), /^New group/));
  for (const name of names) await click(choice(page, name));
  if (called)
    await dialog(page)
      .getByLabel(/^Group name/)
      .fill(called);
  await click(button(dialog(page), "Start group"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(anyBox(page)).toBeVisible();
}

const EDIT = "Edit name, photo and description";
const ADD = /^Add people$/;
const LEAVE = /^Leave( group)?$/;
const REMOVE = /^Remove( from the group)?$/;

test("Confirm starting a group gives it its name and makes whoever started it its group admin", async ({
  page,
}, testInfo) => {
  await open(page);
  await startGroup(
    page,
    ["Priya Raman", "Jordan Lee", "Diego Flores"],
    "Spring picnic",
  );
  await expect(button(page, /about this chat/)).toContainText("Spring picnic");
  await openAbout(page);
  await expect(about(page)).toContainText("4 people");
  await expect(personRow(page, "You")).toContainText("Group admin");
  await inThisOrder([
    button(about(page), ADD),
    personRow(page, "You"),
    personRow(page, "Diego Flores"),
    personRow(page, "Jordan Lee"),
    personRow(page, "Priya Raman"),
  ]);
  await shot(page, testInfo, "group-started");
});

test("Confirm a chat's page lists Add people, you, the group admins, then everyone else from A to Z", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "formal" });
  await openAbout(page);
  await inThisOrder([
    button(about(page), ADD),
    personRow(page, "You"),
    personRow(page, "Hannah Park"),
    personRow(page, "Aisha Mohammed"),
    personRow(page, "Ethan Nguyen"),
    personRow(page, "Grace Liu"),
    personRow(page, "Maya Chen"),
  ]);
  await expect(personRow(page, "Hannah Park")).toContainText("Group admin");
  await expect(personRow(page, "You")).not.toContainText("Group admin");
  // Six people need no search.
  await expect(
    about(page).getByRole("searchbox", { name: "Search people" }),
  ).toHaveCount(0);
  await shot(page, testInfo, "group-people");
});

test("Confirm a chat with more than 20 people has a search and loads its people 30 at a time", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "chapter" });
  await openAbout(page);
  const others = about(page).getByRole("button", {
    name: /\b(Member [A-Z]{2}|Aisha|Ben Carter|Diego|Ethan|Grace|Hannah|Jordan|Maya|Noah|Priya)\b/,
  });
  await expect(personRow(page, "Aisha Mohammed")).toBeVisible();
  // Thirty, with or without your own row among them.
  await expect.poll(() => others.count()).toBeGreaterThanOrEqual(29);
  expect(await others.count()).toBeLessThanOrEqual(30);
  await expect(personRow(page, "Priya Raman")).toHaveCount(0);
  await shot(page, testInfo, "group-people-30");

  await expect(async () => {
    await others.last().scrollIntoViewIfNeeded();
    await expect(personRow(page, "Priya Raman")).toHaveCount(1, {
      timeout: 500,
    });
  }).toPass();

  const search = about(page).getByRole("searchbox", { name: "Search people" });
  await search.fill("Priya");
  await expect(personRow(page, "Priya Raman")).toBeVisible();
  await expect(others).toHaveCount(1);
  // HQ keeps a chapter chat's people, so nobody adds to it or leaves it.
  await expect(button(about(page), ADD)).toHaveCount(0);
  await expect(button(about(page), LEAVE)).toHaveCount(0);
});

test("Confirm adding people says they see messages from now on, counts them, and leaves a line in the group", async ({
  page,
}, testInfo) => {
  await openOwnGroup(page);
  await click(button(about(page), ADD));
  await expect(dialog(page)).toContainText(
    "They see messages from now on, not earlier ones.",
  );
  await expect(choice(page, "Noah Williams")).toBeDisabled();
  await expect(choice(page, "Noah Williams")).toContainText(
    "Already in the group",
  );
  await click(choice(page, "Diego Flores"));
  await expect(button(dialog(page), "Add 1 person")).toBeVisible();
  await click(choice(page, "Maya Chen"));
  await shot(page, testInfo, "group-add-people");
  await click(button(dialog(page), "Add 2 people"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(about(page)).toContainText("6 people");
  await expect(personRow(page, "Diego Flores")).toBeVisible();
  await backToChat(page);
  await expect(log(page)).toContainText(
    /You added (Diego Flores and Maya Chen|Maya Chen and Diego Flores)/,
  );
});

test("Confirm adding someone who would make the same people as another chat offers to open that one", async ({
  page,
}, testInfo) => {
  await open(page);
  await startGroup(page, ["Noah Williams", "Grace Liu"]);
  await openAbout(page);
  await click(button(about(page), ADD));
  await click(choice(page, "Jordan Lee"));
  await expect(dialog(page)).toContainText(
    "You already have a chat with these people",
  );
  await expect(dialog(page)).toContainText("Road trip planning");
  await shot(page, testInfo, "group-same-people");
  await click(button(dialog(page), "Open that chat"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(button(page, /about this chat/)).toContainText(
    "Road trip planning",
  );
});

test("Confirm someone who isn't a group admin can add people but not remove anyone or choose group admins", async ({
  page,
}) => {
  await open(page, { chat: "formal" });
  await openAbout(page);
  await expect(button(about(page), ADD)).toBeVisible();
  await click(personRow(page, "Grace Liu"));
  await expect(dialog(page)).toContainText("Grace");
  await expect(button(dialog(page), REMOVE)).toHaveCount(0);
  await expect(button(dialog(page), /group admin/i)).toHaveCount(0);
});

test("Confirm anyone in a small group can change its name and description, and the group sees lines for them", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "formal" });
  await openAbout(page);
  await tab(page, "Settings");
  await click(button(about(page), EDIT));
  await expect(
    dialog(page).getByRole("heading", { name: "Edit group" }),
  ).toBeVisible();
  const name = dialog(page).getByLabel(/^Name/);
  const description = dialog(page).getByLabel(/^Description/);
  await expect(name).toHaveValue("Spring formal");
  await expect(name).toHaveAttribute("maxlength", "60");
  await expect(description).toHaveAttribute("maxlength", "140");
  await name.fill("Spring gala");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Discard changes?")).toBeVisible();
  await click(page.getByRole("button", { name: "Keep editing" }));
  await description.fill("Tables and rides");
  await shot(page, testInfo, "group-edit");
  await click(button(dialog(page), "Save"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    about(page).getByRole("heading", { level: 2, name: "Spring gala" }),
  ).toBeVisible();
  await expect(about(page)).toContainText("Tables and rides");
  await backToChat(page);
  await expect(log(page)).toContainText("You named the group Spring gala");
  await expect(log(page)).toContainText("You changed the description");
});

test("Confirm once a group has more than 20 people, someone who isn't a group admin can't edit it", async ({
  page,
}) => {
  await open(page, { chat: "formal" });
  await openAbout(page);
  await tab(page, "Settings");
  await expect(button(about(page), EDIT)).toBeVisible();
  await tab(page, "People");
  await click(button(about(page), ADD));
  // Six are in it, so fifteen more make 21.
  for (const letter of "ABCDEFGHIJKLMNO") {
    await click(choice(page, `Member A${letter}`));
  }
  await click(button(dialog(page), "Add 15 people"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(about(page)).toContainText("21 people");
  await expect(
    about(page).getByRole("searchbox", { name: "Search people" }),
  ).toBeVisible();
  await tab(page, "Settings");
  await expect(button(about(page), LEAVE)).toBeVisible();
  await expect(button(about(page), EDIT)).toHaveCount(0);
});

test("Confirm a group admin can remove someone after being asked, and the group sees a line", async ({
  page,
}, testInfo) => {
  await openOwnGroup(page);
  await click(personRow(page, "Grace Liu"));
  await click(button(dialog(page), REMOVE));
  await expect(dialog(page)).toContainText("Remove Grace Liu from the group?");
  await expect(dialog(page)).toContainText(
    /Grace stops getting this group.s messages\. The group sees that you removed Grace\./,
  );
  await shot(page, testInfo, "group-remove");
  await click(button(dialog(page), "Remove"));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(personRow(page, "Grace Liu")).toHaveCount(0);
  await expect(about(page)).toContainText("3 people");
  await backToChat(page);
  await expect(log(page)).toContainText("You removed Grace Liu");
});

test("Confirm a group admin can make someone else one, and then stop being one", async ({
  page,
}, testInfo) => {
  await openOwnGroup(page);
  // The only group admin can't stop.
  await click(personRow(page, "You"));
  await expect(button(dialog(page), /Stop being a group admin/)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await click(personRow(page, "Noah Williams"));
  await click(button(dialog(page), /^Make a group admin/));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(personRow(page, "Noah Williams")).toContainText("Group admin");
  await shot(page, testInfo, "group-admins");

  await click(personRow(page, "You"));
  await click(button(dialog(page), /Stop being a group admin/));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(personRow(page, "You")).not.toContainText("Group admin");
  await backToChat(page);
  await expect(log(page)).toContainText("You made Noah Williams a group admin");
  await expect(log(page)).toContainText(/no longer a group admin/);
});

test("Confirm leaving as the last group admin asks first, names who takes over, and takes the group off your list", async ({
  page,
}, testInfo) => {
  await openOwnGroup(page);
  await tab(page, "Settings");
  await click(button(about(page), LEAVE));
  await expect(dialog(page)).toContainText(
    /You stop getting this group.s messages, and it goes from your list\. The others see that you left\. Anyone in the group can add you back\./,
  );
  // Noah has been in longest.
  await expect(dialog(page)).toContainText("Noah Williams");
  await shot(page, testInfo, "group-leave");
  await click(button(dialog(page), LEAVE));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(list(page)).toBeVisible();
  await expect(rows(page).filter({ hasText: "See you there" })).toHaveCount(0);
});

test("Confirm someone removed from a group is told so and can still read what they had", async ({
  page,
}, testInfo) => {
  await open(page, { chat: "formal" });
  await expect(anyBox(page)).toBeVisible();
  await happen(page, { kind: "removed", chat: "formal" });
  await expect(
    page.getByText(
      /^You.re no longer in this group\. You can still read it\.$/,
    ),
  ).toBeVisible();
  await expect(anyBox(page)).toHaveCount(0);
  await expect(log(page)).toContainText("The deposit is paid.");
  await happen(page, {
    kind: "receive",
    chat: "formal",
    from: "mc",
    text: "Said after Alex was out",
  });
  await shot(page, testInfo, "group-removed");
  await openAbout(page);
  await expect(button(about(page), ADD)).toHaveCount(0);
  await expect(button(about(page), EDIT)).toHaveCount(0);
  await expect(button(about(page), LEAVE)).toHaveCount(0);

  // Added back, they write again, and what was said meanwhile isn't there.
  await backToChat(page);
  await happen(page, { kind: "added", chat: "formal" });
  await expect(anyBox(page)).toBeVisible();
  await expect(log(page)).toContainText("The deposit is paid.");
  await expect(log(page)).not.toContainText("Said after Alex was out");
});

test("Confirm a group's page, its sheets and its questions pass accessibility checks in light and dark", async ({
  page,
}, testInfo) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const check = async (what: string) => {
      await checkAccessibility(page);
      await shot(page, testInfo, `group-${what}-${colorScheme}`);
    };
    const closeSheet = async () => {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };
    await openOwnGroup(page);
    await check("page");
    if (isPhone(page)) {
      for (const target of [
        button(about(page), ADD),
        personRow(page, "Noah Williams"),
      ]) {
        expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    }
    await click(button(about(page), ADD));
    await check("add");
    await closeSheet();
    await click(personRow(page, "Noah Williams"));
    await check("person");
    await closeSheet();
    await tab(page, "Settings");
    await check("settings");
    await click(button(about(page), EDIT));
    await check("editing");
    await closeSheet();
    await click(button(about(page), LEAVE));
    await check("leaving");
    await closeSheet();
  }
});
