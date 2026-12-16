import { signIn } from "../support/auth";
import { getDb } from "../../server/db/index.ts";
import { chapterSettings } from "../../server/db/schema.ts";
import { test, expect } from "../support/test";
import { holdChapterSettings } from "./chapter-settings-helpers";
import { SEEDED, needsDatabase, isPhone, click, shot } from "./shell-helpers";

// Dark mode, and the chapter's name and color in the shell.
// The chapter test saves settings in the e2e database and leaves them (the
// phone and desktop projects run it at the same time, so neither can restore).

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

test("Confirm chapter settings naming the chapter APO SDSU show APO SDSU HQ in the chapter's color", async ({
  context,
  page,
}, testInfo) => {
  // Another spec saves the General form, which would put the old name back.
  const release = await holdChapterSettings(testInfo, "shared");
  const color = { hex: "#0057B8", rgb: "rgb(0, 87, 184)" };
  const db = getDb();
  for (const [name, value] of [
    ["name", "APO SDSU"],
    ["color", color.hex],
  ]) {
    await db
      .insert(chapterSettings)
      .values({ name, value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
  }
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  if (isPhone(page)) {
    await expect(
      page.getByRole("link", { name: "APO SDSU HQ, home" }),
    ).toBeVisible();
    await click(page.getByRole("button", { name: "Open menu" }));
  }
  await expect(
    page
      .getByText("APO SDSU HQ", { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  // Something in the shell (the logo mark) is drawn in the chapter's color.
  const used = await page.evaluate((rgb) => {
    for (const el of document.querySelectorAll("*")) {
      const s = getComputedStyle(el);
      if (
        [
          s.backgroundColor,
          s.color,
          s.fill,
          s.stroke,
          s.borderTopColor,
        ].includes(rgb)
      )
        return true;
    }
    return false;
  }, color.rgb);
  expect(used, "the chapter's color is on the page").toBe(true);
  await shot(page, testInfo, "chapter-name-and-color");
  await release();
});
