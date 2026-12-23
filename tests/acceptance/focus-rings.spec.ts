import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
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
  test.skip(!switchOn("blog"), "The blog is switched off in this run");
  const publisher = await makePublisher();
  const mark = tag();
  await seedPost(publisher, `Ringed ${mark}`, "published");
  await signIn(context, publisher.email);
  // Only this post: a longer feed loads more as Shift+Tab leaves Archive for
  // its end, and Tab would then go to a new post. The months cover every post.
  await page.goto(`/blog?q=${mark}`);
  await expect(MAIN(page).getByRole("article")).toHaveCount(1);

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

test("Confirm New event's tabs, Reports' tabs and the chosen segment of the Add file window show a whole focus ring inside their edges", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/events/new");

  // Without calendar reading there is no Find a time, so New event has no tabs.
  if (switchOn("calendar-reading")) {
    await expectTabRing(
      page,
      page.getByRole("tab", { name: "Event details" }),
      "the Event details tab",
    );
  }

  await click(page.getByRole("button", { name: "Add file" }).first());
  const dialog = page.getByRole("dialog", { name: "Add file" });
  const upload = dialog.getByRole("radio", { name: "Upload" });
  await reachByKeyboard(page, upload);
  await expectWholeRingInside(page, "its own", "the Upload segment");
  await shot(page, testInfo, "segment-focus");

  await page.goto("/reports/progress");
  const reports = page.getByRole("navigation", { name: "Reports" });
  for (const name of ["Member progress", "Custom reports"]) {
    await expectTabRing(page, reports.getByRole("link", { name }), name);
  }
  await shot(page, testInfo, "reports-tab-focus");
});

test("Confirm segments in words and icon-only, and on a desktop the More tab, show a whole focus ring inside their edges", async ({
  page,
}, testInfo) => {
  await page.goto("/test/components/members");
  const view = (name: string) =>
    page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name });
  await reachByKeyboard(page, view("List"));
  await expectWholeRingInside(page, "its own", "the chosen view");
  await page.keyboard.press("ArrowRight");
  await expect(view("Cards")).toBeFocused();
  await expectWholeRingInside(page, "its own", "the next view");

  await page.goto("/test/components/groups");
  const effect = (name: string) =>
    page
      .getByRole("radiogroup", { name: "What it does", exact: true })
      .getByRole("radio", { name });
  await reachByKeyboard(page, effect("Take it away"));
  await expectWholeRingInside(page, "its own", "the chosen segment");
  await page.keyboard.press("ArrowLeft");
  await expect(effect("Add it")).toBeFocused();
  await expectWholeRingInside(page, "its own", "the next segment");
  await shot(page, testInfo, "word-segment-focus");

  // Phones scroll the row of tabs, so only wider screens have More.
  if (isPhone(page)) return;
  await page.goto("/test/components/members");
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

/** Tabs to each in turn. */
async function expectRingOnEach(page: Page, items: Locator[], on: string) {
  for (const [i, item] of items.entries()) {
    await reachByKeyboard(page, item);
    await expectWholeRingInside(page, "its own", `${on} ${i + 1}`);
  }
}

/** The focused tab's ring starts below the line across the current tab's top. */
const clearOfCurrentLine = (tab: Locator) =>
  tab.evaluate((el) => {
    const style = getComputedStyle(el);
    const line = getComputedStyle(el, "::before");
    const top = el.getBoundingClientRect().top;
    const lineBottom =
      top + el.clientTop + parseFloat(line.top) + parseFloat(line.height);
    const ringTop =
      top - parseFloat(style.outlineOffset) - parseFloat(style.outlineWidth);
    return ringTop >= lineBottom;
  });

test("Confirm each menu's items show a whole focus ring inside their edges: the tab bar on phones, and on wider screens the sidebar, full and collapsed, with its account button, the settings menu and the tablet's rail", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");

  if (isPhone(page)) {
    const bar = page.getByRole("navigation", { name: "Main pages" });
    await expect(bar.getByRole("link").first()).toBeVisible();
    const tabs = await bar.getByRole("link").all();
    expect(tabs.length).toBeGreaterThan(2);
    await expectRingOnEach(page, tabs, "tab");
    // The home page's tab is current, with the line across its top.
    const current = bar.locator('[aria-current="page"]');
    await reachByKeyboard(page, current);
    expect(await clearOfCurrentLine(current)).toBe(true);
    await shot(page, testInfo, "tab-bar-focus");
    return;
  }

  const menu = page.getByRole("navigation", { name: "Menu" });
  const checkSidebar = async () => {
    const report = control(menu, "Report a bug");
    await expect(report).toBeVisible();
    const items = [
      ...(await menu.getByRole("listitem").getByRole("link").all()),
      menu.getByRole("link", { name: "Help", exact: true }),
      report,
      menu.getByRole("button", { name: /Avery/ }),
    ];
    expect(items.length).toBeGreaterThan(6);
    await expectRingOnEach(page, items, "sidebar item");
  };

  await checkSidebar();
  await shot(page, testInfo, "sidebar-focus");
  await click(page.getByRole("button", { name: "Collapse sidebar" }));
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await checkSidebar();
  await shot(page, testInfo, "icon-strip-focus");

  await page.goto("/settings");
  const settings = page
    .getByRole("navigation", { name: "Settings", exact: true })
    .getByRole("link");
  await expect(settings.first()).toBeVisible();
  await expectRingOnEach(page, await settings.all(), "settings link");
  await shot(page, testInfo, "settings-menu-focus");

  // A tablet's width, where the menu is a rail down the left.
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  const rail = page.getByRole("navigation", { name: "Main pages" });
  const items = rail.getByRole("link").or(rail.getByRole("button"));
  await expect(rail.getByRole("button", { name: "More" })).toBeVisible();
  await expectRingOnEach(page, await items.all(), "rail item");
  await shot(page, testInfo, "rail-focus");
});
