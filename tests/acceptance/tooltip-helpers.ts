// Helpers for the tooltip and info button tests. Not a test file.
//
// An info button sits after a term that needs explaining and is named
// "About {term}". Every one is walked the same way, so a term added later is
// held to the same rules as the first:
// - Tab reaches it;
// - hovering it (desktop only: a phone has no hover) and focusing it with the
//   keyboard show the text as a tooltip, which a screen reader reads as the
//   button's description;
// - a click or Enter keeps the same text open in a popover that stays when the
//   pointer leaves, and Escape or a click outside closes;
// - on a phone the popover opens under its button and stays inside the page's
//   16px side padding.
import type { Locator, Page, TestInfo } from "@playwright/test";
import { checkAccessibility, expect } from "../support/test";
import { click, isPhone, shot } from "./shell-helpers";

/** The page's side padding on a phone. */
const PHONE_PADDING = 16;

type Shown = { left: number; right: number; top: number; bottom: number };

/**
 * Where `text` is on screen, or null. A tooltip also keeps a one-pixel copy of
 * its text for screen readers, which is not what a person sees, so a text
 * counts only when it and everything around it takes up room and isn't hidden.
 */
async function findShown(page: Page, text: string): Promise<Shown | null> {
  return page.evaluate((want) => {
    const squash = (s: string) => s.replace(/\s+/g, " ").trim();
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!squash(node.nodeValue ?? "").includes(squash(want))) continue;
      const holder = node.parentElement;
      if (!holder) continue;
      let visible = holder.checkVisibility({
        checkOpacity: true,
        checkVisibilityCSS: true,
      });
      for (
        let el: HTMLElement | null = holder;
        visible && el && el !== document.body;
        el = el.parentElement
      ) {
        const r = el.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) visible = false;
      }
      if (!visible) continue;
      const r = holder.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }
    return null;
  }, text);
}

/** Waits until `text` is on screen (or, with `shown` false, until it is gone). */
export async function expectShown(page: Page, text: string, shown = true) {
  await expect
    .poll(async () => (await findShown(page, text)) !== null, {
      message: `"${text}" ${shown ? "shows" : "is gone"}`,
    })
    .toBe(shown);
}

/** Presses Tab until the target has focus: proof it's in the keyboard's order. */
export async function tabTo(
  page: Page,
  target: Locator,
  presses = 300,
): Promise<void> {
  await expect(target).toBeVisible();
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`Tab didn't reach the control in ${presses} presses`);
}

/**
 * `after` follows `before` in the page and sits right next to it, so the info
 * button is "after" the term it explains and not somewhere else on the page.
 */
export async function expectNextTo(before: Locator, after: Locator) {
  await expect(before).toBeVisible();
  await expect(after).toBeVisible();
  const follows = await before.evaluate(
    (a, b) => !!(a.compareDocumentPosition(b as Node) & 4),
    await after.elementHandle(),
  );
  expect(follows, "the info button comes after the term").toBe(true);
  const a = (await before.boundingBox())!;
  const b = (await after.boundingBox())!;
  const gapX = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
  const gapY = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
  expect(
    Math.hypot(gapX, gapY),
    "the info button sits right beside the term",
  ).toBeLessThanOrEqual(40);
}

/**
 * Moves the pointer off the control until `gone` holds. A tooltip you can
 * hover stays open until the pointer moves again after leaving its trigger,
 * which a person's hand always does and one jump to a corner doesn't.
 */
export async function leaveUntil(page: Page, gone: () => Promise<boolean>) {
  let step = 0;
  await expect
    .poll(
      async () => {
        await page.mouse.move(4 * (step++ % 2), 0);
        return gone();
      },
      { message: "the tooltip closes once the pointer has left" },
    )
    .toBe(true);
}

/**
 * Walks one info button through every rule above. `outside` is a page title or
 * other plain text away from the button: a click on it must close the popover
 * without doing anything else.
 */
export async function expectInfoButton(
  page: Page,
  testInfo: TestInfo,
  opts: {
    button: Locator;
    text: string;
    /** The name the screenshots are saved under. */
    shotName: string;
    outside: Locator;
  },
) {
  const { button, text, shotName, outside } = opts;
  const phone = isPhone(page);
  const description = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const tooltip = page.getByRole("tooltip").filter({ hasText: text }).first();
  await expect(button).toBeVisible();

  // Hover shows it, and moving away takes it back.
  if (!phone) {
    await button.hover();
    await expectShown(page, text);
    await expect(tooltip).toBeAttached();
    await expect(button).toHaveAccessibleDescription(description);
    await leaveUntil(page, async () => (await findShown(page, text)) === null);
  }

  // Keyboard focus shows it, and a screen reader reads it with the button.
  // Tabbing in from the top of a long page scrolls the button into view, and a
  // tooltip closes on any scroll, so once Tab has brought the button on screen
  // it steps off and back on, with nothing left to scroll.
  await tabTo(page, button);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await expectShown(page, text);
  await expect(tooltip).toBeAttached();
  await expect(button).toHaveAccessibleDescription(description);
  await shot(page, testInfo, `${shotName}-tooltip`);
  await checkAccessibility(page);

  // Tab can leave the button on the very edge of a phone's screen, with no room
  // under it, and a popover is drawn above its button then. The tooltip part is
  // done, so centre the button: the popover opens under it from here on.
  await button.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await expect(button).toBeInViewport({ ratio: 1 });

  // Enter opens the popover and Escape closes it.
  await page.keyboard.press("Enter");
  await expectShown(page, text);
  await page.keyboard.press("Escape");
  await expectShown(page, text, false);

  // A click opens it and it stays open when the pointer leaves, which a
  // hover tooltip wouldn't.
  await click(button);
  await expectShown(page, text);
  await page.mouse.move(0, 0);
  await page.mouse.move(2, 2);
  await expectShown(page, text);
  if (phone) {
    const popover = (await findShown(page, text))!;
    const width = page.viewportSize()!.width;
    const at = (await button.boundingBox())!;
    expect(popover.top, "opens under its button").toBeGreaterThanOrEqual(
      at.y + at.height - 1,
    );
    expect(
      popover.left,
      "stays inside the left padding",
    ).toBeGreaterThanOrEqual(PHONE_PADDING - 0.5);
    expect(popover.right, "stays inside the right padding").toBeLessThanOrEqual(
      width - PHONE_PADDING + 0.5,
    );
    expect(
      popover.right - popover.left,
      "at most 280px wide",
    ).toBeLessThanOrEqual(281);
  }
  await shot(page, testInfo, `${shotName}-popover`);
  await checkAccessibility(page);
  await page.keyboard.press("Escape");
  await expectShown(page, text, false);

  // A click outside closes it too.
  await click(button);
  await expectShown(page, text);
  await outside.click();
  await expectShown(page, text, false);
}
