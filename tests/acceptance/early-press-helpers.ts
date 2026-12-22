// Pressing a form's button before the page's scripts have run, as happens on a
// slow connection. Specs using this block service workers, which would serve
// scripts without the page asking the network, so they couldn't be held back.
import type { Locator, Page, Request } from "@playwright/test";
import { sql } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { outbox } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { click } from "./shell-helpers";

/** Holds back every script file the page asks for until `release` is called. */
async function holdScripts(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let held = 0;
  await page.route("**/_next/static/**/*.js*", async (route) => {
    held += 1;
    await released;
    // A page that reloaded in the meantime no longer waits for its scripts.
    await route.continue().catch(() => {});
  });
  return { release, held: () => held };
}

/** Whether the page's scripts have taken over the form this button is in. */
export const formHasStarted = (button: Locator) =>
  button.evaluate((el) =>
    Object.keys(el.closest("form")!).some((key) => key.startsWith("__react")),
  );

/**
 * Opens `path` with its scripts held back, fills the form in, presses `button`
 * and only then lets the scripts through. Fails if the form had already
 * started at the press, so what follows is the result of an early press.
 */
export async function pressEarly(
  page: Page,
  {
    path,
    button,
    fill,
  }: { path: string; button: Locator; fill: () => Promise<unknown> },
) {
  const scripts = await holdScripts(page);
  // The scripts don't delay this, and the whole page has arrived by then.
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(button).toBeVisible();
  await expect
    .poll(scripts.held, { message: "scripts are held back" })
    .toBeGreaterThan(0);
  const posts: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST") posts.push(request);
  });
  await fill();
  expect(
    await formHasStarted(button),
    "the form's scripts haven't run at the press",
  ).toBe(false);
  await click(button);
  scripts.release();
  return {
    /** The requests that carried this typed value. */
    sent: (typed: string) =>
      posts.filter((request) => request.postData()?.includes(typed)),
    /** The times the browser posted the form itself, reloading the page. */
    pagePosts: () =>
      posts.filter((request) => request.resourceType() === "document"),
  };
}

/** The path of the reset link queued for this account. */
export async function resetPathFor(accountId: string): Promise<string> {
  let path = "";
  await expect
    .poll(
      async () => {
        const rows = await getDb()
          .select({ payload: sql<string>`${outbox.payload}::text` })
          .from(outbox)
          .where(sql`${outbox.payload}::text ilike ${"%" + accountId + "%"}`);
        const link = rows
          .flatMap(
            (r) =>
              r.payload
                .replace(/\\\//g, "/")
                .match(/https?:\/\/[^"\s\\<>]+/g) ?? [],
          )
          .find((url) => /reset-password|token=/.test(url));
        if (!link) return false;
        const url = new URL(link.replace(/&amp;/g, "&"));
        path = url.pathname + url.search;
        return true;
      },
      { message: "a reset link is queued" },
    )
    .toBe(true);
  return path;
}
