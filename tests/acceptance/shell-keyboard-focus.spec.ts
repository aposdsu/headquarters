import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  makeAudience,
  makePoster,
  seedAnnouncement,
  toAccountTypes,
} from "./announcements-helpers";
import { officer } from "./closing-helpers";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import { officerWith, openTable } from "./officer-table-helpers";
import {
  makeRequirement,
  openProgress,
  progressScene,
  rowOf,
} from "./reports-helpers";
import {
  makeAccountType,
  makeMany,
  makeMember,
  searchField,
} from "./roster-helpers";
import { SEEDED, needsDatabase, shot } from "./shell-helpers";
import { makeOfficer, searchBox, seedMany, tag } from "./shared-files-helpers";

// Someone using a keyboard must always see where they are: the browser scrolls a
// focused control into view, and it must not stop behind the app bar at the top,
// the tab bar or a form's action bar at the bottom, or a heading row that sticks.
// Only what is painted is measured, so these tests don't care how the room for
// the bars is made.
//
// The sizes are set here rather than taken from the two Playwright projects, so
// each case names the one project it runs in.

needsDatabase();

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const DESKTOP = { width: 1280, height: 800 };
/** A phone on its side or a small window: too short for the bar to stick. */
const SHORT = { width: 390, height: 480 };

const onlyIn = (project: "phone" | "desktop") =>
  test.skip(test.info().project.name !== project, `Runs once, in ${project}`);

/** Resolves once neither the page nor the focused control has moved for a few frames. */
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const place = () => {
          const box = document.activeElement?.getBoundingClientRect();
          return `${window.scrollY} ${box?.left} ${box?.top}`;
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

/** The focused control, and every bar painted over part of it. */
const focusedStop = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const w = window as unknown as { lastStop?: Element | null };
    const repeated = w.lastStop === el;
    w.lastStop = el;
    const atBody = !el || el === document.body;
    const name = (
      el?.getAttribute("aria-label") ||
      el?.innerText ||
      (el as HTMLInputElement | null)?.labels?.[0]?.innerText ||
      el?.getAttribute("name") ||
      el?.tagName ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const none = {
      inMain: false,
      atBody,
      name,
      repeated,
      covered: [] as string[],
    };
    if (!el || atBody || !el.closest("main")) return none;

    const pinned = [...document.querySelectorAll<HTMLElement>("body *")].filter(
      (node) => {
        const style = getComputedStyle(node);
        if (style.position !== "fixed" && style.position !== "sticky")
          return false;
        const box = node.getBoundingClientRect();
        return (
          style.visibility === "visible" && box.width > 0 && box.height > 0
        );
      },
    );
    // A control that is part of a bar moves with it, so it can't be behind it.
    if (pinned.some((bar) => bar.contains(el)))
      return { ...none, inMain: true };

    // A visually hidden input shows its focus on its label.
    let box = el.getBoundingClientRect();
    const label = (el as HTMLInputElement).labels?.[0];
    if ((box.width < 2 || box.height < 2) && label)
      box = label.getBoundingClientRect();

    // The room left between the bars that are stuck to the top and bottom now.
    let top = 0;
    let bottom = window.innerHeight;
    for (const bar of pinned) {
      const style = getComputedStyle(bar);
      const at = bar.getBoundingClientRect();
      if (at.width < window.innerWidth / 2) continue;
      // A column that sticks only sideways takes no room at the top or bottom,
      // however wide it is. Counted as bars, its cells would leave no room, and
      // then nothing would be measured.
      if (
        style.position === "sticky" &&
        style.top === "auto" &&
        style.bottom === "auto"
      )
        continue;
      if (style.position === "sticky" && at.top > parseFloat(style.top) + 1)
        continue;
      if (at.top < window.innerHeight / 2) top = Math.max(top, at.bottom);
      else bottom = Math.min(bottom, at.top);
    }
    const fits = box.height <= bottom - top + 1;

    const rect = (r: DOMRect) =>
      `x ${Math.round(r.left)}, y ${Math.round(r.top)} to ${Math.round(r.bottom)}, ${Math.round(r.width)}x${Math.round(r.height)}`;
    const covered: string[] = [];
    for (const bar of fits ? pinned : []) {
      const at = bar.getBoundingClientRect();
      const left = Math.max(box.left, at.left);
      const right = Math.min(box.right, at.right);
      const upper = Math.max(box.top, at.top);
      const lower = Math.min(box.bottom, at.bottom);
      // 1px is rounding.
      if (right - left <= 1 || lower - upper <= 1) continue;
      // Only if the bar is what's painted there, not something under the control.
      const hit = document.elementFromPoint(
        (left + right) / 2,
        (upper + lower) / 2,
      );
      if (!hit || !bar.contains(hit)) continue;
      covered.push(
        `"${name}" (${rect(box)}) is behind <${bar.tagName.toLowerCase()}> "${bar.innerText.replace(/\s+/g, " ").trim().slice(0, 40)}" (${rect(at)})`,
      );
    }
    return { ...none, inMain: true, covered };
  });

/**
 * Presses the key until focus has been through the page's content and left it,
 * and returns how many stops it made there and each one a bar covered.
 */
async function walk(page: Page, key: "Tab" | "Shift+Tab", where: string) {
  const failures = new Set<string>();
  let stops = 0;
  let stuck = 0;
  let last = "";
  const next = async () => {
    await page.keyboard.press(key);
    await settle(page);
    return focusedStop(page);
  };
  for (let press = 0; press < 600; press++) {
    let stop = await next();
    // Past the browser's last control focus rests on <body> too, but the next
    // press then starts the page again, outside the content. Landing back in the
    // content means focus was dropped in the middle of it.
    if (stop.atBody && stops > 0) {
      stop = await next();
      if (stop.inMain)
        failures.add(
          `${where}, ${key}: focus dropped to <body> after "${last}", in the middle of the page`,
        );
    }
    if (!stop.inMain) {
      if (stops > 0) return { stops, failures: [...failures] };
      continue;
    }
    stops++;
    last = stop.name;
    // A date field takes several presses; a control that keeps focus never ends.
    stuck = stop.repeated ? stuck + 1 : 0;
    expect(stuck, `${where}: ${key} moves on from each control`).toBeLessThan(
      15,
    );
    for (const found of stop.covered)
      failures.add(`${where}, ${key}: ${found}`);
  }
  throw new Error(`${where}: ${key} never left the page's content.`);
}

/** Tabs from the title to the end of the content, then back to its start. */
async function thereAndBack(page: Page, where: string, atLeast: number) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.getElementById("page-title")!.focus({ preventScroll: true });
  });
  const down = await walk(page, "Tab", where);
  const up = await walk(page, "Shift+Tab", where);
  expect(down.stops, `${where}: controls reached`).toBeGreaterThanOrEqual(
    atLeast,
  );
  expect(up.stops, `${where}: controls reached going back`).toBeGreaterThan(
    atLeast - 1,
  );
  return [...down.failures, ...up.failures];
}

const scrolls = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight,
  );

/** Manage shared files showing only forty files of the test's own. */
async function longList(page: Page, mark: string) {
  await page.goto("/files/manage");
  await searchBox(page).fill(mark);
  // The unsearched list can hold forty files too. The address changes when the
  // searched one is on screen, which is also when the page scrolls to the top.
  await expect(page).toHaveURL(new RegExp(`[?&]q=${mark}`));
  await expect(
    page
      .getByRole("main")
      .getByRole("button", { name: new RegExp(`^More for .* ${mark}$`) }),
  ).toHaveCount(40);
}

async function officerWithFiles(mark: string) {
  const officer = await makeOfficer(`Keys${mark}`);
  await seedMany(40, officer.id, "Minutes", mark);
  return officer;
}

test("Confirm tabbing down and back up a long file list on a phone and a tablet never leaves the focused control behind a bar", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  test.slow();
  const mark = tag();
  await signIn(context, (await officerWithFiles(mark)).email);

  const failures: string[] = [];
  for (const size of [PHONE, TABLET]) {
    await page.setViewportSize(size);
    await longList(page, mark);
    expect(await scrolls(page), "the list is long").toBeGreaterThan(500);
    const where = `Manage shared files at ${size.width}x${size.height}`;
    failures.push(...(await thereAndBack(page, where, 40)));
  }
  await shot(page, testInfo, "focus-file-list");
  expect(failures, failures.join("\n")).toEqual([]);
});

test("Confirm tabbing through the notification settings on a phone and a tablet never leaves the focused checkbox behind a bar or a sticky heading row", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  test.slow();
  const officer = await makeOfficer(`Keys${tag()}`);
  await signIn(context, officer.email);

  const failures: string[] = [];
  // In a short window the heading row sticks to the very top instead.
  for (const size of [PHONE, TABLET, SHORT]) {
    await page.setViewportSize(size);
    await page.goto("/settings/notifications");
    await expect(
      page.getByRole("main").getByRole("checkbox").first(),
    ).toBeVisible();
    const where = `Notification settings at ${size.width}x${size.height}`;
    failures.push(...(await thereAndBack(page, where, 6)));
  }
  await shot(page, testInfo, "focus-notification-settings");
  expect(failures, failures.join("\n")).toEqual([]);
});

test("Confirm tabbing through the new event form on a phone and a tablet never leaves the focused field behind the app bar, the action bar or the tab bar", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  test.slow();
  await signIn(context, SEEDED.exec);

  const failures: string[] = [];
  // A short window leaves the least room above the bars at the bottom.
  for (const size of [PHONE, TABLET, SHORT]) {
    await page.setViewportSize(size);
    await page.goto("/events/new");
    await expect(
      page.getByRole("heading", { level: 1, name: "New event" }),
    ).toBeVisible();
    expect(await scrolls(page), "the form is long").toBeGreaterThan(0);
    const where = `New event at ${size.width}x${size.height}`;
    failures.push(...(await thereAndBack(page, where, 10)));
  }
  await shot(page, testInfo, "focus-new-event");
  expect(failures, failures.join("\n")).toEqual([]);
});

/** A saved members report that lists only the members whose name holds `search`. */
async function membersReport(by: { id: string }, search: string) {
  const actions: Record<string, unknown> = await import(
    /* @vite-ignore */ "../../server/actions/reports.ts"
  );
  const saveReport = actions.saveReport as (
    ...args: unknown[]
  ) => Promise<{ ok: boolean; data: { id: string } }>;
  const before = process.env.APP_SWITCHES;
  process.env.APP_SWITCHES = "on";
  try {
    const saved = await saveReport(
      getDb(),
      { memberId: by.id },
      {
        name: `Keys ${search}`,
        subject: "members",
        term: "current",
        columns: ["name", "email"],
        filters: {
          rows: [{ column: "name", condition: "contains", value: search }],
        },
        view: "table",
        shared: false,
      },
    );
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    return saved.data.id;
  } finally {
    if (before === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = before;
  }
}

test("Confirm tabbing through a long report on a phone never leaves the focused control behind the app bar or the report's sticky rows", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  test.slow();
  const mark = tag();
  const viewer = await officer(`Keys${mark}`, "view-reports");
  const type = await makeAccountType(`Keys type ${mark}`);
  const listed = `Row${mark}`;
  await makeMany(listed, 30, type.id);
  const report = await membersReport(viewer, listed);
  await signIn(context, viewer.email);

  const failures: string[] = [];
  // In a short window the app bar scrolls away, and the report's own rows
  // stick at other heights.
  for (const size of [PHONE, SHORT]) {
    await page.setViewportSize(size);
    await page.goto(`/reports/${report}`);
    await expect(
      page.getByRole("main").getByRole("link", { name: new RegExp(listed) }),
    ).toHaveCount(30);
    expect(await scrolls(page), "the report is long").toBeGreaterThan(500);
    const where = `A members report at ${size.width}x${size.height}`;
    failures.push(...(await thereAndBack(page, where, 30)));
  }
  await shot(page, testInfo, "focus-report");
  expect(failures, failures.join("\n")).toEqual([]);
});

/** Tabs out of a field whose list is open and long enough to scroll. */
async function tabOutOfList(page: Page, field: Locator, next: Locator) {
  // Until the page's script runs, a field can be a plain one with no list.
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await field.focus();
  await expect(field).toHaveAttribute("aria-expanded", "true");
  const list = page.locator(
    `[id="${await field.getAttribute("aria-controls")}"]`,
  );
  await expect
    .poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight), {
      message: "the list is long enough to scroll",
    })
    .toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  // The list is gone before focus is read: a list that had taken focus would
  // leave it on <body> as it closed.
  await expect(list).toBeHidden();
  await expect(next, "Tab lands on the next control").toBeFocused();
}

test("Confirm Tab from a field with a long list open moves to the next control, never to nowhere", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("desktop");
  await page.setViewportSize(DESKTOP);
  const mark = tag();
  // Enough people and classes that both lists have to scroll. The leaderboards
  // list only members who hold an account type this term.
  const type = await makeAccountType(`Keys list ${mark}`);
  for (let i = 0; i < 8; i++) {
    const member = await makeMember({
      lastName: `List${i}${mark}`,
      typeId: type.id,
    });
    // Years nobody's class falls in, so no other test's class list is touched.
    await getDb().$client.query(
      "update members set imported_pnm_class = $2 where id = $1",
      [member.id, `Fall ${1900 + i}`],
    );
  }
  await makeRequirement(`Keys ${mark}`, "hours");
  const main = page.getByRole("main");

  await signIn(context, SEEDED.exec);
  await page.goto("/events/new");
  await tabOutOfList(
    page,
    main.getByRole("combobox", { name: "Start time", exact: true }),
    main.getByRole("combobox", { name: "End time", exact: true }),
  );

  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await page.goto("/admin/audit");
  await tabOutOfList(
    page,
    main.getByRole("combobox", { name: "Person", exact: true }),
    main.getByRole("combobox", { name: "Kind of change", exact: true }),
  );

  await page.goto("/leaderboards");
  await main.getByRole("button", { name: /^Filter/ }).click();
  await tabOutOfList(
    page,
    page.getByRole("combobox", { name: "PNM class", exact: true }),
    page.getByRole("checkbox", { name: "Group by PNM class" }),
  );
  await shot(page, testInfo, "tab-out-of-a-list");
});

/** The top of the element settles this far below the top of the window. */
async function expectTopAt(target: Locator, y: number, message: string) {
  await expect
    .poll(
      () =>
        target.evaluate(
          (el, y) => Math.abs(el.getBoundingClientRect().top - y) <= 2,
          y,
        ),
      { message: `${message}: its top is ${y}px down the window` },
    )
    .toBe(true);
}

test("Confirm a link to a section of the Help page puts its heading clear of the app bar with no extra gap", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, (await makeOfficer(`Keys${tag()}`)).email);
  const sizes = testInfo.project.name === "phone" ? [PHONE, TABLET] : [DESKTOP];
  for (const size of sizes) {
    await page.setViewportSize(size);
    // Leave first: the same address again would only move within the page.
    await page.goto("/about");
    await page.goto("/help#progress");
    const heading = page.getByRole("heading", {
      level: 2,
      name: "Checking your progress",
      exact: true,
    });
    await expectTopAt(heading, 72, `Help at ${size.width}x${size.height}`);
  }
  await shot(page, testInfo, "help-section-clear-of-bar");
});

test("Confirm a link to one announcement puts it clear of the app bar", async ({
  context,
  page,
}, testInfo) => {
  const mark = tag();
  const poster = await makePoster();
  // Readers of their own, so no other test sees these.
  const { type, readers } = await makeAudience("Keys");
  const post = (title: string) =>
    seedAnnouncement(poster, {
      text: [title, mark, "Bring", "your", "pin", "and", "badge."].join("\n"),
      audience: toAccountTypes(type),
    });
  // Newest first: older ones below the linked one so it can reach the top, and
  // newer ones above so it has to be scrolled to.
  for (let i = 0; i < 8; i++) await post(`Older ${i}`);
  const linked = await post("Linked");
  for (let i = 0; i < 3; i++) await post(`Newer ${i}`);
  await signIn(context, readers[0]!.email);

  const sizes = testInfo.project.name === "phone" ? [PHONE, TABLET] : [DESKTOP];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.goto("/about");
    await page.goto(`/announcements#announcement-${linked}`);
    const row = page
      .getByRole("main")
      .getByRole("listitem")
      .filter({ hasText: "Linked" })
      .filter({ hasText: mark });
    await expectTopAt(row, 64, `Announcement at ${size.width}x${size.height}`);
  }
  await shot(page, testInfo, "announcement-clear-of-bar");
});

test("Confirm where the app bar doesn't stick, on desktop and in a short window, going back with Shift+Tab leaves no room for a bar at the top", async ({
  context,
  page,
}, testInfo) => {
  const mark = tag();
  await signIn(context, (await officerWithFiles(mark)).email);
  await page.setViewportSize(
    testInfo.project.name === "phone" ? SHORT : DESKTOP,
  );
  await longList(page, mark);

  const target = page
    .getByRole("main")
    .getByRole("button", { name: `More for Minutes020 ${mark}`, exact: true });
  const top = () => target.evaluate((el) => el.getBoundingClientRect().top);
  /** Focus moves past the control, then the window moves so its top is at `y`. */
  const leaveItAt = async (y: number) => {
    await target.focus();
    await page.keyboard.press("Tab");
    await settle(page);
    await target.evaluate(
      (el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y),
      y,
    );
  };

  // Half above the window: it is scrolled to the very top.
  await leaveItAt(-(await target.boundingBox())!.height / 2);
  await page.keyboard.press("Shift+Tab");
  await expect(target).toBeFocused();
  await settle(page);
  expect(
    Math.abs(await top()),
    "the control stops at the top of the window",
  ).toBeLessThanOrEqual(1);

  // Already in view just under the top: nothing moves.
  await leaveItAt(4);
  const before = await page.evaluate(() => window.scrollY);
  await page.keyboard.press("Shift+Tab");
  await expect(target).toBeFocused();
  await settle(page);
  expect(
    await page.evaluate(() => window.scrollY),
    "a control already in view doesn't move the page",
  ).toBe(before);
  await shot(page, testInfo, "no-room-for-a-bar");
});

/**
 * Which of the app bar's visible controls has focus. Some are hidden at each
 * width, and the page's own content can have headers, so only the first counts.
 */
const barFocus = (page: Page) =>
  page.evaluate(() => {
    const controls = [
      ...document
        .querySelector("header")!
        .querySelectorAll<HTMLElement>("a[href], button"),
    ].filter((c) => c.checkVisibility() && c.getBoundingClientRect().width > 0);
    return {
      at: controls.indexOf(document.activeElement as HTMLElement),
      count: controls.length,
      y: window.scrollY,
    };
  });

/** A point on the app bar with no control under it. */
const emptySpotOnBar = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector("header")!;
    const box = bar.getBoundingClientRect();
    const y = box.top + box.height / 2;
    // From the middle out to the right, well away from the first control.
    for (let x = window.innerWidth / 3; x < window.innerWidth; x += 4) {
      const hit = document.elementFromPoint(x, y);
      if (hit && bar.contains(hit) && !hit.closest("a, button"))
        return { x, y };
    }
    return null;
  });

/**
 * Tabs from a table's first heading to past its last control and back, and
 * returns the headings reached, everything the name column covered, and whether
 * the first heading showed when focus came back to it. A control partly past the
 * window's right edge is left where the browser puts it, so that isn't checked.
 */
async function acrossTable(page: Page, where: string) {
  const first = page.getByRole("main").locator("table thead button").first();
  await first.focus();
  const headings = new Set<string>();
  const failures = new Set<string>();
  let nameShows = false;

  for (const key of ["Tab", "Shift+Tab"] as const) {
    let inTable = true;
    for (let press = 0; inTable && press < 400; press++) {
      await page.keyboard.press(key);
      await settle(page);
      const at = await page.evaluate(() => {
        const el = document.activeElement!;
        const box = el.getBoundingClientRect();
        const heading = el.closest("main table thead");
        return {
          inTable: !!el.closest("main table"),
          heading: heading ? (el.textContent ?? "").trim() : null,
          first: el === heading?.querySelector("button"),
          painted: el.contains(
            document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            ),
          ),
        };
      });
      inTable = at.inTable;
      if (!inTable) continue;
      if (at.heading) headings.add(at.heading);
      if (key === "Shift+Tab" && at.first) nameShows = at.painted;
      for (const found of (await focusedStop(page)).covered)
        if (/ is behind <t[hd]>/.test(found))
          failures.add(`${where}, ${key}: ${found}`);
    }
    expect(inTable, `${where}: ${key} leaves the table`).toBe(false);
  }
  return { headings: [...headings], failures: [...failures], nameShows };
}

test("Confirm moving along the app bar's controls with the keyboard leaves a scrolled page where it was", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  const mark = tag();
  await signIn(context, (await officerWithFiles(mark)).email);

  const moved: string[] = [];
  for (const size of [PHONE, TABLET]) {
    await page.setViewportSize(size);
    await longList(page, mark);
    await page.evaluate(() => window.scrollTo(0, 600));
    await settle(page);
    const start = (await barFocus(page)).y;
    expect(start, "the page is scrolled down").toBeGreaterThan(500);

    const spot = await emptySpotOnBar(page);
    expect(spot, "the bar has an empty part").not.toBeNull();
    await page.mouse.click(spot!.x, spot!.y);
    const { count } = await barFocus(page);
    expect(count, "controls on the bar").toBeGreaterThan(2);

    const press = async (key: "Tab" | "Shift+Tab", to: number) => {
      await page.keyboard.press(key);
      await settle(page);
      const now = await barFocus(page);
      expect(now.at, `${key} moves along the bar's controls`).toBe(to);
      if (Math.abs(now.y - start) > 1)
        moved.push(
          `${size.width}x${size.height}, ${key} to the bar's control ${to + 1} of ${count}: the page moved from ${start} to ${now.y}`,
        );
    };
    // A click on the bar itself starts Tab again at the bar's first control,
    // wherever along the bar it was.
    for (let i = 0; i < count; i++) await press("Tab", i);
    for (let i = count - 2; i >= 0; i--) await press("Shift+Tab", i);
  }
  await shot(page, testInfo, "bar-controls-on-a-scrolled-page");
  expect(moved, moved.join("\n")).toEqual([]);
});

test("Confirm tabbing through the column headings on Manage members on a phone never leaves the focused heading behind the Name column", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  await page.setViewportSize(PHONE);
  const mark = tag();
  const roster = await officerWith("manage-the-roster");
  for (let i = 0; i < 3; i++) await makeMember({ lastName: `Head${i}${mark}` });
  await signIn(context, roster.email);
  await openTable(page, mark);
  await expect(
    page.getByRole("main").getByRole("link", { name: new RegExp(mark) }),
  ).toHaveCount(3);

  const across = await acrossTable(page, "Manage members");
  await shot(page, testInfo, "column-headings");
  expect(across.headings).toEqual(
    expect.arrayContaining(["Position", "Email", "Phone"]),
  );
  expect(across.failures, across.failures.join("\n")).toEqual([]);
  expect(across.nameShows, "tabbing back to Name shows Name").toBe(true);
});

test("Confirm tabbing across the progress report and who owes dues on a phone never leaves the focused control behind the name column", async ({
  context,
  page,
}, testInfo) => {
  onlyIn("phone");
  test.slow();
  await page.setViewportSize(PHONE);
  const main = page.getByRole("main");

  const scene = await progressScene();
  const viewer = await officer(`Keys${scene.t}`, "view-reports");
  await signIn(context, viewer.email);
  await openProgress(page, scene.t);
  await expect(rowOf(page, scene.behind)).toHaveCount(1);
  const progress = await acrossTable(page, "Member progress");

  const mark = tag();
  const type = await makeAccountType(`Keys dues ${mark}`);
  const treasurer = await makeTreasurer(`Keys${mark}`);
  for (let i = 0; i < 3; i++)
    await makeMember({ lastName: `Owes${i}${mark}`, typeId: type.id });
  await arrangeDues(treasurer, type.id, "85.00");
  await context.clearCookies();
  await signIn(context, treasurer.email);
  await page.goto("/money");
  await searchField(page).fill(mark);
  // The three members who owe, and no one else.
  await expect(main.getByRole("table").getByRole("link")).toHaveCount(3);
  const owes = await acrossTable(page, "Who owes dues");

  await shot(page, testInfo, "name-column-in-reports");
  for (const table of [progress, owes])
    expect(table.headings.length, "headings reached").toBeGreaterThan(2);
  const failures = [...progress.failures, ...owes.failures];
  expect(failures, failures.join("\n")).toEqual([]);
});
