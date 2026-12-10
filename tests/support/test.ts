import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

// Every end-to-end spec imports `test` and `expect` from here instead of
// @playwright/test, so every page a test visits is checked with axe against
// WCAG 2.2 AA (docs/adr/0014): after each page.goto, and once more at the end
// of the test for wherever clicks and redirects left the page.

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

/** Throws axe's report if the page as it stands has any WCAG 2.2 AA violation. */
export async function checkAccessibility(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_22_AA)
    .analyze();
  if (violations.length > 0) throw new Error(report(page.url(), violations));
}

export const test = base.extend({
  page: async ({ page }, use, testInfo) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const response = await goto(url, options);
      await checkAccessibility(page);
      return response;
    };
    await use(page);
    // Skip when the test already failed, so its first error stays the one reported.
    if (
      testInfo.status === testInfo.expectedStatus &&
      page.url() !== "about:blank"
    ) {
      await checkAccessibility(page);
    }
  },
});

export { expect };
