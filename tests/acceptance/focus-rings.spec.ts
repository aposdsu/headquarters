import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { MAIN, makePublisher, seedPost, tag } from "./blog-helpers";
import {
  expectWholeRingInside,
  reachByKeyboard,
  ringsShowing,
} from "./focus-ring-helpers";
import { makeMember, note } from "./notifications-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";

// Where a box scrolls or clips, or its items touch each other, the focus ring
// is drawn inside the control's edge, so no side of it is ever cut off.

needsDatabase();

/** A tab's ring is on the 32px shape in it, clear of the current tab's line. */
async function expectTabRing(page: Page, tab: Locator, message: string) {
  await reachByKeyboard(page, tab);
  await expectWholeRingInside(page, "inside it", message);
  const height = await tab.evaluate(
    (el) =>
      [...el.querySelectorAll("*")]
        .find((c) => getComputedStyle(c).outlineStyle !== "none")!
        .getBoundingClientRect().height,
  );
  expect(height, message).toBe(32);
}

test("Confirm the blog feed's current tab and, on a desktop, each month in Archive show a whole focus ring inside their edges", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  await seedPost(publisher, `Ringed ${tag()}`, "published");
  await signIn(context, publisher.email);
  await page.goto("/blog");

  await expectTabRing(
    page,
    page.getByRole("tab", { name: /^Feed/ }),
    "the Feed tab",
  );
  await shot(page, testInfo, "tab-focus");

  // Phones have the month in Filter instead.
  if (isPhone(page)) return;
  const months = MAIN(page).getByRole("complementary").getByRole("link");
  await expect(months.first()).toBeVisible();
  for (const month of await months.all()) {
    await reachByKeyboard(page, month);
    await expectWholeRingInside(page, "its own", await month.innerText());
  }
  await shot(page, testInfo, "archive-focus");
});

test("Confirm New event's tabs, Reports' tabs and the chosen segment of the Add file window show a whole focus ring inside their edges", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/events/new");

  await expectTabRing(
    page,
    page.getByRole("tab", { name: "Event details" }),
    "the Event details tab",
  );

  await click(page.getByRole("button", { name: "Add file" }).first());
  const dialog = page.getByRole("dialog", { name: "Add file" });
  const upload = dialog.getByRole("radio", { name: "Upload" });
  await reachByKeyboard(page, upload);
  await expectWholeRingInside(page, "its own", "the Upload segment");
  await shot(page, testInfo, "segment-focus");

  await page.goto("/reports/progress");
  const reports = page.getByRole("navigation", { name: "Reports" });
  for (const name of ["Member progress", "Custom reports"]) {
    await expectTabRing(page, reports.getByRole("link", { name }), name);
  }
  await shot(page, testInfo, "reports-tab-focus");
});

test("Confirm segments in words and icon-only, and on a desktop the More tab, show a whole focus ring inside their edges", async ({
  page,
}, testInfo) => {
  await page.goto("/test/components/members");
  const view = (name: string) =>
    page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name });
  await reachByKeyboard(page, view("List"));
  await expectWholeRingInside(page, "its own", "the chosen view");
  await page.keyboard.press("ArrowRight");
  await expect(view("Cards")).toBeFocused();
  await expectWholeRingInside(page, "its own", "the next view");

  await page.goto("/test/components/groups");
  const effect = (name: string) =>
    page
      .getByRole("radiogroup", { name: "What it does", exact: true })
      .getByRole("radio", { name });
  await reachByKeyboard(page, effect("Take it away"));
  await expectWholeRingInside(page, "its own", "the chosen segment");
  await page.keyboard.press("ArrowLeft");
  await expect(effect("Add it")).toBeFocused();
  await expectWholeRingInside(page, "its own", "the next segment");
  await shot(page, testInfo, "word-segment-focus");

  // Phones scroll the row of tabs, so only wider screens have More.
  if (isPhone(page)) return;
  await page.goto("/test/components/members");
  // A row too narrow for its tabs puts the rest into More.
  await page
    .getByRole("region", { name: "Underline tabs" })
    .evaluate((el) => (el.style.width = "300px"));
  await expectTabRing(
    page,
    page.getByRole("tab", { name: "More" }),
    "the More tab",
  );
  await shot(page, testInfo, "more-tab-focus");
});

/** Tabs to each in turn. */
async function expectRingOnEach(page: Page, items: Locator[], on: string) {
  for (const [i, item] of items.entries()) {
    await reachByKeyboard(page, item);
    await expectWholeRingInside(page, "its own", `${on} ${i + 1}`);
  }
}

/** The focused tab's ring starts below the line across the current tab's top. */
const clearOfCurrentLine = (tab: Locator) =>
  tab.evaluate((el) => {
    const style = getComputedStyle(el);
    const line = getComputedStyle(el, "::before");
    const top = el.getBoundingClientRect().top;
    const lineBottom =
      top + el.clientTop + parseFloat(line.top) + parseFloat(line.height);
    const ringTop =
      top - parseFloat(style.outlineOffset) - parseFloat(style.outlineWidth);
    return ringTop >= lineBottom;
  });

test("Confirm each menu's items show a whole focus ring inside their edges: the tab bar on phones, and on wider screens the sidebar, full and collapsed, with its account button, the settings menu and the tablet's rail", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");

  if (isPhone(page)) {
    const bar = page.getByRole("navigation", { name: "Main pages" });
    await expect(bar.getByRole("link").first()).toBeVisible();
    const tabs = await bar.getByRole("link").all();
    expect(tabs.length).toBeGreaterThan(2);
    await expectRingOnEach(page, tabs, "tab");
    // The home page's tab is current, with the line across its top.
    const current = bar.locator('[aria-current="page"]');
    await reachByKeyboard(page, current);
    expect(await clearOfCurrentLine(current)).toBe(true);
    await shot(page, testInfo, "tab-bar-focus");
    return;
  }

  const menu = page.getByRole("navigation", { name: "Menu" });
  const checkSidebar = async () => {
    const report = control(menu, "Report a bug");
    await expect(report).toBeVisible();
    const items = [
      ...(await menu.getByRole("listitem").getByRole("link").all()),
      menu.getByRole("link", { name: "Help", exact: true }),
      report,
      menu.getByRole("button", { name: /Avery/ }),
    ];
    expect(items.length).toBeGreaterThan(6);
    await expectRingOnEach(page, items, "sidebar item");
  };

  await checkSidebar();
  await shot(page, testInfo, "sidebar-focus");
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await checkSidebar();
  await shot(page, testInfo, "icon-strip-focus");

  await page.goto("/settings");
  const settings = page
    .getByRole("navigation", { name: "Settings", exact: true })
    .getByRole("link");
  await expect(settings.first()).toBeVisible();
  await expectRingOnEach(page, await settings.all(), "settings link");
  await shot(page, testInfo, "settings-menu-focus");

  // A tablet's width, where the menu is a rail down the left.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "Main pages" });
  const items = rail.getByRole("link").or(rail.getByRole("button"));
  await expect(rail.getByRole("button", { name: "More" })).toBeVisible();
  await expectRingOnEach(page, await items.all(), "rail item");
  await shot(page, testInfo, "rail-focus");
});

/**
 * Presses the key until the focus has been round the page, calling back at each
 * stop. Returns what each one is called.
 */
async function walk(
  page: Page,
  key: "Tab" | "Shift+Tab",
  atStop: (name: string) => Promise<void>,
) {
  const names: string[] = [];
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press(key);
    const name = await page.evaluate(() => {
      const el = document.activeElement as
        (HTMLInputElement & { walked?: boolean }) | null;
      if (!el || el === document.body || el.walked) return null;
      el.walked = true;
      return (
        el.getAttribute("aria-label") ||
        el.labels?.[0]?.textContent?.trim() ||
        el.textContent?.trim().slice(0, 40) ||
        el.tagName.toLowerCase()
      );
    });
    if (name === null) {
      if (names.length) break;
      continue;
    }
    names.push(name);
    await atStop(name);
  }
  return names;
}

/**
 * Whether the focus is on a link or unfilled button that fills its row in a
 * bordered box, where the box would cut off a ring drawn outside.
 */
const fillsRowInBox = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el?.matches("a, button")) return false;
    const clear = (color: string) => color === "rgba(0, 0, 0, 0)";
    const own = getComputedStyle(el);
    if (!clear(own.backgroundColor)) return false;
    if (parseFloat(own.borderLeftWidth) && !clear(own.borderLeftColor)) {
      return false;
    }
    const row = el.getBoundingClientRect();
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (!parseFloat(s.borderLeftWidth) || !parseFloat(s.borderTopLeftRadius))
        continue;
      const box = a.getBoundingClientRect();
      return row.left - box.left <= 2 && box.right - row.right <= 2;
    }
    return false;
  });

const COMPONENTS = "app/test/components";

test("Confirm every control Tab reaches on the component pages shows one focus ring with no side cut off, inside its edge where it fills a box's row", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const pages = readdirSync(join(process.cwd(), COMPONENTS), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/test/components/${entry.name}`);
  const problems: string[] = [];
  let stops = 0;

  for (const path of ["/test/components", ...pages]) {
    await page.goto(path);
    await walk(page, "Tab", async (name) => {
      stops++;
      const rings = await ringsShowing(page);
      const at = `${path}, "${name}"`;
      if (rings.length !== 1) {
        problems.push(`${at}: ${rings.length} rings`);
        return;
      }
      const [ring] = rings;
      if (ring!.cut.length) {
        problems.push(`${at}: cut ${ring!.cut.join("; ")}`);
      }
      if (!ring!.inside && (await fillsRowInBox(page))) {
        problems.push(`${at}: fills a box's row, so its ring goes inside`);
      }
    });
  }

  expect(stops, "the pages were walked").toBeGreaterThan(50);
  expect(problems).toEqual([]);
});

/** The first and last of these, which sit in a box's rounded corners. */
async function expectRowRings(page: Page, rows: Locator, on: string) {
  await expect(rows.first()).toBeVisible();
  for (const row of [rows.first(), rows.last()]) {
    await reachByKeyboard(page, row);
    await expectWholeRingInside(page, "its own", on);
  }
}

test("Confirm the rows of each kind of box show a whole focus ring inside their edges: settings, account, home, members, search and the setup checklist", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  const main = MAIN(page);

  // Only a phone lists the settings as rows of the page.
  if (isPhone(page)) {
    await page.goto("/settings");
    await expectRowRings(page, main.getByRole("link"), "a settings row");
    await shot(page, testInfo, "settings-row-focus");
  }

  await page.goto("/settings/account");
  for (const name of [/^Email/, /^Password/]) {
    await expectRowRings(page, main.getByRole("link", { name }), String(name));
  }
  await shot(page, testInfo, "account-row-focus");

  await page.goto("/");
  await expectRowRings(
    page,
    main.getByRole("link", { name: "See all in Requirements" }),
    "See all in Requirements",
  );
  await shot(page, testInfo, "home-row-focus");

  await page.goto("/members");
  await expectRowRings(
    page,
    main.getByRole("listitem").getByRole("link"),
    "a member's row",
  );
  await shot(page, testInfo, "member-row-focus");

  await page.goto("/search?q=jamie&types=members");
  await expectRowRings(
    page,
    main.getByRole("link", { name: /Jamie Chen/ }),
    "a search result",
  );
  await shot(page, testInfo, "search-row-focus");

  await page.goto("/setup");
  await expectRowRings(
    page,
    main.getByRole("listitem").getByRole("link"),
    "a checklist row",
  );
  await shot(page, testInfo, "checklist-row-focus");
});

/** The room on screen between the bar at the top and the one at the bottom. */
const betweenBars = (page: Page) =>
  page.evaluate(() => {
    const stuck = (el: Element | null): boolean =>
      !!el &&
      (/fixed|sticky/.test(getComputedStyle(el).position) ||
        stuck(el.parentElement));
    const bars = (selector: string) =>
      [...document.querySelectorAll(selector)]
        .filter(stuck)
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.height > 0);
    const inBar = !!document.activeElement?.closest(
      "[data-app-bar], [data-bottom-bar]",
    );
    return {
      inBar,
      top: Math.max(0, ...bars("[data-app-bar]").map((b) => b.bottom)),
      bottom: Math.min(
        window.innerHeight,
        ...bars("[data-bottom-bar]").map((b) => b.top),
      ),
    };
  });

test("Confirm every control Tab reaches on New event stops with its whole ring clear of the bars and inside the window, going down and coming back", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await signIn(context, SEEDED.admin);
  const problems: string[] = [];

  for (const key of ["Tab", "Shift+Tab"] as const) {
    await page.goto("/events/new");
    await expect(
      page.getByRole("button", { name: "Create event" }),
    ).toBeVisible();
    const names = await walk(page, key, async (name) => {
      const room = await betweenBars(page);
      if (room.inBar) return;
      const rings = await ringsShowing(page);
      const at = `${key} to "${name}"`;
      if (rings.length !== 1) {
        problems.push(`${at}: ${rings.length} rings`);
        return;
      }
      const [ring] = rings;
      if (ring!.cut.length) {
        problems.push(`${at}: cut ${ring!.cut.join("; ")}`);
      }
      if (ring!.top < room.top - 0.5) problems.push(`${at}: under the top bar`);
      if (ring!.bottom > room.bottom + 0.5) {
        problems.push(`${at}: under the bottom bar`);
      }
    });
    // The ones a bar used to cover.
    expect(names).toContainEqual(expect.stringMatching(/^Clear /));
    expect(names).toContainEqual(
      expect.stringMatching(/Let members volunteer to chair/),
    );
    expect(names).toContain("Description");
  }

  await shot(page, testInfo, "new-event-keyboard");
  expect(problems).toEqual([]);
});

test("Confirm the sidebar's bell, with an unread count, and the buttons beside it show a whole focus ring outside them that the count covers none of, full and collapsed", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no sidebar.");
  const member = await makeMember();
  await note(member, { text: "Something to read." });
  await signIn(context, member.email);
  await page.goto("/");
  const menu = page.getByRole("navigation", { name: "Menu" });
  const bell = menu.getByRole("link", { name: "Notifications, 1 new" });

  const checkTopRow = async (toggle: string) => {
    await expect(bell).toBeVisible();
    for (const [name, button] of [
      ["the toggle", control(menu, toggle)],
      ["Search", control(menu, /^Search/)],
      ["the bell", bell],
      ["Settings", control(menu, "Settings")],
    ] as const) {
      await reachByKeyboard(page, button.first());
      await expect
        .poll(
          async () =>
            (await ringsShowing(page)).map(({ where, inside, cut }) => ({
              where,
              inside,
              cut,
            })),
          { message: name },
        )
        .toEqual([{ where: "its own", inside: false, cut: [] }]);
    }
    await reachByKeyboard(page, bell);
    // Whatever is drawn on the bell, its own edge of canvas included, stays
    // within the ring's inner edge.
    const covering = await bell.evaluate((el) => {
      const offset = parseFloat(getComputedStyle(el).outlineOffset);
      const ring = el.getBoundingClientRect();
      return [...el.parentElement!.querySelectorAll("span")]
        .map((badge) => {
          const box = badge.getBoundingClientRect();
          const edge = getComputedStyle(badge).boxShadow === "none" ? 0 : 2;
          return box.width > 1 &&
            (box.top - edge < ring.top - offset - 0.5 ||
              box.right + edge > ring.right + offset + 0.5)
            ? badge.outerHTML
            : null;
        })
        .filter(Boolean);
    });
    expect(covering).toEqual([]);
  };

  await checkTopRow("Collapse sidebar");
  await shot(page, testInfo, "bell-focus");
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await checkTopRow("Expand sidebar");
  await shot(page, testInfo, "strip-bell-focus");
});

test("Confirm the back link at the top left of a phone shows its whole focus ring on screen, with its arrow 12px from the screen's edge", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Wider screens have their way back in the page.");
  await signIn(context, SEEDED.exec);
  await page.goto("/settings/account");
  const back = page
    .getByRole("banner")
    .getByRole("link", { name: "Settings", exact: true });

  await reachByKeyboard(page, back);
  await expect
    .poll(async () =>
      (await ringsShowing(page)).map(({ where, cut }) => ({ where, cut })),
    )
    .toEqual([{ where: "its own", cut: [] }]);
  const arrow = (await back.locator("svg").boundingBox())!;
  expect(arrow.x).toBeCloseTo(12, 0);
  await shot(page, testInfo, "back-link-focus");
});
