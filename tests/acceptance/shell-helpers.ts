import type { Locator, Page, TestInfo } from "@playwright/test";
import { expect, test } from "../support/test";

// Helpers for the signed-in shell specs. The member page is named
// "Requirements", the officer one "Manage requirements", and the page for
// members and invitations is "Membership" (not "Tasks and requirements" or
// "Members and invitations").

export const SEEDED = {
  /** President, executive board: officer pages, no Admin group. */
  exec: "avery.lin@example.test",
  /** Treasurer: Money, but not the exec board's pages or Admin. */
  treasurer: "jordan.reyes@example.test",
  /** A system admin (every permission). */
  admin: "riley.nguyen@example.test",
  /** An alumnus with no grants: no Officer or Admin pages at all. */
  plain: "taylor.brooks@example.test",
};

/** Skips a spec without a migrated, seeded database, as the other e2e specs do. */
export function needsDatabase() {
  test.beforeEach(() => {
    if (process.env.CI) {
      expect(process.env.DATABASE_URL, "CI must set DATABASE_URL").toBeTruthy();
    } else {
      test.skip(
        !process.env.DATABASE_URL,
        "Needs DATABASE_URL (a seeded Postgres).",
      );
    }
  });
}

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The desktop sidebar is 280px wide, on the left. */
const inSidebar = (x: number) => x < 280;

/** Outlines the target (so QA can annotate the step), then clicks it. */
export async function click(target: Locator) {
  await target.evaluate((el) => {
    (el as HTMLElement).style.outline = "3px solid #e5484d";
  });
  await target.click();
}

export const control = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name }).or(scope.getByRole("link", { name }));

/**
 * The menu: the drawer opened by "Open menu" on a phone, the sidebar on a
 * desktop. Returns where each name sits (its top edge), or null if it isn't there.
 */
export async function openMenu(page: Page): Promise<Locator> {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: "Open menu" }));
    const drawer = page.getByRole("dialog").first();
    await expect(drawer).toBeVisible();
    return drawer;
  }
  return page.locator("body");
}

async function yOf(
  page: Page,
  scope: Locator,
  name: string,
  kind: "link" | "text" | "button",
): Promise<number | null> {
  // A button's name also holds its avatar's initials, so it is matched by
  // containing the name.
  const found =
    kind === "link"
      ? scope.getByRole("link", { name, exact: true })
      : kind === "button"
        ? scope.getByRole("button", { name })
        : scope.getByText(name, { exact: true });
  for (const item of await found.all()) {
    const box = await item.boundingBox();
    if (!box || !(await item.isVisible())) continue;
    if (!isPhone(page) && !inSidebar(box.x)) continue;
    return box.y;
  }
  return null;
}

export type Entry = [name: string, kind: "link" | "text" | "button"];
export const link = (name: string): Entry => [name, "link"];
/** A group heading, such as "Chapter". */
export const heading = (name: string): Entry => [name, "text"];

/** Every entry is in the menu, from top to bottom in the order given. */
export async function expectMenuOrder(
  page: Page,
  scope: Locator,
  entries: Entry[],
) {
  let previous = -1;
  for (const [name, kind] of entries) {
    await expect
      .poll(() => yOf(page, scope, name, kind), {
        message: `"${name}" in the menu`,
      })
      .not.toBeNull();
    const y = (await yOf(page, scope, name, kind))!;
    expect(y, `"${name}" comes after the entry before it`).toBeGreaterThan(
      previous,
    );
    previous = y;
  }
}

/** None of these is in the menu. */
export async function expectNotInMenu(
  page: Page,
  scope: Locator,
  entries: Entry[],
) {
  for (const [name, kind] of entries) {
    expect(
      await yOf(page, scope, name, kind),
      `"${name}" is not in the menu`,
    ).toBeNull();
  }
}

export async function shot(page: Page, testInfo: TestInfo, name: string) {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}

/** The words drawn in an element, without what only a screen reader gets. */
export const seenText = (element: Locator) =>
  element.evaluate((root) => {
    let words = "";
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const box = walk.currentNode.parentElement!.getBoundingClientRect();
      if (box.width > 1 && box.height > 1)
        words += walk.currentNode.textContent;
    }
    return words.replace(/\s+/g, " ").trim();
  });

/**
 * The button under a long list: it reads "Show more", and its name adds what
 * and how many, as in "Show more members, 50 of 531 shown".
 */
export async function showMore(
  scope: Page | Locator,
  shown: number,
  total = 120,
) {
  const button = scope.getByRole("button", {
    name: new RegExp(`^Show more [a-z ]+, ${shown} of ${total} shown$`),
  });
  await expect.poll(() => seenText(button)).toBe("Show more");
  return button;
}
