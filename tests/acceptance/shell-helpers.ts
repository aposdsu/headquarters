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

const THIS_COMPUTER = ["localhost", "127.0.0.1", "::1", "[::1]"];

/**
 * Stops a test before it wipes rows it didn't make, unless DATABASE_URL is a
 * database on this computer: anywhere else, other people use those rows. The
 * address is never printed, since it holds a password.
 */
export function requireLocalDatabase() {
  let host = "";
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    // A "host" parameter wins over the address's own host when connecting.
    host = url.searchParams.get("host") ?? url.hostname;
  } catch {
    // Not passed on: the parser's error quotes the address.
  }
  if (!THIS_COMPUTER.includes(host)) {
    throw new Error(
      "DATABASE_URL isn't a database on this computer, and this test deletes rows it didn't make. Nothing was deleted. Run it with pnpm e2e:local, which starts a throwaway database.",
    );
  }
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
  kind: "link" | "text",
): Promise<number | null> {
  const found =
    kind === "link"
      ? scope.getByRole("link", { name, exact: true })
      : scope.getByText(name, { exact: true });
  for (const item of await found.all()) {
    const box = await item.boundingBox();
    if (!box || !(await item.isVisible())) continue;
    if (!isPhone(page) && !inSidebar(box.x)) continue;
    return box.y;
  }
  return null;
}

export type Entry = [name: string, kind: "link" | "text"];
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
