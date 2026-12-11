import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

// Every end-to-end spec imports `test` and `expect` from here instead of
// @playwright/test, so every page a test visits is checked with axe against
// WCAG 2.2 AA (docs/adr/0014):
// - after each page.goto, which throws axe's report straight away;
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

/** Waits for running, finite animations; skeleton pulses never end, so they're skipped. */
function animationsSettled(page: Page) {
  return page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            a.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((a) =>
          a.finished.then(
            () => undefined,
            () => undefined,
          ),
        ),
    ),
  );
}

/** Throws axe's report if the page as it stands has any WCAG 2.2 AA violation. */
export async function checkAccessibility(page: Page): Promise<void> {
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

// Pages in the middle of a page.goto, which checks them itself.
const inGoto = new WeakSet<Page>();
// Checks started by a page's load events. page.goto waits for them before it
// navigates, so they finish before the test leaves the page.
const loadChecks = new WeakMap<Page, Promise<unknown>[]>();

export const test = base.extend({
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
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      await Promise.all(loadChecks.get(page) ?? []);
      inGoto.add(page);
      try {
        const response = await goto(url, options);
        await checkAccessibility(page);
        return response;
      } finally {
        inGoto.delete(page);
      }
    };
    await use(page);
    // Skip when the test already failed, so its first error stays the one reported.
    if (
      testInfo.status === testInfo.expectedStatus &&
      page.url() !== "about:blank"
    ) {
      // A click just before the end may have started a load check; axe can't
      // run twice at once on one page.
      await Promise.all(loadChecks.get(page) ?? []);
      await checkAccessibility(page);
    }
  },
});

export { expect };
