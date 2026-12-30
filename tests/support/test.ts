import AxeBuilder from "@axe-core/playwright";
import { recordPages } from "./opened-pages";
import {
  test as base,
  expect,
  type Page,
  type Response,
} from "@playwright/test";

// Every end-to-end spec imports `test` and `expect` from here instead of
// @playwright/test, so every page a test visits is checked with axe against
// WCAG 2.2 AA:
// - after each page.goto, page.reload, page.goBack and page.goForward, which
//   throws axe's report straight away;
// - each time a page in the test's browser context finishes loading for any
//   other reason (a click, a redirect, a new tab), reported when the test ends;
// - once more at the end of the test, for wherever the page was left.

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type Violation = Awaited<
  ReturnType<AxeBuilder["analyze"]>
>["violations"][number];

function report(url: string, violations: Violation[]): string {
  const lines = [
    `axe found ${violations.length} accessibility problem(s) on ${url} (WCAG 2.2 AA):`,
  ];
  for (const v of violations) {
    lines.push(
      `- ${v.id} (${v.impact ?? "unknown impact"}): ${v.help}`,
      `  ${v.helpUrl}`,
    );
    for (const node of v.nodes) lines.push(`  at ${node.target.join(" ")}`);
  }
  return lines.join("\n");
}

class AccessibilityProblems extends Error {}

/**
 * Waits until nothing on the page is mid-animation, so axe never reads a color
 * at partial opacity. Looks again after a frame each time, since a transition
 * only starts once the browser has applied the style change, and an animation
 * is "pending" for a moment before it runs. Skeleton pulses never end, so
 * they're skipped, and a cap keeps any other looping animation from hanging
 * the scan.
 */
function animationsSettled(page: Page) {
  return page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const deadline = Date.now() + 3000;
    for (;;) {
      await frame();
      await frame();
      const active = document
        .getAnimations()
        .filter(
          (a) =>
            (a.pending || a.playState === "running") &&
            a.effect?.getComputedTiming().endTime !== Infinity,
        );
      if (active.length === 0 || Date.now() > deadline) return;
      await Promise.race([
        Promise.all(
          active.map((a) =>
            a.finished.then(
              () => undefined,
              () => undefined,
            ),
          ),
        ),
        new Promise((r) => setTimeout(r, Math.max(deadline - Date.now(), 0))),
      ]);
    }
  });
}

// The last check started on each page.
const lastCheck = new WeakMap<Page, Promise<void>>();

/**
 * Throws axe's report if the page as it stands has any WCAG 2.2 AA violation.
 * Checks on one page take turns: axe can't run twice at once there, and a page
 * can finish loading, which starts a check, while another is running.
 */
export function checkAccessibility(page: Page): Promise<void> {
  const before = lastCheck.get(page) ?? Promise.resolve();
  const check = before.catch(() => undefined).then(() => runAxe(page));
  lastCheck.set(page, check);
  return check;
}

async function runAxe(page: Page): Promise<void> {
  const analyze = async () => {
    await animationsSettled(page);
    return (await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze())
      .violations;
  };
  // Something that starts animating while axe runs, like a toast fading in
  // just after load, measures as low contrast halfway. A real problem is
  // still there once it settles, so only those count.
  let violations = await analyze();
  if (violations.length > 0) violations = await analyze();
  if (violations.length > 0)
    throw new AccessibilityProblems(report(page.url(), violations));
}

/**
 * Checks the page scrolled to its top, then puts the scroll back. A test's own
 * scrolling, which a reload, back or forward keeps, can leave a control partly
 * under a fixed bar, where it measures as too small to tap though nobody taps
 * it there.
 */
async function checkFromTop(page: Page): Promise<void> {
  const top = await page.evaluate(() => {
    const y = window.scrollY;
    window.scrollTo({ top: 0, behavior: "instant" });
    return y;
  });
  await checkAccessibility(page);
  if (top > 0) {
    await page.evaluate(
      (y) => window.scrollTo({ top: y, behavior: "instant" }),
      top,
    );
  }
}

// Pages in the middle of a navigation the test started, which checks them itself.
const inGoto = new WeakSet<Page>();
// Checks started by a page's load events. A navigation the test starts waits
// for them before it begins, so they finish before the test leaves the page.
const loadChecks = new WeakMap<Page, Promise<unknown>[]>();

export const test = base.extend<{ opened: void }>({
  // For the nightly run, which checks that a change to a page runs every spec
  // that opens it. A context a test makes itself counts too.
  opened: [
    async ({ browser }, use, testInfo) => {
      // A mark on a describe adds to its tests' own, so both can meet here.
      if (testInfo.tags.includes("@desktop") && testInfo.tags.includes("@both"))
        throw new Error(
          `"${testInfo.title}" is marked @desktop and @both. Keep the one that says where it runs.`,
        );
      const stop = recordPages(
        browser,
        testInfo.file,
        testInfo.project.name.replace("-alone", ""),
      );
      await use();
      stop();
    },
    { auto: true },
  ],
  context: async ({ context }, use, testInfo) => {
    const checks: Promise<string | null>[] = [];
    context.on("page", (page) => {
      page.on("load", () => {
        if (inGoto.has(page)) return;
        const check = checkAccessibility(page).then(
          () => null,
          // A page a click took the test away from before axe finished isn't a failure.
          (e) => (e instanceof AccessibilityProblems ? e.message : null),
        );
        checks.push(check);
        loadChecks.set(page, [...(loadChecks.get(page) ?? []), check]);
      });
    });
    await use(context);
    const problems = (await Promise.all(checks)).filter((p) => p !== null);
    if (testInfo.status === testInfo.expectedStatus && problems.length > 0) {
      throw new AccessibilityProblems(problems.join("\n\n"));
    }
  },
  page: async ({ page }, use, testInfo) => {
    // axe opens a blank page in the same browser context while it runs, so a
    // check still running in the background makes the test's next context-wide
    // call (going offline, moving the clock) fail with "Target page, context
    // or browser has been closed". Navigations the test starts run their check
    // before they return instead, so nothing is left running.
    const checked = async (run: () => Promise<Response | null>) => {
      await Promise.all(loadChecks.get(page) ?? []);
      inGoto.add(page);
      try {
        const response = await run();
        await checkFromTop(page);
        return response;
      } finally {
        inGoto.delete(page);
      }
    };
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    const goBack = page.goBack.bind(page);
    const goForward = page.goForward.bind(page);
    page.goto = (url, options) => checked(() => goto(url, options));
    page.reload = (options) => checked(() => reload(options));
    page.goBack = (options) => checked(() => goBack(options));
    page.goForward = (options) => checked(() => goForward(options));
    await use(page);
    // Skip when the test already failed, so its first error stays the one reported.
    if (
      testInfo.status === testInfo.expectedStatus &&
      page.url() !== "about:blank"
    ) {
      // A click just before the end may have started a load check, or may only
      // start one now, which the check below covers. Let one already started see
      // the page before the scroll.
      inGoto.add(page);
      await page.waitForLoadState("load");
      await Promise.all(loadChecks.get(page) ?? []);
      await checkFromTop(page);
    }
  },
});

export { expect };
