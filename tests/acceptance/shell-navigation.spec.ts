import { randomUUID } from "node:crypto";
import { devices, type Locator, type Page } from "@playwright/test";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { getDb } from "../../server/db/index.ts";
import { eventSignUps } from "../../server/db/schema.ts";
import { FEATURES } from "../../server/features/list.ts";
import type { Feature } from "../../server/features/list.ts";
import { PHONE_STEP } from "../../server/shared-files/address.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { makePublisher, seedPost, titleLink } from "./blog-helpers";
import {
  FAMILIES,
  TREE,
  bigOf,
  card,
  signInAs,
  world,
} from "./family-tree-helpers";
import { reachByKeyboard } from "./focus-ring-helpers";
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
  splitWords,
} from "./large-text-helpers";
import {
  filterButton as bellFilter,
  makeMember as makeBellMember,
  note,
  openFilter as openBellFilter,
  openNotifications,
} from "./notifications-helpers";
import { makeAudienceEvent } from "./events-helpers";
import {
  filterButton as eventsFilter,
  openFilter as openEventsFilter,
} from "./events-calendar-helpers";
import { sidewaysScroll } from "./layout-helpers";
import {
  makeSystemAdmin,
  removeSystemAdminRow,
  signInSystemAdmin,
} from "./system-page-helpers";
import { officerWith } from "./officer-table-helpers";
import { makeAccountType, makeMember, tag } from "./roster-helpers";
import {
  hasFocusWithin,
  previewOf,
  removeDatedAhead,
  seedFile,
  seedMany,
} from "./shared-files-helpers";
import { holdSetupState } from "./setup-checklist-helpers";
import {
  SEEDED,
  click,
  control,
  expectMenuOrder,
  expectNotInMenu,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// The signed-in app shell's navigation: layout on phone and
// desktop, the menu's groups, the tab bar, back links, the account menu, the
// skip link and sign-in redirect. Names: "Requirements" (route /tasks),
// "Manage requirements", "Membership", and no
// More tab on phones (the app bar's "Open menu" opens the drawer instead).
// Pages that don't exist yet (Events, Requirements, ...) are tested only
// through the menu's links and their order.

needsDatabase();

test("Confirm a phone shows an app bar with Open menu, the logo linking home, the bell and the account button", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  const logo = page.getByRole("link", { name: /App, home/ });
  await expect(logo).toBeVisible();
  const logoBox = (await logo.boundingBox())!;
  expect(
    Math.abs(logoBox.x + logoBox.width / 2 - 195),
    "logo centred",
  ).toBeLessThan(12);
  await expect(control(page, /notifications/i).first()).toBeVisible();
  await expect(control(page, /account|Avery/i).first()).toBeVisible();
  await shot(page, testInfo, "phone-app-bar");
});

test("Confirm a desktop has no top bar, a sidebar top row with Search, the bell, Settings and Collapse, and the account button at the sidebar's bottom", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  // No top bar: the page's own header starts at the top of the window.
  const title = page.getByRole("heading", { level: 1 }).first();
  expect((await title.boundingBox())!.y).toBeLessThan(60);
  for (const bar of await page.getByRole("banner").all()) {
    const box = await bar.boundingBox();
    if (box) expect(box.width, "no full-width bar").toBeLessThan(600);
  }
  // The sidebar's top row.
  for (const name of [
    /^Search/,
    /Notifications/,
    /^Settings$/,
    /^Collapse sidebar$/,
  ]) {
    const box = await control(page, name).first().boundingBox();
    expect(box, `${name} is in the sidebar's top row`).not.toBeNull();
    expect(box!.x).toBeLessThan(280);
    expect(box!.y).toBeLessThan(56);
  }
  // The account button, at the sidebar's bottom, opens the menu upward.
  const account = control(page, /Avery/).first();
  const box = (await account.boundingBox())!;
  expect(box.x).toBeLessThan(280);
  expect(box.y).toBeGreaterThan(page.viewportSize()!.height - 140);
  await click(account);
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(box.y + 1);
  await shot(page, testInfo, "desktop-sidebar-account-menu");
});

/** The sidebar's top row is the logo mark alone, linking to `home`. */
async function expectLogoAlone(page: Page, home: string) {
  const name = appName(await getChapterSettings(getDb()));
  const sidebar = page.getByRole("navigation", { name: "Menu" });
  const logo = sidebar.getByRole("link", {
    name: `${name}, home`,
    exact: true,
  });
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("href", home);
  await expect(sidebar.getByRole("link").first()).toHaveAttribute(
    "aria-label",
    `${name}, home`,
  );
  // Only the mark's 32px: nothing is written beside it.
  expect((await logo.boundingBox())!.width).toBe(32);
  await expect(sidebar).not.toContainText(name);
}

test("Confirm a desktop's expanded sidebar shows the logo alone, linking home, without the app name", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await expectLogoAlone(page, "/");
  await shot(page, testInfo, "sidebar-logo-alone");
});

test("Confirm the system admin's expanded sidebar shows the logo alone, linking home, without the app name", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    await page.goto("/system");
    await expectLogoAlone(page, "/system");
    await shot(page, testInfo, "system-admin-sidebar-logo-alone");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

test("Confirm a tablet's app bar keeps the app's name beside the logo", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Opened at tablet width on the desktop project");
  await page.setViewportSize({ width: 820, height: 1180 });
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const name = appName(await getChapterSettings(getDb()));
  const home = page.getByRole("banner").getByRole("link", { name });
  await expect(home).toHaveAttribute("href", "/");
  await expect(home.getByText(name, { exact: true })).toBeVisible();
  await shot(page, testInfo, "tablet-app-bar-name");
});

test("Confirm every page starts at the same left edge, 16px right of the sidebar on a desktop", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const title = page.getByRole("heading", { level: 1 }).first();
  const x = (await title.boundingBox())!.x;
  expect(x).toBeGreaterThanOrEqual(288);
  expect(x).toBeLessThanOrEqual(304);
});

test("Confirm the menu's top group and Chapter group list their pages in order", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    link("Home"),
    link("Events"),
    link("Requirements"),
    link("What I owe"),
    ...(switchOn("messages") ? [link("Messages")] : []),
    heading("Chapter"),
    link("Members"),
    link("Leaderboards"),
    link("Shared files"),
    link("Announcements"),
    link("Store"),
  ]);
  await shot(page, testInfo, "menu-groups");
});

test("Confirm an administrator's menu lists every Officer page, then the Admin pages, in order", async ({
  context,
  page,
}, testInfo) => {
  // Setup is finished and no one else's finishing is under way.
  const release = await holdSetupState(testInfo);
  try {
    await signIn(context, SEEDED.admin);
    await page.goto("/");
    const menu = await openMenu(page);
    await expectMenuOrder(page, menu, [
      link("Home"),
      heading("Chapter"),
      link("Store"),
      heading("Officer"),
      link("Closing queue"),
      ...(switchOn("calendar-reading") ? [link("Free time")] : []),
      link("Manage requirements"),
      link("Money"),
      link("Reports"),
      link("Group email"),
      link("Manage announcements"),
      link("Manage shared files"),
      link("Membership"),
      link("Groups and positions"),
      heading("Admin"),
      link("Permissions"),
      link("Audit log"),
      link("Setup checklist"),
    ]);
    // Chapter settings live in Settings, not in the Admin group.
    await expectNotInMenu(page, menu, [link("Chapter settings")]);
  } finally {
    await release();
  }
});

test("Confirm the menu shows an Officer page only to a member with its permission", async ({
  context,
  page,
}, testInfo) => {
  // Setup is finished and no one else's finishing is under way.
  const release = await holdSetupState(testInfo);
  try {
    await signIn(context, SEEDED.treasurer);
    await page.goto("/");
    const menu = await openMenu(page);
    await expectMenuOrder(page, menu, [heading("Officer"), link("Money")]);
    // Jordan's Treasurer position is in the Executive Board group, so the
    // executive board's permissions come too (Reports, Closing queue, ...).
    await expectMenuOrder(page, menu, [link("Closing queue"), link("Reports")]);
    await expectNotInMenu(page, menu, [
      heading("Admin"),
      link("Permissions"),
      link("Audit log"),
      link("Setup checklist"),
      link("Group email"),
      link("Groups and positions"),
    ]);
  } finally {
    await release();
  }
});

test("Confirm a member with no permissions sees no Officer or Admin group", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [link("Home")]);
  await expectNotInMenu(page, menu, [
    heading("Officer"),
    heading("Admin"),
    link("Money"),
    link("Reports"),
    link("Membership"),
    link("Permissions"),
    link("Audit log"),
  ]);
});

// The names a feature that waits for a switch would put on these screens, on a
// link, button, heading or choice. Matched whole, since other tests' events and
// calendars are listed here too.
const NAMES: Partial<Record<Feature, string[]>> = {
  messages: ["Messages", "Message"],
  blog: ["Blog"],
  "calendar-reading": [
    "Free time",
    "Connect Google Calendar",
    "Your Google calendars",
  ],
  "google-sign-in": ["Google sign-in", "Sign in with Google"],
  "calendar-sharing": ["Share", "Subscribe"],
  "subscribed-calendars": ["Subscribed calendars", "Add subscribed calendar"],
  guests: ["Guests", "Add guests"],
  "apoonline-import": ["Import from APOonline"],
  "start-a-term": ["Start a new term"],
};

/** Fails for a name of a switched-off feature, and returns where the links lead. */
async function namesNothingOff(page: Page, screen: string): Promise<string[]> {
  const off = FEATURES.filter((f) => !switchOn(f.name));
  for (const { name: feature } of off) {
    for (const name of NAMES[feature] ?? []) {
      const shown = page
        .getByText(name, { exact: true })
        .or(page.getByRole("button", { name, exact: true }))
        .or(page.getByRole("link", { name, exact: true }))
        .or(page.getByRole("checkbox", { name, exact: true }));
      await expect
        .soft(shown.filter({ visible: true }), `${screen}: ${name}`)
        .toHaveCount(0);
    }
  }
  const links = await page
    .locator('a[href^="/"]')
    .evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
  for (const { paths } of off) {
    for (const path of paths) {
      const under = new RegExp(`^${path.replaceAll("*", "[^/?]+")}([/?#]|$)`);
      expect
        .soft(
          links.filter((href) => under.test(href)),
          `${screen}: links to ${path}`,
        )
        .toEqual([]);
    }
  }
  return links;
}

test("Confirm with features switched off a member's Home, menu, Events and its Filter, event page and notifications name none of them and have no dead link", async ({
  context,
  page,
}) => {
  test.skip(
    FEATURES.every((f) => switchOn(f.name)),
    "Only for a run that leaves a switch off.",
  );
  test.slow();
  const member = await makeBellMember();
  const title = `First screens ${tag()}`;
  const eventId = await makeAudienceEvent({ title });
  await getDb()
    .insert(eventSignUps)
    .values({ eventId, memberId: member.memberId });
  // With no notifications at all the page has no Filter to check. This one is
  // about events, which no switch turns off.
  await note(member, {
    text: `A spot opened for ${title}.`,
    href: `/events/${eventId}`,
  });
  await signIn(context, member.email);
  const links: string[] = [];
  const check = async (screen: string) =>
    links.push(...(await namesNothingOff(page, screen)));

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await check("Home");
  await openMenu(page);
  await check("the menu");

  await page.goto("/events");
  await expect(eventsFilter(page)).toBeVisible();
  await check("Events");
  await openEventsFilter(page);
  await check("Events' Filter");

  await page.goto(`/events/${eventId}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await check("the event");

  await openNotifications(page);
  await expect(bellFilter(page)).toBeVisible();
  await check("notifications");
  await openBellFilter(page);
  await check("the notifications' Filter");

  // One of each kind of page: records of a kind differ only by their id.
  const pages = new Map(
    links
      .filter((href) => !/^\/api\/|\.(ics|csv)($|\?)/.test(href))
      .map((href) => [href.replace(/[0-9a-f-]{36}/g, ":id"), href]),
  );
  for (const href of pages.values()) {
    const response = await page.goto(href);
    expect.soft(response?.status() ?? 200, href).toBeLessThan(400);
    // A link to one file opens its preview over the list, which hides the
    // page's own heading from the accessibility tree while it's open.
    const { pathname, searchParams } = new URL(href, page.url());
    const heading =
      pathname.startsWith("/files") && searchParams.has("file")
        ? page.getByRole("dialog").getByRole("heading", { level: 2 })
        : page.getByRole("heading", { level: 1 });
    await expect.soft(heading.first(), href).toBeVisible();
    await expect
      .soft(
        page.getByRole("heading", { name: "This is no longer available" }),
        href,
      )
      .toHaveCount(0);
  }
});

test("Confirm the phone's tab bar holds the top group in order, as equal tabs, with no Chapter page and no More tab", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const tabs: { name: string; width: number }[] = [];
  // Only the tab bar's own links count, so what Home lists above it cannot
  // change the result. The side rail shares the label but is hidden on a phone.
  const tabBar = page.getByRole("navigation", { name: "Main pages" });
  await expect(tabBar).toHaveCount(1);
  for (const item of await tabBar.getByRole("link").all()) {
    const box = await item.boundingBox();
    if (!box) continue;
    const name =
      (await item.getAttribute("aria-label")) ??
      ((await item.innerText()) || "");
    tabs.push({ name: name.trim(), width: box.width });
  }
  expect(tabs.map((t) => t.name)).toEqual([
    "Home",
    "Events",
    "Requirements",
    "What I owe",
    ...(switchOn("messages") ? ["Messages"] : []),
  ]);
  for (const t of tabs)
    expect(Math.abs(t.width - tabs[0].width)).toBeLessThan(1.5);
  await shot(page, testInfo, "tab-bar");
});

test("Confirm the home page, a top-level page, has no back button and no way-back link", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  if (isPhone(page)) {
    // A top-level page keeps the menu button where a detail page has a back button.
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  }
  await expect(page.getByText("‹")).toHaveCount(0);
  // The shell puts the way back in the app bar. Home's own rows are named by
  // their titles, so a title that starts with "Back" is not a back button.
  await expect(control(page.getByRole("banner"), /^Back/)).toHaveCount(0);
});

test("Confirm the account menu holds Your profile, Settings and Sign out", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await click(
    control(page, isPhone(page) ? /account|Avery/i : /Avery/).first(),
  );
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  for (const name of ["Your profile", "Settings", "Sign out"]) {
    await expect(menu.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  await expect(menu.getByText("Chapter settings")).toHaveCount(0);
  await shot(page, testInfo, "account-menu");
});

test("Confirm a keyboard user reaches a Skip to content link first, every top-group link, with focus always visible", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        name: (el.getAttribute("aria-label") || el.innerText || "").trim(),
        visible:
          (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) ||
          s.boxShadow !== "none",
      };
    });
    if (!info) continue;
    if (i === 0) expect(info.name).toBe("Skip to content");
    expect(info.visible, `focus is visible on "${info.name}"`).toBe(true);
    seen.add(info.name);
  }
  for (const name of [
    "Home",
    "Events",
    "Requirements",
    "What I owe",
    ...(switchOn("messages") ? ["Messages"] : []),
  ]) {
    expect(
      [...seen].some((n) => n === name),
      `Tab reaches "${name}"`,
    ).toBe(true);
  }
  // Using the skip link moves focus to the page's title.
  await page.reload();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeFocused();
  await shot(page, testInfo, "skip-link");
});

test("Confirm a page behind sign-in sends a signed-out visitor to the sign-in address, remembering the page", async ({
  page,
}) => {
  await page.goto("/tasks");
  // Sign-in is the home address while signed out (app/(app)/layout.tsx).
  expect(new URL(page.url()).pathname).toBe("/");
  expect(decodeURIComponent(new URL(page.url()).search)).toContain("/tasks");
});

test("Confirm a collapsed sidebar's first button is Expand sidebar, and choosing it puts the full sidebar back", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  const strip = page.getByRole("navigation", { name: "Menu" });
  const first = strip.getByRole("button").first();
  await expect(first).toHaveAccessibleName("Expand sidebar");
  await first.hover();
  await expect(
    page.getByRole("tooltip", { name: "Expand sidebar" }),
  ).toBeVisible();
  await shot(page, testInfo, "collapsed-expand-sidebar");
  await click(first);
  await expect(
    page.getByRole("button", { name: "Collapse sidebar" }),
  ).toBeVisible();
  expect((await strip.boundingBox())!.width).toBeGreaterThan(200);
});

/** The window's width without any scrollbar. */
const clientWidth = (page: Page) =>
  page.evaluate(() => document.documentElement.clientWidth);

/**
 * Where the header of a page starts, and how far it ends from the window's
 * right edge. On a page that uses the full width, the header spans it.
 * Without JavaScript the content that streams in is not inside `main`, so
 * then it is looked for in the whole page.
 */
async function pageEdges(
  page: Page,
  scope: Page | Locator = page.getByRole("main"),
) {
  // A loading screen shows the page's title too, and is swapped for the page
  // after it has loaded, so measuring waits until it has gone.
  await expect(
    page.locator('[aria-busy="true"]').filter({ visible: true }),
  ).toHaveCount(0);
  const title = scope.getByRole("heading", { level: 1 });
  await expect(title).toBeVisible();
  const header = title.locator("xpath=ancestor::header[1]");
  const box = (await header.boundingBox())!;
  return {
    left: box.x,
    right: (await clientWidth(page)) - (box.x + box.width),
  };
}

/** A page that uses the full width. */
const FULL_WIDTH = "/admin/audit";

test("Confirm a tablet page has 24px between it and the rail, and 24px on its right", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  await signIn(context, SEEDED.admin);
  for (const width of [768, 1023]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(FULL_WIDTH);
    const rail = page.getByRole("navigation", { name: "Main pages" });
    const { left, right } = await pageEdges(page);
    const railBox = (await rail.boundingBox())!;
    expect
      .soft(
        { left: left - (railBox.x + railBox.width), right },
        `padding at ${width}px`,
      )
      .toEqual({ left: 24, right: 24 });
    await shot(page, testInfo, `tablet-page-padding-${width}`);
  }
});

test("Confirm a phone page has 16px on each side, and a desktop page 16px on its right", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  await signIn(context, SEEDED.admin);

  await page.setViewportSize({ width: 767, height: 900 });
  await page.goto(FULL_WIDTH);
  expect(await pageEdges(page)).toEqual({ left: 16, right: 16 });
  await shot(page, testInfo, "phone-page-padding");

  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(FULL_WIDTH);
  expect((await pageEdges(page)).right).toBe(16);
  await shot(page, testInfo, "desktop-page-padding");
});

test("Confirm a tablet's family tree runs from the rail to the window's right edge, with no sideways scrolling", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  const w = await world();
  const big = await w.person("Big");
  const little = await w.person("Lil");
  await bigOf(big, little);
  await signInAs(page, w);
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(`${TREE}?member=${little.id}`);
  await expect(card(page, little)).toBeVisible();

  const rail = page.getByRole("navigation", { name: "Main pages" });
  const railBox = (await rail.boundingBox())!;
  const tree = page.getByRole("group", { name: "Family tree diagram" });
  const box = (await tree.boundingBox())!;
  const width = await clientWidth(page);
  expect
    .soft(
      { left: box.x, right: box.x + box.width },
      "the tree's left and right edges",
    )
    .toEqual({ left: railBox.x + railBox.width, right: width });
  expect
    .soft(
      await page.evaluate(() => document.documentElement.scrollWidth),
      "the page's scroll width",
    )
    .toBeLessThanOrEqual(width);
  await shot(page, testInfo, "tablet-family-tree-edges");
});

test("Confirm a page ends 16px from the window's right edge on a phone and a desktop, and 24px on a tablet, with and without JavaScript", async ({
  browser,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  // Without JavaScript first, since that is what differs. Their own contexts:
  // the shared page is checked with axe, which can't run where scripts are off.
  for (const javaScriptEnabled of [false, true]) {
    const context = await browser.newContext({ javaScriptEnabled });
    try {
      await signIn(context, SEEDED.admin);
      const own = await context.newPage();
      const how = javaScriptEnabled ? "with JavaScript" : "without JavaScript";
      for (const [width, padding] of [
        [390, 16],
        [768, 24],
        [1024, 16],
      ] as const) {
        await own.setViewportSize({ width, height: 900 });
        for (const path of [FULL_WIDTH, "/groups"]) {
          const at = `on ${path} at ${width}px ${how}`;
          await own.goto(path);
          expect
            .soft((await pageEdges(own, own)).right, `space on the right ${at}`)
            .toBe(padding);
          expect
            .soft(await sidewaysScroll(own), `sideways scroll ${at}`)
            .toBeLessThanOrEqual(0);
          await shot(
            own,
            testInfo,
            `page-end ${path.slice(1).replace("/", " ")} ${width} ${how}`,
          );
        }
      }
    } finally {
      await context.close();
    }
  }
});

test("Confirm going Back closes the phone's menu drawer and the tablet's More", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Sets its own phone and tablet widths");
  await signIn(context, SEEDED.exec);
  for (const [opener, width, height] of [
    ["Open menu", 390, 844],
    ["More", 834, 1100],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const open = page.getByRole("button", { name: opener, exact: true });
    const sheet = page.getByRole("dialog");
    // Move to another page inside the app, so Back doesn't reload.
    await click(open);
    await click(sheet.getByRole("link", { name: "Members", exact: true }));
    await expect(page).toHaveURL(/\/members$/);
    await expect(sheet).toHaveCount(0);

    await click(open);
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(sheet, `${opener}'s list closes on Back`).toHaveCount(0);
    await shot(page, testInfo, `back-closes-${width}`);
  }
});

/**
 * Whether a horizontal line in the muted border color is drawn just above the
 * sidebar's Help link. Read from the pixels, so any way of drawing it counts.
 */
async function lineAboveHelp(page: Page): Promise<boolean> {
  const help = page.getByRole("link", { name: "Help", exact: true });
  const top = Math.round((await help.boundingBox())!.y);
  const png = await page.screenshot({
    clip: { x: 20, y: top - 16, width: 240, height: 16 },
  });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    const canvas = new OffscreenCanvas(image.width, image.height);
    const draw = canvas.getContext("2d")!;
    draw.drawImage(image, 0, 0);
    for (let y = 0; y < image.height; y++) {
      const row = draw.getImageData(0, y, image.width, 1).data;
      let muted = 0;
      for (let i = 0; i < row.length; i += 4) {
        // #DEE3E8, give or take rounding.
        if (
          Math.abs(row[i]! - 0xde) <= 2 &&
          Math.abs(row[i + 1]! - 0xe3) <= 2 &&
          Math.abs(row[i + 2]! - 0xe8) <= 2
        )
          muted++;
      }
      if (muted > image.width * 0.95) return true;
    }
    return false;
  }, png.toString("base64"));
}

test("Confirm a line sits on top of Help while the sidebar's list has more below, and goes at the list's end", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  // Every Officer and Admin page, the setup checklist among them.
  const release = await holdSetupState(testInfo);
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(context, SEEDED.admin);
    await page.goto("/");
    const sidebar = page.getByRole("navigation", { name: "Menu" });
    const last = sidebar
      .getByRole("link", { name: "Setup checklist" })
      .or(sidebar.getByRole("link", { name: "Help", exact: true }))
      .first();
    await expect(last).toBeVisible();
    await expect
      .poll(() => lineAboveHelp(page), { message: "a line above Help" })
      .toBe(true);
    await shot(page, testInfo, "sidebar-more-below");

    // Scroll the list to its end, the way a mouse wheel would.
    await sidebar.getByRole("link", { name: "Members", exact: true }).hover();
    await page.mouse.wheel(0, 5000);
    await expect
      .poll(() => lineAboveHelp(page), { message: "no line at the end" })
      .toBe(false);
    // The last item in the scrolling list is clear of the bottom part.
    const lastBottom = await sidebar.evaluate((nav) => {
      const list = [...nav.querySelectorAll("*")].find(
        (el) =>
          el.scrollHeight > el.clientHeight &&
          getComputedStyle(el).overflowY === "auto",
      )!;
      const links = list.querySelectorAll("a");
      return links[links.length - 1]!.getBoundingClientRect().bottom;
    });
    const helpTop = (await sidebar
      .getByRole("link", { name: "Help", exact: true })
      .boundingBox())!.y;
    expect(helpTop - lastBottom).toBeGreaterThanOrEqual(8);
    await shot(page, testInfo, "sidebar-scrolled-to-end");
  } finally {
    await release();
  }
});

test("Confirm the menu drawer's button, the menu page's link and the phone's search field read Search", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await click(page.getByRole("button", { name: "Open menu" }));
  const button = control(page.getByRole("dialog"), /^Search/);
  await expect(button).toHaveText("Search");
  await shot(page, testInfo, "drawer-search");
  await click(button);
  await expect(page.getByRole("combobox")).toHaveAttribute(
    "placeholder",
    "Search",
  );
  await shot(page, testInfo, "phone-search-placeholder");

  await page.goto("/menu");
  await expect(
    page.getByRole("main").getByRole("link", { name: /^Search/ }),
  ).toHaveText("Search");
});

test("Confirm a failed sign-out shows an error toast that stays until dismissed, with no browser alert", async ({
  context,
  page,
}, testInfo) => {
  const alerts: string[] = [];
  page.on("dialog", (dialog) => {
    alerts.push(dialog.message());
    void dialog.dismiss();
  });
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await page.route("**/api/auth/sign-out", (route) => route.abort());
  const account = control(page, isPhone(page) ? /account|Avery/i : /Avery/);
  await click(account.first());
  await click(page.getByRole("menuitem", { name: "Sign out" }));

  const message = page.getByText(
    "Couldn't sign out. Check your connection and try again.",
  );
  await expect(message).toBeVisible();
  expect(alerts, "no browser alert").toEqual([]);
  await shot(page, testInfo, "sign-out-failed");
  // Ordinary toasts leave after 4 seconds; an error stays.
  await page.waitForTimeout(5_000);
  await expect(message).toBeVisible();
  await click(page.getByRole("button", { name: "Dismiss" }));
  await expect(message).toBeHidden();

  // Still signed in.
  await page.reload();
  await expect(account.first()).toBeVisible();
});

// Text at twice its size: by the browser's own setting, which moves the
// breakpoints (a sidebar from 2048px), or on the page alone, which keeps them
// and so leaves a small desktop the least room.
for (const { how, width, height } of [
  { how: "browser", width: 2100, height: 1200 },
  { how: "page", width: 1024, height: 800 },
  { how: "page", width: 1280, height: 800 },
] as const) {
  const by = how === "browser" ? "the browser's text size" : "the page's text";

  test(`Confirm with ${by} at 200% on a ${width}px screen the sidebar's top row overlaps nothing and the menu's names are whole`, async ({}, testInfo) => {
    test.skip(
      testInfo.project.name.startsWith("phone"),
      "Sets its own screen size, so it runs once",
    );
    test.setTimeout(120_000);
    const { context, close } = await largeTextBrowser(how, {
      viewport: { width, height },
    });
    try {
      await signIn(context, SEEDED.exec);
      const page = await context.newPage();
      await page.goto("/");
      await expect(
        page.getByRole("button", { name: "Collapse sidebar" }),
      ).toBeVisible();
      const sidebar = page.getByRole("navigation", { name: "Menu" });
      if (how === "page") {
        // At normal size an item is one row, its name beside its icon.
        const item = sidebar.getByRole("link", { name: /^Requirements/ });
        const at = await boxOf(item);
        const words = (await seen(item, "text"))!;
        expect(
          at.bottom - at.top,
          "Requirements is one row",
        ).toBeLessThanOrEqual(33);
        // The item's padding, the 16px icon and the gap after it.
        expect(
          words.left - at.left,
          "Requirements leaves its icon room beside it",
        ).toBeGreaterThanOrEqual(31);
      }
      await enlarge(page, how);
      // The logo is the sidebar's first link.
      await expect(sidebar.getByRole("link").first()).toHaveAttribute(
        "href",
        "/",
      );
      const title = page.getByRole("heading", { level: 1 }).first();
      await shot(page, testInfo, `large-text-sidebar-${how}-${width}`);

      const controls: [string, Rect][] = [];
      for (const [name, at] of [
        ["the logo", sidebar.getByRole("link").first()],
        ["Search", control(sidebar, /^Search/)],
        ["the bell", control(sidebar, /Notifications/)],
        ["Settings", control(sidebar, /^Settings$/).first()],
        ["Collapse", control(sidebar, /^Collapse sidebar$/)],
      ] as const) {
        await expect.soft(at, `${name} shows`).toBeVisible();
        const rect = await seen(at);
        expect(rect, `${name} can be seen`).not.toBeNull();
        controls.push([name, rect!]);
      }
      expect.soft(overlapping(controls), "controls that overlap").toEqual([]);
      const edges = await boxOf(sidebar);
      const titleRect = (await seen(title, "text"))!;
      for (const [name, rect] of controls) {
        expect
          .soft(inside(rect, edges), `${name} is inside the sidebar`)
          .toBe(true);
        expect
          .soft(overlaps(rect, titleRect), `${name} overlaps the page title`)
          .toBe(false);
      }

      for (const name of ["Requirements", "What I owe", "Leaderboards"]) {
        const item = sidebar.getByRole("link", {
          name: new RegExp(`^${name}`),
        });
        await item.scrollIntoViewIfNeeded();
        await expect.soft(item).toContainText(name);
        expect.soft(await cutShort(item), `${name} is cut short`).toEqual([]);
        const words = (await seen(item, "text"))!;
        expect
          .soft(
            inside(words, await boxOf(item)),
            `${name} stays in its own menu item`,
          )
          .toBe(true);
      }
      const split: string[] = [];
      for (const item of await sidebar.getByRole("link").all()) {
        split.push(...(await splitWords(item)));
      }
      expect.soft(split, "menu words split between lines").toEqual([]);
      if (how === "page" && width === 1024) {
        const item = sidebar.getByRole("link", { name: /^Requirements/ });
        await item.scrollIntoViewIfNeeded();
        const icon = await boxOf(item.locator("svg").first());
        const line = await item.evaluate((el) => {
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let node = walk.nextNode()!;
          while (!node.textContent!.includes("Requirements")) {
            node = walk.nextNode()!;
          }
          const range = document.createRange();
          range.selectNodeContents(node);
          const { left, top, bottom } = range.getClientRects()[0]!;
          return { left, top, bottom };
        });
        const middle = (icon.top + icon.bottom) / 2;
        expect
          .soft(
            middle > line.top && middle < line.bottom,
            "Requirements' icon is on the word's first line",
          )
          .toBe(true);
        expect
          .soft(icon.right, "Requirements' icon is before the word")
          .toBeLessThanOrEqual(line.left);
      }
    } finally {
      await close();
    }
  });
}

test("Confirm with the browser's text size at 200% a phone's app bar keeps Open menu, the logo, the bell and the account button apart and on screen", async ({}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("phone"), "Phone rules");
  test.setTimeout(120_000);
  const { context, close } = await largeTextBrowser("browser", {
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await page.goto("/");
    await enlarge(page, "browser");
    const bar = page.getByRole("banner").filter({
      has: page.getByRole("link", { name: /App, home/ }),
    });
    await shot(page, testInfo, "large-text-phone-app-bar");
    const window = { left: 0, top: 0, right: 390, bottom: 844 };
    const items: [string, Rect][] = [];
    for (const [name, at] of [
      ["Open menu", control(bar, "Open menu")],
      ["the logo", bar.getByRole("link", { name: /App, home/ })],
      ["the bell", control(bar, /notifications/i).first()],
      ["the account button", control(bar, /account|Avery/i).first()],
    ] as const) {
      await expect.soft(at, `${name} shows`).toBeVisible();
      const rect = await seen(at);
      expect(rect, `${name} can be seen`).not.toBeNull();
      expect
        .soft(inside(rect!, window), `${name} is inside the window`)
        .toBe(true);
      items.push([name, rect!]);
    }
    expect.soft(overlapping(items), "controls that overlap").toEqual([]);
  } finally {
    await close();
  }
});

test("Confirm at normal text size a desktop's sidebar is 280px wide with a 56px top row", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const sidebar = page.getByRole("navigation", { name: "Menu" });
  await expect(sidebar).toBeVisible();
  expect((await sidebar.boundingBox())!.width).toBe(280);
  const logo = sidebar.getByRole("link").first();
  await expect(logo).toHaveAttribute("href", "/");
  const topRow = logo.locator("..");
  expect((await topRow.boundingBox())!.height).toBe(56);
});

test("Confirm with the page's text at 200% in a short window the sidebar's last menu item and account button can be scrolled to and seen", async ({}, testInfo) => {
  test.skip(
    testInfo.project.name.startsWith("phone"),
    "Sets its own screen size, so it runs once",
  );
  test.setTimeout(120_000);
  const { context, close } = await largeTextBrowser("page", {
    viewport: { width: 1024, height: 400 },
  });
  try {
    await signIn(context, SEEDED.exec);
    const page = await context.newPage();
    await page.goto("/");
    const sidebar = page.getByRole("navigation", { name: "Menu" });
    await expect(sidebar).toBeVisible();
    await enlarge(page, "page");
    // The menu's last item is the link just before Help.
    const links = sidebar.getByRole("link");
    const names = await links.allInnerTexts();
    const help = names.findIndex((name) => name.trim() === "Help");
    expect(help, "Help follows the menu").toBeGreaterThan(1);
    // Wholly inside the window, with nothing on top of it.
    const shown = (at: Locator) =>
      at.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return (
          box.top >= -1 &&
          box.bottom <= window.innerHeight + 1 &&
          el.contains(top)
        );
      });
    // Scrolled with the wheel, as a person would, which moves only what
    // really scrolls.
    await page.mouse.move(100, 200);
    for (const [what, at] of [
      ["the last menu item", links.nth(help - 1)],
      ["the account button", control(sidebar, /Avery/).first()],
    ] as const) {
      await expect
        .poll(
          async () => {
            if (await shown(at)) return true;
            await page.mouse.wheel(0, 60);
            return false;
          },
          { message: `${what} can be scrolled to`, intervals: [100] },
        )
        .toBe(true);
      await shot(page, testInfo, `short-window-${what.replaceAll(" ", "-")}`);
    }
  } finally {
    await close();
  }
});

test("Confirm on a tablet a profile's left column and main column stay apart with the page's text at 200%, with no sideways scrolling", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const type = await makeAccountType(`Profile type ${t}`);
  const member = await makeMember({
    firstName: "Rowan",
    lastName: `Columns${t}`,
    // Their own profile then shows the full first name, so it has an About
    // box for the main column.
    preferredFirstName: "Ro",
    typeId: type.id,
    pronouns: "they/them",
    phone: "619-555-0142",
    birthday: [3, 14],
    signIn: true,
  });
  await signIn(context, member.email!);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(`/members/${member.id}`);
  // The left column: picture and name, Edit profile, contact.
  const header = page.getByRole("heading", { level: 1 }).locator("..");
  const left = [
    ["picture and name", header],
    ["Edit profile", page.getByRole("link", { name: "Edit profile" })],
    ["contact", page.getByRole("region", { name: "Contact" })],
  ] as const;
  const about = page.getByRole("region", { name: "About" });
  for (const [, at] of left) await expect(at).toBeVisible();
  await expect(about).toBeVisible();

  const normal = await boxOf(header);
  expect(normal.right - normal.left, "left column's width").toBe(256);
  expect((await boxOf(about)).left - normal.right, "the space between").toBe(
    24,
  );

  await enlarge(page, "page");
  await shot(page, testInfo, "tablet-profile-large-text");
  const main = (await seen(about))!;
  for (const [name, at] of left) {
    expect
      .soft(
        overlaps((await seen(at))!, main),
        `${name} overlaps the main column`,
      )
      .toBe(false);
  }
  expect
    .soft(await sidewaysScroll(page), "sideways scroll")
    .toBeLessThanOrEqual(0);
});

// --- Focus on a page's heading after moving to it ------------------------------

type Move = {
  /** What was done, for the test's name. */
  by: string;
  /** Signs in, opens the page to leave and returns where the move goes. */
  start: (page: Page) => Promise<{
    path: string;
    /** Words in the page's own data that its loading screen doesn't have. */
    data: string;
    go: () => Promise<unknown>;
    /** Something only the loaded page has. */
    arrived: Locator;
  }>;
  /** The loading screen draws no heading, because the page's own is in its content. */
  noHeadingYet?: boolean;
  /** Sets its own size, below a desktop's, so it runs once, in the phone's project. */
  ownSize?: boolean;
  /** The switch the page is behind, for one that can be left off. */
  feature?: "blog";
};

const visibleLink = (page: Page, name: string | RegExp) =>
  page
    .getByRole("link", { name, exact: true })
    .filter({ visible: true })
    .first();

const groupsLink = (menu: Locator) =>
  menu
    .getByRole("link", { name: "Groups and positions", exact: true })
    .filter({ visible: true })
    .first();

/**
 * Opens Home, then two more pages without a reload. The app keeps pages just
 * left in the document, hidden, so their headings are there to be mistaken for
 * the next page's.
 */
async function visitOthers(page: Page) {
  await page.goto("/");
  const pages = page.getByRole("navigation", { name: /^(Main pages|Menu)$/ });
  for (const name of ["Events", "Requirements"]) {
    await click(pages.getByRole("link", { name, exact: true }));
    await expect(
      page.getByRole("heading", { level: 1, name, exact: true }),
    ).toBeVisible();
    await expect(loadingScreen(page)).toHaveCount(0);
  }
  await expect
    .poll(() => page.locator("h1").filter({ visible: false }).count(), {
      message: "a page visited earlier is still there, hidden",
    })
    .toBeGreaterThan(0);
}

/** Groups and positions, from the list of pages that `opener` opens. */
const fromSheet = (
  by: string,
  opener: string,
  size: { width: number; height: number },
): Move => ({
  by,
  ownSize: true,
  start: async (page) => {
    await page.setViewportSize(size);
    const officer = await officerWith("manage-groups-and-positions");
    await signIn(page.context(), officer.email);
    await visitOthers(page);
    await click(page.getByRole("button", { name: opener, exact: true }));
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    return {
      path: "/groups",
      data: "Executive Board",
      go: () => click(groupsLink(sheet)),
      arrived: page
        .getByRole("main")
        .getByRole("button", { name: /^Executive Board/ }),
    };
  },
});

const MENU_LINK: Move = {
  by: "a menu link",
  start: async (page) => {
    // Only someone with this permission has the link.
    const officer = await officerWith("manage-groups-and-positions");
    await signIn(page.context(), officer.email);
    await page.goto("/");
    const menu = await openMenu(page);
    return {
      path: "/groups",
      data: "Executive Board",
      go: () => click(groupsLink(menu)),
      arrived: page
        .getByRole("main")
        .getByRole("button", { name: /^Executive Board/ }),
    };
  },
};

const accountButton = (page: Page) =>
  control(page, isPhone(page) ? /account|Avery/i : /Avery/).first();

const PROFILE: Move = {
  // The menu gives focus back to its button as it closes, which isn't the
  // member moving it.
  by: "Your profile in the account menu, after visiting other pages,",
  start: async (page) => {
    await signIn(page.context(), SEEDED.exec);
    await visitOthers(page);
    await click(accountButton(page));
    const item = page.getByRole("menuitem", { name: "Your profile" });
    await expect(item).toBeVisible();
    return {
      path: "/profile",
      data: "Avery",
      go: () => click(item),
      arrived: page.getByRole("heading", { level: 1, name: /^Avery/ }),
    };
  },
  noHeadingYet: true,
};

const MOVES: Move[] = [
  {
    by: "saving a new family",
    start: async (page) => {
      const family = `Focus ${randomUUID().slice(0, 8)}`;
      await signIn(page.context(), SEEDED.admin);
      await page.goto(`${FAMILIES}/new`);
      await page
        .getByRole("textbox", { name: "Name", exact: true })
        .fill(family);
      return {
        path: FAMILIES,
        data: family,
        go: () => click(page.getByRole("button", { name: "Save" })),
        arrived: page
          .getByRole("main")
          .getByRole("link", { name: new RegExp(family) }),
      };
    },
  },
  MENU_LINK,
  {
    by: "a row in the list of families",
    start: async (page) => {
      const family = await (await world()).family("Focus");
      await signIn(page.context(), SEEDED.admin);
      await page.goto(FAMILIES);
      const row = visibleLink(page, new RegExp(family.name));
      await row.scrollIntoViewIfNeeded();
      return {
        path: `${FAMILIES}/${family.id}`,
        data: family.name,
        go: () => click(row),
        arrived: page.getByRole("heading", { level: 1, name: family.title }),
      };
    },
  },
  {
    by: "a post in the blog's feed",
    feature: "blog",
    start: async (page) => {
      const publisher = await makePublisher();
      const title = `Focus ${randomUUID().slice(0, 8)}`;
      const id = await seedPost(publisher, title, "published");
      await signIn(page.context(), publisher.email);
      await page.goto("/blog");
      return {
        path: `/blog/${id}`,
        data: title,
        go: () => click(titleLink(page, title)),
        arrived: page.getByRole("heading", { level: 1, name: title }),
      };
    },
    noHeadingYet: true,
  },
  {
    by: "a group in Settings, which keeps one frame around its pages",
    start: async (page) => {
      await signIn(page.context(), SEEDED.exec);
      await page.goto("/settings");
      return {
        path: "/settings/privacy",
        data: '"records":',
        go: () => click(visibleLink(page, /^Privacy/)),
        arrived: page.getByRole("switch", { name: "Record my visits" }),
      };
    },
  },
  PROFILE,
  fromSheet(
    "a link in the phone's drawer, after visiting other pages,",
    "Open menu",
    { width: 390, height: 844 },
  ),
  fromSheet(
    "a link in the tablet's More, after visiting other pages,",
    "More",
    { width: 834, height: 1100 },
  ),
];

const title = (page: Page) =>
  page.getByRole("heading", { level: 1 }).filter({ visible: true });
// "true" only: a list that has loaded can say aria-busy="false".
const loadingScreen = (page: Page) =>
  page
    .getByRole("main")
    .locator('[aria-busy="true"]')
    .filter({ visible: true });

/** Lets the page draw, and anything that moves focus then do so. */
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let frames = 5;
        const next = () =>
          frames-- > 0 ? requestAnimationFrame(next) : done();
        next();
      }),
  );

/**
 * Holds back the rest of a page's answer from the first line with `data` in it
 * until `release`. The server sends the loading screen first and the page's own
 * content as it's ready, so what comes before is what a slow page shows. Split
 * by line, because a quick page can send both in one piece.
 */
async function holdContent(page: Page, path: string, data: string) {
  type Held = { times: number; release: () => void };
  await page.evaluate(
    ({ path, data }) => {
      const held: Held = { times: 0, release: () => {} };
      const released = new Promise<void>((done) => (held.release = done));
      Object.assign(window, { held });

      const holdBack = (body: ReadableStream<Uint8Array>) =>
        new ReadableStream<Uint8Array>({
          async start(controller) {
            const reader = body.getReader();
            const pass = async (line: Uint8Array) => {
              if (new TextDecoder().decode(line).includes(data)) {
                held.times++;
                await released;
              }
              controller.enqueue(line);
            };
            try {
              let rest = new Uint8Array();
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                const bytes = new Uint8Array(rest.length + value.length);
                bytes.set(rest);
                bytes.set(value, rest.length);
                let from = 0;
                for (
                  let end = bytes.indexOf(10);
                  end !== -1;
                  end = bytes.indexOf(10, from)
                ) {
                  await pass(bytes.slice(from, end + 1));
                  from = end + 1;
                }
                rest = bytes.slice(from);
              }
              if (rest.length) await pass(rest);
              controller.close();
            } catch (error) {
              controller.error(error);
            }
          },
        });

      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        const address = input instanceof Request ? input.url : String(input);
        const headers = new Headers(init?.headers);
        if (
          new URL(address, location.href).pathname !== path ||
          !headers.has("rsc") ||
          // Fetched ahead: no content of the page's own, only what's around it.
          headers.has("next-router-prefetch") ||
          headers.has("next-router-segment-prefetch") ||
          !response.body
        )
          return response;
        const slow = new Response(holdBack(response.body), response);
        // A new response has neither, and the app's router reads both.
        Object.defineProperty(slow, "url", { value: response.url });
        Object.defineProperty(slow, "redirected", {
          value: response.redirected,
        });
        return slow;
      };
    },
    { path, data },
  );
  const read = () =>
    page.evaluate(() => (window as unknown as { held: Held }).held.times);
  return {
    times: read,
    release: () =>
      page.evaluate(() => (window as unknown as { held: Held }).held.release()),
  };
}

/**
 * Makes the move with the page's own content held back, and returns once its
 * loading screen is showing.
 */
async function moveWithPageHeld(page: Page, { start }: Move) {
  const { path, data, go, arrived } = await start(page);
  const held = await holdContent(page, path, data);
  await go();
  await expect(page).toHaveURL((url) => url.pathname === path);
  await expect(loadingScreen(page).first(), "the loading screen").toBeVisible();
  await expect
    .poll(held.times, "the page's content is held back")
    .toBeGreaterThan(0);
  await expect(arrived, "the page hasn't arrived").toHaveCount(0);
  return {
    arrive: async () => {
      await held.release();
      await expect(arrived).toBeVisible();
      await expect(loadingScreen(page)).toHaveCount(0);
      await drawn(page);
    },
  };
}

test.describe("focus after moving to a page that loads slowly", () => {
  for (const move of MOVES)
    test(`Confirm after ${move.by} the new page's heading has focus once the page takes its loading screen's place`, async ({
      page,
    }, testInfo) => {
      test.skip(
        !!move.feature && !switchOn(move.feature),
        `The ${move.feature} switch is off in this run`,
      );
      test.skip(
        !!move.ownSize && testInfo.project.name !== "phone",
        "Sets its own size.",
      );
      const { arrive } = await moveWithPageHeld(page, move);
      if (!move.noHeadingYet)
        await expect
          .soft(title(page), "the loading screen's heading has focus")
          .toBeFocused();
      await arrive();
      await shot(page, testInfo, "heading-focus-after-loading");
      await expect(title(page), "the page's heading has focus").toBeFocused();
    });

  test("Confirm focus the member moved to a menu link stays there when the page takes its loading screen's place", async ({
    page,
  }, testInfo) => {
    const { arrive } = await moveWithPageHeld(page, MENU_LINK);
    await expect(page.getByRole("dialog"), "the drawer is closed").toHaveCount(
      0,
    );
    const events = page
      .getByRole("navigation", { name: isPhone(page) ? "Main pages" : "Menu" })
      .getByRole("link", { name: "Events", exact: true });
    await reachByKeyboard(page, events);
    await arrive();
    await shot(page, testInfo, "moved-focus-stays");
    await expect(events, "focus is where the member put it").toBeFocused();
  });

  test("Confirm the account menu opened again while a page loads stays open with the focus when the page arrives, and Escape then leaves focus on its button", async ({
    page,
  }, testInfo) => {
    const { arrive } = await moveWithPageHeld(page, PROFILE);
    const menu = page.getByRole("menu");
    await expect(menu, "the menu that led here is gone").toHaveCount(0);
    await accountButton(page).press("Enter");
    await expect(menu).toBeVisible();
    await expect
      .poll(() => hasFocusWithin(menu), "focus moves into the menu")
      .toBe(true);

    await arrive();
    await shot(page, testInfo, "menu-stays-open-as-page-arrives");
    await expect(menu, "the menu is still open").toHaveAttribute(
      "data-state",
      "open",
    );
    expect(await hasFocusWithin(menu), "focus is still in it").toBe(true);

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await drawn(page);
    await expect(accountButton(page)).toBeFocused();
  });

  test("Confirm a file's preview that opens with its page keeps the focus when the page takes its loading screen's place", async ({
    page,
  }, testInfo) => {
    const mark = randomUUID().slice(0, 8);
    const reader = await officerWith();
    // Newer than any other test's, so it's in Home's three newest files.
    const file = await seedFile({
      name: `Handbook ${mark}`,
      addedBy: reader.id,
      addedAt: new Date(Date.now() + 3 * 86_400_000),
    });
    try {
      // More than a phone shows at once, so the list behind the preview has its
      // "Showing 50 of …" line, which a window leaves readable. Not dated ahead,
      // which would push other tests' files off the first page.
      await seedMany(PHONE_STEP + 1, reader.id, "Behind", mark);
      const preview = previewOf(page);
      const { arrive } = await moveWithPageHeld(page, {
        by: "a file on Home",
        start: async () => {
          await signIn(page.context(), reader.email);
          await page.goto("/");
          return {
            path: "/files",
            data: file.name,
            go: () => click(visibleLink(page, new RegExp(file.name))),
            arrived: preview,
          };
        },
      });
      await arrive();
      await shot(page, testInfo, "preview-keeps-focus");
      expect(await hasFocusWithin(preview), "focus is in the preview").toBe(
        true,
      );
      await page.keyboard.press("Escape");
      await expect(preview).toHaveCount(0);
    } finally {
      await removeDatedAhead();
      await getDb().$client.query(
        "delete from shared_files where added_by_member_id = $1",
        [reader.id],
      );
    }
  });
});

test("Confirm opening a record that has gone since the list was drawn puts focus on the heading that says so", async ({
  page,
}, testInfo) => {
  const family = await (await world()).family("Gone");
  await signIn(page.context(), SEEDED.admin);
  await page.goto(FAMILIES);
  const row = visibleLink(page, new RegExp(family.name));
  await expect(row).toBeVisible();
  await getDb().$client.query("delete from families where id = $1", [
    family.id,
  ]);

  await click(row);
  const gone = page.getByRole("heading", {
    level: 1,
    name: "This is no longer available",
  });
  await expect(gone).toBeVisible();
  await drawn(page);
  await shot(page, testInfo, "focus-on-gone-heading");
  await expect(gone).toBeFocused();
});

// Items in every menu sit 4px apart, so the current page's background and the
// one under the pointer never touch: the sidebar, its collapsed strip, the
// phone's menu, the tablet's More and the tablet's rail, for members and for
// the system admin, with Help and Report a bug included. A menu longer than
// the window still scrolls to its last item.

const MENU_TABLET = { width: 834, height: 1100 };
const MENU_DESKTOP = { width: 1280, height: 800 };
const MENU_GAP = 4;

/** The space between two stacked items' backgrounds. */
async function gapBetween(upper: Locator, lower: Locator) {
  await expect(upper).toBeVisible();
  await expect(lower).toBeVisible();
  const a = (await upper.boundingBox())!;
  const b = (await lower.boundingBox())!;
  return b.y - (a.y + a.height);
}

/** The pair is 4px apart (a pixel either way), with the pointer on the lower one. */
async function expectGap(upper: Locator, lower: Locator, what: string) {
  await lower.hover();
  const gap = await gapBetween(upper, lower);
  expect(
    Math.abs(gap - MENU_GAP),
    `${what}: ${gap}px apart`,
  ).toBeLessThanOrEqual(1);
}

const menuItem = (scope: Locator, name: string) =>
  scope.getByRole("link", { name, exact: true }).first();

/** Help is a link and Report a bug a button, there while bug reports are on. */
async function expectHelpGap(scope: Locator, what: string) {
  const report = scope.getByRole("button", {
    name: "Report a bug",
    exact: true,
  });
  if ((await report.count()) === 0) return;
  await expectGap(
    menuItem(scope, "Help"),
    report,
    `${what}: Help and Report a bug`,
  );
}

test("Confirm the sidebar's items sit 4px apart with one current and the next hovered, Help and Report a bug too", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The sidebar is a desktop menu");
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  const menu = page.getByRole("navigation", { name: "Menu" });
  await expect(menuItem(menu, "Events")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expectGap(
    menuItem(menu, "Events"),
    menuItem(menu, "Requirements"),
    "Events and Requirements",
  );
  await shot(page, testInfo, "sidebar-spacing");
  await expectHelpGap(menu, "the sidebar");
});

test("Confirm the collapsed strip's items sit 4px apart with one current and the next hovered, Help and Report a bug too", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The strip is a desktop menu");
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  const strip = page.getByRole("navigation", { name: "Menu" });
  await expectGap(
    menuItem(strip, "Events"),
    menuItem(strip, "Requirements"),
    "Events and Requirements in the strip",
  );
  await shot(page, testInfo, "strip-spacing");
  await expectHelpGap(strip, "the strip");
});

test("Confirm the phone's menu items sit 4px apart with one current and the next hovered, Help and Report a bug too", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The menu drawer is a phone's");
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await click(page.getByRole("button", { name: "Open menu" }));
  const drawer = page.getByRole("dialog").first();
  await expect(drawer).toBeVisible();
  await expect(menuItem(drawer, "Events")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expectGap(
    menuItem(drawer, "Events"),
    menuItem(drawer, "Requirements"),
    "Events and Requirements in the drawer",
  );
  await shot(page, testInfo, "drawer-spacing");
  await expectHelpGap(drawer, "the drawer");
});

test("Confirm the tablet's More items sit 4px apart, Help and Report a bug too", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Opened at tablet width on the desktop project");
  await page.setViewportSize(MENU_TABLET);
  await signIn(context, SEEDED.exec);
  await page.goto("/events");
  await click(
    control(page.getByRole("navigation", { name: "Main pages" }), "More"),
  );
  const sheet = page.getByRole("dialog").first();
  await expect(sheet).toBeVisible();
  await expectGap(
    menuItem(sheet, "Members"),
    menuItem(sheet, "Leaderboards"),
    "Members and Leaderboards in More",
  );
  await shot(page, testInfo, "more-spacing");
  await expectHelpGap(sheet, "More");
});

test("Confirm the system admin's menu items sit 4px apart in the sidebar, the strip, the phone's menu and the tablet's rail", async ({
  context,
  page,
}, testInfo) => {
  const me = await makeSystemAdmin();
  try {
    await signInSystemAdmin(context, me.email);
    if (isPhone(page)) {
      await page.goto("/system");
      await click(page.getByRole("button", { name: "Open menu" }));
      const drawer = page.getByRole("dialog").first();
      await expect(menuItem(drawer, "System")).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expectGap(
        menuItem(drawer, "System"),
        menuItem(drawer, "Services"),
        "System and Services in the system admin's drawer",
      );
      await shot(page, testInfo, "system-admin-drawer-spacing");
      return;
    }
    await page.setViewportSize(MENU_DESKTOP);
    await page.goto("/system");
    const menu = page.getByRole("navigation", { name: "Menu" });
    await expect(menuItem(menu, "System")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expectGap(
      menuItem(menu, "System"),
      menuItem(menu, "Services"),
      "System and Services in the system admin's sidebar",
    );
    await expectHelpGap(menu, "the system admin's sidebar");
    await shot(page, testInfo, "system-admin-sidebar-spacing");

    await click(page.getByRole("button", { name: "Collapse sidebar" }));
    const strip = page.getByRole("navigation", { name: "Menu" });
    await expectGap(
      menuItem(strip, "System"),
      menuItem(strip, "Services"),
      "System and Services in the system admin's strip",
    );

    await page.setViewportSize(MENU_TABLET);
    await page.goto("/system");
    const rail = page.getByRole("navigation", { name: "Main pages" });
    await expectGap(
      menuItem(rail, "System"),
      menuItem(rail, "Services"),
      "System and Services in the system admin's rail",
    );
    await shot(page, testInfo, "system-admin-rail-spacing");
  } finally {
    await removeSystemAdminRow(me.id);
  }
});

/**
 * Scrolls whatever scrolls inside `menu` to the end, then says whether the
 * menu's last control is wholly on screen and not covered by anything.
 */
async function lastControlReachable(menu: Locator) {
  return menu.evaluate(async (root) => {
    const controls = [
      ...root.querySelectorAll<HTMLElement>("a[href], button"),
    ].filter((el) => el.getClientRects().length > 0);
    const last = controls[controls.length - 1];
    if (!last) return "the menu has no controls";
    for (const el of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
      const overflow = getComputedStyle(el).overflowY;
      if (
        (overflow === "auto" || overflow === "scroll") &&
        el.scrollHeight > el.clientHeight
      )
        el.scrollTop = el.scrollHeight;
    }
    await new Promise((done) => requestAnimationFrame(() => done(null)));
    const r = last.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight + 1)
      return `the last control is at ${Math.round(r.top)} to ${Math.round(r.bottom)} in a ${window.innerHeight}px window`;
    const at = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    if (!at || !last.contains(at)) return "something covers the last control";
    return "reachable";
  });
}

test("Confirm a sidebar longer than a short window still scrolls to its last item", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "The sidebar is a desktop menu");
  await page.setViewportSize({ width: 1280, height: 360 });
  await signIn(context, SEEDED.admin);
  await page.goto("/events");
  const menu = page.getByRole("navigation", { name: "Menu" });
  await expect(menuItem(menu, "Events")).toBeAttached();
  expect(await lastControlReachable(menu)).toBe("reachable");
});

test("Confirm the phone's menu longer than a short window still scrolls to its last item", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), "The menu drawer is a phone's");
  await page.setViewportSize({ width: 390, height: 360 });
  await signIn(context, SEEDED.admin);
  await page.goto("/events");
  await click(page.getByRole("button", { name: "Open menu" }));
  const drawer = page.getByRole("dialog").first();
  await expect(drawer).toBeVisible();
  expect(await lastControlReachable(drawer)).toBe("reachable");
});
