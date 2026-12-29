// For the specs about a save that is refused while its reply also renews the
// sign-in cookie. Next.js then sends the newest page back with the reply, and
// a form that started again from it would lose what was typed. The cookie that
// caches the session lasts a few minutes, so these take it away to make the
// next save renew it.
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { click, control } from "./shell-helpers";

export const CHANGED = "This has changed since you opened it.";
// For a form whose save sends everything on it.
export const REPLACES = "If you save, your version replaces theirs.";

export const NO_PERMISSION = "You don't have permission to do that.";
/** The toast for a save that got no answer: it says to check the connection. */
export const FAILED_NO_ANSWER =
  /Couldn't save your changes\. Check your connection and try again\./;
/** The toast for a save the server answered with an error: no connection advice. */
export const FAILED_REFUSED = /Couldn't save your changes\. Try again\./;
/** Neither failed-save toast is shown. */
export async function expectNoFailedSave(page: Page) {
  await expect(page.getByText(FAILED_NO_ANSWER)).toHaveCount(0);
  await expect(page.getByText(FAILED_REFUSED)).toHaveCount(0);
}

export const changedFlash = (page: Page) => page.getByText(CHANGED);
/** The whole flash that says this, which is what takes focus. */
export const flash = (page: Page, words: string) =>
  page.getByRole("alert").filter({ hasText: words });
/**
 * Why a save was refused, said above the form with focus on it, and not as a
 * failure that trying again could fix.
 */
export async function expectWhyAtTop(
  page: Page,
  words: string,
  firstField: Locator,
) {
  const why = flash(page, words);
  await expect(why).toBeFocused();
  await expect(why).toBeInViewport();
  const [whyBox, fieldBox] = await Promise.all([
    why.boundingBox(),
    firstField.boundingBox(),
  ]);
  expect(whyBox!.y).toBeLessThan(fieldBox!.y);
  await expectNoFailedSave(page);
}
export const replacesWarning = (page: Page) => page.getByText(REPLACES);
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
 * Does something whose first request to the server has to renew the cached
 * session cookie, then waits for the page to settle.
 */
export async function whileRenewing(page: Page, act: () => Promise<unknown>) {
  const path = new URL(page.url()).pathname;
  const settled = watchRequests(page);
  await page.context().clearCookies({ name: /session_data/ });
  const [reply] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === path,
    ),
    act(),
  ]);
  expect(
    await reply.headerValue("set-cookie"),
    "the reply renewed the session's cached cookie",
  ).toContain("session_data");
  await settled();
}

export const pressRenewing = (page: Page, target: Locator) =>
  whileRenewing(page, () => click(target));

/** The notice on a form whose save would replace what the other person saved. */
export async function expectChangedNotice(page: Page) {
  await expect(changedFlash(page)).toBeVisible();
  await expect(replacesWarning(page)).toBeVisible();
  await expect(loadLatest(page)).toBeVisible();
}

/** The same words inside a question asked before saving, not only behind it. */
export async function expectNoticeInside(dialog: Locator) {
  await expect(dialog.getByText(CHANGED)).toBeVisible();
  await expect(dialog.getByText(REPLACES)).toBeVisible();
}

/** Focus is somewhere inside the question, not behind it. */
export async function expectFocusInside(dialog: Locator) {
  await expect(dialog.locator(":focus")).toHaveCount(1);
}

export async function takeTheLatest(page: Page) {
  await click(loadLatest(page));
  await expect(changedFlash(page)).toHaveCount(0);
  await expect(replacesWarning(page)).toHaveCount(0);
}
