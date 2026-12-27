import type { Locator, Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { getDb } from "../../server/db/index.ts";
import {
  credits,
  events,
  eventSignUps,
  hiddenChapterCalendars,
  memberPreferences,
  requirements,
  requirementTargets,
  requirementTerms,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "../../server/db/schema.ts";
import { dayDate } from "../../lib/term-dates.ts";
import { termForToday } from "../../server/terms.ts";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import {
  closeFilter,
  makeCalendar,
  openFilter,
  untick,
} from "./events-calendar-helpers";
import { execMemberId } from "./events-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";
import { click, control, isPhone, needsDatabase, shot } from "./shell-helpers";
import { formTasksInEveryState } from "./form-row-helpers";
import { makeOfficer } from "./task-forms-helpers";

// The home page built from blocks, screens: the blocks and their starting
// order, the two columns, Customize home (move, hide, reset, keyboard, drag,
// the last block, kept for the member on every device), the empty states and
// the two event blocks. What depends on one member having a switch off, the
// preference's rules and the order the server works out are in
// home-blocks.test.ts (the e2e servers force every switch on); Home with the
// switches off is in home-blocks.switches-off.spec.ts, and the Recently shared
// files box (chapter-wide files) is in home-blocks.alone.spec.ts. My progress's
// own rows and Sort menu are in member-progress.spec.ts and progress-details.spec.ts.
//
// Every test makes its own account type and member, so a saved order never
// reaches another test, and the member's choices are read back from
// member_preferences ("home-blocks": { order, hidden } of block ids).
//
// What the tests expect on screen (from the design):
// - a block is a box (<section>) with its name as a heading: "My progress",
//   "Announcements", "My tasks", "What I owe", "My upcoming events", "Events
//   you can sign up for", "Recently shared files". The blocks fill two equal columns on desktop, alternating left
//   and right in order, and one column on a phone. Positions are measured
//   from the boxes themselves, never from their classes;
// - the header line shows the current term and "Week N of M", with a button
//   named "Customize" on desktop and an icon button named "Customize home" (36px)
//   on a phone, on its right;
// - Customize home is a dialog (a sheet on a phone) with the title "Customize
//   home" and one row per block, in the order: a button "Reorder <block>"
//   (a drag handle: Space picks it up, the arrows move it, Space puts it
//   down), the block's name, a switch "Show <block>", and a button "More for
//   <block>" whose menu has "Move up" and "Move down" (the first row has no
//   "Move up", the last no "Move down"). The footer has "Reset to the
//   starting order" and "Done". The only block still shown has its switch
//   disabled, with the hint "Keep at least one block on your home page.";
// - the event blocks' rows are list items holding a link to the event page,
//   at most 5, then a link named "See all" to Events; the Signed up label is
//   on My upcoming events' rows, and the spots ("Service 3h · 2 of 4 spots":
//   the credit's requirement and hours, then spots taken of the limit, left out
//   when there is no limit) on Events you can sign up for's;
// - My tasks has a counter of the open tasks and a "See all" link to
//   Requirements in its header, and at most 5 task rows (list items) as on
//   Requirements: a checkbox named after the task, a link to the task, "Due
//   Fri, Mar 19" or "Was due ... · Closes ...", overdue first;
// - What I owe's rows are links to What I owe with the due date and amount.

needsDatabase();

const BLOCKS = [
  { id: "my-progress", name: "My progress" },
  { id: "announcements", name: "Announcements" },
  { id: "my-tasks", name: "My tasks" },
  { id: "what-i-owe", name: "What I owe" },
  { id: "upcoming-events", name: "My upcoming events" },
  { id: "events-to-sign-up", name: "Events you can sign up for" },
  { id: "shared-files", name: "Recently shared files" },
] as const;
const STARTING = BLOCKS.map((b) => b.name);
const IDS = BLOCKS.map((b) => b.id);
const idOf = (name: string) => BLOCKS.find((b) => b.name === name)!.id;

const MAIN = (page: Page) => page.getByRole("main");

/** A block: the box that holds a heading with its name. */
const block = (page: Page, name: string) =>
  MAIN(page)
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name, exact: true }),
    })
    .last();

// ---- a member of their own -------------------------------------------------

async function newMember(over: { owing?: number } = {}) {
  const t = tag();
  const type = await makeAccountType(`Home type ${t}`);
  const member = await makeMember({
    lastName: `Home${t}`,
    signIn: true,
    typeId: type.id,
  });
  const db = getDb();
  const owed: string[] = [];
  for (let i = 0; i < (over.owing ?? 0); i++) {
    const name = `Owed ${String.fromCharCode(97 + i)} ${t}`;
    const [r] = await db
      .insert(requirements)
      .values({ name, color: "green", kind: "hours" })
      .returning({ id: requirements.id });
    await db
      .insert(requirementTerms)
      .values({ requirementId: r!.id, termId: THIS_TERM });
    await db.insert(requirementTargets).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      accountTypeId: type.id,
      amount: 6000,
    });
    await db.insert(credits).values({
      requirementId: r!.id,
      termId: THIS_TERM,
      memberId: member.id,
      amount: 60,
    });
    owed.push(name);
  }
  return { t, type, member, owed };
}

/** What the member has saved for their home page; the starting choices when nothing is saved. */
async function saved(memberId: string) {
  const [row] = await getDb()
    .select({ value: memberPreferences.value })
    .from(memberPreferences)
    .where(
      and(
        eq(memberPreferences.memberId, memberId),
        eq(memberPreferences.name, "home-blocks"),
      ),
    );
  return (row?.value ?? { order: IDS, hidden: [] }) as {
    order: string[];
    hidden: string[];
  };
}

// ---- where the blocks are --------------------------------------------------

type Box = {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Every block on the page and where its box is. A block's box is the
 * largest element around its heading that holds no other block's heading, so
 * this doesn't depend on how the page is built.
 */
function boxes(page: Page): Promise<Box[]> {
  return page.evaluate((names) => {
    // Only the page's own headings: a dialog over it lists the blocks too.
    const page = document.querySelector("main") ?? document.body;
    const heads = [...page.querySelectorAll("h1,h2,h3,h4,h5,h6")].flatMap(
      (el) => {
        const text = (el.textContent ?? "").trim();
        const name = names.find((n) => text === n || text.startsWith(`${n} `));
        return name && (el as HTMLElement).checkVisibility()
          ? [{ el, name }]
          : [];
      },
    );
    return heads.map(({ el, name }) => {
      let box: Element = el;
      while (
        box.parentElement &&
        box.parentElement !== document.body &&
        heads.filter((h) => box.parentElement!.contains(h.el)).length === 1
      ) {
        box = box.parentElement;
      }
      const r = box.getBoundingClientRect();
      return {
        name,
        x: r.x,
        y: r.y + window.scrollY,
        width: r.width,
        height: r.height,
      };
    });
  }, STARTING as string[]);
}

const byTop = (a: Box, b: Box) => a.y - b.y;

/** One column or two: the blocks' columns, left to right, each from top to bottom. */
function columns(all: Box[]): Box[][] {
  const left = Math.min(...all.map((b) => b.x));
  const first = all.filter((b) => Math.abs(b.x - left) < 2).sort(byTop);
  const rest = all.filter((b) => Math.abs(b.x - left) >= 2).sort(byTop);
  return rest.length ? [first, rest] : [first];
}

/** The blocks in order: top to bottom on a phone; left, right, left, right on desktop. */
function reading(all: Box[]): string[] {
  const [a = [], b = []] = columns(all);
  const out: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]!.name);
    if (b[i]) out.push(b[i]!.name);
  }
  return out;
}

const order = (page: Page) =>
  expect.poll(async () => reading(await boxes(page)), { timeout: 15_000 });

/** Opens Home and waits for these blocks to be on it. */
async function openHome(page: Page, names: readonly string[] = STARTING) {
  await page.goto("/");
  for (const name of names) {
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  }
}

// ---- Customize home --------------------------------------------------------

const customizeButton = (page: Page) =>
  isPhone(page)
    ? page.getByRole("button", { name: "Customize home" })
    : page.getByRole("button", { name: "Customize", exact: true });

async function openCustomize(page: Page) {
  await click(customizeButton(page));
  const dialog = page.getByRole("dialog", { name: "Customize home" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The block names in the dialog's rows, top to bottom. */
const rows = (dialog: Locator) =>
  dialog
    .getByRole("switch")
    .evaluateAll((els) =>
      els.map((el) =>
        (el.getAttribute("aria-label") ?? "").replace(/^Show /, ""),
      ),
    );

const dialogOrder = (dialog: Locator) =>
  expect.poll(() => rows(dialog), { timeout: 10_000 });

const showSwitch = (dialog: Locator, name: string) =>
  dialog.getByRole("switch", { name: `Show ${name}`, exact: true });

async function setShown(dialog: Locator, name: string, shown: boolean) {
  const toggle = showSwitch(dialog, name);
  if ((await toggle.isChecked()) !== shown) await click(toggle);
  await expect(toggle).toBeChecked({ checked: shown });
}

async function moveWithMenu(
  page: Page,
  dialog: Locator,
  name: string,
  way: "Move up" | "Move down",
) {
  await click(dialog.getByRole("button", { name: `More for ${name}` }));
  await click(page.getByRole("menuitem", { name: way }));
}

/** Presses the handle with the mouse and drags it onto where `onto` is. */
async function drag(page: Page, handle: Locator, onto: Locator) {
  // On a phone the sheet is still sliding in when it first shows; hovering
  // waits until the handle has stopped moving, so the boxes read next are the
  // final ones.
  await handle.hover();
  const from = (await handle.boundingBox())!;
  const to = (await onto.boundingBox())!;
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // A few pixels first, so the drag starts before it travels.
  await page.mouse.move(x, y - 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 - 10, {
    steps: 20,
  });
  await page.mouse.up();
}

async function done(dialog: Locator) {
  await click(dialog.getByRole("button", { name: "Done", exact: true }));
  await expect(dialog).toBeHidden();
}

// ---- tests: the blocks ------------------------------------------------------

test("Confirm a member who hasn't customized sees My progress, Announcements, My tasks, What I owe, My upcoming events, Events you can sign up for and Recently shared files, in that order", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);

  await order(page).toEqual(STARTING);
  await shot(page, testInfo, "home-starting-order");
});

test("Confirm the header line names the current term and its week, with the Customize button on its right", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);

  const term = await termForToday(getDb());
  const main = MAIN(page);
  // The exact week can't be pinned here, so only its shape is asserted.
  const week = main.getByText(/Week \d+ of \d+/);
  await expect(week).toBeVisible();
  await expect(main.getByText(term!.name).first()).toBeVisible();

  const button = customizeButton(page);
  await expect(button).toBeVisible();
  const [line, target] = [
    (await week.boundingBox())!,
    (await button.boundingBox())!,
  ];
  expect(
    target.x,
    "Customize sits to the right of the term line",
  ).toBeGreaterThan(line.x + line.width - 1);
  expect(
    Math.abs(target.y + target.height / 2 - (line.y + line.height / 2)),
    "on the same line",
  ).toBeLessThan(24);
  if (isPhone(page)) {
    // An icon button with no word on it, 36px square.
    expect(target.width).toBeCloseTo(36, 0);
    expect(target.height).toBeCloseTo(36, 0);
    await expect(
      page.getByRole("button", { name: "Customize", exact: true }),
    ).toHaveCount(0);
  } else {
    await expect(button).toHaveText(/Customize/);
    await expect(
      page.getByRole("button", { name: "Customize home" }),
    ).toHaveCount(0);
  }
  await shot(page, testInfo, "home-header-line");
});

test("Confirm the blocks fill one column on a phone and two equal columns on desktop, alternating left and right in order, each column stacking its own blocks", async ({
  context,
  page,
}, testInfo) => {
  // Three requirements make My progress taller than Announcements, so a
  // layout that lines the second row up under the taller block is caught.
  const s = await newMember({ owing: 3 });
  await signIn(context, s.member.email);
  await openHome(page);
  for (const name of s.owed) {
    await expect(MAIN(page).getByText(name, { exact: true })).toBeVisible();
  }

  const problems = (all: Box[]) => {
    const found: string[] = [];
    const close = (a: number, b: number, what: string, gap = 1.5) => {
      if (Math.abs(a - b) > gap) found.push(`${what}: ${a} against ${b}`);
    };
    const at = (name: string) => all.find((b) => b.name === name);
    if (all.length !== STARTING.length)
      return [`${all.length} blocks on the page, not ${STARTING.length}`];
    const stack = STARTING.map((n) => at(n)!);
    const [mp, an, tasks, owe, up, sign, files] = stack as [
      Box,
      Box,
      Box,
      Box,
      Box,
      Box,
      Box,
    ];
    if (isPhone(page)) {
      stack.forEach((b, i) => {
        close(b.x, stack[0]!.x, `${b.name} is in the same column`);
        close(b.width, stack[0]!.width, `${b.name} is as wide as the first`);
        if (i > 0) {
          const above = stack[i - 1]!;
          close(
            b.y,
            above.y + above.height + 16,
            `${b.name} is 16px under ${above.name}`,
          );
        }
      });
      return found;
    }
    const [left, right] = [
      [mp, tasks, up, files],
      [an, owe, sign],
    ] as [Box[], Box[]];
    for (const [column, label] of [
      [left, "left"],
      [right, "right"],
    ] as const) {
      column.forEach((b, i) => {
        close(b.x, column[0]!.x, `${b.name} is in the ${label} column`);
        if (i > 0) {
          const above = column[i - 1]!;
          close(
            b.y,
            above.y + above.height + 24,
            `${b.name} is 24px under ${above.name}, with no hole`,
          );
        }
      });
    }
    if (right[0]!.x <= left[0]!.x + left[0]!.width) {
      found.push("the second column is not to the right of the first");
    }
    for (const b of all) {
      close(b.width, mp.width, `${b.name} is as wide as My progress`);
    }
    close(
      right[0]!.x,
      left[0]!.x + left[0]!.width + 24,
      "the columns are 24px apart",
    );
    close(right[0]!.y, left[0]!.y, "both columns start at the same height");
    return found;
  };
  await expect
    .poll(async () => problems(await boxes(page)), { timeout: 15_000 })
    .toEqual([]);
  await shot(page, testInfo, "home-columns");
});

test("Confirm each block with nothing in it shows its own empty state, and Browse events in My upcoming events goes to Events", async ({
  context,
  page,
}, testInfo) => {
  // Events you can sign up for isn't here: every member can see the public
  // events other specs make in the shared database, so it is never empty.
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);

  await expect(block(page, "My progress")).toContainText(
    "You don't owe any requirements this term.",
  );
  await expect(block(page, "Announcements")).toContainText("No announcements.");
  await expect(block(page, "My tasks")).toContainText("No tasks right now.");
  await expect(block(page, "What I owe")).toContainText(
    "You don't owe anything.",
  );
  const upcoming = block(page, "My upcoming events");
  await expect(upcoming).toContainText(
    /You['’]re not signed up for anything\./,
  );
  await shot(page, testInfo, "home-empty-states");

  await click(control(upcoming, "Browse events"));
  await expect(page).toHaveURL(/\/events(\?.*)?$/);
});

test("Confirm My progress lists every requirement the member owes with no cap and no Show more, and ends with a link to Requirements", async ({
  context,
  page,
}) => {
  const s = await newMember({ owing: 8 });
  await signIn(context, s.member.email);
  await openHome(page);

  const progress = block(page, "My progress");
  for (const name of s.owed) {
    await expect(progress.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(
    progress.getByRole("button", { name: /^Show (more|all)/ }),
  ).toHaveCount(0);
  const last = progress.getByRole("link").last();
  await expect(last).toHaveText("See all in Requirements");
  await expect(last).toHaveAttribute("href", "/tasks");
});

// ---- tests: Customize home --------------------------------------------------

test("Confirm Customize home opens with one row per block in the member's order, each with a handle, a Show switch and a More menu, and a footer with Reset to the starting order and Done", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);

  const dialog = await openCustomize(page);
  await expect(
    dialog.getByRole("heading", { name: "Customize home" }),
  ).toBeVisible();
  await dialogOrder(dialog).toEqual(STARTING);
  for (const name of STARTING) {
    await expect(dialog.getByText(name, { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: `Reorder ${name}` }),
    ).toBeVisible();
    await expect(showSwitch(dialog, name)).toBeChecked();
    await expect(
      dialog.getByRole("button", { name: `More for ${name}` }),
    ).toBeVisible();
  }
  await expect(
    dialog.getByRole("button", { name: "Reset to the starting order" }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Done" })).toBeVisible();
  // Nothing is the last block shown yet, so there is nothing to warn about.
  await expect(
    dialog.getByText("Keep at least one block on your home page."),
  ).toHaveCount(0);
  await shot(page, testInfo, "customize-home");

  await done(dialog);
});

test("Confirm Move down in a block's More menu changes the page behind at once and is kept after a reload, the first row has no Move up and the last no Move down", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);

  await click(dialog.getByRole("button", { name: "More for My progress" }));
  await expect(page.getByRole("menuitem", { name: "Move down" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Move up" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const lastName = STARTING.at(-1)!;
  await click(dialog.getByRole("button", { name: `More for ${lastName}` }));
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Move down" })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");

  await moveWithMenu(page, dialog, "Announcements", "Move down");
  const moved = [
    "My progress",
    "My tasks",
    "Announcements",
    "What I owe",
    "My upcoming events",
    "Events you can sign up for",
    "Recently shared files",
  ];
  await dialogOrder(dialog).toEqual(moved);
  // The page behind has changed already, with the dialog still open.
  await order(page).toEqual(moved);
  await shot(page, testInfo, "customize-home-moved");

  await moveWithMenu(page, dialog, "Events you can sign up for", "Move up");
  await order(page).toEqual([
    "My progress",
    "My tasks",
    "Announcements",
    "What I owe",
    "Events you can sign up for",
    "My upcoming events",
    "Recently shared files",
  ]);
  await moveWithMenu(page, dialog, "Events you can sign up for", "Move down");
  await order(page).toEqual(moved);

  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({ order: moved.map(idOf), hidden: [] });
  await done(dialog);

  await page.reload();
  await order(page).toEqual(moved);
  const again = await openCustomize(page);
  await dialogOrder(again).toEqual(moved);
});

/** Holds every save until the test answers it, failed or unanswered. */
async function holdSaves(page: Page) {
  const held: ((how: "failed" | "unanswered") => void)[] = [];
  await page.route("**/*", async (route) => {
    if (!route.request().headers()["next-action"]) return route.fallback();
    const how = await new Promise<"failed" | "unanswered">((answer) =>
      held.push(answer),
    );
    if (how === "unanswered") await route.abort("failed");
    else
      await route.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Internal Server Error",
      });
  });
  return {
    underWay: () => expect.poll(() => held.length).toBe(1),
    answer: (how: "failed" | "unanswered") => held.shift()!(how),
  };
}

test("Confirm a move in Customize home that doesn't save goes back and names the block, in the dialog while it's open and in a toast after it has closed", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const saves = await holdSaves(page);
  const dialog = await openCustomize(page);

  await moveWithMenu(page, dialog, "My tasks", "Move down");
  await saves.underWay();
  saves.answer("failed");
  await expect(
    dialog.getByText("Couldn't move My tasks. Try again.", { exact: true }),
  ).toBeVisible();
  await dialogOrder(dialog).toEqual(STARTING);
  await order(page).toEqual(STARTING);
  await shot(page, testInfo, "customize-home-move-failed");

  await moveWithMenu(page, dialog, "My tasks", "Move down");
  await saves.underWay();
  saves.answer("unanswered");
  await expect(
    dialog.getByText(
      "Couldn't move My tasks. Check your connection and try again.",
      { exact: true },
    ),
  ).toBeVisible();
  await dialogOrder(dialog).toEqual(STARTING);

  // Closed before the answer came: the page says so in a toast.
  await moveWithMenu(page, dialog, "My tasks", "Move down");
  await saves.underWay();
  await done(dialog);
  saves.answer("failed");
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Couldn't move My tasks. Try again." }),
  ).toBeVisible();
  await order(page).toEqual(STARTING);
  expect(await saved(s.member.id)).toEqual({ order: IDS, hidden: [] });
});

test("Confirm the handle moves a block with the keyboard: Space picks it up, the arrow keys move it, Space puts it down", async ({
  context,
  page,
}) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);

  const handle = dialog.getByRole("button", { name: "Reorder My progress" });
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");

  const moved = [
    "Announcements",
    "My tasks",
    "My progress",
    "What I owe",
    "My upcoming events",
    "Events you can sign up for",
    "Recently shared files",
  ];
  await dialogOrder(dialog).toEqual(moved);
  await order(page).toEqual(moved);

  // And back up one with the same handle.
  await handle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  const back = [
    "Announcements",
    "My progress",
    "My tasks",
    "What I owe",
    "My upcoming events",
    "Events you can sign up for",
    "Recently shared files",
  ];
  await dialogOrder(dialog).toEqual(back);
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({ order: back.map(idOf), hidden: [] });
});

test("Confirm dragging a block's handle with the pointer moves it, the page behind follows and it is kept after a reload", async ({
  context,
  page,
}) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);

  // The last block up to the top.
  await drag(
    page,
    dialog.getByRole("button", { name: "Reorder Events you can sign up for" }),
    dialog.getByRole("button", { name: "Reorder My progress" }),
  );
  const moved = [
    "Events you can sign up for",
    "My progress",
    "Announcements",
    "My tasks",
    "What I owe",
    "My upcoming events",
    "Recently shared files",
  ];
  await dialogOrder(dialog).toEqual(moved);
  await order(page).toEqual(moved);
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({ order: moved.map(idOf), hidden: [] });

  await done(dialog);
  await page.reload();
  await order(page).toEqual(moved);
});

test("Confirm hiding a block takes it off Home at once, its row stays in Customize home with its switch off, and it stays hidden after a reload", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);

  await setShown(dialog, "Announcements", false);
  const shown = STARTING.filter((n) => n !== "Announcements");
  await order(page).toEqual(shown);
  // Its row keeps its place, so the member can bring it back.
  await dialogOrder(dialog).toEqual(STARTING);
  await shot(page, testInfo, "customize-home-hidden");
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({ order: IDS, hidden: ["announcements"] });

  await done(dialog);
  await expect(
    page.getByRole("heading", { name: "Announcements", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await order(page).toEqual(shown);
  const again = await openCustomize(page);
  await expect(showSwitch(again, "Announcements")).not.toBeChecked();
  await expect(showSwitch(again, "My progress")).toBeChecked();

  // Showing it again puts it back where its row is.
  await setShown(again, "Announcements", true);
  await order(page).toEqual(STARTING);
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({ order: IDS, hidden: [] });
});

test("Confirm the last block that's shown can't be hidden: its switch is disabled with a hint, and showing another block enables it again", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);
  const hint = dialog.getByText("Keep at least one block on your home page.");

  const keep = "Events you can sign up for";
  for (const name of STARTING.filter(
    (n) => n !== keep && n !== "My upcoming events",
  )) {
    await setShown(dialog, name, false);
  }
  // Two are still shown: either can go, so no hint yet.
  await expect(showSwitch(dialog, keep)).toBeEnabled();
  await expect(showSwitch(dialog, "My upcoming events")).toBeEnabled();
  await expect(hint).toHaveCount(0);

  await setShown(dialog, "My upcoming events", false);
  await expect(showSwitch(dialog, keep)).toBeDisabled();
  await expect(showSwitch(dialog, keep)).toBeChecked();
  await expect(hint).toBeVisible();
  await order(page).toEqual([keep]);
  await shot(page, testInfo, "customize-home-last-block");
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({
      order: IDS,
      hidden: IDS.filter((id) => id !== idOf(keep)),
    });

  // The switch that can't be turned off stays on if it is pressed anyway.
  await showSwitch(dialog, keep).click({ force: true });
  await expect(showSwitch(dialog, keep)).toBeChecked();
  await order(page).toEqual([keep]);

  await setShown(dialog, "My progress", true);
  await expect(hint).toHaveCount(0);
  await expect(showSwitch(dialog, keep)).toBeEnabled();
  await order(page).toEqual(["My progress", keep]);
  await done(dialog);
});

test("Confirm Reset to the starting order puts every block back in its place and shows the hidden ones, and is kept after a reload", async ({
  context,
  page,
}) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);

  await moveWithMenu(page, dialog, "Announcements", "Move down");
  await setShown(dialog, "What I owe", false);
  await order(page).toEqual([
    "My progress",
    "My tasks",
    "Announcements",
    "My upcoming events",
    "Events you can sign up for",
    "Recently shared files",
  ]);

  await click(
    dialog.getByRole("button", { name: "Reset to the starting order" }),
  );
  await dialogOrder(dialog).toEqual(STARTING);
  for (const name of STARTING) {
    await expect(showSwitch(dialog, name)).toBeChecked();
  }
  await order(page).toEqual(STARTING);
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({ order: IDS, hidden: [] });

  await done(dialog);
  await page.reload();
  await order(page).toEqual(STARTING);
});

test("Confirm a member's order and hidden blocks follow them to another browser, and don't change anyone else's home page", async ({
  browser,
  context,
  page,
}) => {
  const s = await newMember();
  const other = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);
  await moveWithMenu(page, dialog, "Announcements", "Move down");
  await setShown(dialog, "What I owe", false);
  const mine = [
    "My progress",
    "My tasks",
    "Announcements",
    "My upcoming events",
    "Events you can sign up for",
    "Recently shared files",
  ];
  await order(page).toEqual(mine);
  await expect
    .poll(() => saved(s.member.id), { timeout: 10_000 })
    .toEqual({
      order: [
        "my-progress",
        "my-tasks",
        "announcements",
        "what-i-owe",
        "upcoming-events",
        "events-to-sign-up",
        "shared-files",
      ],
      hidden: ["what-i-owe"],
    });

  // Another browser, signed in as the same member, has never seen Customize.
  const elsewhere = await browser.newContext();
  try {
    await signIn(elsewhere, s.member.email);
    const there = await elsewhere.newPage();
    await openHome(there, mine);
    await order(there).toEqual(mine);
    const theirs = await openCustomize(there);
    await dialogOrder(theirs).toEqual([
      "My progress",
      "My tasks",
      "Announcements",
      "What I owe",
      "My upcoming events",
      "Events you can sign up for",
      "Recently shared files",
    ]);
    await expect(showSwitch(theirs, "What I owe")).not.toBeChecked();
  } finally {
    await elsewhere.close();
  }

  // Someone else, in a browser of their own, still has the starting order.
  const stranger = await browser.newContext();
  try {
    await signIn(stranger, other.member.email);
    const there = await stranger.newPage();
    await openHome(there);
    await order(there).toEqual(STARTING);
  } finally {
    await stranger.close();
  }
});

// ---- tests: the event blocks ---------------------------------------------------

const HOUR = 3_600_000;

/** A wall-clock time in the chapter's time zone, this many hours from now (negative: ago). */
async function wall(hours: number) {
  const { timeZone } = await getChapterSettings(getDb());
  return formatChapterTime(
    new Date(Date.now() + hours * HOUR),
    timeZone,
    "yyyy-MM-dd'T'HH:mm",
  );
}

/**
 * A member who can see events made for their own account type only, and a way
 * to make those events. The event blocks show the next 5 events soonest
 * first, and every public event other specs make is open to every member, so
 * these events started days ago and are still on (not ended): they come
 * before any other event, and nobody else's account type can see them.
 */
async function eventsWorld() {
  const s = await newMember();
  const elsewhere = await makeAccountType(`Home elsewhere ${s.t}`);
  const db = getDb();
  const organiser = { memberId: await execMemberId() };
  const requirementName = `Service ${s.t}`;
  const requirement = await createRequirement(db, organiser, {
    name: requirementName,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));

  const make = async (
    label: string,
    over: {
      /** Hours from now the event starts (negative: it already has). */
      starts: number;
      ends?: number;
      limit?: number;
      who?: "mine" | "elsewhere" | "mine-but-not-to-join";
      locksAt?: number;
      /** Instead of the world's own requirement, so on another calendar. */
      requirementId?: string;
      /** Instead of the label and the tag. */
      title?: string;
      place?: string;
    },
  ) => {
    const title = over.title ?? `${label} ${s.t}`;
    const mine = { accountTypeIds: [s.type.id] };
    const theirs = { accountTypeIds: [elsewhere.id] };
    const audience =
      over.who === "elsewhere"
        ? { whoCanSee: theirs }
        : over.who === "mine-but-not-to-join"
          ? {
              whoCanSee: { accountTypeIds: [s.type.id, elsewhere.id] },
              whoCanSignUp: theirs,
            }
          : { whoCanSee: mine };
    const made = await createEvent(db, organiser, {
      title,
      starts: await wall(over.starts),
      ends: await wall(over.ends ?? 72),
      attendanceLimit: over.limit ?? null,
      signUpsLock: over.locksAt === undefined ? null : await wall(over.locksAt),
      attendCredit: [
        {
          requirementId: over.requirementId ?? requirement.data.id,
          credit: "3h",
        },
      ],
      ...(over.place === undefined
        ? {}
        : { locations: [{ text: over.place }] }),
      ...audience,
    });
    if (!made.ok) throw new Error(`${title}: ${JSON.stringify(made)}`);
    return { id: made.data.id as string, title };
  };

  /** Signs up the member, or someone who only fills a spot. */
  const signUp = async (
    eventId: string,
    over: { cancelled?: true; filler?: boolean } = {},
  ) => {
    const memberId = over.filler
      ? (await makeMember({ lastName: `Filler${tag()}` })).id
      : s.member.id;
    await db.insert(eventSignUps).values({
      eventId,
      memberId,
      cancelledAt: over.cancelled ? new Date() : null,
    });
  };
  const cancelEvent = (eventId: string) =>
    db
      .update(events)
      .set({ cancelledAt: new Date() })
      .where(eq(events.id, eventId));

  return { ...s, requirementName, make, signUp, cancelEvent };
}

const linkTo = (scope: Locator, title: string) =>
  scope.getByRole("link", { name: new RegExp(title) });
// The link inside a row is looked for from the row, so it is built from the
// page and not from the block the row is in.
const rowOf = (scope: Locator, title: string) =>
  scope.getByRole("listitem").filter({
    has: scope.page().getByRole("link", { name: new RegExp(title) }),
  });

test("Confirm My upcoming events lists what the member is signed up for that hasn't ended, soonest first, each row a link to its event with a Signed up label, and leaves out the rest", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const w = await eventsWorld();
  // The ones that must not show start first, so a block that let one in would
  // show it at the top of the list.
  const ended = await w.make("Endedfest", { starts: -130, ends: -110 });
  const called = await w.make("Calledoff", { starts: -120 });
  const backedOut = await w.make("Backedout", { starts: -118 });
  const hidden = await w.make("Hiddenfest", { starts: -116, who: "elsewhere" });
  const notMine = await w.make("Notsignedup", { starts: -114 });
  await w.signUp(ended.id);
  await w.signUp(called.id);
  await w.cancelEvent(called.id);
  await w.signUp(backedOut.id, { cancelled: true });
  await w.signUp(hidden.id);
  // Made in an order that isn't their start order.
  const charlie = await w.make("Charlie", { starts: -56 });
  const alpha = await w.make("Alpha", { starts: -60 });
  const bravo = await w.make("Bravo", { starts: -58 });
  for (const e of [charlie, alpha, bravo]) await w.signUp(e.id);

  await signIn(context, w.member.email);
  await openHome(page);
  const upcoming = block(page, "My upcoming events");

  for (const [i, e] of [alpha, bravo, charlie].entries()) {
    await expect(upcoming.getByRole("link").nth(i)).toContainText(e.title);
    await expect(linkTo(upcoming, e.title)).toHaveAttribute(
      "href",
      new RegExp(`^/events/${e.id}(\\?.*)?$`),
    );
    await expect(rowOf(upcoming, e.title)).toContainText("Signed up");
  }
  for (const e of [ended, called, backedOut, hidden, notMine]) {
    await expect(upcoming, `${e.title} is not listed`).not.toContainText(
      e.title,
    );
  }
  await shot(page, testInfo, "home-upcoming-events");
});

test("Confirm Events you can sign up for lists the events the member may join and hasn't, soonest first, each row a link with its credit and spots, and leaves out the rest", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const w = await eventsWorld();
  // The ones that must not show start first, so a block that let one in would
  // show it at the top of the list.
  const ended = await w.make("Endedfest", { starts: -130, ends: -110 });
  const called = await w.make("Calledoff", { starts: -120 });
  const cantSee = await w.make("Hiddenfest", {
    starts: -116,
    who: "elsewhere",
  });
  const cantJoin = await w.make("Lookonly", {
    starts: -114,
    who: "mine-but-not-to-join",
  });
  const locked = await w.make("Lockedfest", { starts: -112, locksAt: -1 });
  const signedUp = await w.make("Alreadyin", { starts: -110 });
  await w.cancelEvent(called.id);
  await w.signUp(signedUp.id);
  // Made in an order that isn't their start order.
  const echo = await w.make("Echo", { starts: -58 });
  const delta = await w.make("Delta", { starts: -60, limit: 4 });
  const mike = await w.make("Mike", { starts: -62 });
  await w.signUp(delta.id, { filler: true });
  await w.signUp(delta.id, { filler: true });
  // Signed up once and gave it up: it is open to them again.
  await w.signUp(mike.id, { cancelled: true });

  await signIn(context, w.member.email);
  await openHome(page);
  const open = block(page, "Events you can sign up for");

  for (const [i, e] of [mike, delta, echo].entries()) {
    await expect(open.getByRole("link").nth(i)).toContainText(e.title);
    await expect(linkTo(open, e.title)).toHaveAttribute(
      "href",
      new RegExp(`^/events/${e.id}(\\?.*)?$`),
    );
    await expect(rowOf(open, e.title)).not.toContainText("Signed up");
  }
  await expect(rowOf(open, delta.title)).toContainText(
    `${w.requirementName} 3h · 2 of 4 spots`,
  );
  // No limit: the credit, and nothing about spots.
  await expect(rowOf(open, echo.title)).toContainText(
    `${w.requirementName} 3h`,
  );
  await expect(rowOf(open, echo.title)).not.toContainText("spots");
  for (const e of [ended, called, cantSee, cantJoin, locked, signedUp]) {
    await expect(open, `${e.title} is not listed`).not.toContainText(e.title);
  }
  await shot(page, testInfo, "home-events-to-sign-up");
});

test("Confirm each event block shows the next 5 events and ends with a See all link to Events when there are more", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const w = await eventsWorld();
  // Six events the member is signed up for and six more they could join, each
  // set in start order so the sixth of each is the one that is cut.
  const signedUp = [];
  const open = [];
  for (let i = 1; i <= 6; i++) {
    signedUp.push(await w.make(`Going${i}`, { starts: -60 + i }));
    open.push(await w.make(`Joinable${i}`, { starts: -90 + i }));
  }
  for (const e of signedUp) await w.signUp(e.id);

  await signIn(context, w.member.email);
  await openHome(page);

  for (const [name, events] of [
    ["My upcoming events", signedUp],
    ["Events you can sign up for", open],
  ] as const) {
    const scope = block(page, name);
    for (const [i, e] of events.slice(0, 5).entries()) {
      await expect(
        scope.getByRole("link").nth(i),
        `${name} row ${i + 1}`,
      ).toContainText(e.title);
    }
    await expect(scope, `${name} cuts the sixth`).not.toContainText(
      events[5]!.title,
    );
    // Five events, then the link.
    await expect(scope.getByRole("link")).toHaveCount(6);
    const more = scope.getByRole("link", { name: "See all", exact: true });
    await expect(more).toBeVisible();
    await expect(more).toHaveAttribute("href", "/events");
  }
  await shot(page, testInfo, "home-event-blocks-capped");

  await click(
    block(page, "My upcoming events").getByRole("link", {
      name: "See all",
      exact: true,
    }),
  );
  await expect(page).toHaveURL(/\/events(\?.*)?$/);
});

test("Confirm an event the member is signed up for stays in My upcoming events after they hide its calendar on Events, and one they aren't signed up for stays out of Events you can sign up for", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const w = await eventsWorld();
  const other = await makeCalendar();
  const mine = await w.make("Hiddenbutmine", { starts: -120 });
  const open = await w.make("Hiddenandopen", { starts: -118 });
  // On a calendar left showing, to prove the sign-up block has filled.
  const shown = await w.make("Stillshown", {
    starts: -116,
    requirementId: other.requirementId,
  });
  await w.signUp(mine.id);

  await signIn(context, w.member.email);
  await page.goto("/events?view=list");
  const panel = await openFilter(page);
  await untick(
    panel.getByRole("checkbox", {
      name: new RegExp(`^${w.requirementName}`),
    }),
  );
  await closeFilter(page);
  await expect
    .poll(
      async () =>
        (
          await getDb()
            .select()
            .from(hiddenChapterCalendars)
            .where(eq(hiddenChapterCalendars.memberId, w.member.id))
        ).length,
    )
    .toBe(1);

  await openHome(page);
  const openBlock = block(page, "Events you can sign up for");
  await expect(linkTo(openBlock, shown.title)).toBeVisible();
  await expect(openBlock).not.toContainText(open.title);
  const upcoming = block(page, "My upcoming events");
  await expect(linkTo(upcoming, mine.title)).toBeVisible();
  await expect(rowOf(upcoming, mine.title)).toContainText("Signed up");
  await shot(page, testInfo, "home-hidden-calendar-sign-up");
});

// ---- tests: My tasks, What I owe and moving them ----------------------------

/** A day this many days from today (negative: ago), "yyyy-mm-dd" in the chapter's time zone. */
async function day(days: number) {
  return (await wall(days * 24)).slice(0, 10);
}

/** Tasks for the member's own account type, so nobody else is asked to do them. */
async function giveTasks(
  typeId: string,
  made: { title: string; dueOn: string }[],
) {
  const db = getDb();
  const ids: string[] = [];
  for (const { title, dueOn } of made) {
    const [task] = await db
      .insert(tasks)
      .values({ title, dueOn, termId: THIS_TERM })
      .returning({ id: tasks.id });
    await db
      .insert(taskAudiences)
      .values({ taskId: task!.id, accountTypeId: typeId });
    ids.push(task!.id);
  }
  return ids;
}

/** The header of a block: its heading with what sits beside it. */
const header = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true }).locator("..");

test("Confirm My tasks lists the member's open tasks with their due dates, overdue first, at most 5, with how many are open and a See all link to Requirements", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  const other = await makeAccountType(`Home others ${s.t}`);
  const [term] = await getDb()
    .select({ endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, THIS_TERM));
  const open: { title: string; dueOn: string }[] = [
    { title: `Late first ${s.t}`, dueOn: await day(-3) },
    { title: `Late second ${s.t}`, dueOn: await day(-2) },
  ];
  // Far enough ahead that none of these says it is due soon.
  for (let i = 1; i <= 5; i++) {
    open.push({ title: `Ahead ${i} ${s.t}`, dueOn: await day(19 + i) });
  }
  // Made latest first, so the order can't come from when they were added.
  const ids = (await giveTasks(s.type.id, [...open].reverse())).reverse();
  const [finished] = await giveTasks(s.type.id, [
    { title: `Finished ${s.t}`, dueOn: await day(-4) },
  ]);
  await getDb()
    .insert(taskCompletions)
    .values({ taskId: finished!, memberId: s.member.id });
  await giveTasks(other.id, [
    { title: `Not mine ${s.t}`, dueOn: await day(-5) },
  ]);

  await signIn(context, s.member.email);
  await openHome(page);
  const box = block(page, "My tasks");
  const rows = box.getByRole("listitem");

  await expect(rows).toHaveCount(5);
  await expect(rows).toContainText(open.slice(0, 5).map((t) => t.title));
  for (const [i, t] of open.slice(0, 5).entries()) {
    await expect(rows.nth(i)).toContainText(
      i < 2
        ? `Was due ${dayDate(t.dueOn)} · Closes ${dayDate(term!.endsOn)}`
        : `Due ${dayDate(t.dueOn)}`,
    );
    await expect(
      rows.nth(i).getByRole("link", { name: new RegExp(t.title) }),
    ).toHaveAttribute("href", `/tasks/${ids[i]}`);
    await expect(
      rows.nth(i).getByRole("checkbox", { name: new RegExp(t.title) }),
    ).not.toBeChecked();
  }
  await expect(rows.nth(0)).toContainText("Overdue");
  await expect(box).not.toContainText(`Finished ${s.t}`);
  await expect(box).not.toContainText(`Not mine ${s.t}`);
  // Every open task is counted, not only the five listed.
  await expect(header(page, "My tasks")).toContainText("7");
  const all = box.getByRole("link", { name: "See all", exact: true });
  await expect(all).toHaveAttribute("href", "/tasks");
  await shot(page, testInfo, "home-my-tasks");

  await click(all);
  await expect(page).toHaveURL(/\/tasks$/);
});

test("Confirm ticking a task in My tasks marks it done and takes it off the box, and Undo brings it back", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  const title = `Sign the waiver ${s.t}`;
  const [id] = await giveTasks(s.type.id, [{ title, dueOn: await day(20) }]);
  const completions = async () =>
    (
      await getDb()
        .select()
        .from(taskCompletions)
        .where(eq(taskCompletions.taskId, id!))
    ).length;

  await signIn(context, s.member.email);
  await openHome(page);
  const box = block(page, "My tasks");
  const tick = box.getByRole("checkbox", { name: new RegExp(title) });

  await click(tick);
  await expect(page.getByText("Marked done.")).toBeVisible();
  await expect(box).toContainText("No tasks right now.");
  await expect(tick).toHaveCount(0);
  await expect.poll(completions).toBe(1);
  await shot(page, testInfo, "home-task-ticked");

  await click(page.getByRole("button", { name: "Undo" }));
  await expect(tick).not.toBeChecked();
  await expect.poll(completions).toBe(0);
});

test("Confirm What I owe on Home shows a member's dues with the amount and due date", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  const treasurer = await makeTreasurer(`Treasurer${s.t}`);
  await arrangeDues(treasurer, s.type.id, "85.00");

  await signIn(context, s.member.email);
  await openHome(page, ["What I owe"]);
  const row = block(page, "What I owe")
    .getByRole("listitem")
    .filter({ hasText: "Fall 2026 dues" });

  await expect(row).toContainText("$85.00");
  await expect(row).toContainText(`Due ${dayDate("2099-03-19")}`);
  await expect(row.getByRole("link")).toHaveAttribute("href", "/owe");
  await shot(page, testInfo, "home-what-i-owe");
});

test("Confirm a member moves and hides My tasks and Recently shared files in Customize home like the other blocks, and it is kept after a reload", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  await signIn(context, s.member.email);
  await openHome(page);
  const dialog = await openCustomize(page);

  await moveWithMenu(page, dialog, "My tasks", "Move up");
  await moveWithMenu(page, dialog, "Recently shared files", "Move up");
  const moved = [
    "My progress",
    "My tasks",
    "Announcements",
    "What I owe",
    "My upcoming events",
    "Recently shared files",
    "Events you can sign up for",
  ];
  await dialogOrder(dialog).toEqual(moved);
  await order(page).toEqual(moved);

  await setShown(dialog, "My tasks", false);
  await setShown(dialog, "Recently shared files", false);
  const shown = moved.filter(
    (n) => n !== "My tasks" && n !== "Recently shared files",
  );
  await order(page).toEqual(shown);
  await expect
    .poll(async () => (await saved(s.member.id)).hidden.sort(), {
      timeout: 10_000,
    })
    .toEqual(["my-tasks", "shared-files"]);
  expect((await saved(s.member.id)).order).toEqual(moved.map(idOf));
  await shot(page, testInfo, "home-tasks-and-files-hidden");

  await done(dialog);
  await page.reload();
  await order(page).toEqual(shown);
  const again = await openCustomize(page);
  await setShown(again, "My tasks", true);
  await setShown(again, "Recently shared files", true);
  await order(page).toEqual(moved);
});

/**
 * How one unbroken word sits in its row: the lines it takes, and how far right
 * it is drawn against how far right it may show (its card, any box that cuts
 * off what overflows, and the row's arrow).
 */
const wordInRow = (row: Locator, word: string) =>
  row.getByText(word).evaluate((el, word) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const from = node.textContent!.indexOf(word);
      if (from < 0) continue;
      range.setStart(node, from);
      range.setEnd(node, from + word.length);
    }
    const rects = [...range.getClientRects()];
    const card = el.closest("section")!.getBoundingClientRect();
    let shown = Math.min(card.right, document.documentElement.clientWidth);
    for (let at: Element | null = el; at; at = at.parentElement) {
      if (getComputedStyle(at).overflowX !== "visible") {
        shown = Math.min(shown, at.getBoundingClientRect().right);
      }
    }
    // The arrow is the icon furthest to the right in the row.
    const icons = [...el.closest("li")!.querySelectorAll("svg")];
    const arrow = Math.max(...icons.map((i) => i.getBoundingClientRect().left));
    const tops: number[] = [];
    for (const r of rects) {
      if (!tops.some((top) => Math.abs(top - r.top) < 8)) tops.push(r.top);
    }
    return {
      lines: tops.length,
      right: Math.max(...rects.map((r) => r.right)),
      shown,
      arrow,
    };
  }, word);

test("Confirm an event whose title and place are each one unbroken 60-character word wraps both inside its card, clear of the row's arrow, on a phone, a tablet and a desktop", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own widths");
  test.slow();
  const w = await eventsWorld();
  const title = `Beachcleanupandpotluck${w.t}${"andbonfire".repeat(4)}`.slice(
    0,
    60,
  );
  const place =
    `Northsidecommunitygarden${w.t}${"andpavilion".repeat(4)}`.slice(0, 60);
  expect([title.length, place.length]).toEqual([60, 60]);
  await w.make("Long words", { starts: -60, title, place });
  await signIn(context, w.member.email);

  for (const width of [390, 768, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await openHome(page, ["Events you can sign up for"]);
    const open = block(page, "Events you can sign up for");
    const row = rowOf(open, title);
    await expect(row).toBeVisible();
    await shot(page, testInfo, `home-long-event-words-${width}`);
    expect
      .soft(await sidewaysScroll(page), `sideways scroll at ${width}px`)
      .toBeLessThanOrEqual(0);
    for (const [what, word] of [
      ["title", title],
      ["place", place],
    ] as const) {
      const at = `at ${width}px`;
      const found = await wordInRow(row, word);
      expect.soft(found.lines, `lines of the ${what} ${at}`).toBeGreaterThan(1);
      expect
        .soft(found.right, `the ${what} ends inside its card ${at}`)
        .toBeLessThanOrEqual(found.shown);
      expect
        .soft(found.right, `the ${what} stops before the arrow ${at}`)
        .toBeLessThanOrEqual(found.arrow);
    }
  }
});

test("Confirm on Home a form's row in My tasks has no checkbox, opens the task, and says when it was sent or sent back", async ({
  context,
  page,
}, testInfo) => {
  const s = await newMember();
  const officer = await makeOfficer();
  const forms = await formTasksInEveryState(officer, s.member, s.t);
  await signIn(context, s.member.email);
  await openHome(page);
  const rows = block(page, "My tasks").getByRole("listitem");
  // Waiting forms have nothing for the member to do, so they come last.
  await expect(rows).toContainText([
    forms.back.title,
    forms.unsent.title,
    forms.waiting.title,
  ]);
  const row = (title: string) => rows.filter({ hasText: title });
  // Sending a form and having it approved is what does it: nothing to tick.
  for (const task of Object.values(forms)) {
    await expect(row(task.title).getByRole("checkbox")).toHaveCount(0);
  }

  const waiting = row(forms.waiting.title);
  await expect(
    waiting.getByText("Waiting for approval", { exact: true }),
  ).toBeVisible();
  await expect(waiting).toContainText(/Sent \w{3}, \w{3} \d{1,2}/);
  // Once it's sent it isn't late, though its date has passed.
  await expect(waiting).not.toContainText("Overdue");
  await expect(waiting).not.toContainText("Due soon");

  const back = row(forms.back.title);
  await expect(back.getByText("Sent back", { exact: true })).toBeVisible();
  await expect(back).toContainText(
    new RegExp(
      `Sent back \\w{3}, \\w{3} \\d{1,2} · Was due ${dayDate(forms.back.dueOn)}`,
    ),
  );
  await expect(back).not.toContainText("Overdue");
  await shot(page, testInfo, "home-form-rows");

  await back.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${forms.back.id}$`));
});
