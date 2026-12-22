// Loading screens: a page that shows a skeleton while it loads still shows its
// content, or its "needs JavaScript" note, in a browser with JavaScript off,
// and with JavaScript on the skeleton shows first. A sample of those pages: a
// list, a record's page, a settings group, two whose controls need JavaScript,
// and the System page, whose boxes load one by one. Nothing seeded is changed.
//
// Assumed markup:
// - a skeleton's box is marked aria-busy;
// - the "needs JavaScript" notes are paragraphs inside <noscript>.
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { needsDatabase, SEEDED, shot } from "./shell-helpers";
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
