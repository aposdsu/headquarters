// Loading screens: a page that shows a skeleton while it loads still shows its
// content, or its note saying what it can't do, in a browser with JavaScript
// off, and with JavaScript on the skeleton shows first. A sample of those
// pages: a list, a record's page, a settings group, two whose controls need
// JavaScript, two of Money's tabs, the blog editor of a post that can't be
// changed, and the System page, whose boxes load one by one. Also the pages that
// only JavaScript can draw (Events and the two-step sign-in step), which say so.
// And a page that turns out to be missing or fails after its loading screen was
// sent, which only JavaScript can act on, so it says that instead of staying
// empty. Nothing seeded is changed.
//
// Assumed markup:
// - a skeleton's box is marked aria-busy;
// - notes for a browser without JavaScript are paragraphs inside <noscript>.
import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import { groups } from "../../server/db/schema.ts";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeWriter, seedPost } from "./blog-helpers";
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
  /** The launch switch its page is behind. */
  feature?: "blog";
  name: string;
  /** Makes what the page needs and returns its address. */
  path: () => Promise<string>;
  /** Something only the loaded page has. */
  content: (page: Page) => Locator;
  /** The page has no header row: the content is, or comes before, its title. */
  noHeaderAbove?: boolean;
  /** A part with its own loading state, which must be on the page only once. */
  once?: (page: Page) => Locator;
  /** How the page's note for a browser without JavaScript starts. */
  note?: RegExp;
  /** The note's link: what it says, and where it leads from the page. */
  noteLink?: { text: string; to: (path: string) => string };
  /**
   * No case with JavaScript on: the page shows its form at once with no
   * skeleton, or goes on to another page, which its feature's cases cover.
   */
  onlyWithoutScripts?: boolean;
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
    onlyWithoutScripts: true,
  },
  {
    name: "the editor of a post that waits for approval",
    feature: "blog",
    // Another member's: a publisher, as the admin is, can read it, not edit it.
    path: async () => {
      const writer = await makeWriter();
      const id = await seedPost(writer, `Waiting ${tag()}`, "submitted");
      return `/blog/${id}/edit`;
    },
    content: (page) =>
      page.getByRole("heading", { level: 1, name: "Edit post" }),
    noHeaderAbove: true,
    note: /^You can't edit this post, but you can read it\.$/,
    noteLink: { text: "read it", to: (path) => path.replace(/\/edit$/, "") },
    noteOnly: true,
    onlyWithoutScripts: true,
  },
  {
    name: "Money's Who owes what",
    path: async () => "/money",
    // The tab row, which the loading screen doesn't have. On a phone the
    // totals come between it and the table.
    content: (page) => page.getByRole("tab", { name: /^Who owes what/ }),
    once: (page) =>
      page.getByRole("complementary", { name: "Totals", exact: true }),
    note: /^Money needs JavaScript\./,
  },
  {
    name: "Money's budgets",
    path: async () => "/money/budgets",
    content: (page) => page.getByRole("region", { name: / budgets$/ }),
    note: /^Money needs JavaScript\./,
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
    test.skip(
      !!sample.feature && !switchOn(sample.feature),
      "Its page is switched off in this run.",
    );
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
    if (sample.noteLink) {
      // The shell also holds a note, hidden here, with a link of its own.
      const link = page.locator("noscript p a").filter({ visible: true });
      const to = sample.noteLink.to(path);
      await expect(link).toHaveText(sample.noteLink.text);
      await expect(link).toHaveAttribute("href", to);
      await click(link);
      await expect(page).toHaveURL((url) => url.pathname === to);
    }
    await context.close();
  });

  if (sample.onlyWithoutScripts) continue;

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
      "Google accounts",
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
  "Changing the view or date, filtering and showing earlier days need JavaScript. Turn it on in your browser to use them.";
const VIEW_NOTE =
  "Changing the view or date and filtering need JavaScript. Turn it on in your browser to use them, or see events in a list.";
const TWO_STEP_NOTE =
  "Two-step sign-in needs JavaScript. Turn it on in your browser to enter your code.";

/** An event in a month no other test uses, and the list that starts there. */
async function listedEvent() {
  const month = ownMonth();
  useMonth(month);
  const { title } = await makeCalendarEvent();
  return { title, path: `/events?view=list&date=${month}-01` };
}

/**
 * The Events page at a date in a month no other test puts events in, so what it
 * draws, and what the accessibility check reads, doesn't depend on what else ran.
 */
const onEmptyDate = (query = "") => `/events?${query}date=${ownMonth()}-01`;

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

  await page.goto(onEmptyDate());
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
    page.getByText(
      "Your sign-in timed out. Sign in again, then enter your code.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
  await noNote(page);
  await shot(page, testInfo, "with javascript two-step sign-in");
});

for (const view of ["day", "week", "month"]) {
  test(`Confirm without JavaScript the events ${view} view still shows, under a note that links to the list`, async ({
    browser,
  }, testInfo) => {
    const { context, page } = await withoutJavaScript(browser, SEEDED.exec);
    await page.goto(onEmptyDate(`view=${view}&`));

    await expectNoteUnderTitle(page, "Events", VIEW_NOTE);
    await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
    // Looked for on the whole page: without JavaScript a calendar that streams
    // in is shown from outside <main>.
    await expect(calendar(page)).toBeVisible();
    const noteBox = await boxOf(notes(page));
    expect(
      noteBox.y + noteBox.height,
      "the note is above the calendar",
    ).toBeLessThanOrEqual((await boxOf(calendar(page))).y);
    await shot(page, testInfo, `without javascript events ${view}`);

    const list = notes(page).locator("a");
    await expect(list).toHaveText("see events in a list");
    await expect(list).toHaveAttribute("href", "/events?view=list");
    await click(list);
    await expect(page).toHaveURL(/\/events\?view=list$/);
    await expect(notes(page)).toHaveText(LIST_NOTE);
    await context.close();
  });

  test(`Confirm with JavaScript the events ${view} view shows its calendar and no note`, async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    await page.goto(onEmptyDate(`view=${view}&`));

    await expect(calendar(page)).toBeVisible();
    await expect(busy(page)).toHaveCount(0);
    await noNote(page);
    await shot(page, testInfo, `with javascript events ${view}`);
  });
}

// A test-only page whose content finishes after its loading screen is sent.
const LATE = "/test/components/late";

const PAGE_NOTE =
  "HQ can't show this page without JavaScript. Turn it on in your browser and open the page again, or go to Home.";

const pageNote = (page: Page) =>
  notes(page).filter({ hasText: "HQ can't show this page" });

// The note is held back while a page may only be slow.
const NOTE_WAIT = { timeout: 15_000 };

/**
 * Ends every CSS delay now, so a note that is only being held back shows itself.
 * Without this, finding no note in a page's first seconds proves nothing.
 */
const endDelays = (page: Page) =>
  page.evaluate(() => {
    for (const animation of document.getAnimations())
      if (animation.effect?.getComputedTiming().endTime !== Infinity)
        animation.finish();
  });

/** A position's address in a real group, for a position that isn't there. */
async function missingPosition() {
  const [group] = await getDb().select({ id: groups.id }).from(groups).limit(1);
  return `/groups/${group!.id}/positions/${randomUUID()}`;
}

type Unshowable = {
  name: string;
  path: () => Promise<string>;
  /** The page is inside the signed-in menus, and needs an admin. */
  signedIn?: boolean;
  /**
   * The server sends a redirect this late as a tag the browser follows without
   * scripts, so there is no page left to put a note on.
   */
  followedWithoutScripts?: boolean;
  /**
   * With JavaScript on it ends somewhere the accessibility check can't be run:
   * a navigation that starts after load, or the framework's own error screen.
   */
  unchecked?: boolean;
  /** What the page does with JavaScript on. */
  withScripts: (page: Page) => Promise<void>;
};

const saysGone = async (page: Page) => {
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "This is no longer available",
    }),
  ).toBeVisible();
};

const UNSHOWABLE: Unshowable[] = [
  {
    name: "a page found to be missing while loading",
    path: async () => `${LATE}?then=missing`,
    withScripts: saysGone,
  },
  {
    name: "a page that redirects while loading",
    path: async () => `${LATE}?then=redirect`,
    followedWithoutScripts: true,
    unchecked: true,
    withScripts: async (page) => {
      await expect(page).toHaveURL(/\/about$/);
    },
  },
  {
    name: "a page that fails while loading",
    path: async () => `${LATE}?then=fail`,
    unchecked: true,
    withScripts: async (page) => {
      await expect(page.getByText("Loading", { exact: true })).toHaveCount(0);
      await expect(page.getByText("The late content.")).toHaveCount(0);
    },
  },
  {
    name: "a dues term that doesn't exist",
    path: async () => `/money/dues/${randomUUID()}`,
    signedIn: true,
    withScripts: saysGone,
  },
  {
    name: "a position that isn't one of its group's",
    path: missingPosition,
    signedIn: true,
    withScripts: saysGone,
  },
];

for (const gone of UNSHOWABLE) {
  if (!gone.followedWithoutScripts)
    test(`Confirm without JavaScript ${gone.name} shows a note with a way to Home`, async ({
      browser,
    }, testInfo) => {
      const path = await gone.path();
      const { context, page } = await withoutJavaScript(
        browser,
        gone.signedIn ? SEEDED.admin : undefined,
      );
      await page.goto(path);

      const note = pageNote(page);
      await expect(note, "the note").toHaveCount(1, NOTE_WAIT);
      await expect(note).toHaveText(PAGE_NOTE);
      await expect(notes(page), "no other note").toHaveCount(1);
      await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
      await expect(
        page.locator("h1").filter({ visible: true }),
        "no title from the loading screen, or from a guess at what happened",
      ).toHaveCount(0);
      expect(await page.locator("body").innerText()).not.toMatch(
        /no longer|deleted|removed/i,
      );
      expect(
        await note.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const top = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          return box.bottom <= window.innerHeight && el.contains(top);
        }),
        "the note is on screen, with nothing over it",
      ).toBe(true);
      if (gone.signedIn) {
        await expect(page.locator("main noscript p")).toHaveText(PAGE_NOTE);
      }
      await shot(page, testInfo, `without javascript ${gone.name}`);

      const home = note.locator("a");
      await expect(home).toHaveText("go to Home");
      await expect(home).toHaveAttribute("href", "/");
      // A link in the sentence, not one drawn as a button.
      await expect(home).toHaveCSS("display", "inline");
      await expect(home).toHaveCSS("border-top-width", "0px");
      if (gone.signedIn) {
        await click(home);
        await expect(page).toHaveURL((url) => url.pathname === "/");
        await page.waitForLoadState();
        await endDelays(page);
        await expect(pageNote(page)).toHaveCount(0);
      }
      await context.close();
    });

  test(`Confirm with JavaScript ${gone.name} behaves as before, with no note`, async ({
    browser,
    context: checked,
    page: checkedPage,
  }, testInfo) => {
    const path = await gone.path();
    // A context of its own isn't checked for accessibility.
    const context = gone.unchecked ? await browser.newContext() : checked;
    const page = gone.unchecked ? await context.newPage() : checkedPage;
    if (gone.signedIn) await signIn(context, SEEDED.admin);
    await page.goto(path);

    await gone.withScripts(page);
    await expect(busy(page)).toHaveCount(0);
    await noNote(page);
    await shot(page, testInfo, `with javascript ${gone.name}`);
    if (gone.unchecked) await context.close();
  });
}

test("Confirm without JavaScript a page that redirects while loading still arrives, with no note about it", async ({
  browser,
}, testInfo) => {
  const { context, page } = await withoutJavaScript(browser);
  await page.goto(`${LATE}?then=redirect`);

  await expect(page).toHaveURL(/\/about$/);
  await expect(
    page.getByRole("heading", { level: 1, name: /^About/ }),
  ).toBeVisible();
  await expect(pageNote(page)).toHaveCount(0);
  await shot(page, testInfo, "without javascript redirect while loading");
  await context.close();
});

test("Confirm without JavaScript a page that is only slow shows no note, while it loads or after", async ({
  browser,
}, testInfo) => {
  const { context, page } = await withoutJavaScript(browser);
  // Back as soon as the response starts, while the content is still to come.
  await page.goto(`${LATE}?then=slow`, { waitUntil: "commit" });
  const content = page.getByText("The late content.");

  await expect(page.locator("[aria-busy]")).toBeAttached();
  await expect(pageNote(page)).toHaveCount(0);
  await expect(content, "it was still loading").toHaveCount(0);

  await expect(content).toBeVisible(NOTE_WAIT);
  await page.waitForLoadState();
  await endDelays(page);
  await expect(pageNote(page)).toHaveCount(0);
  await shot(page, testInfo, "without javascript slow content");
  await context.close();
});

for (const path of [`${LATE}?then=shown`, LATE]) {
  test(`Confirm without JavaScript ${path} shows its late content and no note`, async ({
    browser,
  }, testInfo) => {
    const { context, page } = await withoutJavaScript(browser);
    await page.goto(path);

    await expect(page.getByText("The late content.")).toBeVisible();
    await expect(busy(page), "no skeleton is left on screen").toHaveCount(0);
    await endDelays(page);
    await expect(notes(page)).toHaveCount(0);
    await shot(page, testInfo, "without javascript late content");
    await context.close();
  });

  test(`Confirm with JavaScript ${path} shows its late content and no note`, async ({
    page,
  }, testInfo) => {
    await page.goto(path);

    await expect(page.getByText("The late content.")).toBeVisible();
    await noNote(page);
    await shot(page, testInfo, "with javascript late content");
  });
}

const LOADS_FINE = [
  {
    name: "Home",
    path: async () => "/",
    content: (page: Page) => page.getByRole("heading", { level: 2 }).first(),
  },
  profileSample(),
];

for (const fine of LOADS_FINE) {
  test(`Confirm without JavaScript ${fine.name}, which loads fine, shows no note about the page`, async ({
    browser,
  }) => {
    const path = await fine.path();
    const { context, page } = await withoutJavaScript(browser, SEEDED.admin);
    await page.goto(path);

    await expect(fine.content(page)).toBeVisible();
    await endDelays(page);
    await expect(pageNote(page)).toHaveCount(0);
    await context.close();
  });
}

systemTest(
  "Confirm without JavaScript the System page, which loads fine, shows no note about the page",
  async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    await signInMember(context, { admin: true, grant: true });
    const page = await context.newPage();
    await page.goto("/system");

    await expect(
      page.getByRole("heading", { level: 2, name: "Database", exact: true }),
    ).toBeVisible();
    await endDelays(page);
    await expect(pageNote(page)).toHaveCount(0);
    await context.close();
  },
);
