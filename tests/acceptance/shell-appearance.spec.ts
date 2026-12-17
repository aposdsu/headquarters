import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { SEEDED, needsDatabase, shot } from "./shell-helpers";

// Dark mode. The chapter's name and color in the shell are in
// shell-appearance.alone.spec.ts.

needsDatabase();

test.describe("dark device", () => {
  test.use({ colorScheme: "dark" });

  test("Confirm a device set to dark mode gets the dark theme from the first paint, with no flash of the light one", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    // Records the page's background on every frame from the very first one.
    await page.addInitScript(() => {
      const w = window as unknown as { __bg: number[] };
      w.__bg = [];
      const lum = (c: string) => {
        const m = c.match(/[\d.]+/g)?.map(Number) ?? [];
        return m.length >= 3 && (m[3] ?? 1) > 0
          ? (m[0] + m[1] + m[2]) / 765
          : null;
      };
      const sample = () => {
        const html = document.documentElement;
        const body = document.body;
        const b =
          (body && lum(getComputedStyle(body).backgroundColor)) ??
          (html && lum(getComputedStyle(html).backgroundColor));
        w.__bg.push(b === null ? 1 : b);
        if (w.__bg.length < 60) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.goto("/");
    await page.waitForTimeout(1000);
    const frames = await page.evaluate(
      () => (window as unknown as { __bg: number[] }).__bg,
    );
    expect(frames.length).toBeGreaterThan(0);
    for (const l of frames) expect(l, "every frame is dark").toBeLessThan(0.35);
    await shot(page, testInfo, "dark-mode");
  });
});
