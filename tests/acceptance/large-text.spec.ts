import { devices, type Locator, type Page } from "@playwright/test";
import { createStoreItem } from "../../server/actions/store.ts";
import { getDb } from "../../server/db/index.ts";
import { seedGroups } from "../../server/db/seed.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import { bigOf, lineIn, world } from "./family-tree-helpers";
import { grantOnly } from "./invitations-helpers";
import {
  boxOf,
  cutShort,
  enlarge,
  inside,
  largeTextBrowser,
  overlapping,
  overlaps,
  seen,
  type Rect,
} from "./large-text-helpers";
import { lineCount } from "./layout-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import { seedFile } from "./shared-files-helpers";
import { SEEDED, isPhone, needsDatabase, shot } from "./shell-helpers";

// Phone and tablet pages with text at twice its size, and the few places where
// long values need the same room at normal size. The sidebar, the app bar and
// the calendar have their own specs.

needsDatabase();

const PHONE = { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } };
const TABLET = { width: 768, height: 1024 };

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
    expect
      .soft(search.top - button.bottom, `${size}: space under the button`)
      .toBeGreaterThanOrEqual(7);
    expect
      .soft(search.top - button.bottom, `${size}: space under the button`)
      .toBeLessThanOrEqual(17);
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
    const firstLine = await address.evaluate((el) => {
      const line = el.getClientRects()[0]!;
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
