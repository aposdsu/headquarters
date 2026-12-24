import {
  devices,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { eq } from "drizzle-orm";
import { createEvent, signUpForEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createStoreItem } from "../../server/actions/store.ts";
import { joinWaitlist } from "../../server/actions/waitlist.ts";
import { getDb } from "../../server/db/index.ts";
import {
  accountTypes,
  blogPosts,
  calendars,
  events,
  eventSignUps,
  storedFiles,
} from "../../server/db/schema.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import {
  makeAudience,
  makePoster,
  seedAnnouncement,
  toAccountTypes,
} from "./announcements-helpers";
import {
  makePublisher,
  makeWriter,
  openFeed,
  searchPosts,
  seedPost,
} from "./blog-helpers";
import { endedEvent, officer } from "./closing-helpers";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import { execMemberId } from "./events-helpers";
import { bigOf, lineIn, world } from "./family-tree-helpers";
import {
  connect,
  makeAccountTypeAudience,
  sundayAhead,
} from "./free-time-helpers";
import { grantOnly, makeInviter } from "./invitations-helpers";
import {
  barTop,
  expectRefusedKindClear,
  expectWrongAmountClear,
  expectWrongPriceClear,
} from "./form-errors-helpers";
import {
  cutShort,
  enlarge,
  inside,
  largeTextBrowser,
  overlapping,
  overlaps,
  type Rect,
  seen as seenNow,
} from "./large-text-helpers";
import { lineCount, sidewaysScroll } from "./layout-helpers";
import {
  comeBack,
  makeMember as makeNotified,
  note,
  noteMany,
  openNotifications,
  row as notificationRow,
} from "./notifications-helpers";
import { makeAccountType, makeMany, makeMember, tag } from "./roster-helpers";
import {
  chooseFile,
  columnSelect,
  csv,
  csvFile,
  expectStep,
  next,
  openImport,
} from "./people-import-helpers";
import { addFilter, pickSetting, showColumns } from "./report-builder-helpers";
import { membersReport } from "./reports-helpers";
import { openSearch, result } from "./search-helpers";
import { seedFile, seedFolder } from "./shared-files-helpers";
import { memberIdOf, seedSubscribed } from "./subscribed-calendar-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// Phone and tablet pages with text at twice its size, and the few places where
// long values need the same room at normal size. The sidebar, the app bar and
// the calendar have their own specs.

needsDatabase();

const PHONE = { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } };
const TABLET = { width: 768, height: 1024 };

/**
 * Reads an element once it shows and two reads a frame apart agree. A page just
 * opened, or just enlarged, can still be swapping its loading screen for the
 * real thing, so a single read may find nothing, or a place about to change.
 */
async function whenStill<T>(target: Locator, read: () => Promise<T | null>) {
  let still: T | null = null;
  await expect
    .poll(
      async () => {
        still = null;
        if (!(await target.isVisible())) return false;
        // A read that loses its element to a swap is tried again.
        const first = await read().catch(() => null);
        await target.page().evaluate(async () => {
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
        });
        const second = await read().catch(() => null);
        if (second && JSON.stringify(first) === JSON.stringify(second)) {
          still = second;
        }
        return still !== null;
      },
      { message: `${target} shows and holds still`, timeout: 10_000 },
    )
    .toBe(true);
  return still as T;
}

/** The box around an element, once it holds still. */
const boxOf = (target: Locator) =>
  whenStill<Rect>(target, async () => {
    const box = await target.boundingBox({ timeout: 1000 });
    if (!box?.width || !box.height) return null;
    return {
      left: box.x,
      top: box.y,
      right: box.x + box.width,
      bottom: box.y + box.height,
    };
  });

/** What can be seen of an element, or of its words alone, once it holds still. */
const seen = (target: Locator, what: "all" | "text" = "all") =>
  whenStill(target, () => seenNow(target, what));

const skipUnlessPhone = (page: Page) =>
  test.skip(!isPhone(page), "Phone rules");
/** For tests that set a tablet's width themselves, so they run once. */
const skipOnPhone = (page: Page) =>
  test.skip(isPhone(page), "Sets its own width");

/** A phone whose own text size is twice the normal, signed in. */
async function largePhone(email: string) {
  const { context, close } = await largeTextBrowser("browser", PHONE);
  try {
    await signIn(context, email);
    return { page: await context.newPage(), close };
  } catch (error) {
    await close();
    throw error;
  }
}

const title = (page: Page) => page.getByRole("heading", { level: 1 });

const fontSize = (target: Locator) =>
  target.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test("Confirm text on a phone follows the browser's own text size, and inputs are 16px at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  const parts = (on: Page) =>
    [
      ["body text", on.locator("body")],
      ["a button", on.getByRole("tab").first()],
      ["an input", on.getByRole("searchbox", { name: "Search members" })],
    ] as const;

  await signIn(context, SEEDED.exec);
  await page.goto("/members");
  const normal: number[] = [];
  for (const [, at] of parts(page)) {
    await expect(at).toBeVisible();
    normal.push(await fontSize(at));
  }
  expect(normal[2], "an input's text at normal size").toBe(16);

  const large = await largePhone(SEEDED.exec);
  try {
    await large.page.goto("/members");
    await enlarge(large.page, "browser");
    await shot(large.page, testInfo, "browser-text-size");
    for (const [i, [what, at]] of parts(large.page).entries()) {
      await expect(at).toBeVisible();
      expect.soft(await fontSize(at), what).toBe(normal[i]! * 2);
    }
  } finally {
    await large.close();
  }
});

type Header = {
  name: string;
  path: string;
  actions: (page: Page) => Locator[];
};

const MEMBERS: Header = {
  name: "Members",
  path: "/members",
  actions: (page) => [
    page.getByRole("main").getByRole("link", { name: "Family tree" }),
    page.getByRole("main").getByRole("link", { name: "Add member" }),
  ],
};
const FAMILY_TREE: Header = {
  name: "Family tree",
  path: "/members/family-tree",
  actions: (page) => [
    // A phone's header also holds the Tree and List switch.
    ...(page.viewportSize()!.width < 768
      ? [page.getByRole("radiogroup", { name: "View" })]
      : []),
    page.getByRole("link", { name: "Manage families" }),
  ],
};
const GROUPS: Header = {
  name: "Groups and positions",
  path: "/groups",
  actions: (page) => [
    // On a phone, Assign positions is under the header, not in it.
    ...(page.viewportSize()!.width < 768
      ? []
      : [page.getByRole("link", { name: "Assign positions" })]),
    page.getByRole("button", { name: "New group" }),
  ],
};

/** Where the title and each header action are, once they all show. */
async function headerOf(page: Page, header: Header) {
  await expect(title(page)).toHaveText(header.name);
  const actions: [string, Rect][] = [];
  for (const [i, at] of header.actions(page).entries()) {
    await expect(at).toBeVisible();
    actions.push([`action ${i + 1}`, await boxOf(at)]);
  }
  return { title: await boxOf(title(page)), actions };
}

const middle = (rect: Rect) => (rect.top + rect.bottom) / 2;

/** The title whole, clear of the actions, which share its row or start a second one. */
async function expectHeaderHolds(
  page: Page,
  header: Header,
  secondLine: "must" | "may",
) {
  const at = await headerOf(page, header);
  const width = page.viewportSize()!.width;
  const words = (await seen(title(page), "text"))!;
  expect
    .soft(await cutShort(title(page)), `${header.name}: the title is cut`)
    .toEqual([]);
  expect
    .soft(words.right, `${header.name}: the title stays on screen`)
    .toBeLessThanOrEqual(width);
  expect
    .soft(
      overlapping([["the title", words], ...at.actions]),
      `${header.name}: things that overlap`,
    )
    .toEqual([]);
  for (const [what, rect] of at.actions) {
    expect
      .soft(rect.right, `${header.name}: ${what} stays on screen`)
      .toBeLessThanOrEqual(width);
  }
  const top = Math.min(...at.actions.map(([, r]) => r.top));
  const oneRow = top < at.title.bottom - 1;
  if (oneRow && secondLine === "may") return;
  // 8px, which may grow with the text.
  const gap = top - at.title.bottom;
  expect
    .soft(gap, `${header.name}: space above the actions`)
    .toBeGreaterThanOrEqual(7);
  expect
    .soft(gap, `${header.name}: space above the actions`)
    .toBeLessThanOrEqual(17);
  expect
    .soft(
      Math.abs(Math.min(...at.actions.map(([, r]) => r.left)) - at.title.left),
      `${header.name}: the actions start at the left`,
    )
    .toBeLessThanOrEqual(1);
}

test("Confirm a phone's page title is never cut and actions that don't fit beside it at 200% go on a second line, while at normal size they share its row", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  await signIn(context, SEEDED.admin);
  for (const header of [MEMBERS, FAMILY_TREE]) {
    await page.goto(header.path);
    const at = await headerOf(page, header);
    for (const [what, rect] of at.actions) {
      expect
        .soft(
          Math.abs(middle(rect) - middle(at.title)),
          `${header.name} at normal size: ${what} is on the title's row`,
        )
        .toBeLessThanOrEqual(2);
    }
  }

  const large = await largePhone(SEEDED.admin);
  try {
    for (const header of [MEMBERS, FAMILY_TREE, GROUPS]) {
      await large.page.goto(header.path);
      await enlarge(large.page, "browser");
      await shot(large.page, testInfo, `large-header-${header.path.slice(1)}`);
      await expectHeaderHolds(large.page, header, "must");
    }
  } finally {
    await large.close();
  }
});

test("Confirm a tablet's page title is never cut or overlapped by its actions with the page's text at 200%", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  test.setTimeout(120_000);
  await signIn(context, SEEDED.admin);
  await page.setViewportSize(TABLET);
  for (const header of [MEMBERS, FAMILY_TREE, GROUPS]) {
    await page.goto(header.path);
    await headerOf(page, header);
    await enlarge(page, "page");
    await shot(page, testInfo, `large-tablet-header-${header.name}`);
    // A tablet has room for some of these beside their title.
    await expectHeaderHolds(page, header, "may");
  }
});

type SearchRow = {
  path: string;
  field: (page: Page) => Locator;
  buttons: (page: Page) => Locator[];
};

const main = (page: Page) => page.getByRole("main");
const filterButton = (page: Page) =>
  main(page).getByRole("button", { name: /^Filter/ });
const searchMembers = (page: Page) =>
  page.getByRole("searchbox", { name: "Search members" });

const SEARCH_ROWS: SearchRow[] = [
  {
    path: "/members",
    field: searchMembers,
    buttons: (page) => [
      filterButton(page),
      main(page).getByRole("radiogroup", { name: "View" }),
    ],
  },
  {
    path: "/files",
    field: (page) => page.getByRole("searchbox", { name: "Search files" }),
    buttons: (page) => [
      main(page).getByRole("button", { name: /^Sort/ }),
      filterButton(page),
    ],
  },
  {
    path: "/money",
    field: searchMembers,
    buttons: (page) => [filterButton(page)],
  },
];

async function searchRowOf(page: Page, row: SearchRow) {
  await expect(row.field(page)).toBeVisible();
  const buttons: Rect[] = [];
  for (const at of row.buttons(page)) {
    await expect(at).toBeVisible();
    buttons.push(await boxOf(at));
  }
  return { field: await boxOf(row.field(page)), buttons };
}

test("Confirm a phone's search field stays at least 256px wide at 200% with its buttons clear of it, and shares a row with them at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const t = tag();
  const treasurer = await makeTreasurer(`Search${t}`);
  // Something to search on each page: a member who owes, and a file.
  const type = await makeAccountType(`Search type ${t}`);
  await makeMember({ lastName: `Owes${t}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await seedFile({
    name: `Search row ${t}`,
    kind: "file",
    addedBy: treasurer.id,
  });

  await signIn(context, treasurer.email);
  for (const row of SEARCH_ROWS) {
    await page.goto(row.path);
    const at = await searchRowOf(page, row);
    for (const button of at.buttons) {
      expect
        .soft(
          button.top < at.field.bottom && button.bottom > at.field.top,
          `${row.path} at normal size: a button left the field's row`,
        )
        .toBe(true);
      expect
        .soft(overlaps(at.field, button), `${row.path} at normal size: overlap`)
        .toBe(false);
    }
  }

  const large = await largePhone(treasurer.email);
  try {
    for (const row of SEARCH_ROWS) {
      await large.page.goto(row.path);
      await enlarge(large.page, "browser");
      const at = await searchRowOf(large.page, row);
      await shot(large.page, testInfo, `large-search-${row.path.slice(1)}`);
      expect
        .soft(at.field.right - at.field.left, `${row.path}: the field's width`)
        .toBeGreaterThanOrEqual(255.5);
      for (const button of at.buttons) {
        expect
          .soft(overlaps(at.field, button), `${row.path}: overlaps the field`)
          .toBe(false);
        expect
          .soft(button.right, `${row.path}: a button stays on screen`)
          .toBeLessThanOrEqual(390);
      }
      const under = at.buttons.filter((b) => b.top >= at.field.bottom - 1);
      if (under.length === 0) continue;
      const gap = Math.min(...under.map((b) => b.top)) - at.field.bottom;
      expect
        .soft(gap, `${row.path}: space under the field`)
        .toBeGreaterThanOrEqual(7);
      expect
        .soft(gap, `${row.path}: space under the field`)
        .toBeLessThanOrEqual(17);
      expect
        .soft(
          Math.abs(Math.min(...under.map((b) => b.left)) - at.field.left),
          `${row.path}: the buttons start at the left`,
        )
        .toBeLessThanOrEqual(1);
    }
  } finally {
    await large.close();
  }
});

type Placed = "under" | "right of" | "elsewhere";

/** How far an element starts from the top left of the page's content area. */
const intoPage = (target: Locator) =>
  target.evaluate((el) => {
    const around = el.closest("main")!;
    const style = getComputedStyle(around);
    const page = around.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return {
      left: box.left - page.left - parseFloat(style.paddingLeft),
      top: box.top - page.top - parseFloat(style.paddingTop),
    };
  });

/** Where the second is from the first. */
async function placed(first: Locator, second: Locator): Promise<Placed> {
  const [a, b] = [await boxOf(first), await boxOf(second)];
  if (b.left >= a.right - 1) return "right of";
  return b.top >= a.bottom - 1 ? "under" : "elsewhere";
}

test("Confirm a tablet's profile, group and store item become one column in the phone's order with the page's text at 200%, and keep two at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  test.setTimeout(120_000);
  const t = tag();
  const type = await makeAccountType(`Column type ${t}`);
  const member = await makeMember({
    firstName: "Rowan",
    lastName: `Onecolumn${t}`,
    // Their own profile then shows the full first name, so it has an About
    // box for the main column.
    preferredFirstName: "Ro",
    typeId: type.id,
    pronouns: "they/them",
    phone: "619-555-0142",
    birthday: [3, 14],
    signIn: true,
  });
  await grantOnly(member.id, "manage-groups-and-positions");
  await grantOnly(member.id, "manage-the-store");
  const item = await createStoreItem(
    getDb(),
    { memberId: member.id },
    { name: `Column scarf ${t}`, sizes: [{ size: "M", price: "35.00" }] },
  );
  if (!item.ok) throw new Error(`createStoreItem: ${JSON.stringify(item)}`);
  await signIn(context, member.email);
  await page.setViewportSize(TABLET);

  // The arrangement is applied after the page loads, so each is waited for.
  const becomes = (first: Locator, second: Locator, where: Placed) =>
    expect
      .poll(() => placed(first, second), { message: `is ${where}` })
      .toBe(where);

  await page.goto(`/members/${member.id}`);
  const header = title(page).locator("..");
  const edit = page.getByRole("link", { name: "Edit profile" });
  const about = page.getByRole("region", { name: "About" });
  const contact = page.getByRole("region", { name: "Contact" });
  for (const at of [header, edit, about, contact]) {
    await expect(at).toBeVisible();
  }
  await becomes(header, about, "right of");
  await enlarge(page, "page");
  await becomes(header, edit, "under");
  await becomes(edit, about, "under");
  await becomes(about, contact, "under");
  await shot(page, testInfo, "one-column-profile");

  await page.goto(`/groups/${seedGroups.service.id}`);
  const editGroup = page.getByRole("button", { name: "Edit group" });
  const positions = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: /^Positions/ }) });
  await expect(editGroup).toBeVisible();
  await expect(positions).toBeVisible();
  await becomes(positions, editGroup, "right of");
  await enlarge(page, "page");
  await becomes(editGroup, positions, "under");
  await shot(page, testInfo, "one-column-group");

  await page.goto(`/store/${item.data.id}`);
  await expect(title(page)).toHaveText(`Column scarf ${t}`);
  // The photo has no name to find it by, so it's told from where the item's
  // name starts: past a 296px photo, or at the left with the photo above.
  await expect
    .poll(async () => (await intoPage(title(page))).left, {
      message: "the name is beside the photo",
    })
    .toBeGreaterThanOrEqual(296);
  await enlarge(page, "page");
  await expect
    .poll(async () => (await intoPage(title(page))).left, {
      message: "the name starts at the left",
    })
    .toBeLessThanOrEqual(1);
  expect(
    (await intoPage(title(page))).top,
    "the photo is above the name",
  ).toBeGreaterThanOrEqual(200);
  await shot(page, testInfo, "one-column-store-item");
});

test("Confirm a phone's family picker shows a long family name in full, on its own line with the search field under it", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const w = await world();
  const family = await w.family(
    "Grand Phoenix Brotherhood of the Western Coastandmountainsandredwoodforests ",
  );
  const root = await w.person("Ben", { signIn: true });
  const little = await w.person("Priya");
  await lineIn(root, family);
  await bigOf(root, little);

  const check = async (on: Page, size: string, leastField: number) => {
    const picker = on.getByRole("button", { name: `Family: ${family.name}` });
    const field = on.getByRole("combobox", { name: "Find a member" });
    await expect(picker).toBeVisible();
    await expect(field).toBeVisible();
    await shot(on, testInfo, `long-family-name-${size}`);
    const [button, search] = [await boxOf(picker), await boxOf(field)];
    expect.soft(await cutShort(picker), `${size}: the name is cut`).toEqual([]);
    expect
      .soft(
        inside((await seen(picker, "text"))!, button),
        `${size}: the words stay in the button`,
      )
      .toBe(true);
    expect
      .soft(search.right - search.left, `${size}: the field's width`)
      .toBeGreaterThanOrEqual(leastField - 0.5);
    // The name is too long to leave the field room beside it, so the button
    // runs from the page's left padding, where the title starts, to its right.
    const edge = (await boxOf(title(on))).left;
    expect
      .soft(Math.abs(button.left - edge), `${size}: the button's left edge`)
      .toBeLessThanOrEqual(1);
    expect
      .soft(
        Math.abs(button.right - (390 - edge)),
        `${size}: the button's right edge`,
      )
      .toBeLessThanOrEqual(1);
    // The field is centred in its row with Expand, which can be taller, so the
    // row starts at the higher of the two.
    const expand = on.getByRole("button", { name: "Expand", exact: true });
    await expect(expand).toBeVisible();
    const gap = Math.min(search.top, (await boxOf(expand)).top) - button.bottom;
    expect
      .soft(gap, `${size}: space under the button`)
      .toBeGreaterThanOrEqual(7);
    expect.soft(gap, `${size}: space under the button`).toBeLessThanOrEqual(17);
  };

  const address = `/members/family-tree?member=${root.id}`;
  await signIn(context, root.email);
  await page.goto(address);
  await check(page, "normal", 128);

  const large = await largePhone(root.email);
  try {
    await large.page.goto(address);
    await enlarge(large.page, "browser");
    await check(large.page, "large", 256);
  } finally {
    await large.close();
  }
});

test("Confirm a long email address is shown in full on a phone and a tablet, on a profile and on a member's dues page", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const t = tag();
  const email = `alexandria.montgomery-fitzgerald.${t}@students.department-of-community-service.example.test`;
  const member = await makeMember({
    lastName: `Longemail${t}`,
    email,
    signIn: true,
  });
  await grantOnly(member.id, "manage-dues-and-fees");
  await signIn(context, email);

  const address = page.getByRole("main").getByRole("link", { name: email });
  const expectWhole = async (where: string) => {
    await expect(address).toBeVisible();
    expect.soft(await cutShort(address), `${where}: cut off`).toEqual([]);
    const words = (await seen(address, "text"))!;
    expect
      .soft(words.right, `${where}: stays on screen`)
      .toBeLessThanOrEqual(page.viewportSize()!.width);
    expect.soft(await lineCount(address), `${where}: lines`).toBeGreaterThan(1);
  };

  for (const [device, size] of [
    ["phone", PHONE.viewport],
    ["tablet", TABLET],
  ] as const) {
    await page.setViewportSize(size);

    await page.goto(`/members/${member.id}`);
    await expectWhole(`${device} profile`);
    const copy = page.getByRole("button", { name: "Copy email" });
    await expect(copy).toBeVisible();
    // The link is laid out as one box around all of its lines, so the first
    // line is taken from its text.
    const firstLine = await address.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      const line = words.getClientRects()[0]!;
      return (line.top + line.bottom) / 2;
    });
    const button = await boxOf(copy);
    expect
      .soft(
        Math.abs(middle(button) - firstLine),
        `${device} profile: the copy button is level with the first line`,
      )
      .toBeLessThanOrEqual(3);
    expect
      .soft(
        overlaps((await seen(address, "text"))!, button),
        `${device} profile: the copy button covers the address`,
      )
      .toBe(false);
    await shot(page, testInfo, `long-email-profile-${device}`);

    await page.goto(`/money/members/${member.id}`);
    await expectWhole(`${device} dues page`);
    await shot(page, testInfo, `long-email-dues-${device}`);
  }
});

/** A home page block: the box that holds a heading with its name. */
const homeBlock = (page: Page, name: string) =>
  main(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name, exact: true }) })
    .last();

/** Five of a new member's blocks, in the order they have them, which is a phone's. */
const HOME_BLOCKS = [
  "My progress",
  "Announcements",
  "What I owe",
  "My upcoming events",
  "Events you can sign up for",
];

test("Confirm a tablet's Home becomes one column in the phone's order with the page's text at 200%, and keeps two at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  const t = tag();
  const type = await makeAccountType(`Home column type ${t}`);
  const member = await makeMember({
    lastName: `Homecolumn${t}`,
    typeId: type.id,
    signIn: true,
  });
  await signIn(context, member.email);
  await page.setViewportSize(TABLET);
  await page.goto("/");
  const blocks = HOME_BLOCKS.map((name) => homeBlock(page, name));
  for (const at of blocks) await expect(at).toBeVisible();
  await expect
    .poll(() => placed(blocks[0]!, blocks[1]!), {
      message: "at normal size the second block is beside the first",
    })
    .toBe("right of");

  await enlarge(page, "page");
  /** How each block after the first sits: under the one before, and in line. */
  const column = async () => {
    const at: Rect[] = [];
    for (const block of blocks) at.push(await boxOf(block));
    return at.slice(1).map((box, i) => ({
      block: HOME_BLOCKS[i + 1],
      under: box.top >= at[i]!.bottom - 1,
      inLine: Math.abs(box.left - at[0]!.left) <= 1,
    }));
  };
  await expect.poll(column).toEqual(
    HOME_BLOCKS.slice(1).map((block) => ({
      block,
      under: true,
      inLine: true,
    })),
  );
  expect(await sidewaysScroll(page), "sideways scroll").toBeLessThanOrEqual(0);
  await shot(page, testInfo, "large-home-one-column");
});

/**
 * Where a box starts from the page's left padding, and how far it falls short
 * of the page's width. A settings column is never wider than 640px.
 */
const acrossPage = (target: Locator) =>
  target.evaluate((el) => {
    const around = el.closest("main")!;
    const style = getComputedStyle(around);
    const padding = parseFloat(style.paddingLeft);
    const room = around.clientWidth - padding - parseFloat(style.paddingRight);
    const box = el.getBoundingClientRect();
    return {
      left: box.left - around.getBoundingClientRect().left - padding,
      short: Math.min(room, 640) - box.width,
    };
  });

async function expectWholeWidth(target: Locator, what: string) {
  await boxOf(target);
  const at = await acrossPage(target);
  expect.soft(Math.abs(at.left), `${what}: left edge`).toBeLessThanOrEqual(2);
  expect.soft(at.short, `${what}: short of the width`).toBeLessThanOrEqual(2);
}

for (const [device, size] of [
  ["tablet", TABLET],
  ["desktop", { width: 1024, height: 768 }],
] as const) {
  test(`Confirm a ${device}'s Settings at ${size.width}px with the page's text at 200% lists the groups, gives a group's page the whole width and offers the way back, and keeps the groups beside the page at normal size`, async ({
    context,
    page,
  }, testInfo) => {
    skipOnPhone(page);
    test.setTimeout(120_000);
    const member = await makeMember({
      lastName: `Settings${tag()}`,
      signIn: true,
    });
    await signIn(context, member.email);
    await page.setViewportSize(size);

    const beside = page.getByRole("navigation", { name: "Settings" });
    const account = page.getByRole("region", { name: "Email and password" });
    // A tablet's way back is in the app bar, a desktop's in the header row.
    const wayBack = control(
      device === "tablet" ? page.getByRole("banner") : main(page),
      /^Settings$/,
    );

    for (const path of ["/settings", "/settings/account"]) {
      await page.goto(path);
      await expect(account).toBeVisible();
      await expect(beside, `${path}: the groups beside`).toBeVisible();
      await expect(title(page)).toHaveAccessibleName("Settings");
      expect(await placed(beside, account), `${path}: beside`).toBe("right of");
      // A tablet's app bar already goes back to Settings from a group's own
      // address, whatever the text size.
      if (device === "desktop" || path === "/settings") {
        await expect(wayBack, `${path}: no way back`).toBeHidden();
      }
    }

    await page.goto("/settings");
    await expect(account).toBeVisible();
    await enlarge(page, "page");
    await expect(beside).toBeHidden();
    await expect(account).toBeHidden();
    const groups = page.getByRole("region", { name: "You", exact: true });
    for (const name of [/^Account/, /^Notifications/]) {
      await expect(groups.getByRole("link", { name })).toBeVisible();
    }
    await expectWholeWidth(groups, "the list of groups");
    await expect(wayBack, "the list has no way back").toBeHidden();
    expect.soft(await sidewaysScroll(page), "list").toBeLessThanOrEqual(0);
    await shot(page, testInfo, `large-settings-list-${device}`);

    await page.goto("/settings/account");
    await expect(account).toBeVisible();
    await enlarge(page, "page");
    await expect(beside).toBeHidden();
    await expect(title(page)).toHaveAccessibleName("Account");
    await expectWholeWidth(account, "the group's page");
    await expect(wayBack).toBeVisible();
    if (device === "desktop") {
      const [back, heading] = [await boxOf(wayBack), await boxOf(title(page))];
      expect
        .soft(back.right, "the link is before the title")
        .toBeLessThanOrEqual(heading.left);
    }
    expect.soft(await sidewaysScroll(page), "group").toBeLessThanOrEqual(0);
    await shot(page, testInfo, `large-settings-group-${device}`);
    await click(wayBack);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(groups.getByRole("link", { name: /^Account/ })).toBeVisible();
  });
}

/** The event form's time line. */
const timeLine = (page: Page) => ({
  startDate: page.getByLabel("Start date"),
  startTime: page.getByLabel("Start time"),
  endDate: page.getByLabel("End date"),
  endTime: page.getByLabel("End time"),
});

/** Fills in times as long as a time gets, once the form shows. */
async function longTimes(page: Page) {
  const { startTime, endTime } = timeLine(page);
  for (const [field, typed, held] of [
    [startTime, "12:30pm", "12:30 PM"],
    [endTime, "12:45pm", "12:45 PM"],
  ] as const) {
    await field.fill(typed);
    await field.press("Enter");
    await expect(field).toHaveValue(held);
  }
}

/** How many pixels of an input's value don't fit inside it. */
const valueOverflow = (input: Locator) =>
  input.evaluate((el) => {
    const field = el as HTMLInputElement;
    const style = getComputedStyle(field);
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // Taken from the outer width: an input's clientWidth can already leave its
    // padding out, which would then be taken off twice.
    const room =
      field.offsetWidth -
      parseFloat(style.borderLeftWidth) -
      parseFloat(style.borderRightWidth) -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    return Math.max(0, pen.measureText(field.value).width - room);
  });

/** Every date and time whole, and Starts laid out as Ends is. */
async function expectTimeLineHolds(page: Page, where: string) {
  const line = timeLine(page);
  for (const date of [line.startDate, line.endDate]) {
    await expect(date).toBeVisible();
    expect.soft(await cutShort(date), `${where}: a date is cut`).toEqual([]);
    expect.soft(await lineCount(date), `${where}: a date's lines`).toBe(1);
    expect
      .soft(
        inside((await seen(date, "text"))!, await boxOf(date)),
        `${where}: a date stays in its field`,
      )
      .toBe(true);
  }
  for (const time of [line.startTime, line.endTime]) {
    expect
      .soft(await valueOverflow(time), `${where}: a time is cut`)
      .toBeLessThanOrEqual(1);
  }

  const starts = main(page).getByText("Starts", { exact: true });
  const ends = main(page).getByText("Ends", { exact: true });
  await expect(starts).toBeVisible();
  await expect(ends).toBeVisible();
  expect
    .soft(await placed(line.startDate, line.endDate), `${where}: two rows`)
    .toBe("under");
  const label = await placed(starts, line.startDate);
  const fields = await placed(line.startDate, line.startTime);
  expect.soft(label, `${where}: the Starts label`).not.toBe("elsewhere");
  expect.soft(fields, `${where}: the start's time`).not.toBe("elsewhere");
  expect
    .soft(await placed(ends, line.endDate), `${where}: the Ends label`)
    .toBe(label);
  expect
    .soft(await placed(line.endDate, line.endTime), `${where}: the end's time`)
    .toBe(fields);
  if (fields !== "under") return;
  for (const [date, time] of [
    [line.startDate, line.startTime],
    [line.endDate, line.endTime],
  ] as const) {
    const [above, below] = [await boxOf(date), await boxOf(time)];
    // 8px, which may grow with the text.
    expect.soft(below.top - above.bottom, `${where}: gap`).toBeGreaterThan(6);
    expect.soft(below.top - above.bottom, `${where}: gap`).toBeLessThan(18);
    expect
      .soft(Math.abs(below.left - above.left), `${where}: left edges`)
      .toBeLessThanOrEqual(1);
    expect
      .soft(Math.abs(below.right - above.right), `${where}: right edges`)
      .toBeLessThanOrEqual(1);
  }
}

test("Confirm the event form's dates and times are never cut or wrapped at 200% on a phone and a tablet, with Starts and Ends laid out alike, and share one row on a tablet at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  await signIn(context, SEEDED.exec);
  await page.setViewportSize(TABLET);
  await page.goto("/events/new");
  await longTimes(page);
  const line = timeLine(page);
  const inOrder = [line.startDate, line.startTime, line.endTime, line.endDate];
  for (const [i, field] of inOrder.slice(1).entries()) {
    const [before, after] = [await boxOf(inOrder[i]!), await boxOf(field)];
    expect
      .soft(Math.abs(middle(after) - middle(before)), "normal size: one row")
      .toBeLessThanOrEqual(2);
    expect
      .soft(after.left, "normal size: in order")
      .toBeGreaterThanOrEqual(before.right);
  }

  await page.goto("/events/new");
  await expect(line.startTime).toBeVisible();
  await enlarge(page, "page");
  await longTimes(page);
  await shot(page, testInfo, "large-time-line-tablet");
  await expectTimeLineHolds(page, "tablet");
  expect.soft(await sidewaysScroll(page), "tablet").toBeLessThanOrEqual(0);

  const large = await largePhone(SEEDED.exec);
  try {
    await large.page.goto("/events/new");
    await enlarge(large.page, "browser");
    await longTimes(large.page);
    await shot(large.page, testInfo, "large-time-line-phone");
    await expectTimeLineHolds(large.page, "phone");
    expect
      .soft(await sidewaysScroll(large.page), "phone")
      .toBeLessThanOrEqual(0);
  } finally {
    await large.close();
  }
});

// Kinds that have both a Push and an Email checkbox, and that every member has.
const BOTH_CHANNELS = [
  "An event you signed up for is moved or changed",
  "An event you signed up for is cancelled",
  "A task is added for you",
  "Dues are coming due, or a late fee is added",
  "A file is added to shared files",
];

const choiceBox = (page: Page, kind: string, channel: "Push" | "Email") =>
  page.getByRole("checkbox", { name: `${kind}, ${channel}`, exact: true });

/** Where the words "Push" or "Email" can be seen in the table. */
async function channelWords(page: Page, channel: "Push" | "Email") {
  const found = page
    .getByRole("table")
    .getByText(channel, { exact: true })
    .filter({ visible: true });
  const boxes: Rect[] = [];
  for (const at of await found.all()) boxes.push(await boxOf(at));
  return boxes;
}

/**
 * Settings, Notifications at 200%, once nothing more will move it. The notice
 * about this device's push arrives after the page does and pushes the table
 * down. Which notice it is follows the browser's permission, which isn't the
 * same everywhere, so the permission is said to be denied and that one is
 * waited for.
 */
async function openLargeChoices(on: Page) {
  await on.addInitScript(() => {
    Object.defineProperty(Notification, "permission", {
      configurable: true,
      get: () => "denied",
    });
  });
  await on.goto("/settings/notifications");
  await enlarge(on, "browser");
  await expect(
    on.getByText("This browser blocks notifications from HQ."),
  ).toBeVisible();
}

test("Confirm a phone's Push and Email checkboxes go under each kind's words with visible labels at 200% and still save, under column headers at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const member = await makeNotified();
  const column = (on: Page, name: string) =>
    on.getByRole("columnheader", { name, exact: true });
  const expectNames = async (on: Page) => {
    for (const kind of BOTH_CHANNELS) {
      for (const channel of ["Push", "Email"] as const) {
        await expect(choiceBox(on, kind, channel)).toHaveCount(1);
      }
    }
  };

  await signIn(context, member.email);
  await page.goto("/settings/notifications");
  await expectNames(page);
  for (const channel of ["Push", "Email"] as const) {
    await expect(column(page, channel)).toBeVisible();
    expect(
      await channelWords(page, channel),
      `normal size: "${channel}" is the column's header alone`,
    ).toHaveLength(1);
  }
  const all = await page.getByRole("checkbox").count();

  const large = await largePhone(member.email);
  try {
    const on = large.page;
    await openLargeChoices(on);
    await expectNames(on);
    await expect(on.getByRole("checkbox")).toHaveCount(all);
    await shot(on, testInfo, "large-notification-choices");
    for (const channel of ["Push", "Email"]) {
      await expect(column(on, channel)).toBeHidden();
    }
    const table = await boxOf(on.getByRole("table"));
    const push = await channelWords(on, "Push");
    const email = await channelWords(on, "Email");
    for (const kind of BOTH_CHANNELS) {
      const words = await boxOf(on.getByRole("rowheader", { name: kind }));
      const found: { box: Rect; label: Rect }[] = [];
      for (const [channel, labels] of [
        ["Push", push],
        ["Email", email],
      ] as const) {
        const box = await boxOf(choiceBox(on, kind, channel));
        const label = labels.find(
          (l) =>
            Math.abs(middle(l) - middle(box)) <= 8 &&
            l.left >= box.right - 1 &&
            l.left - box.right <= 24,
        );
        const what = `${kind}, ${channel}`;
        expect.soft(label, `${what}: its label after it`).toBeTruthy();
        expect.soft(inside(box, table), `${what}: in the table`).toBe(true);
        expect
          .soft(box.top, `${what}: under the words`)
          .toBeGreaterThanOrEqual(words.bottom - 1);
        if (!label) continue;
        expect.soft(inside(label, table), `${what}: label inside`).toBe(true);
        found.push({ box, label });
      }
      const [first, second] = found;
      if (!first || !second) continue;
      expect
        .soft(
          Math.abs(middle(first.box) - middle(second.box)),
          `${kind}: side by side`,
        )
        .toBeLessThanOrEqual(2);
      // 16px, which may grow with the text.
      const gap = second.box.left - first.label.right;
      expect.soft(gap, `${kind}: space between`).toBeGreaterThanOrEqual(15);
      expect.soft(gap, `${kind}: space between`).toBeLessThanOrEqual(33);
    }
    expect.soft(await sidewaysScroll(on), "sideways").toBeLessThanOrEqual(0);

    const moved = choiceBox(on, BOTH_CHANNELS[0]!, "Email");
    await expect(moved).toBeChecked();
    await click(moved);
    await expect(on.getByText("Saved.", { exact: true })).toBeVisible();
    await on.reload();
    await expect(moved).not.toBeChecked();
  } finally {
    await large.close();
  }
});

/** A result's name and its "Active": where they are, and the room the row has. */
const nameAndStatus = (row: Locator) =>
  row.evaluate((el) => {
    const name: DOMRect[] = [];
    const status: DOMRect[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const words = node.textContent!.trim();
      // The initials in the picture are not part of the name.
      if (!words || node.parentElement!.closest("[aria-hidden]")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      (words === "Active" ? status : name).push(...range.getClientRects());
    }
    const style = getComputedStyle(el);
    const edge =
      el.getBoundingClientRect().right - parseFloat(style.paddingRight);
    return {
      nameWidth: name.reduce((sum, r) => sum + r.width, 0),
      statusWidth: status[0]!.width,
      room: edge - Math.min(...name.map((r) => r.left)),
      nameRight: Math.max(...name.map((r) => r.right)),
      nameBottom: Math.max(...name.map((r) => r.bottom)),
      statusTop: status[0]!.top,
      statusLeft: status[0]!.left,
    };
  });

/**
 * Members with "Active" beside their names in search results, the names from
 * short to long so that some fit a row alone but not along with "Active".
 */
async function activeMembers() {
  const [active] = await getDb()
    .select({ id: accountTypes.id })
    .from(accountTypes)
    .where(eq(accountTypes.name, "Active"));
  const word = `Q${tag().slice(0, 4)}`;
  const names: string[] = [];
  for (const firstName of ["Al", "Alan", "Alanna", "Alexandra"]) {
    await makeMember({ firstName, lastName: word, typeId: active!.id });
    names.push(`${firstName} ${word}`);
  }
  return { word, names };
}

test("Confirm a search result's Active goes under a name it doesn't fit beside at 200%, on a phone's Search page and in search, and shares its line at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const { word, names } = await activeMembers();
  const places = [
    {
      where: "Search page",
      open: async (on: Page) => {
        await on.goto(`/search?q=${word}&types=members`);
      },
      row: (on: Page, name: string) =>
        main(on).getByRole("link", { name: new RegExp(name) }),
    },
    {
      where: "search",
      open: async (on: Page) => {
        await on.goto("/members");
        await openSearch(on);
        await on.getByRole("combobox").first().fill(word);
      },
      row: (on: Page, name: string) => result(on, new RegExp(name)),
    },
  ];

  await signIn(context, SEEDED.plain);
  for (const { where, open, row } of places) {
    await open(page);
    for (const name of names) {
      await expect(row(page, name)).toContainText("Active");
      await boxOf(row(page, name));
      const at = await nameAndStatus(row(page, name));
      expect
        .soft(at.statusTop, `${where}, ${name}: one line at normal size`)
        .toBeLessThan(at.nameBottom);
      expect
        .soft(at.statusLeft, `${where}, ${name}: after the name`)
        .toBeGreaterThanOrEqual(at.nameRight - 1);
    }
  }

  const large = await largePhone(SEEDED.plain);
  try {
    for (const { where, open, row } of places) {
      await open(large.page);
      await enlarge(large.page, "browser");
      let tooLongTogether = 0;
      for (const name of names) {
        const found = row(large.page, name);
        await expect(found).toContainText("Active");
        await shot(large.page, testInfo, `large-result-${where}`);
        await boxOf(found);
        const at = await nameAndStatus(found);
        // A name longer than the whole row has to be cut either way.
        if (at.nameWidth > at.room) continue;
        expect
          .soft(await cutShort(found), `${where}, ${name}: cut`)
          .toEqual([]);
        if (at.nameWidth + 8 + at.statusWidth <= at.room) continue;
        tooLongTogether++;
        expect
          .soft(at.statusTop, `${where}, ${name}: Active is under the name`)
          .toBeGreaterThanOrEqual(at.nameBottom - 2);
      }
      expect
        .soft(
          tooLongTogether,
          `${where}: names that fit alone but not beside "Active"`,
        )
        .toBeGreaterThan(0);
      expect
        .soft(await sidewaysScroll(large.page), where)
        .toBeLessThanOrEqual(0);
    }
  } finally {
    await large.close();
  }
});

test("Confirm Home, Settings, the event form, search and Requirements don't scroll sideways at 200% on a phone and a tablet", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(180_000);
  const paths = [
    "/",
    "/settings",
    "/settings/account",
    "/settings/notifications",
    "/events/new",
    "/search?q=a&types=members",
    "/tasks",
  ];
  const check = async (on: Page, how: "browser" | "page", device: string) => {
    for (const path of paths) {
      await on.goto(path);
      await expect(main(on).getByRole("heading").first()).toBeAttached();
      await enlarge(on, how);
      expect
        .soft(await sidewaysScroll(on), `${device} ${path}`)
        .toBeLessThanOrEqual(0);
      const name = path.split("?")[0]!.replaceAll("/", "-");
      await shot(on, testInfo, `large-${device}${name}`);
    }
  };

  await signIn(context, SEEDED.exec);
  await page.setViewportSize(TABLET);
  await check(page, "page", "tablet");
  const large = await largePhone(SEEDED.exec);
  try {
    await check(large.page, "browser", "phone");
  } finally {
    await large.close();
  }
});

test("Confirm Settings shows a long email address in full at 200% on a phone and a tablet", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  const email = `alexandria.montgomery-fitzgerald.${tag()}@students.department-of-community-service.example.test`;
  await makeMember({
    lastName: `Settingsemail${tag()}`,
    email,
    signIn: true,
  });
  const check = async (on: Page, how: "browser" | "page", device: string) => {
    await on.goto("/settings/account");
    const address = main(on).getByText(email, { exact: true });
    await expect(address).toBeVisible();
    await enlarge(on, how);
    await shot(on, testInfo, `long-email-settings-${device}`);
    expect.soft(await cutShort(address), `${device}: cut off`).toEqual([]);
    expect
      .soft((await seen(address, "text"))!.right, `${device}: on screen`)
      .toBeLessThanOrEqual(on.viewportSize()!.width);
    expect
      .soft(await lineCount(address), `${device}: lines`)
      .toBeGreaterThan(1);
    expect.soft(await sidewaysScroll(on), device).toBeLessThanOrEqual(0);
  };

  await signIn(context, email);
  await page.setViewportSize(TABLET);
  await check(page, "page", "tablet");
  const large = await largePhone(email);
  try {
    await check(large.page, "browser", "phone");
  } finally {
    await large.close();
  }
});

/**
 * A row of the Settings list: how far its icon sits from level with its name,
 * and the words broken across two lines.
 */
const settingsRow = (row: Locator) =>
  row.evaluate((el) => {
    const icon = el.querySelector("svg")!.getBoundingClientRect();
    const broken: string[] = [];
    let name: DOMRect | undefined;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (const word of node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const rects = [...range.getClientRects()];
        name ??= rects[0];
        if (rects.some((r) => Math.abs(r.top - rects[0]!.top) > 8)) {
          broken.push(word[0]);
        }
      }
    }
    return {
      offLevel: Math.abs(
        icon.top + icon.height / 2 - (name!.top + name!.height / 2),
      ),
      broken,
    };
  });

test("Confirm a phone's Settings list shows the line under each group's name in full at normal size and 200%, wrapping between words and breaking only a long email address, with each icon level with its name", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  const email = `alexandria.montgomery-fitzgerald.${tag()}@students.department-of-community-service.example.test`;
  await makeMember({
    lastName: `Settingslist${tag()}`,
    email,
    signIn: true,
  });

  const check = async (on: Page, size: string) => {
    const groups = on.getByRole("region", { name: "You", exact: true });
    const account = groups.getByRole("link", { name: /^Account/ });
    await expect(account).toContainText(email);
    await expect(
      groups.getByRole("link", { name: /^Notifications/ }),
    ).toBeVisible();
    await shot(on, testInfo, `settings-list-lines-${size}`);
    for (const row of await groups.getByRole("link").all()) {
      const what = `${size}, ${(await row.innerText()).split("\n")[0]}`;
      expect.soft(await cutShort(row), `${what}: cut off`).toEqual([]);
      expect
        .soft((await seen(row, "text"))!.right, `${what}: on screen`)
        .toBeLessThanOrEqual(on.viewportSize()!.width);
      const at = await settingsRow(row);
      expect.soft(at.offLevel, `${what}: the icon`).toBeLessThanOrEqual(4);
      expect
        .soft(
          at.broken.filter((word) => word !== email),
          `${what}: words broken across lines`,
        )
        .toEqual([]);
    }
    const address = account.getByText(email, { exact: true });
    expect
      .soft(await lineCount(address), `${size}: the address's lines`)
      .toBeGreaterThan(1);
    expect.soft(await sidewaysScroll(on), size).toBeLessThanOrEqual(0);
  };

  await signIn(context, email);
  await page.goto("/settings");
  await check(page, "normal");

  const large = await largePhone(email);
  try {
    await large.page.goto("/settings");
    await enlarge(large.page, "browser");
    await check(large.page, "large");
  } finally {
    await large.close();
  }
});

/**
 * Scrolls to the very end of a form page and measures it against the bar of
 * actions fixed over its foot: how far the page's last words or field reach
 * under the bar, and how much taller the bar is than it is with one line.
 */
const atTheEnd = (submit: Locator) =>
  submit.evaluate((button) => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const fixed = (from: Element | null) => {
      for (let at = from; at; at = at.parentElement) {
        if (getComputedStyle(at).position === "fixed") return at;
      }
      return null;
    };
    const bar = fixed(button)!;
    let end = 0;
    const add = (rect: DOMRect, from: Element) => {
      if (fixed(from) || rect.width <= 1 || rect.height <= 1) return;
      if (getComputedStyle(from).visibility === "hidden") return;
      // What a box inside the page has scrolled out of its own view, or
      // hides, isn't on the screen to be covered.
      let { top, bottom } = rect;
      for (let at: Element | null = from; at; at = at.parentElement) {
        if (at === document.body || at === document.documentElement) break;
        if (getComputedStyle(at).overflowY === "visible") continue;
        const clip = at.getBoundingClientRect();
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (bottom > top) end = Math.max(end, bottom);
    };
    const main = button.closest("main")!;
    const controls = "input, textarea, select, button";
    for (const field of main.querySelectorAll(controls)) {
      add(field.getBoundingClientRect(), field);
    }
    const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement!;
      // Text for screen readers alone sits in a box a pixel wide.
      if (!node.textContent!.trim() || parent.clientWidth === 1) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) add(rect, parent);
    }
    const box = bar.getBoundingClientRect();
    return {
      covered: Math.max(0, end - box.top),
      taller: box.height - parseFloat(getComputedStyle(bar).minHeight),
    };
  });

/** The room for a bar that wraps is made after the page loads, so it's waited for. */
const expectEndClear = (submit: Locator, what: string) =>
  expect
    .configure({ soft: true })
    .poll(async () => (await atTheEnd(submit)).covered, {
      message: `${what}: pixels of the form's end under the bar`,
    })
    .toBeLessThanOrEqual(1);

type BarForm = {
  path: string;
  submit: string;
  /** A field near the end, to know the form is there. */
  field: (page: Page) => Locator;
  /** Sending it empty puts an error at the end of the form. */
  errorAtEnd?: boolean;
};

const EMAIL_FORM: BarForm = {
  path: "/settings/account/email",
  submit: "Send link",
  field: (page) => page.getByLabel("Password", { exact: true }),
  errorAtEnd: true,
};
const NEW_EVENT: BarForm = {
  path: "/events/new",
  submit: "Create event",
  field: (page) =>
    page.getByRole("combobox", { name: "Reminder", exact: true }),
};
const NEW_REQUIREMENT: BarForm = {
  path: "/requirements/new",
  submit: "Create requirement",
  field: (page) => page.getByRole("checkbox", { name: /Block credit added/ }),
};
// Someone who may only suggest events sends the same form with a longer label.
const SUGGEST_EVENT: BarForm = {
  ...NEW_EVENT,
  submit: "Submit for approval",
};

test("Confirm a phone's forms can be scrolled until their last field and its error are above the bar of actions, at normal size and at 200% where the bar wraps", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(180_000);
  const suggester = await makeMember({
    lastName: `Suggester${tag()}`,
    signIn: true,
  });
  await grantOnly(suggester.id, "suggest-events");
  // With no calendar at all there is nobody to ask, so even the suggester would
  // create events. With one, the exec, who edits every calendar, creates them
  // and the suggester only asks.
  await getDb()
    .insert(calendars)
    .values({ name: `Bar ${tag()}`, color: "blue" });

  const check = async (on: Page, form: BarForm, size: string) => {
    const what = `${size}, ${form.path}, "${form.submit}"`;
    const submit = main(on).getByRole("button", {
      name: form.submit,
      exact: true,
    });
    await expect(form.field(on)).toBeVisible();
    await expect(submit).toBeVisible();
    await expectEndClear(submit, what);
    const name = `bar-${size}-${form.submit.replaceAll(" ", "-")}`;
    await shot(on, testInfo, name);
    if (!form.errorAtEnd) return;
    await click(submit);
    await expect(form.field(on)).toHaveAttribute("aria-invalid", "true");
    await expectEndClear(submit, `${what}, with its error`);
    await shot(on, testInfo, `${name}-error`);
  };

  for (const [email, forms] of [
    [SEEDED.exec, [EMAIL_FORM, NEW_EVENT, NEW_REQUIREMENT]],
    [suggester.email, [SUGGEST_EVENT]],
  ] as const) {
    await context.clearCookies();
    await signIn(context, email);
    await page.setViewportSize(PHONE.viewport);
    for (const form of forms) {
      await page.goto(form.path);
      await check(page, form, "normal");
    }

    const large = await largePhone(email);
    try {
      for (const form of forms) {
        await large.page.goto(form.path);
        await enlarge(large.page, "browser");
        await check(large.page, form, "large");
        if (form !== SUGGEST_EVENT) continue;
        // Without a bar that wraps, the room a one-line bar needs would do.
        const submit = main(large.page).getByRole("button", {
          name: form.submit,
          exact: true,
        });
        expect(
          (await atTheEnd(submit)).taller,
          "the bar is taller than with one line",
        ).toBeGreaterThan(2);
      }
    } finally {
      await large.close();
    }
  }
});

const enlarged = (on: Page) => enlarge(on, "browser");

for (const [what, expectClear] of [
  ["a wrong required amount just above the save bar", expectWrongAmountClear],
  [
    "a change of counting refused from a requirement's end",
    expectRefusedKindClear,
  ],
] as const) {
  test(`Confirm on a phone at 200%, ${what} is shown with its error clear of the bar`, async ({
    page,
  }) => {
    skipUnlessPhone(page);
    const large = await largePhone(SEEDED.exec);
    try {
      await expectClear(large.page, enlarged);
    } finally {
      await large.close();
    }
  });
}

test("Confirm on a phone at 200%, a wrong price in a store item's last size is shown with its error clear of the bar", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const manager = await makeMember({ lastName: `Shop${tag()}`, signIn: true });
  await grantOnly(manager.id, "manage-the-store");
  const large = await largePhone(manager.email);
  try {
    await expectWrongPriceClear(large.page, enlarged);
  } finally {
    await large.close();
  }
});

test("Confirm tapping the right-hand end of the word Push on a phone at 200% changes Push and leaves Email", async ({
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  const member = await makeNotified();
  const large = await largePhone(member.email);
  try {
    const on = large.page;
    await openLargeChoices(on);
    const kind = BOTH_CHANNELS[0]!;
    const push = choiceBox(on, kind, "Push");
    const email = choiceBox(on, kind, "Email");
    await expect(push).toBeChecked();
    await expect(email).toBeChecked();
    // In the middle of the screen, clear of the bars at its top and foot.
    await push.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const wordBesidePush = async () => {
      const box = await boxOf(push);
      return (await channelWords(on, "Push")).find(
        (w) =>
          Math.abs(middle(w) - middle(box)) <= 8 && w.left >= box.right - 1,
      );
    };
    const word = await wordBesidePush();
    expect(word, "the word Push beside its checkbox").toBeTruthy();
    await shot(on, testInfo, "tap-the-end-of-push");

    expect(
      await wordBesidePush(),
      "the word is still where it was measured",
    ).toEqual(word);
    await on.touchscreen.tap(word!.right - 2, middle(word!));

    await expect(on.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(push).not.toBeChecked();
    await expect(email).toBeChecked();
    await on.reload();
    await expect(push).not.toBeChecked();
    await expect(email).toBeChecked();
  } finally {
    await large.close();
  }
});

/** The words are all there to see, inside the field that holds them. */
async function expectWholeInField(
  field: Locator,
  words: Locator,
  what: string,
) {
  await boxOf(words);
  expect.soft(await cutShort(words), `${what}: cut off`).toEqual([]);
  expect
    .soft(
      inside((await seen(words, "text"))!, await boxOf(field)),
      `${what}: inside its field`,
    )
    .toBe(true);
}

test("Confirm a chosen reminder and a chosen organiser's long name are shown whole inside their fields on a phone at 200%, wrapping onto more lines, and the reminder's field is 36px with one line at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  // Whoever writes a new event starts as its organiser.
  const lastName = `Montgomery-Fitzgerald-Worthington${tag()}`;
  const member = await makeMember({
    firstName: "Bartholomew-Alexander",
    lastName,
    signIn: true,
  });
  await grantOnly(member.id, "suggest-events");
  const name = `Bartholomew-Alexander ${lastName}`;
  const reminder = "6 PM the evening before";

  const fields = (on: Page) => {
    const chosen = on.getByRole("combobox", { name: "Reminder", exact: true });
    const organiser = on.getByRole("combobox", {
      name: "Organiser",
      exact: true,
    });
    return {
      reminder: chosen,
      reminderWords: chosen.getByText(reminder, { exact: true }),
      organiser,
      organiserWords: organiser.getByText(name, { exact: true }),
    };
  };

  await signIn(context, member.email);
  await page.setViewportSize(PHONE.viewport);
  await page.goto("/events/new");
  const normal = fields(page);
  await expect(normal.reminderWords).toBeVisible();
  await expect(normal.organiserWords).toBeVisible();
  const box = await boxOf(normal.reminder);
  expect
    .soft(box.bottom - box.top, "the reminder's field at normal size")
    .toBeCloseTo(36, 0);
  expect.soft(await lineCount(normal.reminderWords), "its lines").toBe(1);
  await expectWholeInField(normal.reminder, normal.reminderWords, "reminder");
  await expectWholeInField(normal.organiser, normal.organiserWords, "name");

  const large = await largePhone(member.email);
  try {
    const on = large.page;
    await on.goto("/events/new");
    await enlarge(on, "browser");
    const at = fields(on);
    for (const [what, field, words] of [
      ["reminder", at.reminder, at.reminderWords],
      ["organiser", at.organiser, at.organiserWords],
    ] as const) {
      await expect(words).toBeVisible();
      await field.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot(on, testInfo, `large-chosen-${what}`);
      await expectWholeInField(field, words, `large ${what}`);
      // Too long for one line here, so one line would mean it's cut.
      expect
        .soft(await lineCount(words), `large ${what}: lines`)
        .toBeGreaterThan(1);
    }
    expect.soft(await sidewaysScroll(on), "sideways").toBeLessThanOrEqual(0);
  } finally {
    await large.close();
  }
});

/**
 * The bar fixed over a page's foot that holds this button: where it is, and
 * each of its buttons, with whether any of its words are cut off.
 */
const barOf = (action: Locator) =>
  action.evaluate((button) => {
    let bar: Element = button;
    while (getComputedStyle(bar).position !== "fixed") {
      bar = bar.parentElement!;
    }
    const edges = ({ left, top, right, bottom }: DOMRect) => ({
      left,
      top,
      right,
      bottom,
    });
    const controls = [...bar.querySelectorAll("button, a")]
      .filter((control) => control.getBoundingClientRect().width > 1)
      .map((control) => {
        let cut = false;
        const walk = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          const parent = node.parentElement!;
          // Words for screen readers alone sit in a box a pixel wide.
          const hidden =
            getComputedStyle(parent).position === "absolute" &&
            parent.clientWidth <= 1;
          if (hidden || !node.textContent!.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const word of range.getClientRects()) {
            // Past its button, or past a box around it that hides overflow.
            for (
              let at: Element | null = node.parentElement;
              at && at !== bar;
              at = at.parentElement
            ) {
              const clips = getComputedStyle(at).overflowX !== "visible";
              if (at !== control && !clips) continue;
              const box = at.getBoundingClientRect();
              cut ||=
                word.left < box.left - 1 ||
                word.right > box.right + 1 ||
                word.top < box.top - 3 ||
                word.bottom > box.bottom + 3;
            }
          }
        }
        return {
          name:
            control.getAttribute("aria-label") ?? control.textContent!.trim(),
          cut,
          ...edges(control.getBoundingClientRect()),
        };
      });
    return {
      ...edges(bar.getBoundingClientRect()),
      controls,
      window: {
        left: 0,
        top: 0,
        right: document.documentElement.clientWidth,
        bottom: window.innerHeight,
      },
    };
  });

/** The bar in view, its buttons whole and apart, and the page not sideways. */
async function expectBarHolds(page: Page, action: Locator, what: string) {
  const bar = await barOf(action);
  expect
    .soft(inside(bar, bar.window), `${what}: the bar is in view`)
    .toBe(true);
  for (const control of bar.controls) {
    expect.soft(control.cut, `${what}: "${control.name}" is cut`).toBe(false);
    expect
      .soft(
        inside(control, bar.window),
        `${what}: "${control.name}" is inside the window`,
      )
      .toBe(true);
  }
  expect
    .soft(
      overlapping(bar.controls.map((c): [string, Rect] => [c.name, c])),
      `${what}: buttons that overlap`,
    )
    .toEqual([]);
  expect.soft(await sidewaysScroll(page), what).toBeLessThanOrEqual(0);
  return bar;
}

test("Confirm a blog post being edited and one waiting for approval keep their bar's buttons whole on the screen and can be scrolled clear of it on a phone and a tablet at 200%, with one row of buttons at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.skip(!switchOn("blog"), "The blog is switched off in this run");
  test.setTimeout(120_000);
  const writer = await makeWriter();
  const publisher = await makePublisher();
  // Long enough that the end is only reached by scrolling.
  const body = "<p>We picked up litter at Mission Bay.</p>".repeat(30);
  const t = tag();
  const draft = await seedPost(writer, `Draft ${t}`, "draft", { body });
  const waiting = await seedPost(writer, `Waiting ${t}`, "submitted", { body });

  for (const { who, path, action, last } of [
    {
      who: writer,
      path: `/blog/${draft}/edit`,
      action: "Submit for approval",
      last: (on: Page) =>
        main(on).getByRole("button", { name: "Delete draft…" }),
    },
    {
      who: publisher,
      path: `/blog/${waiting}`,
      action: "Approve and publish",
      last: (on: Page) =>
        main(on).getByText("We picked up litter at Mission Bay.").last(),
    },
  ]) {
    const actionOn = (on: Page) =>
      main(on).getByRole("button", { name: action, exact: true });
    const open = async (on: Page) => {
      await on.goto(path);
      await expect(actionOn(on)).toBeVisible();
      await expect(last(on)).toBeVisible();
    };
    const checkNormal = async (on: Page, device: string) => {
      const what = `${device}, normal size, ${path}`;
      const bar = await expectBarHolds(on, actionOn(on), what);
      for (const control of bar.controls) {
        expect
          .soft(
            Math.abs(middle(control) - middle(bar.controls[0]!)),
            `${what}: "${control.name}" is on the one row`,
          )
          .toBeLessThanOrEqual(2);
      }
    };
    const checkLarge = async (on: Page, device: string) => {
      const what = `${device} at 200%, ${path}`;
      await expectEndClear(actionOn(on), what);
      await shot(on, testInfo, `blog-end-${device}-${action}`);
      await expectBarHolds(on, actionOn(on), what);
    };

    await context.clearCookies();
    await signIn(context, who.email);
    await page.setViewportSize(PHONE.viewport);
    await open(page);
    await checkNormal(page, "phone");
    await page.setViewportSize(TABLET);
    await open(page);
    await checkNormal(page, "tablet");
    await enlarge(page, "page");
    await checkLarge(page, "tablet");

    const large = await largePhone(who.email);
    try {
      await open(large.page);
      await enlarge(large.page, "browser");
      await checkLarge(large.page, "phone");
    } finally {
      await large.close();
    }
  }
});

test("Confirm on a desktop the totals beside Who owes what are 296px wide at normal size and grow with the page's text, up to 29% of the window", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  const treasurer = await makeTreasurer(`Totals${tag()}`);
  await signIn(context, treasurer.email);
  const totals = page.getByRole("complementary", { name: "Totals" });
  const width = async () => {
    const box = await boxOf(totals);
    return box.right - box.left;
  };

  // Twice 296px is more than 29% of the first window and less than 29% of the
  // second.
  for (const { window, large } of [
    { window: 1280, large: 0.29 * 1280 },
    { window: 2400, large: 592 },
  ]) {
    await page.setViewportSize({ width: window, height: 900 });
    await page.goto("/money");
    await expect.soft(totals, `${window}px window`).toBeVisible();
    expect.soft(await width(), `${window}px, normal size`).toBeCloseTo(296, 0);
    await enlarge(page, "page");
    expect
      .soft(await width(), `${window}px, text at 200%`)
      .toBeCloseTo(large, -0.5);
    expect.soft(await sidewaysScroll(page), "sideways").toBeLessThanOrEqual(0);
    await shot(page, testInfo, `large-totals-${window}`);
  }
});

/** Every page that opens on a form, for someone who may do everything. */
const FORM_PAGES = [
  "/requirements/new",
  "/tasks/new",
  "/settings/chapter/general",
  "/announcements/manage/new",
  "/members/new",
  "/group-email/new",
  "/settings/chapter/terms/new",
  "/settings/chapter/calendars/new",
  "/store/new",
  "/permissions/roles/new",
  ...(switchOn("blog") ? ["/blog/new"] : []),
];

test("Confirm every form fits a 390px phone and a tablet at 200%, with the bottom bar's buttons whole and inside the window", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(300_000);
  const check = async (on: Page, how: "browser" | "page", device: string) => {
    const screen = on.viewportSize()!.width;
    let bars = 0;
    for (const path of FORM_PAGES) {
      const what = `${device} ${path}`;
      await on.goto(path);
      await expect(
        main(on).getByRole("textbox").or(main(on).getByRole("combobox")),
      ).not.toHaveCount(0);
      await enlarge(on, how);
      await shot(
        on,
        testInfo,
        `large-form-${device}${path.replaceAll("/", "-")}`,
      );
      // A phone's page that is too wide makes its window wider with it, so
      // both are held to the screen's own width.
      const wide = await on.evaluate(() =>
        Math.max(document.documentElement.scrollWidth, window.innerWidth),
      );
      expect
        .soft(wide, `${what}: the page's width`)
        .toBeLessThanOrEqual(screen);
      // Found by the mark the app puts on a bar fixed over the page's foot,
      // whose buttons differ from form to form.
      for (const bar of await on.locator("[data-bottom-bar]").all()) {
        if (!(await bar.isVisible())) continue;
        if (
          (await bar.evaluate((el) => getComputedStyle(el).position)) !==
          "fixed"
        ) {
          continue;
        }
        bars++;
        const at = await barOf(bar);
        const onScreen = { ...at.window, right: screen };
        expect
          .soft(inside(at, onScreen), `${what}: the bar is in view`)
          .toBe(true);
        for (const control of at.controls) {
          expect
            .soft(control.cut, `${what}: "${control.name}" is cut`)
            .toBe(false);
          expect
            .soft(
              inside(control, onScreen),
              `${what}: "${control.name}" is inside the window`,
            )
            .toBe(true);
        }
      }
    }
    // A form or two keeps its buttons at its end instead.
    expect
      .soft(bars, `${device}: forms with a bar at their foot`)
      .toBeGreaterThanOrEqual(FORM_PAGES.length - 2);
  };

  await signIn(context, SEEDED.admin);
  await page.setViewportSize(TABLET);
  await check(page, "page", "tablet");
  const large = await largePhone(SEEDED.admin);
  try {
    await check(large.page, "browser", "phone");
  } finally {
    await large.close();
  }
});

/** The words of a menu name that are broken across two lines. */
const brokenWords = (name: Locator) =>
  name.evaluate((el) => {
    const broken: string[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (const word of node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const rects = [...range.getClientRects()];
        if (rects.some((r) => Math.abs(r.top - rects[0]!.top) > 8)) {
          broken.push(word[0]);
        }
      }
    }
    return broken;
  });

test("Confirm no name in a 390px phone's menu breaks inside a word at 200%", async ({
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  // A system admin's menu holds every name there is.
  const large = await largePhone(SEEDED.admin);
  try {
    const on = large.page;
    await on.goto("/");
    await enlarge(on, "browser");
    const menu = await openMenu(on);
    for (const name of [/^Requirements/, /^Leaderboards/]) {
      await expect(menu.getByRole("link", { name })).toBeAttached();
    }
    await shot(on, testInfo, "large-menu-names");
    for (const item of await menu.getByRole("link").all()) {
      const what = (await item.textContent())!.trim();
      // The link home holds the app's name, which isn't a menu name.
      if ((await item.getAttribute("href")) === "/" && what !== "Home")
        continue;
      expect.soft(await brokenWords(item), `${what}: broken`).toEqual([]);
      expect.soft(await cutShort(item), `${what}: cut off`).toEqual([]);
    }
  } finally {
    await large.close();
  }
});

/** An event in 2030 with this many spots, or no limit. */
async function makeOpenEvent(title: string, spots?: number) {
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${tag()}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    title,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    ...(spots === undefined ? {} : { attendanceLimit: spots }),
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

/** An event this member is signed up for. */
async function signedUpFor(memberId: string) {
  const id = await makeOpenEvent(`Signed ${tag()}`);
  const signed = await signUpForEvent(getDb(), { memberId }, { id });
  if (!signed.ok) throw new Error(JSON.stringify(signed));
  return id;
}

/** A full event this member is twelfth in line for. */
async function twelfthFor(memberId: string) {
  const id = await makeOpenEvent(`Twelfth ${tag()}`, 1);
  const holder = await makeMember({ lastName: `Holds${tag()}` });
  const held = await signUpForEvent(getDb(), { memberId: holder.id }, { id });
  if (!held.ok) throw new Error(JSON.stringify(held));
  const ahead: string[] = [];
  for (let i = 0; i < 11; i++) {
    ahead.push((await makeMember({ lastName: `Ahead${tag()}` })).id);
  }
  // One after another: the order joined is the order in line.
  for (const waiting of [...ahead, memberId]) {
    const joined = await joinWaitlist(
      getDb(),
      { memberId: waiting },
      { eventId: id, askFirst: false },
    );
    if (!joined.ok) throw new Error(JSON.stringify(joined));
  }
  return id;
}

test("Confirm a phone's event page shows a member's status whole, clear of the bar's buttons at 200%, and on one row with them at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const member = await makeMember({ lastName: `Status${tag()}`, signIn: true });
  const events = [
    {
      name: "signed-up",
      id: await signedUpFor(member.id),
      status: /^You're signed up$/,
    },
    {
      name: "waiting",
      id: await twelfthFor(member.id),
      status: /^You're 12th (in line|on the waiting list)$/,
    },
  ];

  /** The status words and the bar that holds them, once they show. */
  const statusOn = async (on: Page, status: RegExp) => {
    // Found by the mark the app puts on a bar fixed over the page's foot.
    const bar = on
      .locator("[data-bottom-bar]")
      .filter({ has: on.getByText(status) });
    const words = bar.getByText(status).filter({ visible: true });
    await expect(words).toBeVisible();
    return { bar, words };
  };

  await signIn(context, member.email);
  await page.setViewportSize(PHONE.viewport);
  for (const { name, id, status } of events) {
    await page.goto(`/events/${id}`);
    const { bar, words } = await statusOn(page, status);
    const box = await boxOf(words);
    expect.soft(await cutShort(words), `${name}, normal size: cut`).toEqual([]);
    const { controls } = await barOf(bar);
    expect(controls.length, `${name}: the bar's buttons`).toBeGreaterThan(0);
    for (const control of controls) {
      expect
        .soft(
          control.top < box.bottom && control.bottom > box.top,
          `${name}, normal size: "${control.name}" is on the status's row`,
        )
        .toBe(true);
      expect
        .soft(
          overlaps(control, box),
          `${name}, normal size: "${control.name}" covers the status`,
        )
        .toBe(false);
    }
    await shot(page, testInfo, `status-${name}-normal`);
  }

  const large = await largePhone(member.email);
  try {
    const on = large.page;
    for (const { name, id, status } of events) {
      await on.goto(`/events/${id}`);
      await enlarge(on, "browser");
      const { bar, words } = await statusOn(on, status);
      await shot(on, testInfo, `status-${name}-large`);
      const what = `${name} at 200%`;
      const box = await boxOf(words);
      const at = await barOf(bar);
      expect.soft(await cutShort(words), `${what}: cut`).toEqual([]);
      expect
        .soft(inside(box, at.window), `${what}: the status is in the window`)
        .toBe(true);
      expect(at.controls.length, `${what}: the bar's buttons`).toBeGreaterThan(
        0,
      );
      for (const control of at.controls) {
        expect
          .soft(control.cut, `${what}: "${control.name}" is cut`)
          .toBe(false);
        expect
          .soft(
            inside(control, at.window),
            `${what}: "${control.name}" is inside the window`,
          )
          .toBe(true);
        expect
          .soft(
            overlaps(control, box),
            `${what}: "${control.name}" covers the status`,
          )
          .toBe(false);
      }
      expect.soft(await sidewaysScroll(on), what).toBeLessThanOrEqual(0);
    }
  } finally {
    await large.close();
  }
});

/** A name beside its row's buttons still has room: not squeezed to nothing. */
async function expectNameHasRoom(name: Locator, what: string) {
  await expect(name).toBeAttached();
  const found = await name.evaluate((el) => ({
    width: el.getBoundingClientRect().width,
    ellipsis: getComputedStyle(el).textOverflow === "ellipsis",
    over: el.scrollWidth - el.clientWidth,
  }));
  expect.soft(found.width, `${what}: width`).toBeGreaterThanOrEqual(60);
  if (found.ellipsis) return;
  expect.soft(found.over, `${what}: past its box`).toBeLessThanOrEqual(1);
  expect.soft(await cutShort(name), `${what}: clipped`).toEqual([]);
}

async function expectOnOneRow(name: Locator, button: Locator, what: string) {
  const [words, control] = [await boxOf(name), await boxOf(button)];
  expect
    .soft(control.top < words.bottom && control.bottom > words.top, what)
    .toBe(true);
}

test("Confirm names beside buttons in the menu settings and the graduation order keep their room on a phone at 200%, and share a row with them at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipUnlessPhone(page);
  test.setTimeout(120_000);
  const types = [`Graduate ${tag()}`, `Retiree ${tag()}`];
  for (const name of types) await makeAccountType(name);

  /** The menu's pages that can be hidden or moved, each with its name. */
  const menuNames = async (on: Page) => {
    await on.goto("/settings/chapter/menu");
    const switches = main(on).getByRole("switch", { name: /^Show / });
    await expect(switches.first()).toBeVisible();
    const found = [];
    for (const toggle of await switches.all()) {
      const label = (await toggle.getAttribute("aria-label"))!.slice(5);
      const row = main(on)
        .getByRole("listitem")
        .filter({
          has: on.getByRole("switch", { name: `Show ${label}`, exact: true }),
        });
      found.push({
        label,
        name: row.getByText(label, { exact: true }),
        button: row.getByRole("button", { name: `More for ${label}` }),
      });
    }
    return found;
  };
  /** The two types put into the graduation order, which isn't saved. */
  const graduationNames = async (on: Page) => {
    await on.goto("/settings/chapter/account-types");
    const order = on.getByRole("region", { name: "Graduation order" });
    for (const label of types) {
      await click(
        main(on).getByRole("button", { name: "Add an account type" }),
      );
      await click(on.getByRole("menuitem", { name: label, exact: true }));
    }
    return types.map((label) => {
      const row = order.getByRole("listitem").filter({ hasText: label });
      return {
        label,
        name: row.getByText(label, { exact: true }),
        button: row.getByRole("button", { name: `Move ${label} up` }),
      };
    });
  };

  await signIn(context, SEEDED.admin);
  await page.setViewportSize(PHONE.viewport);
  for (const names of [menuNames, graduationNames]) {
    for (const { label, name, button } of await names(page)) {
      await expectOnOneRow(name, button, `${label}: on its buttons' row`);
    }
  }

  const large = await largePhone(SEEDED.admin);
  try {
    const on = large.page;
    for (const [where, names] of [
      ["menu", menuNames],
      ["graduation", graduationNames],
    ] as const) {
      const rows = await names(on);
      await enlarge(on, "browser");
      for (const { label, name } of rows) {
        await expectNameHasRoom(name, `${where}, ${label}`);
      }
      await shot(on, testInfo, `large-names-${where}`);
      expect.soft(await sidewaysScroll(on), where).toBeLessThanOrEqual(0);
    }
  } finally {
    await large.close();
  }
});

test("Confirm each count and hour in Free time's grid stays on one line on a phone at 200%", async ({}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("desktop"), "Phone rules");
  test.skip(
    !switchOn("calendar-reading"),
    "Calendar reading is switched off in this run",
  );
  test.setTimeout(120_000);
  // Enough connected members that the counts have two digits.
  const audience = await makeAccountTypeAudience(12);
  for (const person of audience.people) {
    await connect(person.userId, person.address);
  }
  const large = await largePhone(SEEDED.exec);
  try {
    const on = large.page;
    await on.goto(
      `/free-time?week=${sundayAhead(2)}&accountTypes=${audience.typeId}`,
    );
    const grid = main(on).getByRole("table");
    await expect(grid.getByRole("cell").last()).toContainText("12 of 12 free");
    await enlarge(on, "browser");
    await shot(on, testInfo, "large-free-time-grid");

    // Every run of words that shows, and the lines it takes.
    const found = await grid.evaluate((table) => {
      const shown: string[] = [];
      const broken: string[] = [];
      const walk = document.createTreeWalker(table, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const words = node.textContent!.trim();
        const parent = node.parentElement!;
        // Words for screen readers alone sit in a box a pixel wide.
        if (!words || parent.closest("caption") || parent.clientWidth === 1) {
          continue;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        const tops = [...range.getClientRects()].map((r) => r.top);
        shown.push(words);
        if (tops.some((top) => Math.abs(top - tops[0]!) > 8)) {
          broken.push(words);
        }
      }
      return { shown, broken };
    });
    expect(found.shown, "two-digit counts show").toContain("12");
    expect(
      found.shown.some((words) => /^\d{1,2} [AP]M$/.test(words)),
      "hour labels show",
    ).toBe(true);
    expect.soft([...new Set(found.broken)], "broken over lines").toEqual([]);
    const wide = await on.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, window.innerWidth),
    );
    expect.soft(wide, "the page's width").toBeLessThanOrEqual(390);
  } finally {
    await large.close();
  }
});

/**
 * What shows in the page past the window's side. A box that scrolls sideways
 * holds its own, and words that break anywhere leave the page's scroll width
 * looking right.
 */
const offPage = (page: Page) =>
  main(page).evaluate((root) => {
    const edge = document.documentElement.clientWidth;
    const off: string[] = [];
    for (const el of root.querySelectorAll("*")) {
      const box = el.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      if (box.left >= -1 && box.right <= edge + 1) continue;
      // Kept unseen, such as a copy that's only there to be measured.
      if (getComputedStyle(el).visibility === "hidden") continue;
      let allowed = false;
      for (
        let at: Element | null = el;
        at && at !== root;
        at = at.parentElement
      ) {
        const style = getComputedStyle(at);
        // What scrolls can be brought into view, a name that ends in an
        // ellipsis or after its lines is shortened on purpose, and a box a
        // pixel wide holds what's for screen readers alone. Any other box that
        // only hides what's past it cuts it off, so it doesn't count.
        allowed ||=
          (style.position === "absolute" &&
            style.overflowX === "hidden" &&
            at.getBoundingClientRect().width <= 1) ||
          (at !== el && /auto|scroll/.test(style.overflowX)) ||
          style.textOverflow === "ellipsis" ||
          style.webkitLineClamp !== "none";
      }
      if (!allowed) off.push(`${el.tagName} ${el.textContent!.slice(0, 30)}`);
    }
    return off.slice(0, 5);
  });

async function expectOnPage(page: Page, what: string) {
  expect.soft(await offPage(page), `${what}: past the window`).toEqual([]);
  expect.soft(await sidewaysScroll(page), what).toBeLessThanOrEqual(0);
}

async function expectAtLeast(target: Locator, least: number, what: string) {
  const box = await boxOf(target);
  expect
    .soft(box.right - box.left, `${what}: width`)
    .toBeGreaterThanOrEqual(least);
  return box;
}

/** The second starts after the first ends, on the same stretch of the page. */
async function expectBeside(first: Locator, second: Locator, what: string) {
  const [a, b] = [await boxOf(first), await boxOf(second)];
  expect
    .soft(b.left >= a.right - 1 && b.top < a.bottom && b.bottom > a.top, what)
    .toBe(true);
}

test("Confirm a tablet's Edit profile keeps every field at least 200px wide and clear of who can see it with the page's text at 200%, beside it at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  const member = await makeMember({ lastName: `Edits${tag()}`, signIn: true });
  await signIn(context, member.email);
  await page.setViewportSize(TABLET);
  await page.goto(`/members/${member.id}/edit`);
  const who = main(page).getByRole("button", { name: /^Who can see / });
  // Radix keeps a hidden select of its own, which is left out.
  const fields = main(page).locator(
    'input:not([type="checkbox"], [type="radio"], [type="hidden"], [type="file"]):visible, textarea:visible, select:not([aria-hidden]):visible, [role="combobox"]:visible',
  );
  const month = main(page).getByRole("combobox", {
    name: "Month",
    exact: true,
  });
  const day = main(page).getByRole("combobox", { name: "Day", exact: true });
  await expect(month).toBeVisible();
  await expect(who.first()).toBeVisible();

  const boxes = async () => {
    const found: [string, Rect][] = [];
    for (const [i, field] of (await fields.all()).entries()) {
      const name = await field.evaluate(
        (el) =>
          (el as HTMLInputElement).labels?.[0]?.textContent ??
          el.getAttribute("aria-label"),
      );
      found.push([name ?? `field ${i + 1}`, await boxOf(field)]);
    }
    return found;
  };
  const choices: Rect[] = [];
  for (const choice of await who.all()) choices.push(await boxOf(choice));
  const normal = await boxes();
  for (const [i, choice] of choices.entries()) {
    expect
      .soft(
        normal.some(
          ([, field]) =>
            field.right <= choice.left + 1 &&
            field.top < choice.bottom &&
            field.bottom > choice.top,
        ),
        `normal size: choice ${i + 1} is beside a field`,
      )
      .toBe(true);
  }

  await enlarge(page, "page");
  await shot(page, testInfo, "large-edit-profile");
  for (const field of [month, day]) await expectAtLeast(field, 200, "birthday");
  const large = await boxes();
  for (const [name, box] of large) {
    expect
      .soft(box.right - box.left, `${name}: width`)
      .toBeGreaterThanOrEqual(200);
    for (const [i, choice] of (await who.all()).entries()) {
      expect
        .soft(overlaps(box, await boxOf(choice)), `${name}: under ${i + 1}`)
        .toBe(false);
    }
  }
  await expectOnPage(page, "edit profile");
});

test("Confirm a tablet's Import keeps each column's name at least 100px wide, its choice inside the row, with the page's text at 200%", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  const inviter = await makeInviter(`Imports${tag()}`);
  await signIn(context, inviter.email);
  await page.setViewportSize(TABLET);
  await openImport(page);
  const columns = ["First name", "Last name", "Email", "Nickname at camp"];
  await chooseFile(
    page,
    csvFile(csv([columns, ["Jo", "Lee", "jo@example.test", "Sparky"]])),
  );
  await next(page, "Match columns");
  await expectStep(page, 2, "Match columns");
  await enlarge(page, "page");
  await shot(page, testInfo, "large-import-columns");
  for (const column of columns) {
    const choice = columnSelect(page, column);
    // What a row holds is looked for inside it, so it's asked of the page.
    const row = main(page)
      .getByRole("listitem")
      .filter({
        has: page.getByRole("combobox", { name: column, exact: true }),
      });
    // The choice under it can show the same words.
    const name = row.getByRole("paragraph").first();
    await expect(name).toHaveText(column);
    await expectAtLeast(name, 100, column);
    expect
      .soft(
        inside(await boxOf(choice), await boxOf(row)),
        `${column}: the choice is inside its row`,
      )
      .toBe(true);
    expect
      .soft(
        overlaps(await boxOf(name), await boxOf(choice)),
        `${column}: the choice covers the name`,
      )
      .toBe(false);
  }
  await expectOnPage(page, "import");
});

test("Confirm a tablet's blog card keeps its words at least 200px wide and clear of its cover with the page's text at 200%, beside it at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  test.skip(!switchOn("blog"), "The blog is switched off in this run");
  // Only a publisher may publish without approval.
  const writer = await makePublisher();
  const t = tag();
  const title = `Covered ${t}`;
  const id = await seedPost(writer, title, "published");
  const key = `blog-image/covered-${t}`;
  const [file] = await getDb()
    .insert(storedFiles)
    .values({
      key,
      bucket: "hq-e2e-private",
      kind: "blog-image",
      size: 68,
      contentType: "image/png",
      uploadedBy: writer.id,
      confirmedAt: new Date(),
      belongsToType: "blog-post",
      belongsToId: id,
    })
    .returning({ id: storedFiles.id });
  await getDb()
    .update(blogPosts)
    .set({ coverFileId: file!.id })
    .where(eq(blogPosts.id, id));
  // The picture itself is stood in for: only its place matters here.
  await page.route(
    (url) => url.href.includes(key),
    (route) =>
      route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        ),
      }),
  );
  await signIn(context, writer.email);
  await page.setViewportSize(TABLET);
  await openFeed(page, t);
  const card = main(page).getByRole("article").filter({ hasText: title });
  const heading = card.getByRole("heading", { name: title });
  // The cover is for the eye only, so it has no name to find it by.
  const cover = card.locator("img");
  await expect(cover).toBeVisible();
  await expectBeside(heading, cover, "normal size: the cover beside the words");

  // A small desktop's feed is narrower than a tablet's, beside the Archive.
  await page.setViewportSize({ width: 1024, height: 900 });
  await openFeed(page, t);
  await expect(
    main(page).getByRole("complementary").filter({ hasText: "Archive" }),
  ).toBeVisible();
  await expect(cover).toBeVisible();
  await expectBeside(heading, cover, "1024px: the cover beside the words");
  await shot(page, testInfo, "blog-card-1024");
  await page.setViewportSize(TABLET);
  await openFeed(page, t);
  await expect(cover).toBeVisible();

  await enlarge(page, "page");
  await shot(page, testInfo, "large-blog-card");
  const words = await expectAtLeast(heading, 200, "the card's words");
  expect
    .soft(overlaps(words, await boxOf(cover)), "the cover covers the words")
    .toBe(false);

  await expectAtLeast(searchPosts(page), 256, "the search box");
  await expect(searchPosts(page)).toHaveAttribute(
    "placeholder",
    "Search posts",
  );
  const hint = await searchPosts(page).evaluate((el: HTMLInputElement) => {
    const style = getComputedStyle(el);
    const pen = document.createElement("canvas").getContext("2d")!;
    pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return {
      needs: pen.measureText(el.placeholder).width,
      room:
        el.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight),
    };
  });
  expect
    .soft(hint.needs, "the search hint fits in the field")
    .toBeLessThanOrEqual(hint.room);
  const tools = await feedTools(page);
  expect.soft(overlapping(tools), "search, Filter and Sort").toEqual([]);
  const list = await boxOf(card);
  for (const [name, at] of tools) {
    expect
      .soft(at.right, `${name} ends inside the post list`)
      .toBeLessThanOrEqual(list.right + 1);
  }
  await expectOnPage(page, "blog card");
});

/** The feed's search box, Filter and Sort, each with its box. */
async function feedTools(page: Page): Promise<[name: string, rect: Rect][]> {
  const filter = main(page).getByRole("button", { name: /^Filter/ });
  const sort = main(page).getByRole("button", { name: /^Sort/ });
  return [
    ["search", await boxOf(searchPosts(page))],
    ["Filter", await boxOf(filter)],
    ["Sort", await boxOf(sort)],
  ];
}

test("Confirm the blog's search, Filter and Sort sit on one line in that order at normal size, except on a 320px screen with a filter on, where Filter and Sort go under a full-width search", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  test.skip(!switchOn("blog"), "The blog is switched off in this run");
  test.setTimeout(120_000);
  await signIn(context, SEEDED.admin);

  for (const width of [320, 390, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const address of ["/blog", "/blog?readers=public"]) {
      const where = `${address} at ${width}px`;
      await page.goto(address);
      // From a tablet up, Sort says its order in words once the page knows its width.
      await expect(
        main(page).getByRole("button", { name: /^Sort/ }),
      ).toHaveAccessibleName(width < 768 ? "Sort, Newest" : "Sort: Newest");
      if (address !== "/blog") {
        await expect(
          main(page).getByRole("button", { name: /^Filter/ }),
        ).toContainText("1");
      }
      const [search, filter, sort] = (await feedTools(page)).map(
        ([, at]) => at,
      );
      expect
        .soft(search!.right - search!.left, `${where}: the search box's width`)
        .toBeGreaterThanOrEqual(128);
      // Beside both buttons, one of them counting a filter, search would be
      // too narrow here, so it takes the line and they go under it.
      const under = width === 320 && address !== "/blog";
      if (under) {
        // The page's own padding is 16px each side.
        expect
          .soft(search!.left, `${where}: search starts at the page's edge`)
          .toBeCloseTo(16, 0);
        expect
          .soft(search!.right, `${where}: search ends at the page's edge`)
          .toBeCloseTo(width - 16, 0);
        expect
          .soft(filter!.top - search!.bottom, `${where}: the gap under search`)
          .toBeCloseTo(8, 0);
        expect
          .soft(filter!.left, `${where}: Filter starts where search does`)
          .toBeCloseTo(search!.left, 0);
      } else {
        expect
          .soft(
            Math.abs(middle(filter!) - middle(search!)),
            `${where}: Filter is on the search box's line`,
          )
          .toBeLessThanOrEqual(1);
        expect
          .soft(filter!.left, `${where}: Filter is after search`)
          .toBeGreaterThanOrEqual(search!.right - 1);
      }
      expect
        .soft(
          Math.abs(middle(sort!) - middle(filter!)),
          `${where}: Sort is on Filter's line`,
        )
        .toBeLessThanOrEqual(1);
      expect
        .soft(sort!.left, `${where}: Sort is after Filter`)
        .toBeGreaterThanOrEqual(filter!.right - 1);
      expect
        .soft(sort!.right, `${where}: Sort is inside the window`)
        .toBeLessThanOrEqual(width + 1);
    }
  }
  await shot(page, testInfo, "blog-tools-1280");
});

test("Confirm a tablet's subscribed calendar shows each of its details at least 200px wide with the page's text at 200%", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("subscribed-calendars"),
    "Subscribed calendars are switched off in this run.",
  );
  skipOnPhone(page);
  const calendar = await seedSubscribed(await memberIdOf(SEEDED.admin));
  await signIn(context, SEEDED.admin);
  await page.setViewportSize(TABLET);
  await page.goto(`/settings/chapter/calendars/subscribed/${calendar.id}`);
  const values = main(page).getByRole("definition");
  await expect(values.first()).toBeVisible();
  await enlarge(page, "page");
  await shot(page, testInfo, "large-calendar-details");
  for (const value of await values.all()) {
    await expectAtLeast(value, 200, (await value.textContent())!);
  }
  await expectOnPage(page, "calendar details");
});

const DECISIONS = ["Approved", "Rejected", "Excused"];

/** The Close event page of an event that ended, with three people to decide on. */
async function closeEventPage(
  page: Page,
  context: BrowserContext,
  width: number,
) {
  const organiser = await officer(`Closes${tag()}`);
  const event = await endedEvent(organiser.id);
  await signIn(context, organiser.email);
  await page.setViewportSize({ width, height: 1024 });
  await page.goto(`/events/${event.id}/close`);
  const names = [event.approve, event.reject, event.excuse].map((p) => p.name);
  const nameOf = (name: string) =>
    main(page).getByText(name, { exact: true }).filter({ visible: true });
  const choicesOf = (name: string) =>
    main(page)
      .getByLabel(`Decision for ${name}`, { exact: true })
      .filter({ visible: true });
  const choice = (name: string, word: string) =>
    choicesOf(name).getByRole("radio", { name: word, exact: true });
  for (const name of names) await expect(choicesOf(name)).toBeVisible();
  // One of each is chosen, since the chosen word is bolder and so wider.
  for (const [i, name] of names.entries()) {
    await click(choice(name, DECISIONS[i]!));
    await expect(choice(name, DECISIONS[i]!)).toBeChecked();
  }
  return { names, nameOf, choicesOf, choice };
}

type ClosePage = Awaited<ReturnType<typeof closeEventPage>>;

/** All three words of a person's choices are there, whole and apart. */
async function expectWordsWhole(c: ClosePage, name: string, where: string) {
  await expect(c.choicesOf(name).getByRole("radio")).toHaveText(DECISIONS);
  expect
    .soft(await cutShort(c.choicesOf(name)), `${where}, ${name}: words cut`)
    .toEqual([]);
  const items: [string, Rect][] = [];
  for (const word of DECISIONS) {
    items.push([word, await boxOf(c.choice(name, word))]);
  }
  expect
    .soft(overlapping(items), `${where}, ${name}: choices covering each other`)
    .toEqual([]);
}

async function expectChoicesOnOneLine(
  c: ClosePage,
  name: string,
  where: string,
) {
  const tops = [];
  for (const word of DECISIONS) {
    tops.push((await boxOf(c.choice(name, word))).top);
  }
  expect
    .soft(Math.max(...tops) - Math.min(...tops), `${where}, ${name}: one line`)
    .toBeLessThanOrEqual(1);
}

test("Confirm a tablet's Close event keeps each name at least 100px wide and each choice's word whole under it with the page's text at 200%, with the choices 300px wide beside the name at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  const c = await closeEventPage(page, context, TABLET.width);
  const row = (name: string) =>
    main(page).getByRole("listitem").filter({ hasText: name });
  const more = (name: string) =>
    row(name)
      .getByRole("button", { name: "More actions" })
      .filter({ visible: true });
  // Told by their edges alone: the choices are level with the middle of the
  // row, which can be below the name's own line.
  const actions = new Map<string, number>();
  for (const name of c.names) {
    await expect(c.nameOf(name)).toBeVisible();
    const words = await boxOf(c.nameOf(name));
    const choices = await boxOf(c.choicesOf(name));
    expect
      .soft(
        choices.left,
        `${name}, normal size: the choices are beside the name`,
      )
      .toBeGreaterThanOrEqual(words.right - 1);
    expect
      .soft(choices.right - choices.left, `${name}, normal size: width`)
      .toBeCloseTo(300, 0);
    await expectChoicesOnOneLine(c, name, "normal size");
    actions.set(name, await more(name).count());
  }

  await enlarge(page, "page");
  await shot(page, testInfo, "large-close-event");
  for (const name of c.names) {
    const words = await expectAtLeast(c.nameOf(name), 100, name);
    const choices = await boxOf(c.choicesOf(name));
    expect.soft(overlaps(words, choices), `${name}: covered`).toBe(false);
    expect
      .soft(choices.top, `${name}: the choices are under the name`)
      .toBeGreaterThanOrEqual(words.bottom - 1);
    expect
      .soft(
        inside(choices, await boxOf(row(name))),
        `${name}: the choices are inside the row`,
      )
      .toBe(true);
    await expectWordsWhole(c, name, "at 200%");
    await expect(more(name)).toHaveCount(actions.get(name)!);
    if (actions.get(name)) {
      await click(more(name));
      await expect(page.getByRole("menu")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
  }
  await expectOnPage(page, "close event");
});

test("Confirm Close event's choices keep each word whole on a 390px window with the page's text at 200%, and stay on one line on a 320px window at normal size", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  const c = await closeEventPage(page, context, 390);
  await enlarge(page, "page");
  await shot(page, testInfo, "large-close-event-390");
  for (const name of c.names) {
    await expectWordsWhole(c, name, "390px at 200%");
  }
  await expectOnPage(page, "close event on 390px at 200%");

  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  for (const name of c.names) {
    await expect(c.choicesOf(name)).toBeVisible();
    await expectWordsWhole(c, name, "320px");
    await expectChoicesOnOneLine(c, name, "320px");
  }
});

test("Confirm a tablet's line chart choices in the report builder are whole and on the page with the page's text at 200%", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  test.setTimeout(120_000);
  const t = tag();
  // A money report, whose choices name a date column and so are the longest.
  const viewer = await officer(
    `Charts${t}`,
    "view-reports",
    "manage-dues-and-fees",
  );
  const type = await makeAccountType(`Owing type ${t}`);
  await arrangeDues(await makeTreasurer(`Setter${t}`), type.id, "85.00");
  await makeMember({ lastName: `Owing${t}`, typeId: type.id });
  await signIn(context, viewer.email);
  await page.setViewportSize(TABLET);
  await page.goto("/reports/new");
  await pickSetting(page, "Report on", "Money");
  await showColumns(page, "Next due");
  await addFilter(page, "Member", `Owing${t}`);
  await click(
    page
      .getByRole("radiogroup", { name: "View" })
      .getByRole("radio", { name: "Line", exact: true }),
  );
  const shows = page.getByRole("combobox", {
    name: "The line shows",
    exact: true,
  });
  const forEach = page.getByRole("combobox", {
    name: "For each",
    exact: true,
  });
  await expect(forEach).toContainText("Week (Next due)");
  await enlarge(page, "page");
  await shot(page, testInfo, "large-line-chart-choices");
  for (const [what, choice] of [
    ["The line shows", shows],
    ["For each", forEach],
  ] as const) {
    await expectAtLeast(choice, 200, what);
    expect.soft(await cutShort(choice), `${what}: cut`).toEqual([]);
  }
  expect
    .soft(overlaps(await boxOf(shows), await boxOf(forEach)), "overlap")
    .toBe(false);
  await expectOnPage(page, "line chart");
});

test("Confirm a 360px phone's Settings list keeps Notifications whole on its line at 200%", async ({}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("desktop"), "Phone rules");
  const member = await makeNotified();
  const { context, close } = await largeTextBrowser("browser", {
    ...PHONE,
    viewport: { width: 360, height: 740 },
  });
  try {
    await signIn(context, member.email);
    const page = await context.newPage();
    await page.goto("/settings");
    await enlarge(page, "browser");
    const name = page
      .getByRole("region", { name: "You", exact: true })
      .getByRole("link", { name: /^Notifications/ })
      .getByText("Notifications", { exact: true });
    await expect(name).toBeVisible();
    await shot(page, testInfo, "settings-list-360");
    expect.soft(await lineCount(name), "lines").toBe(1);
    expect.soft(await cutShort(name), "cut off").toEqual([]);
    expect
      .soft((await boxOf(name)).right, "on screen")
      .toBeLessThanOrEqual(360);
  } finally {
    await close();
  }
});

for (const width of [768, 1280]) {
  test(`Confirm New term's First day and Last day stay side by side in their places while the overlap message shows, on a ${width}px screen at normal size`, async ({
    context,
    page,
  }, testInfo) => {
    skipOnPhone(page);
    await signIn(context, SEEDED.admin);
    await page.setViewportSize({ width, height: 1024 });
    await page.goto("/settings/chapter/terms/new");
    const first = page.getByLabel("First day");
    const last = page.getByLabel("Last day");
    await expectBeside(first, last, "with no message");
    const before = [await boxOf(first), await boxOf(last)];

    // Inside a seeded term, so the form is refused and nothing is made.
    await page.getByLabel("Name", { exact: true }).fill(`Overlap ${tag()}`);
    await first.fill("2026-02-01");
    await last.fill("2026-03-01");
    await click(
      main(page)
        .getByRole("button", { name: "Create term" })
        .filter({ visible: true }),
    );
    await expect(page.getByText(/These dates overlap/)).toBeVisible();
    await shot(page, testInfo, `new-term-overlap-${width}`);
    await expectBeside(first, last, "with the message");
    const after = [await boxOf(first), await boxOf(last)];
    for (const [i, what] of ["First day", "Last day"].entries()) {
      expect
        .soft(
          [after[i]!.left, after[i]!.right],
          `${what}: in the same place across the page`,
        )
        .toEqual([before[i]!.left, before[i]!.right]);
    }
    expect
      .soft(Math.abs(after[0]!.top - after[1]!.top), "level with each other")
      .toBeLessThanOrEqual(1);

    if (width !== 768) return;
    await enlarge(page, "page");
    await shot(page, testInfo, "large-new-term");
    await expectOnPage(page, "new term at 200%");
  });
}

/**
 * Waits until the box's sideways scroll has held still for some frames, and
 * gives where. A key scrolls smoothly, and one pressed while the last is still
 * moving can cancel it out.
 */
const restingScroll = (box: Locator) =>
  box.evaluate(
    (el) =>
      new Promise<number>((done) => {
        let last = el.scrollLeft;
        let still = 0;
        const look = () => {
          still = el.scrollLeft === last ? still + 1 : 0;
          last = el.scrollLeft;
          if (still >= 10) done(last);
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );

test("Confirm on a tablet at 200% New account type fits the page, Add subscribed calendar is whole, and the audit log's table scrolls to its last column", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  // So the audit log has something in it.
  const made = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Audited ${tag()}`, kind: "hours" },
  );
  expect(made.ok).toBe(true);
  await signIn(context, SEEDED.admin);
  await page.setViewportSize(TABLET);
  // Only the sides count: a long list above can put a control any distance down.
  const sides = {
    left: 0,
    top: -Infinity,
    right: TABLET.width,
    bottom: Infinity,
  };

  await page.goto("/settings/chapter/account-types/new");
  const builds = main(page).getByRole("combobox", { name: "Builds on" });
  await expect(builds).toBeVisible();
  await enlarge(page, "page");
  await shot(page, testInfo, "large-new-account-type");
  expect
    .soft(inside(await boxOf(builds), sides), "Builds on is on the page")
    .toBe(true);
  await expectOnPage(page, "new account type");

  if (switchOn("subscribed-calendars")) {
    await page.goto("/settings/chapter/calendars");
    const add = main(page)
      .getByRole("link", { name: "Add subscribed calendar" })
      .filter({ visible: true });
    await expect(add).toBeVisible();
    await enlarge(page, "page");
    await shot(page, testInfo, "large-calendars");
    expect.soft(await cutShort(add), "Add subscribed calendar").toEqual([]);
    expect
      .soft(inside(await boxOf(add), sides), "the button is on the page")
      .toBe(true);
    await expectOnPage(page, "calendars");
  }

  await page.goto("/admin/audit");
  const table = main(page).getByRole("table");
  await expect(table).toBeVisible();
  await enlarge(page, "page");
  const lastColumn = table.getByRole("columnheader", {
    name: "Record",
    exact: true,
  });
  // As far right as the box around the table goes.
  const box = await table.evaluate((el) => {
    let at = el.parentElement!;
    while (getComputedStyle(at).overflowX === "visible") {
      at = at.parentElement!;
    }
    at.scrollLeft = at.scrollWidth;
    const { left, right } = at.getBoundingClientRect();
    return { left, right };
  });
  await shot(page, testInfo, "large-audit-log");
  const column = await boxOf(lastColumn);
  expect
    .soft(box.right, "the table's box is on the page")
    .toBeLessThanOrEqual(TABLET.width + 1);
  expect
    .soft(column.right, "the last column can be brought into the box")
    .toBeLessThanOrEqual(box.right + 1);
  expect.soft(column.right, "the last column shows").toBeGreaterThan(box.left);
  await expectOnPage(page, "audit log");

  const region = main(page).getByRole("region", { name: "Audit log" });
  const scrolled = () => region.evaluate((el) => el.scrollLeft);
  expect(
    await region.evaluate((el) => el.scrollWidth - el.clientWidth),
    "the table is wider than its box",
  ).toBeGreaterThan(0);
  await region.evaluate((el) => (el.scrollLeft = 0));
  await region.focus();
  await expect(region).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(scrolled, { message: "right" }).toBeGreaterThan(0);
  await restingScroll(region);
  await region.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  const atEnd = await restingScroll(region);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(scrolled, { message: "left" }).toBeLessThan(atEnd);
});

test("Confirm on a tablet at 200% the sign-up list's header buttons, New account type and Add category are whole, and a chapter calendar's details keep 200px", async ({
  context,
  page,
}, testInfo) => {
  skipOnPhone(page);
  test.setTimeout(120_000);
  const t = tag();
  // Someone signed up with an email and a phone, so there's both to copy.
  const signedUp = await makeMember({
    lastName: `Copied${t}`,
    phone: "619-555-0142",
  });
  const event = await makeOpenEvent(`Contacts ${t}`);
  const signed = await signUpForEvent(
    getDb(),
    { memberId: signedUp.id },
    { id: event },
  );
  expect(signed.ok).toBe(true);
  // A requirement comes with a calendar of its own.
  const requirement = await createRequirement(
    getDb(),
    { memberId: await execMemberId() },
    { name: `Own calendar ${t}`, kind: "hours" },
  );
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const [calendar] = await getDb()
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.requirementId, requirement.data.id));

  await signIn(context, SEEDED.admin);
  await page.setViewportSize(TABLET);
  const window = {
    left: 0,
    top: -100_000,
    right: TABLET.width,
    bottom: 100_000,
  };
  const expectWhole = async (button: Locator, what: string) => {
    expect.soft(await cutShort(button), `${what}: cut`).toEqual([]);
    expect
      .soft(inside(await boxOf(button), window), `${what}: on the page`)
      .toBe(true);
  };

  await page.goto(`/events/${event}`);
  const copy = main(page).getByRole("button", { name: "Copy emails" });
  await expect(copy).toBeVisible();
  await enlarge(page, "page");
  await shot(page, testInfo, "large-sign-up-header");
  // The buttons of the list's header: those in the nearest box around Copy
  // emails that also holds the list's heading.
  const header = main(page)
    .locator("div")
    .filter({ has: page.getByRole("button", { name: "Copy emails" }) })
    .filter({ has: page.getByRole("heading") })
    .last();
  const buttons = header.getByRole("button").filter({ visible: true });
  await expect(buttons).not.toHaveCount(0);
  for (const button of await buttons.all()) {
    await expectWhole(
      button,
      (await button.textContent()) || "a header button",
    );
  }
  await expectWhole(copy, "Copy emails");
  await expectOnPage(page, "event");

  const pages = [
    ["/settings/chapter/account-types", "New account type"],
    ...(switchOn("blog")
      ? [["/settings/chapter/blog", "Add category"] as const]
      : []),
  ] as const;
  for (const [path, name] of pages) {
    await page.goto(path!);
    const add = control(main(page), name!).filter({ visible: true });
    await expect(add).toBeVisible();
    await enlarge(page, "page");
    await shot(page, testInfo, `large${path!.replaceAll("/", "-")}`);
    await expectWhole(add, name!);
    await expectOnPage(page, path!);
  }

  await page.goto(`/settings/chapter/calendars/${calendar!.id}`);
  const values = main(page).getByRole("definition");
  await expect(values.first()).toBeVisible();
  await enlarge(page, "page");
  await shot(page, testInfo, "large-chapter-calendar");
  for (const value of await values.all()) {
    await expectAtLeast(value, 200, (await value.textContent())!);
  }
  await expectOnPage(page, "chapter calendar");
});

// ---- what's scrolled to stops below the app bar -----------------------------------

const appBarBottom = (page: Page) =>
  page
    .locator("[data-app-bar]")
    .evaluate((el) => el.getBoundingClientRect().bottom);

/**
 * Tabs on from a control, scrolls until the control is 30px under the app bar
 * and Tabs back to it, which has to bring all of it out from under the bar.
 * With rows stuck under the app bar, `rows` says where the lowest one ends, and
 * the same goes for that edge.
 */
async function expectShiftTabStopsBelowAppBar(
  control: Locator,
  what: string,
  rows?: () => Promise<number>,
) {
  const page = control.page();
  const top = () => control.evaluate((el) => el.getBoundingClientRect().top);
  await control.focus();
  await page.keyboard.press("Tab");
  await expect(control).not.toBeFocused();
  const bar = await (rows ? rows() : appBarBottom(page));
  // One taller than the room between the bars fills it, and the browser
  // rightly leaves it where it is.
  expect(
    await control.evaluate((el) => el.getBoundingClientRect().height),
    `set-up: ${what} fits between the bars and rows`,
  ).toBeLessThan((await barTop(page)) - bar - 4);
  await control.evaluate(
    (el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y),
    bar - 30,
  );
  expect(await top(), `set-up: ${what} starts covered`).toBeLessThan(bar - 20);
  await page.keyboard.press("Shift+Tab");

  await expect(control).toBeFocused();
  await expect
    .poll(top, { message: `${what} is wholly below what covers the top` })
    .toBeGreaterThanOrEqual(bar - 1);
}

/** Following a link to part of a page scrolls it up to just under the app bar. */
async function expectScrolledBelowAppBar(target: Locator, what: string) {
  const page = target.page();
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await expect(async () => {
    const { top } = await boxOf(target);
    expect(top, `${what} starts below the app bar`).toBeGreaterThanOrEqual(
      (await appBarBottom(page)) - 1,
    );
    expect(top, `${what} was scrolled to`).toBeLessThan(
      PHONE.viewport.height / 2,
    );
  }).toPass({ timeout: 10_000 });
}

test("Confirm on a phone at 200%, Shift+Tab back to a file's button stops it wholly under the app bar with a folder's long name in its back link", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const t = tag();
  const member = await makeMember({ lastName: `Reads${t}`, signIn: true });
  // The back link names the folder above, which the page only knows once loaded.
  const above = await seedFolder({
    name: `Chapter records every officer keeps ${t}`,
    createdBy: member.id,
  });
  const folder = await seedFolder({
    name: `Minutes ${t}`,
    createdBy: member.id,
    parentId: above.id,
  });
  for (let i = 0; i < 8; i++) {
    await seedFile({
      name: `Paper ${i} ${t}`,
      kind: "file",
      addedBy: member.id,
      folderId: folder.id,
    });
  }
  const large = await largePhone(member.email);
  try {
    const on = large.page;
    await on.goto(`/files/${folder.slug}`);
    await enlarge(on, "browser");
    await expect(
      on.locator("[data-app-bar]").getByRole("link", { name: above.name }),
    ).toBeVisible();
    // A file's whole tile is taller than the room between the bars, so this is
    // the button that comes right after its link.
    const button = main(on)
      .getByRole("link", { name: new RegExp(`Paper \\d ${t}`) })
      .filter({ visible: true })
      .nth(2)
      .locator("xpath=following::button[1]");
    await expectShiftTabStopsBelowAppBar(button, "the file's button");
  } finally {
    await large.close();
  }
});

test("Confirm on a phone at 200%, a long name in the back link takes two lines and no more, and the link is still called by the whole name", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const t = tag();
  const member = await makeMember({ lastName: `Back${t}`, signIn: true });
  const above = await seedFolder({
    name: `Chapter records every officer keeps ${t}`,
    createdBy: member.id,
  });
  const folder = await seedFolder({
    name: `Minutes ${t}`,
    createdBy: member.id,
    parentId: above.id,
  });
  const large = await largePhone(member.email);
  try {
    const on = large.page;
    await on.goto(`/files/${folder.slug}`);
    await enlarge(on, "browser");
    const bar = on.locator("[data-app-bar]");
    const back = bar.locator(`a[href="/files/${above.slug}"]`);
    await expect(back).toHaveAccessibleName(above.name);
    const words = back.getByText(above.name, { exact: true });
    await expect(async () => {
      const name = await words.evaluate((el) => ({
        line: parseFloat(getComputedStyle(el).lineHeight),
        shown: el.getBoundingClientRect().height,
        whole: el.scrollHeight,
      }));
      expect(
        name.whole / name.line,
        "set-up: the whole name takes four lines or more",
      ).toBeGreaterThan(3.5);
      expect(Math.round(name.shown / name.line), "lines shown").toBe(2);
      // No taller than two lines need, or than the bar is with one.
      const { height, needs } = await bar.evaluate((el, line) => {
        const style = getComputedStyle(el);
        return {
          height: el.getBoundingClientRect().height,
          needs:
            Math.max(parseFloat(style.minHeight), 2 * line) +
            parseFloat(style.borderBottomWidth),
        };
      }, name.line);
      expect(height, "the app bar's height").toBeLessThanOrEqual(needs + 1);
    }).toPass({ timeout: 5000 });
  } finally {
    await large.close();
  }
});

test("Confirm on a phone at 200%, a link to an announcement shows its row below the app bar", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const t = tag();
  const poster = await makePoster("Linked");
  // Only this reader's type sees them, so no other test's pages change.
  const { type, readers } = await makeAudience("Linked");
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) {
    ids.push(
      await seedAnnouncement(poster, {
        text: `Notice ${i} ${t}: bring your pin and your card to the meeting.`,
        audience: toAccountTypes(type),
      }),
    );
  }
  const large = await largePhone(readers[0]!.email);
  try {
    // Newest first, so there are rows enough under this one to scroll it up.
    await large.page.goto(`/announcements#announcement-${ids[5]}`);
    await enlarge(large.page, "browser");
    await expectScrolledBelowAppBar(
      large.page.locator(`#announcement-${ids[5]}`),
      "the announcement",
    );
  } finally {
    await large.close();
  }
});

test("Confirm on a phone at 200%, a link to a section of the help page shows its heading below the app bar", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const large = await largePhone(SEEDED.exec);
  try {
    await large.page.goto("/help#signing-up");
    await enlarge(large.page, "browser");
    await expectScrolledBelowAppBar(
      large.page.locator("#signing-up"),
      "the section's heading",
    );
  } finally {
    await large.close();
  }
});

test("Confirm on a phone at 200%, Shift+Tab back to a decision stops it wholly under the app bar with an event's long name in its back link", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const t = tag();
  const event = await endedEvent(await execMemberId());
  // Enough people that the page scrolls a decision under the bar.
  for (let i = 0; i < 8; i++) {
    const member = await makeMember({ lastName: `Turnout${i}${t}` });
    await getDb()
      .insert(eventSignUps)
      .values({ eventId: event.id, memberId: member.id });
  }
  // The back link names the event.
  const name = `Spring service day at the food bank ${t}`;
  await getDb()
    .update(events)
    .set({ title: name })
    .where(eq(events.id, event.id));
  const large = await largePhone(SEEDED.exec);
  try {
    const on = large.page;
    await on.goto(`/events/${event.id}/close`);
    await enlarge(on, "browser");
    await expect(
      on.locator("[data-app-bar]").getByRole("link", { name }),
    ).toBeVisible();
    // The second person's, so there's someone above and below.
    const decision = main(on)
      .getByLabel(/^Decision for /)
      .filter({ visible: true })
      .nth(1)
      .getByRole("radio")
      .first();
    await expectShiftTabStopsBelowAppBar(decision, "the decision");
  } finally {
    await large.close();
  }
});

/** The box of the row that sticks on a phone and holds this. */
const stuckRow = (part: Locator) =>
  part.evaluate((el) => {
    let at: Element = el;
    while (getComputedStyle(at).position !== "sticky") {
      if (!at.parentElement) throw new Error("it is in no sticky row");
      at = at.parentElement;
    }
    const { top, bottom } = at.getBoundingClientRect();
    return { top, bottom };
  });

/**
 * Scrolls a table's first-column cell behind the pinned row that holds `part`,
 * and says what's drawn over that row where the two cross.
 */
const drawnWhereTheyCross = async (name: Locator, part: Locator) => {
  const held = (await part.elementHandle())!;
  return name.evaluate((el, part) => {
    let row = part as Element;
    while (getComputedStyle(row).position !== "sticky") {
      if (!row.parentElement) throw new Error("it is in no sticky row");
      row = row.parentElement;
    }
    const cell = el.closest("th, td")!;
    const middle = (box: DOMRect) => (box.top + box.bottom) / 2;
    window.scrollBy({
      top:
        middle(cell.getBoundingClientRect()) -
        middle(row.getBoundingClientRect()),
      behavior: "instant",
    });
    const a = cell.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    const left = Math.max(a.left, b.left, 0) + 2;
    const right =
      Math.min(a.right, b.right, document.documentElement.clientWidth) - 2;
    const top = Math.max(a.top, b.top, 0) + 2;
    const bottom = Math.min(a.bottom, b.bottom, window.innerHeight) - 2;
    if (right - left < 10 || bottom - top < 10) {
      return "no name is behind the row";
    }
    const over: string[] = [];
    for (const across of [0, 0.25, 0.5, 0.75, 1]) {
      for (const down of [0, 0.5, 1]) {
        const x = left + (right - left) * across;
        const y = top + (bottom - top) * down;
        const hit = document.elementFromPoint(x, y)!;
        if (row.contains(hit)) continue;
        const words = hit.textContent!.trim().slice(0, 40);
        over.push(
          `<${hit.tagName.toLowerCase()}> "${words}" at ${Math.round(x)},${Math.round(y)}`,
        );
      }
    }
    return over.length ? over.join("; ") : "the row";
  }, held);
};

test("Confirm on a phone at normal size and 200%, a long report's view switch and count stick one under the other below the app bar, and at 200% Shift+Tab back to a member stops below both", async ({
  context,
  page,
}) => {
  skipUnlessPhone(page);
  test.slow();
  const mark = tag();
  const viewer = await officer(`Stuck${mark}`, "view-reports");
  const type = await makeAccountType(`Stuck type ${mark}`);
  const listed = `Held${mark}`;
  await makeMany(listed, 30, type.id);
  const report = await membersReport(viewer, listed);

  const check = async (on: Page, size: string) => {
    await expect(
      main(on).getByRole("link", { name: new RegExp(listed) }),
    ).toHaveCount(30);
    // A custom report counts rows, whatever it lists.
    const heading = main(on).getByRole("heading", { name: "30 rows" });
    await expect(heading).toBeVisible();
    // Half way down, well past where both rows start to stick.
    await on.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight / 2),
    );
    expect(await on.evaluate(() => window.scrollY)).toBeGreaterThan(500);
    // A wrong measurement fails with the numbers it read.
    await expect
      .poll(
        async () => {
          const bar = await appBarBottom(on);
          const views = await stuckRow(
            main(on).getByRole("radiogroup", { name: "View" }),
          );
          const count = await stuckRow(heading);
          const gap = count.top - views.bottom;
          return views.top >= bar - 1 && gap >= -1 && gap <= 2
            ? "stacked"
            : `bar ends at ${bar}, switch ${views.top} to ${views.bottom}, count starts at ${count.top}`;
        },
        {
          message: `${size}: the switch sticks below the app bar, and the count right under it`,
          timeout: 5000,
        },
      )
      .toBe("stacked");
    // The names stay put sideways, and pass under both rows on the way up.
    const name = main(on)
      .getByRole("link", { name: new RegExp(listed) })
      .nth(10);
    for (const [row, part] of [
      ["the count", heading],
      ["the view switch", main(on).getByRole("radiogroup", { name: "View" })],
    ] as const) {
      await expect
        .poll(() => drawnWhereTheyCross(name, part), {
          message: `${size}: what's on top where a name is behind ${row}`,
          timeout: 5000,
        })
        .toBe("the row");
    }
  };

  await signIn(context, viewer.email);
  await page.goto(`/reports/${report}`);
  await check(page, "normal size");

  const large = await largePhone(viewer.email);
  try {
    await large.page.goto(`/reports/${report}`);
    await enlarge(large.page, "browser");
    await check(large.page, "200%");

    // A member half way down, so both rows are stuck over where it was.
    const member = main(large.page)
      .getByRole("link", { name: new RegExp(listed) })
      .nth(15);
    const count = main(large.page).getByRole("heading", { name: "30 rows" });
    await expectShiftTabStopsBelowAppBar(
      member,
      "the member's link",
      async () => (await stuckRow(count)).bottom,
    );
  } finally {
    await large.close();
  }
});

test("Confirm text enlarged on a page that's already open leaves the column headers stuck below the taller app bar", async ({
  context,
  page,
}) => {
  skipOnPhone(page);
  // Narrow enough for the app bar, and wide enough that the notification
  // settings keep their column headers with text at 200%.
  await page.setViewportSize({ width: 760, height: 844 });
  const member = await makeNotified();
  await signIn(context, member.email);
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", {
      configurable: true,
      get: () => "denied",
    });
  });
  await page.goto("/settings/notifications");
  // The last part of the page to arrive, so nothing changes after this.
  await expect(
    page.getByText("This browser blocks notifications from HQ."),
  ).toBeVisible();
  const header = main(page).getByRole("columnheader", {
    name: "Push",
    exact: true,
  });
  await expect(header).toBeVisible();

  await enlarge(page, "page");
  await expect(header).toBeVisible();
  await main(page)
    .getByRole("table")
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top + 300));
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await expect(async () => {
    const bar = await appBarBottom(page);
    expect(bar, "set-up: the app bar grew with the text").toBeGreaterThan(100);
    const top = await header.evaluate((el) => el.getBoundingClientRect().top);
    expect(top, "the header is below the app bar").toBeGreaterThanOrEqual(
      bar - 1,
    );
  }).toPass({ timeout: 5000 });
});

test("Confirm on a phone, an app bar that changes height on an open page takes the column headers with it, and Shift+Tab back to a checkbox stops below both", async ({
  context,
  page,
}) => {
  skipUnlessPhone(page);
  const member = await makeNotified();
  await signIn(context, member.email);
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", {
      configurable: true,
      get: () => "denied",
    });
  });
  await page.goto("/settings/notifications");
  // The last part of the page to arrive, so nothing changes after this.
  await expect(
    page.getByText("This browser blocks notifications from HQ."),
  ).toBeVisible();
  const header = main(page).getByRole("columnheader", {
    name: "Push",
    exact: true,
  });
  await expect(header).toBeVisible();

  // The bar alone, with the text as it was and nothing else on the page new.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("[data-app-bar]")!.style.minHeight =
      "150px";
  });
  const table = main(page).getByRole("table");
  await table.evaluate((el) =>
    window.scrollBy(0, el.getBoundingClientRect().top + 100),
  );
  expect(
    await table.evaluate((el) => el.getBoundingClientRect().top),
    "set-up: the table's top has scrolled under the app bar",
  ).toBeLessThan(100);
  await expect(async () => {
    const bar = await appBarBottom(page);
    expect(bar, "set-up: the app bar is the taller one").toBeGreaterThan(140);
    const top = await header.evaluate((el) => el.getBoundingClientRect().top);
    expect(
      Math.abs(top - bar),
      "the header sits at the app bar's bottom edge",
    ).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5000 });

  await expectShiftTabStopsBelowAppBar(
    main(page)
      .getByRole("checkbox", { name: /, Email$/ })
      .nth(3),
    "the checkbox",
    () => header.evaluate((el) => el.getBoundingClientRect().bottom),
  );
});

test("Confirm on a phone at 200%, the button for a notification that has just arrived is wholly below the app bar", async ({
  page,
}) => {
  skipUnlessPhone(page);
  const member = await makeNotified();
  await noteMany(member, 60);
  const large = await largePhone(member.email);
  try {
    const on = large.page;
    await openNotifications(on);
    await enlarge(on, "browser");
    // Down the list, where a new one waits behind a button.
    await notificationRow(on, "Item 045.").scrollIntoViewIfNeeded();
    await note(member, { text: "Brand new one." });
    await comeBack(on);
    const button = control(on, "1 new notification");
    await expect(button).toBeVisible();
    await expect
      .poll(() => button.evaluate((el) => el.getBoundingClientRect().top), {
        message: "the button is below the app bar",
      })
      .toBeGreaterThanOrEqual((await appBarBottom(on)) - 1);
  } finally {
    await large.close();
  }
});
