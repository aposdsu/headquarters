import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { MAIN, makePublisher, seedPost, tag } from "./blog-helpers";
import { expectWholeRingInside, reachByKeyboard } from "./focus-ring-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";

// Where a box scrolls or clips, or its items touch each other, the focus ring
// is drawn inside the control's edge, so no side of it is ever cut off.

needsDatabase();

/** A tab's ring is on the 32px shape in it, clear of the current tab's line. */
async function expectTabRing(page: Page, tab: Locator, message: string) {
  await reachByKeyboard(page, tab);
  await expectWholeRingInside(page, "inside it", message);
  const height = await tab.evaluate(
    (el) =>
      [...el.querySelectorAll("*")]
        .find((c) => getComputedStyle(c).outlineStyle !== "none")!
        .getBoundingClientRect().height,
  );
  expect(height, message).toBe(32);
}

test("Confirm the blog feed's current tab and, on a desktop, each month in Archive show a whole focus ring inside their edges", async ({
  context,
  page,
}, testInfo) => {
  const publisher = await makePublisher();
  await seedPost(publisher, `Ringed ${tag()}`, "published");
  await signIn(context, publisher.email);
  await page.goto("/blog");

  await expectTabRing(
    page,
    page.getByRole("tab", { name: /^Feed/ }),
    "the Feed tab",
  );
  await shot(page, testInfo, "tab-focus");

  // Phones have the month in Filter instead.
  if (isPhone(page)) return;
  const months = MAIN(page).getByRole("complementary").getByRole("link");
  await expect(months.first()).toBeVisible();
  for (const month of await months.all()) {
    await reachByKeyboard(page, month);
    await expectWholeRingInside(page, "its own", await month.innerText());
  }
  await shot(page, testInfo, "archive-focus");
});

test("Confirm New event's tabs and both segments of its Add file window show a whole focus ring inside their edges", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/events/new");

  await expectTabRing(
    page,
    page.getByRole("tab", { name: "Event details" }),
    "the Event details tab",
  );

  await click(page.getByRole("button", { name: "Add file" }).first());
  const dialog = page.getByRole("dialog", { name: "Add file" });
  const upload = dialog.getByRole("radio", { name: "Upload" });
  await reachByKeyboard(page, upload);
  await expectWholeRingInside(page, "its own", "the Upload segment");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { name: "Link" })).toBeFocused();
  await expectWholeRingInside(page, "its own", "the Link segment");
  await shot(page, testInfo, "segment-focus");
});

test("Confirm an icon-only segment and, on a desktop, the More tab show a whole focus ring inside their edges", async ({
  page,
}, testInfo) => {
  await page.goto("/test/components/members");
  const segments = page
    .getByRole("radiogroup", { name: "View" })
    .getByRole("radio");
  await reachByKeyboard(
    page,
    segments.and(page.locator('[aria-checked="true"]')),
  );
  await expectWholeRingInside(page, "its own", "the chosen view");
  await page.keyboard.press("ArrowRight");
  await expectWholeRingInside(page, "its own", "the next view");

  // Phones scroll the row of tabs, so only wider screens have More.
  if (isPhone(page)) return;
  // A row too narrow for its tabs puts the rest into More.
  await page
    .getByRole("region", { name: "Underline tabs" })
    .evaluate((el) => (el.style.width = "300px"));
  await expectTabRing(
    page,
    page.getByRole("tab", { name: "More" }),
    "the More tab",
  );
  await shot(page, testInfo, "more-tab-focus");
});

test("Confirm every item in the sidebar, Help and Report a bug included, shows a whole focus ring inside its edge, full or collapsed to icons", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Phones have no sidebar.");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = page.getByRole("navigation", { name: "Menu" });

  const checkEveryItem = async () => {
    const report = control(menu, "Report a bug");
    await expect(report).toBeVisible();
    const items = [
      ...(await menu.getByRole("listitem").getByRole("link").all()),
      menu.getByRole("link", { name: "Help", exact: true }),
      report,
    ];
    expect(items.length).toBeGreaterThan(5);
    for (const [i, item] of items.entries()) {
      await reachByKeyboard(page, item);
      await expectWholeRingInside(page, "its own", `sidebar item ${i + 1}`);
    }
  };

  await checkEveryItem();
  await shot(page, testInfo, "sidebar-focus");
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await checkEveryItem();
  await shot(page, testInfo, "icon-strip-focus");
});
