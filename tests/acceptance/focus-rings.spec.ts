import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { auditLog } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { MAIN, makePublisher, seedPost, tag } from "./blog-helpers";
import {
  expectWholeRing,
  expectWholeRingInside,
  reachByKeyboard,
  ringsCovered,
  ringsShowing,
} from "./focus-ring-helpers";
import { makeMember, note } from "./notifications-helpers";
import { addFilter, pickSetting, showColumns } from "./report-builder-helpers";
import {
  makeAccountType,
  makeMany,
  makeMember as makeRosterMember,
} from "./roster-helpers";
import {
  entries,
  kindIcon,
  makeOfficer as makeSharedFilesOfficer,
  searchBox,
  seedFile,
  seedFolder,
  showView,
} from "./shared-files-helpers";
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
  test.skip(!switchOn("blog"), "The blog is switched off in this run");
  const publisher = await makePublisher();
  const mark = tag();
  await seedPost(publisher, `Ringed ${mark}`, "published");
  await signIn(context, publisher.email);
  // Only this post: a longer feed loads more as Shift+Tab leaves Archive for
  // its end, and Tab would then go to a new post. The months cover every post.
  await page.goto(`/blog?q=${mark}`);
  await expect(MAIN(page).getByRole("article")).toHaveCount(1);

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

  // Without calendar reading there is no Find a time, so New event has no tabs.
  if (switchOn("calendar-reading")) {
    await expectTabRing(
      page,
      page.getByRole("tab", { name: "Event details" }),
      "the Event details tab",
    );
  }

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

/** Resolves once neither the page nor the focused control has moved for a few frames. */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const place = () => {
          const box = document.activeElement?.getBoundingClientRect();
          return `${window.scrollY} ${box?.top} ${box?.left}`;
        };
        let last = place();
        let still = 0;
        const tick = () => {
          const now = place();
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= 3) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );

/** What has the focus, and whether the walk has been there. */
const stopAt = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as
      (HTMLInputElement & { walked?: boolean }) | null;
    const w = window as unknown as { lastStop?: Element | null };
    const repeated = w.lastStop === el;
    w.lastStop = el;
    const atBody = !el || el === document.body;
    const walked = !atBody && !!el.walked;
    if (!atBody) el.walked = true;
    const name = atBody
      ? ""
      : el.getAttribute("aria-label") ||
        el.labels?.[0]?.textContent?.trim() ||
        el.textContent?.trim().slice(0, 40) ||
        el.tagName.toLowerCase();
    return { name, repeated, atBody, walked };
  });

/** The first and last controls a walk came to. */
type Ends = { firstStop: Element; finalStop: Element };

/**
 * A walk ends when it's back at a control it has seen, which focus dropped and
 * begun again from the first one would also do, leaving the rest unseen. So one
 * press the other way from the first control must reach the last one seen.
 */
async function expectLastBeforeFirst(
  page: Page,
  key: "Tab" | "Shift+Tab",
  names: string[],
) {
  await page.evaluate(() =>
    ((window as unknown as Ends).firstStop as HTMLElement).focus(),
  );
  const back = key === "Tab" ? "Shift+Tab" : "Tab";
  // The page itself may come between the two.
  for (let press = 0; press < 3; press++) {
    await page.keyboard.press(back);
    if (await page.evaluate(() => document.activeElement !== document.body))
      break;
  }
  const reached = await page.evaluate(() => {
    const { finalStop } = window as unknown as Ends;
    const at = document.activeElement;
    // Coming backwards into radios with none chosen lands on another of them.
    const sameRadios =
      at instanceof HTMLInputElement &&
      finalStop instanceof HTMLInputElement &&
      at.type === "radio" &&
      at.name === finalStop.name;
    return at === finalStop || sameRadios;
  });
  expect(
    reached,
    `${key} on ${page.url()} ended after "${names.at(-1)}", which isn't the control before "${names[0]}"`,
  ).toBe(true);
}

/**
 * Presses the key until the focus has been round the page, calling back at each
 * stop. Returns what each one is called, none for a page with no controls.
 */
async function walk(
  page: Page,
  key: "Tab" | "Shift+Tab",
  atStop: (name: string) => Promise<void>,
) {
  const names: string[] = [];
  let stuck = 0;
  // Once round passes the page itself once. A second pass means the focus was
  // dropped and began again from the top, which would hide what comes after.
  let passes = 0;
  let onPage = false;
  const next = async () => {
    await page.keyboard.press(key);
    await settle(page);
    return stopAt(page);
  };
  for (let press = 0; press < 600; press++) {
    const stop = await next();
    if (stop.atBody) {
      // A few presses reach the first control of any page that has one.
      if (!names.length && press > 5) return names;
      // The page itself, between the last control and the first. A page that
      // opens with the focus part way down goes round from there, so only a
      // control seen before ends the walk.
      if (names.length && !onPage) {
        expect(
          ++passes,
          `${key} on ${page.url()}: the focus dropped to the page after "${names.at(-1)}"`,
        ).toBeLessThan(2);
      }
      onPage = true;
      continue;
    }
    onPage = false;
    if (stop.repeated) {
      // A date field takes several presses; a control that keeps focus never ends.
      expect(++stuck, `${key} moves on from "${stop.name}"`).toBeLessThan(15);
      continue;
    }
    stuck = 0;
    if (stop.walked) {
      await expectLastBeforeFirst(page, key, names);
      // Left focused, a control such as the skip link stays drawn over the
      // page, where the accessibility check at the test's end would find it.
      await page.evaluate(() =>
        (document.activeElement as HTMLElement | null)?.blur(),
      );
      return names;
    }
    await page.evaluate((first) => {
      const w = window as unknown as Ends;
      if (first) w.firstStop = document.activeElement!;
      w.finalStop = document.activeElement!;
    }, !names.length);
    names.push(stop.name);
    await atStop(stop.name);
  }
  throw new Error(
    `${key} never came round ${page.url()}; the last stops were ${names.slice(-6).join(" | ")}`,
  );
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

test("Confirm every control Tab reaches on the component pages shows one focus ring with no side cut off or covered, inside its edge where it fills a box's row", async ({
  browser,
}, testInfo) => {
  // Several hundred stops, each with a picture of the window.
  test.setTimeout(600_000);
  // A context of its own: the shared one checks each page's accessibility, and
  // examples stacked on one page sit closer than anything on a real one.
  const context = await browser.newContext(testInfo.project.use);
  const page = await context.newPage();
  const pages = readdirSync(join(process.cwd(), COMPONENTS), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/test/components/${entry.name}`);
  const problems: string[] = [];
  let stops = 0;

  for (const path of ["/test/components", ...pages]) {
    await page.goto(path);
    // Ready once its scripts have run: some controls only appear then.
    await expect(page.locator("main").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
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
      } else {
        const covered = await ringsCovered(page, rings);
        if (covered.length) {
          problems.push(`${at}: covered on the ${covered.join(", ")}`);
        }
      }
      if (!ring!.inside && (await fillsRowInBox(page))) {
        problems.push(`${at}: fills a box's row, so its ring goes inside`);
      }
    });
  }

  expect(stops, "the pages were walked").toBeGreaterThan(50);
  expect(problems).toEqual([]);
  await context.close();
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

  // A desktop shows the members as a table.
  if (isPhone(page)) {
    // Members of a type of their own: which tab the page opens on, and who is
    // in it, depends on what else has run against this database.
    const mark = tag();
    const type = await makeAccountType(`Rows type ${mark}`);
    await makeMany(`Rows${mark}`, 2, type.id);
    await page.goto(`/members?tab=${type.id}&view=list`);
    await expectRowRings(
      page,
      main.getByRole("listitem").getByRole("link"),
      "a member's row",
    );
    await shot(page, testInfo, "member-row-focus");
  }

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

// Whoever makes an event organises it, to start: the seeded admin here.
const ORGANISER_CLEAR = "Clear Riley Nguyen";

/** Notes the stop's ring when it's cut off or under a bar at either end. */
async function noteUnderBars(
  page: Page,
  key: string,
  name: string,
  problems: string[],
) {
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
  // The skip link is drawn over the top bar on purpose.
  if (name !== "Skip to content" && ring!.top < room.top - 0.5) {
    problems.push(`${at}: under the top bar`);
  }
  if (ring!.bottom > room.bottom + 0.5) {
    problems.push(`${at}: under the bottom bar`);
  }
}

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
    await expect(
      page.getByRole("button", { name: ORGANISER_CLEAR }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Description" }),
    ).toBeVisible();
    const names = await walk(page, key, (name) =>
      noteUnderBars(page, key, name, problems),
    );
    // The ones a bar used to cover.
    expect(names).toContain(ORGANISER_CLEAR);
    expect(names).toContainEqual(
      expect.stringMatching(/Let members volunteer to chair/),
    );
    expect(names).toContain("Description");
  }

  await shot(page, testInfo, "new-event-keyboard");
  expect(problems).toEqual([]);
});

test("Confirm every control Tab reaches on a phone's Edit profile form stops with its whole ring clear of the bars, going down and coming back", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only a phone has the bar fixed over the form.");
  test.setTimeout(120_000);
  const member = await makeRosterMember({
    lastName: `Profile${tag()}`,
    signIn: true,
  });
  await signIn(context, member.email);
  const problems: string[] = [];

  for (const key of ["Tab", "Shift+Tab"] as const) {
    await page.goto(`/members/${member.id}/edit`);
    await expect(
      page.getByRole("button", { name: "Save changes" }),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    const names = await walk(page, key, (name) =>
      noteUnderBars(page, key, name, problems),
    );
    expect(names.length, "the form was walked").toBeGreaterThan(5);
  }

  await shot(page, testInfo, "edit-profile-keyboard");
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

test("Confirm a phone's audit log rows and a built report's Show more show a whole focus ring inside their edges, and a report table that scrolls sideways has it round its box", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "A desktop has tables and pages here instead.");
  const mark = tag();
  const type = await makeAccountType(`Ringed type ${mark}`);
  // More than one page of them, so the report has more to show.
  await makeMany(`Ringed${mark}`, 60, type.id);
  await getDb()
    .insert(auditLog)
    .values({
      at: new Date(),
      actorMemberId: null,
      action: "groups.rename",
      summary: `Renamed Ringed ${mark}`,
      recordType: "member",
      recordId: randomUUID(),
      recordName: `Ringed ${mark}`,
    });
  await signIn(context, SEEDED.admin);
  const main = MAIN(page);

  await page.goto("/admin/audit");
  await expectRowRings(
    page,
    main
      .getByRole("listitem")
      .filter({ hasText: `Ringed ${mark}` })
      .getByRole("button"),
    "an audit log row",
  );
  await shot(page, testInfo, "audit-row-focus");

  await page.goto("/reports/new");
  await pickSetting(page, "Report on", "Members");
  await showColumns(page, "Email", "Phone");
  await addFilter(page, "Name", `Ringed${mark}`);
  await expect(main.getByText("60 rows", { exact: true })).toBeVisible();

  const table = main.getByRole("region", { name: /Members report/ });
  expect(
    await table.evaluate((el) => el.scrollWidth > el.clientWidth),
    "the table scrolls sideways",
  ).toBe(true);
  await reachByKeyboard(page, table);
  await expect
    .poll(async () =>
      (await ringsShowing(page)).map(({ where, inside, cut }) => ({
        where,
        inside,
        cut,
      })),
    )
    .toEqual([{ where: "around it", inside: false, cut: [] }]);
  await shot(page, testInfo, "report-table-focus");

  const more = main.getByRole("button", { name: "Show more" });
  await reachByKeyboard(page, more);
  await expectWholeRingInside(page, "its own", "Show more");
  await shot(page, testInfo, "show-more-focus");
});

test("Confirm the calendar's days, Week's headers and the phone month's buttons, show a whole focus ring inside their edges", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  // A phone has no Week view.
  const view = isPhone(page) ? "month" : "week";
  // An empty week and month: other tests crowd this one with events, whose
  // narrow tiles aren't what this checks.
  await page.goto(`/events?view=${view}&date=2029-06-13`);
  await expectRowRings(
    page,
    MAIN(page).getByRole("button", { name: /open in Day view$/ }),
    `a day in ${view}`,
  );
  await shot(page, testInfo, "calendar-day-focus");
});

test("Confirm the report builder's Report on and Filter show one whole focus ring when reached by keyboard after they've been used", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/reports/new");
  // Plain clicks: the helper that outlines a target for screenshots would leave
  // its own outline where the ring goes.
  const open = async () => {
    if (!isPhone(page)) return;
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Report settings" }),
    ).toBeVisible();
  };
  const reportOn = page.getByRole("combobox", { name: "Report on" });
  const filter = page.getByRole("button", { name: /^Filter/ });

  await open();
  if ((await reportOn.evaluate((el) => el.tagName)) === "SELECT") {
    await reportOn.selectOption({ label: "Events" });
  } else {
    await reportOn.click();
    await page.getByRole("option", { name: "Events", exact: true }).click();
  }
  await filter.click();
  await expect(
    page.getByRole("button", { name: "Add a filter" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Add a filter" })).toBeHidden();
  // A phone's Escape may close the settings sheet along with the filters.
  if (!(await filter.isVisible())) await open();

  for (const [name, control] of [
    ["Report on", reportOn],
    ["Filter", filter],
  ] as const) {
    await reachByKeyboard(page, control);
    await expectWholeRing(page, name);
  }
  await shot(page, testInfo, "report-controls-focus");
});

/** A tile's own link or button, which comes before its menu and handle. */
const tileControl = (page: Page, name: string) =>
  entries(page, name, "icons").locator("a, button").first();

/**
 * The tile's other controls that lie on the 2px its ring takes at its edge,
 * corners included, and how many of them are for dragging.
 */
const onTheRing = (control: Locator) =>
  control.evaluate((own) => {
    const edge = own.getBoundingClientRect();
    const others = [...own.closest("li")!.querySelectorAll("*")]
      .filter((el) => !own.contains(el) && !el.contains(own))
      .map((el) => ({ el, cursor: getComputedStyle(el).cursor }))
      .filter(
        ({ el, cursor }) =>
          el.matches("a, button") ||
          (/grab|pointer/.test(cursor) &&
            getComputedStyle(el.parentElement!).cursor !== cursor),
      );
    const over = others.filter(({ el }) => {
      const box = el.getBoundingClientRect();
      const apart =
        box.right <= edge.left ||
        box.left >= edge.right ||
        box.bottom <= edge.top ||
        box.top >= edge.bottom;
      const within =
        box.left >= edge.left + 1.5 &&
        box.right <= edge.right - 1.5 &&
        box.top >= edge.top + 1.5 &&
        box.bottom <= edge.bottom - 1.5;
      return box.width > 0 && !apart && !within;
    });
    return {
      over: over.map(({ el }) => el.getAttribute("aria-label") || el.outerHTML),
      handles: others.filter(({ cursor }) => cursor === "grab").length,
    };
  });

/** How much of the element shows, what it sits in counted too. */
const opacityOf = (target: Locator) =>
  target.evaluate((el) => {
    let shown = 1;
    for (let at: Element | null = el; at; at = at.parentElement) {
      shown *= Number(getComputedStyle(at).opacity);
    }
    return shown;
  });

/**
 * Where the folder's icon, its handle and its name are, from the tile's own
 * corner and read together: focusing or hovering a tile can scroll the page.
 */
const placesInTile = (tile: Locator, name: string) =>
  tile.evaluate((li, name) => {
    const corner = li.getBoundingClientRect();
    const place = (el: Element) => {
      const box = el.getBoundingClientRect();
      return {
        x: box.x - corner.x,
        y: box.y - corner.y,
        width: box.width,
        height: box.height,
      };
    };
    const label = [...li.querySelectorAll("*")].find(
      (el) => !el.firstElementChild && el.textContent === name,
    )!;
    return {
      icon: place(li.querySelector("svg.lucide-folder")!),
      handle: place(
        li.querySelector("svg.lucide-grip-vertical")!.parentElement!,
      ),
      name: place(label),
    };
  }, name);

/**
 * A folder's handle is drawn where its icon is: only one of the two shows, and
 * the name beside them stays put.
 */
async function expectHandleInIconsPlace(page: Page, name: string) {
  const tile = entries(page, name, "icons");
  const icon = kindIcon(tile, "folder");
  const handle = kindIcon(tile, "grip-vertical").locator("xpath=..");
  const showing = async () => [await opacityOf(icon), await opacityOf(handle)];

  await page.mouse.move(0, 0);
  await expect.poll(showing, { message: "at rest" }).toEqual([1, 0]);
  const rest = await placesInTile(tile, name);
  expect([rest.icon.width, rest.icon.height]).toEqual([20, 20]);

  const expectSwapped = async (on: string) => {
    await expect.poll(showing, { message: on }).toEqual([0, 1]);
    const now = await placesInTile(tile, name);
    for (const side of ["x", "y", "width", "height"] as const) {
      expect(
        Math.abs(now.handle[side] - rest.icon[side]),
        `${on}: the handle's ${side}`,
      ).toBeLessThan(0.5);
      expect(
        Math.abs(now.name[side] - rest.name[side]),
        `${on}: the name's ${side}`,
      ).toBeLessThan(0.5);
    }
  };

  const control = tileControl(page, name);
  await reachByKeyboard(page, control);
  await expectSwapped("focused");
  await control.evaluate((el: HTMLElement) => el.blur());
  await expect.poll(showing, { message: "left" }).toEqual([1, 0]);
  await tile.hover();
  await expectSwapped("hovered");
  await page.mouse.move(0, 0);
}

test("Confirm a file tile with a picture and a folder tile in Large icons show a whole focus ring over what's in them, on Shared files and on Manage shared files, where a folder's drag handle takes its icon's place", async ({
  context,
  page,
}, testInfo) => {
  const mark = tag();
  const member = await makeRosterMember({
    lastName: `Tiles${mark}`,
    signIn: true,
  });
  await seedFile({ name: `Pictured ${mark}`, addedBy: member.id, kind: "doc" });
  // Its name runs onto a second line and a search says which folder it's in, so
  // its tile is taller than Pictured's, and both sit in one row at every width.
  const tallName = `${mark} Taller tile whose long name runs on and on, well past what one line of a tile can hold, onto a second line`;
  const folder = await seedFolder({
    name: `Folder ${mark}`,
    createdBy: member.id,
  });
  await seedFile({
    name: tallName,
    addedBy: member.id,
    kind: "doc",
    folderId: folder.id,
  });
  await signIn(context, member.email);
  await page.goto("/files");
  await showView(page, "icons");
  const check = async (name: string, handles: number) => {
    const control = tileControl(page, name);
    await reachByKeyboard(page, control);
    await expectWholeRingInside(page, "its own", name);
    if (name.startsWith("Pictured")) {
      // The ring goes round the whole tile, whatever is beside it in the row.
      const sizes = await control.evaluate((own) => {
        const link = own.getBoundingClientRect();
        const tile = own.closest("li")!.getBoundingClientRect();
        return { link: link.height, tile: tile.height };
      });
      expect(sizes.link, `${name}: the link's height`).toBeGreaterThan(
        sizes.tile - 2.5,
      );
    }
    expect(await onTheRing(control), name).toEqual({ over: [], handles });
    await shot(page, testInfo, `tile-focus-${name.split(" ")[0]}`);
  };
  /** The folder and the file, each with this many handles to drag it by. */
  const checkTiles = async (handles: number) => {
    // A search lists files only, so the folder is checked before searching.
    await check(`Folder ${mark}`, handles);

    await searchBox(page).fill(mark);
    // Wait for the filtered list: the two files are all that's left.
    await expect(entries(page, tallName, "icons")).toHaveCount(1);
    await expect(entries(page, `Pictured ${mark}`, "icons")).toHaveCount(1);
    const picture = entries(page, `Pictured ${mark}`, "icons").locator("img");
    await expect
      .poll(() =>
        picture.evaluate((img: HTMLImageElement) => img.naturalWidth > 0),
      )
      .toBe(true);
    await check(`Pictured ${mark}`, handles);
  };
  await checkTiles(0);

  // Only a desktop drags, by a handle that shows on hover and focus.
  if (isPhone(page)) return;
  const officer = await makeSharedFilesOfficer(`Mover${mark}`);
  await context.clearCookies();
  await signIn(context, officer.email);
  await page.goto("/files/manage");
  await showView(page, "icons");
  await expectHandleInIconsPlace(page, `Folder ${mark}`);
  await shot(page, testInfo, "folder-handle-in-icons-place");
  await checkTiles(1);
});

test("Confirm on a phone each card of the blog feed stops with its whole ring clear of both bars, going down and coming back, and coming back to the page doesn't move it", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Only a phone has a bar at both ends.");
  test.skip(!switchOn("blog"), "The blog is switched off in this run");
  test.setTimeout(180_000);
  const publisher = await makePublisher();
  const mark = tag();
  const titles = Array.from({ length: 8 }, (_, i) => `Card ${i} ${mark}`);
  for (const title of titles) await seedPost(publisher, title, "published");
  await signIn(context, publisher.email);
  const problems: string[] = [];

  for (const key of ["Tab", "Shift+Tab"] as const) {
    // Only these posts: a longer feed would load more as its end came near.
    await page.goto(`/blog?q=${mark}`);
    await expect(MAIN(page).getByRole("article")).toHaveCount(titles.length);
    await page.waitForLoadState("networkidle");
    const names = await walk(page, key, (name) =>
      noteUnderBars(page, key, name, problems),
    );
    for (const title of titles) expect(names).toContain(title);
  }
  expect(problems).toEqual([]);
  await shot(page, testInfo, "post-card-keyboard");

  // Tab to a card, scroll away, then what the browser sends when the member
  // comes back to the tab: the window's blur and the link's focus again.
  await page.goto(`/blog?q=${mark}`);
  await expect(MAIN(page).getByRole("article")).toHaveCount(titles.length);
  // The newest is first in the feed, at the top, with room to scroll away.
  const card = MAIN(page).getByRole("link", {
    name: titles.at(-1)!,
    exact: true,
  });
  await reachByKeyboard(page, card);
  await settle(page);
  const scrolled = () => page.evaluate(() => window.scrollY);
  const before = await scrolled();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await settle(page);
  const away = await scrolled();
  expect(away, "the page was scrolled away from the card").not.toBe(before);
  await card.evaluate((link) => {
    window.dispatchEvent(new FocusEvent("blur"));
    link.dispatchEvent(new FocusEvent("focus"));
    link.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
  await settle(page);
  expect(await scrolled()).toBe(away);
  // Ctrl+Tab changes the browser tab, and its release reaches the link too.
  await card.dispatchEvent("keyup", { key: "Tab", ctrlKey: true });
  await settle(page);
  expect(await scrolled()).toBe(away);
});
