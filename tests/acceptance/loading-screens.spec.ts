// Loading screens: a page that shows a skeleton while it loads still shows its
// content, or its "needs JavaScript" note, in a browser with JavaScript off,
// and with JavaScript on the skeleton shows first. A sample of those pages: a
// list, a record's page, a settings group, two whose controls need JavaScript,
// and the System page, whose boxes load one by one. Also the pages that only
// JavaScript can draw (Events and the two-step sign-in step), which say so, and
// a record that's gone, which says so without JavaScript too. Nothing seeded is
// changed.
//
// Assumed markup:
// - a skeleton's box is marked aria-busy;
// - the "needs JavaScript" notes are paragraphs inside <noscript>.
import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { groups } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import {
  main as calendar,
  makeCalendarEvent,
  ownMonth,
  useMonth,
} from "./events-calendar-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click, needsDatabase, SEEDED, shot } from "./shell-helpers";
import { signInMember, test as systemTest } from "./system-page-helpers";

needsDatabase();

type Sample = {
  name: string;
  /** Makes what the page needs and returns its address. */
  path: () => Promise<string>;
  /** Something only the loaded page has. */
  content: (page: Page) => Locator;
  /** The page has no header row: the content is, or comes before, its title. */
  noHeaderAbove?: boolean;
  /** A part with its own loading state, which must be on the page only once. */
  once?: (page: Page) => Locator;
  /** How the page's note starts, when its controls need JavaScript. */
  note?: RegExp;
  /** The page shows its form at once with JavaScript on, with no skeleton. */
  noSkeleton?: boolean;
  /** Without JavaScript the note is all the page has. */
  noteOnly?: boolean;
};

/** The record's page needs the same name for its address and its content. */
function profileSample(): Sample {
  const lastName = `Loaded${tag()}`;
  return {
    name: "a member's profile",
    path: async () => `/members/${(await makeMember({ lastName })).id}`,
    content: (page) =>
      page.getByRole("heading", { level: 1, name: `Pat ${lastName}` }),
    once: (page) => page.getByRole("region", { name: "Timeline", exact: true }),
    noHeaderAbove: true,
  };
}

const SAMPLES: Sample[] = [
  {
    name: "Groups and positions",
    path: async () => "/groups",
    content: (page) => page.getByRole("link", { name: /Executive Board/ }),
  },
  profileSample(),
  {
    name: "Privacy settings",
    path: async () => "/settings/privacy",
    content: (page) => page.getByRole("switch", { name: "Record my visits" }),
    note: /^Settings need JavaScript\./,
  },
  {
    name: "Import a spreadsheet",
    path: async () => "/members/import",
    content: (page) => page.getByText("Step 1 of 4"),
    noHeaderAbove: true,
    note: /^Importing needs JavaScript\./,
  },
  {
    name: "New email",
    path: async () => "/group-email/new",
    content: (page) => page.getByRole("heading", { level: 1 }),
    noHeaderAbove: true,
    note: /^Group email needs JavaScript\./,
    noteOnly: true,
    noSkeleton: true,
  },
];

const busy = (page: Page) =>
  page.locator('[aria-busy="true"]').filter({ visible: true });

async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  expect(box, "it's drawn on the page").not.toBeNull();
  return box!;
}

for (const sample of SAMPLES) {
  const what = sample.noteOnly ? "its note" : "its content";
  test(`Confirm without JavaScript ${sample.name} shows ${what} and no loading screen`, async ({
    browser,
  }, testInfo) => {
    const path = await sample.path();
    // Its own context: the shared page is checked with axe, which can't run
    // where scripts are off.
    const context = await browser.newContext({ javaScriptEnabled: false });
    await signIn(context, SEEDED.admin);
    const page = await context.newPage();
    await page.goto(path);

    const content = sample.content(page);
    await expect(content).toBeVisible();
    await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
    // A loading screen left beside the page would repeat its title.
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveCount(1);
    if (sample.once) await expect(sample.once(page)).toHaveCount(1);

    // The content sits where the page starts, not a screen further down, under
    // the space a loading screen or the menus take.
    const height = page.viewportSize()!.height;
    const contentBox = await boxOf(content);
    if (sample.noHeaderAbove) {
      expect(contentBox.y).toBeLessThan(height / 2);
    } else {
      const titleBox = await boxOf(title);
      expect(contentBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
      expect(contentBox.y - (titleBox.y + titleBox.height)).toBeLessThan(
        height / 2,
      );
    }

    if (sample.note) {
      // Found by tag: text locators skip everything inside <noscript>.
      const note = page.locator("noscript p").filter({ visible: true });
      await expect(note, "one note").toHaveCount(1);
      await expect(note).toHaveText(sample.note);
      if (!sample.noteOnly) {
        const noteBox = await boxOf(note);
        expect(
          noteBox.y + noteBox.height,
          "the note is above what it covers",
        ).toBeLessThanOrEqual(contentBox.y);
      }
    }
    await shot(page, testInfo, `without javascript ${sample.name}`);
    await context.close();
  });

  if (sample.noSkeleton) continue;

  test(`Confirm with JavaScript ${sample.name} shows its loading screen, then its content`, async ({
    context,
    page,
  }, testInfo) => {
    const path = await sample.path();
    await signIn(context, SEEDED.admin);
    // The skeleton can be gone before the test could look, so the page records
    // it as it's drawn.
    await page.addInitScript(() => {
      const seen = window as unknown as { sawLoading?: boolean };
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[aria-busy="true"]'))
          if (el.checkVisibility()) seen.sawLoading = true;
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(path);

    await expect(sample.content(page)).toBeVisible();
    await expect(busy(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(
      await page.evaluate(
        () => (window as unknown as { sawLoading?: boolean }).sawLoading,
      ),
      "the loading screen showed while the page loaded",
    ).toBe(true);
    await shot(page, testInfo, `with javascript ${sample.name}`);
  });
}

// Signing in as an admin takes a lock that this test type gives back.
systemTest(
  "Confirm without JavaScript the System page shows its boxes and no loading screen",
  async ({ browser }, testInfo) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    await signInMember(context, { admin: true, grant: true });
    const page = await context.newPage();
    await page.goto("/system");

    for (const name of [
      "Database",
      "Email",
      "Background jobs",
      "File storage",
      "Google connection",
      "Backups",
      "Usage elsewhere",
    ]) {
      const card = page.locator("section").filter({
        has: page.getByRole("heading", { level: 2, name, exact: true }),
      });
      await expect(card).toBeVisible();
      // A card's heading can show while what it reports sits further down the
      // page, so look for text in the card below its header. innerText leaves
      // out anything hidden.
      const belowHeader = await card.evaluate((el: HTMLElement) =>
        el.innerText
          .replace(el.querySelector("header")?.innerText ?? "", "")
          .trim(),
      );
      expect(belowHeader, `the ${name} card has its content`).not.toBe("");
    }
    await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await shot(page, testInfo, "without javascript System");
    await context.close();
  },
);

/** A page in a browser with JavaScript off, signed in as that email if given. */
async function withoutJavaScript(browser: Browser, email?: string) {
  const context = await browser.newContext({ javaScriptEnabled: false });
  if (email) await signIn(context, email);
  return { context, page: await context.newPage() };
}

/** The "needs JavaScript" notes on screen. Text locators skip <noscript>. */
const notes = (page: Page) =>
  page.locator("noscript p").filter({ visible: true });

/**
 * What is drawn in the page's content below the note: text, controls, pictures
 * and boxes with a border or a fill, which is what a toolbar, a list, a
 * calendar or a skeleton is made of. Without JavaScript, content that streams
 * in stays in a hidden box after <main>, so what CSS shows from there counts
 * too.
 */
const drawnBelow = (note: Locator) =>
  note.evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom;
    const found: string[] = [];
    for (const node of document.querySelectorAll(
      'main *, body > div[id^="S:"], body > div[id^="S:"] *',
    )) {
      const box = node.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 0 || box.top < bottom - 1) continue;
      if (!node.checkVisibility({ visibilityProperty: true })) continue;
      const style = getComputedStyle(node);
      const text = [...node.childNodes]
        .filter((child) => child.nodeType === Node.TEXT_NODE)
        .map((child) => child.textContent!.trim())
        .join("");
      if (
        text ||
        node.matches("a, button, input, select, textarea, img, svg, table") ||
        parseFloat(style.borderTopWidth) > 0 ||
        style.backgroundColor !== "rgba(0, 0, 0, 0)"
      )
        found.push(`${node.tagName.toLowerCase()} ${text}`.trim());
    }
    return found.slice(0, 10);
  });

const CALENDAR_NOTE =
  "The calendar needs JavaScript. Turn it on in your browser, or see events in a list.";
const LIST_NOTE =
  "Filtering and showing earlier days need JavaScript. Turn it on in your browser to use them.";
const TWO_STEP_NOTE =
  "Two-step sign-in needs JavaScript. Turn it on in your browser to enter your code.";

/** An event in a month no other test uses, and the list that starts there. */
async function listedEvent() {
  const month = ownMonth();
  useMonth(month);
  const { title } = await makeCalendarEvent();
  return { title, path: `/events?view=list&date=${month}-01` };
}

/** Expects one "needs JavaScript" note with this text, under the page's title. */
async function expectNoteUnderTitle(page: Page, title: string, text: string) {
  await expect(notes(page), "one note").toHaveCount(1);
  await expect(notes(page)).toHaveText(text);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText(title);
  const titleBox = await boxOf(heading);
  const noteBox = await boxOf(notes(page));
  expect(noteBox.y, "the note is under the header").toBeGreaterThanOrEqual(
    titleBox.y + titleBox.height,
  );
}

const noNote = (page: Page) =>
  expect(
    page.getByText(/needs? JavaScript/).filter({ visible: true }),
  ).toHaveCount(0);

test("Confirm without JavaScript Events shows only a note under the header, which links to the list", async ({
  browser,
}, testInfo) => {
  const { context, page } = await withoutJavaScript(browser, SEEDED.exec);
  await page.goto("/events");

  await expectNoteUnderTitle(page, "Events", CALENDAR_NOTE);
  await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
  expect(
    await drawnBelow(notes(page)),
    "nothing else is drawn under the note",
  ).toEqual([]);
  await shot(page, testInfo, "without javascript Events");

  const list = notes(page).locator("a");
  await expect(list).toHaveText("see events in a list");
  await expect(list).toHaveAttribute("href", "/events?view=list");
  await click(list);
  await expect(page).toHaveURL(/\/events\?view=list$/);
  await expect(notes(page)).toHaveText(LIST_NOTE);
  await context.close();
});

test("Confirm without JavaScript the events list still shows, under a note", async ({
  browser,
}, testInfo) => {
  const event = await listedEvent();
  const { context, page } = await withoutJavaScript(browser, SEEDED.exec);
  await page.goto(event.path);

  await expectNoteUnderTitle(page, "Events", LIST_NOTE);
  await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
  // Looked for on the whole page: without JavaScript a list that streams in is
  // shown from outside <main>.
  const listed = page.getByText(event.title).filter({ visible: true }).first();
  await expect(listed).toBeVisible();
  const noteBox = await boxOf(notes(page));
  expect(
    noteBox.y + noteBox.height,
    "the note is above the list",
  ).toBeLessThanOrEqual((await boxOf(listed)).y);
  await shot(page, testInfo, "without javascript events list");
  await context.close();
});

test("Confirm with JavaScript Events shows its calendar or list and no note", async ({
  context,
  page,
}, testInfo) => {
  const event = await listedEvent();
  await signIn(context, SEEDED.exec);

  await page.goto("/events");
  await expect(calendar(page)).toBeVisible();
  await expect(busy(page)).toHaveCount(0);
  await noNote(page);

  await page.goto(event.path);
  await expect(
    calendar(page).getByText(event.title).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(busy(page)).toHaveCount(0);
  await noNote(page);
  await shot(page, testInfo, "with javascript events list");
});

test("Confirm without JavaScript the two-step sign-in step says it needs JavaScript", async ({
  browser,
}, testInfo) => {
  const { context, page } = await withoutJavaScript(browser);
  await page.goto("/two-step");

  await expectNoteUnderTitle(page, "Two-step sign-in", TWO_STEP_NOTE);
  await shot(page, testInfo, "without javascript two-step sign-in");
  await context.close();
});

test("Confirm with JavaScript the two-step sign-in step shows no note", async ({
  page,
}, testInfo) => {
  await page.goto("/two-step");

  // Nothing is waiting for a code here, so the step asks for a new sign-in.
  await expect(
    page.getByText("Sign in again to get a new code."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
  await noNote(page);
  await shot(page, testInfo, "with javascript two-step sign-in");
});

const GONE = "This is no longer available";

const GONE_RECORDS = [
  {
    name: "a dues term that doesn't exist",
    path: async () => `/money/dues/no-such-term-${tag()}`,
  },
  {
    name: "a position that isn't one of its group's",
    path: async () => {
      const [group] = await getDb()
        .select({ id: groups.id })
        .from(groups)
        .limit(1);
      return `/groups/${group!.id}/positions/${randomUUID()}`;
    },
  },
];

for (const record of GONE_RECORDS) {
  test(`Confirm without JavaScript ${record.name} says it's no longer available, with no loading screen`, async ({
    browser,
  }, testInfo) => {
    const path = await record.path();
    const { context, page } = await withoutJavaScript(browser, SEEDED.admin);
    await page.goto(path);

    // By tag, so it's found however the page draws it without scripts. A
    // loading screen left beside it would add its own title.
    const title = page.locator("h1").filter({ visible: true });
    await expect(title).toHaveCount(1);
    await expect(title).toHaveText(GONE);
    await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
    const titleBox = await boxOf(title);
    expect(titleBox.y, "it isn't pushed off the screen").toBeLessThan(
      page.viewportSize()!.height,
    );
    await shot(page, testInfo, `without javascript ${record.name}`);
    await context.close();
  });

  test(`Confirm with JavaScript ${record.name} says it's no longer available and shows no note`, async ({
    context,
    page,
  }, testInfo) => {
    const path = await record.path();
    await signIn(context, SEEDED.admin);
    await page.goto(path);

    await expect(
      page.getByRole("heading", { level: 1, name: GONE }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to home" })).toBeVisible();
    await expect(busy(page)).toHaveCount(0);
    await noNote(page);
    await shot(page, testInfo, `with javascript ${record.name}`);
  });
}
