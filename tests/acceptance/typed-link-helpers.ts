import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { clickReady } from "./events-calendar-helpers";

// Helpers for following a link right after typing in a search. A search that
// changes the address after a pause can call off a page that's still opening,
// so the tests make the linked page's answer slower than the pause, and type
// and follow before the pause is over.

/** Longer than any search's pause after typing. */
const HOLD_MS = 1_500;
/** The shortest of those pauses: an action this soon after typing is inside it. */
const PAUSE_MS = 250;

/**
 * Holds back the answer to the navigation `matches` picks out. A prefetch of
 * the same address is let through: holding it would slow nothing the member
 * waits for.
 */
export async function holdNavigation(
  page: Page,
  matches: (url: URL) => boolean,
) {
  let answered = 0;
  await page.route(matches, async (route) => {
    const headers = route.request().headers();
    if (
      !headers["rsc"] ||
      headers["next-router-prefetch"] ||
      headers["next-router-segment-prefetch"]
    ) {
      return route.fallback();
    }
    await new Promise((done) => setTimeout(done, HOLD_MS));
    // The page may have given up on it, which the test sees in its address.
    await route.continue().catch(() => {});
    answered++;
  });
  return {
    /** The held answer has gone to the page, so the search's pause is long over. */
    async passed() {
      await expect
        .poll(() => answered, {
          message: "the navigation's own request was held and then answered",
          timeout: 15_000,
        })
        .toBeGreaterThan(0);
    },
  };
}

/** Waits until the page answers to typing and has fetched what it fetches ahead. */
export async function ready(page: Page, field: Locator) {
  await page.waitForLoadState("networkidle");
  await clickReady(field);
}

/** Puts `text` in the field as typing does, and notes when, in the page. */
async function type(field: Locator, text: string) {
  await field.evaluate((input, value) => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    const times = window as unknown as { typedAt: number; actedAt?: number };
    times.actedAt = undefined;
    const note = () => {
      times.actedAt ??= performance.now();
    };
    addEventListener("keydown", note, { capture: true, once: true });
    // A menu that opens on the press itself stops the mousedown after it.
    addEventListener("pointerdown", note, { capture: true, once: true });
    times.typedAt = performance.now();
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
}

/** Types, then clicks the link from the same script, before the pause is over. */
export async function typeAndClick(
  field: Locator,
  text: string,
  link: Locator,
) {
  const target = await link.elementHandle();
  await field.evaluate(
    (input, [value, anchor]) =>
      new Promise<void>((done) => {
        const set = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!;
        set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // A moment, as between any two things a person does. Timers run in
        // order, so this one still fires before the search's.
        setTimeout(() => {
          (anchor as HTMLElement).click();
          done();
        }, 50);
      }),
    [text, target] as const,
  );
}

/**
 * Types, then does `act` with the real keyboard or mouse, and fails unless the
 * page got it before the pause was over: later, nothing would be tested.
 */
export async function typeThen(
  page: Page,
  field: Locator,
  text: string,
  act: () => Promise<void>,
) {
  await type(field, text);
  await act();
  // A page that has moved on keeps the same window, so the times are still there.
  const after = await page.evaluate(() => {
    const times = window as unknown as { typedAt: number; actedAt?: number };
    return times.actedAt === undefined ? null : times.actedAt - times.typedAt;
  });
  expect(after, "the key or button reached the page").not.toBeNull();
  expect(after!, "it was pressed inside the search's pause").toBeLessThan(
    PAUSE_MS,
  );
}

/**
 * Types, then goes back from the same script, before the pause is over. The
 * browser's Back button isn't a key a test can press; history is what it moves.
 */
export async function typeAndBack(field: Locator, text: string) {
  await field.evaluate(
    (input, value) =>
      new Promise<void>((done) => {
        const set = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!;
        set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // Timers run in order, so this one fires before the search's.
        setTimeout(() => {
          history.back();
          done();
        }, 50);
      }),
    text,
  );
}
