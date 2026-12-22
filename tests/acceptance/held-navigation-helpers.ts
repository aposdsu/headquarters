// Making a page's content arrive at a chosen moment: after the member has
// clicked to another page, and before that other page has arrived. The content
// is held on the server by locking a table only it reads, and the other page is
// held in the browser. A spec using these runs apart from the others, since a
// held read stalls every test that needs the same table or the server's few
// database connections, and blocks service workers, which would fetch past the
// hold.
import pg from "pg";
import type { Page } from "@playwright/test";
import { POPUPS_SHOWN_KEY } from "../../lib/announcements.ts";
import { expect } from "../support/test";
import { clickReady } from "./events-calendar-helpers";

/** No announcement window opens over the menu. */
export const noPopups = (page: Page) =>
  page.addInitScript(
    (key) => sessionStorage.setItem(key, "1"),
    POPUPS_SHOWN_KEY,
  );

/** Holds every read of `table` until `release` is called. */
export async function lockTable(table: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("begin");
  await client.query(`lock table ${table} in access exclusive mode`);
  let open = true;
  return {
    /** Ends the lock. Safe to call twice. */
    release: async () => {
      if (!open) return;
      open = false;
      try {
        await client.query("commit");
      } finally {
        await client.end();
      }
    },
  };
}

/** Holds everything the browser asks of `path` until `release` is called. */
export async function holdPage(page: Page, path: string) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      asked += 1;
      await released;
      // A request the app has given up on can't be continued.
      await route.continue().catch(() => {});
    },
  );
  return { release, asked: () => asked };
}

/** Clicks a page in the menu: in the sidebar or tab bar, or else the drawer. */
export async function clickMenu(page: Page, name: string) {
  const named = new RegExp(`^${name}\\b`);
  const shown = page
    .getByRole("navigation")
    .getByRole("link", { name: named })
    .filter({ visible: true })
    .first();
  const drawer = page.getByRole("button", { name: "Open menu" });
  await expect(shown.or(drawer).first()).toBeVisible();
  if (await shown.count()) return clickReady(shown);
  await clickReady(drawer);
  await clickReady(page.getByRole("dialog").getByRole("link", { name: named }));
}

/** Waits until what the page just drew has been on screen, effects and all. */
export const twoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
