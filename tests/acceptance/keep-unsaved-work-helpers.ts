// For the specs about a save that is refused while its reply also renews the
// sign-in cookie. Next.js then sends the newest page back with the reply, and
// a form that started again from it would lose what was typed. The cookie that
// caches the session lasts a few minutes, so these take it away to make the
// next save renew it.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { click, control } from "./shell-helpers";

export const CHANGED = "This has changed since you opened it.";

export const changedFlash = (page: Page) => page.getByText(CHANGED);
export const loadLatest = (page: Page) => control(page, "Load the latest");

/**
 * Watches the page's requests from now. The function it returns waits until
 * none has been running for two seconds, so whatever a save sets off has had
 * its chance to redraw the page.
 */
export function watchRequests(page: Page) {
  const running = new Set<unknown>();
  let last = Date.now();
  const done = (request: unknown) => {
    running.delete(request);
    last = Date.now();
  };
  page.on("request", (request) => {
    running.add(request);
    last = Date.now();
  });
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return async () => {
    last = Date.now();
    await expect
      .poll(() => running.size === 0 && Date.now() - last > 2000, {
        timeout: 20_000,
      })
      .toBe(true);
  };
}

/**
 * Presses a button whose first request to the server has to renew the cached
 * session cookie, then waits for the page to settle.
 */
export async function pressRenewing(page: Page, target: Locator) {
  const path = new URL(page.url()).pathname;
  const settled = watchRequests(page);
  await page.context().clearCookies({ name: /session_data/ });
  const [reply] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === path,
    ),
    click(target),
  ]);
  expect(
    await reply.headerValue("set-cookie"),
    "the reply renewed the session's cached cookie",
  ).toContain("session_data");
  await settled();
}

/** The notice that someone else's change is there to load. */
export async function expectChangedNotice(page: Page) {
  await expect(changedFlash(page)).toBeVisible();
  await expect(loadLatest(page)).toBeVisible();
}

export async function takeTheLatest(page: Page) {
  await click(loadLatest(page));
  await expect(changedFlash(page)).toHaveCount(0);
}
