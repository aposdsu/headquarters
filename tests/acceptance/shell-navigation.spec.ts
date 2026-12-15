import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { holdSetupState } from "./setup-checklist-helpers";
import {
  SEEDED,
  click,
  control,
  expectMenuOrder,
  expectNotInMenu,
  heading,
  isPhone,
  link,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// The signed-in app shell's navigation: layout on phone and
// desktop, the menu's groups, the tab bar, back links, the account menu, the
// skip link and sign-in redirect. Names: "Requirements" (route /tasks),
// "Manage requirements", "Membership", and no
// More tab on phones (the app bar's "Open menu" opens the drawer instead).
// Pages that don't exist yet (Events, Requirements, ...) are tested only
// through the menu's links and their order.

needsDatabase();

test("Confirm a phone shows an app bar with Open menu, the logo linking home, the bell and the account button", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  const logo = page.getByRole("link", { name: /HQ, home/ });
  await expect(logo).toBeVisible();
  const logoBox = (await logo.boundingBox())!;
  expect(
    Math.abs(logoBox.x + logoBox.width / 2 - 195),
    "logo centred",
  ).toBeLessThan(12);
  await expect(control(page, /notifications/i).first()).toBeVisible();
  await expect(control(page, /account|Avery/i).first()).toBeVisible();
  await shot(page, testInfo, "phone-app-bar");
});

test("Confirm a desktop has no top bar, a sidebar top row with Search, the bell, Settings and Collapse, and the account button at the sidebar's bottom", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  // No top bar: the page's own header starts at the top of the window.
  const title = page.getByRole("heading", { level: 1 }).first();
  expect((await title.boundingBox())!.y).toBeLessThan(60);
  for (const bar of await page.getByRole("banner").all()) {
    const box = await bar.boundingBox();
    if (box) expect(box.width, "no full-width bar").toBeLessThan(600);
  }
  // The sidebar's top row.
  for (const name of [
    /^Search/,
    /Notifications/,
    /^Settings$/,
    /^Collapse sidebar$/,
  ]) {
    const box = await control(page, name).first().boundingBox();
    expect(box, `${name} is in the sidebar's top row`).not.toBeNull();
    expect(box!.x).toBeLessThan(280);
    expect(box!.y).toBeLessThan(56);
  }
  // The account button, at the sidebar's bottom, opens the menu upward.
  const account = control(page, /Avery/).first();
  const box = (await account.boundingBox())!;
  expect(box.x).toBeLessThan(280);
  expect(box.y).toBeGreaterThan(page.viewportSize()!.height - 140);
  await click(account);
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(box.y + 1);
  await shot(page, testInfo, "desktop-sidebar-account-menu");
});

test("Confirm every page starts at the same left edge, 16px right of the sidebar on a desktop", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Desktop rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const title = page.getByRole("heading", { level: 1 }).first();
  const x = (await title.boundingBox())!.x;
  expect(x).toBeGreaterThanOrEqual(288);
  expect(x).toBeLessThanOrEqual(304);
});

test("Confirm the menu's top group and Chapter group list their pages in order", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [
    link("Home"),
    link("Events"),
    link("Requirements"),
    link("What I owe"),
    heading("Chapter"),
    link("Members"),
    link("Leaderboards"),
    link("Shared files"),
    link("Announcements"),
    link("Store"),
  ]);
  await shot(page, testInfo, "menu-groups");
});

test("Confirm an administrator's menu lists every Officer page, then the Admin pages, in order", async ({
  context,
  page,
}, testInfo) => {
  // Setup is finished and no one else's finishing is under way.
  const release = await holdSetupState(testInfo);
  try {
    await signIn(context, SEEDED.admin);
    await page.goto("/");
    const menu = await openMenu(page);
    await expectMenuOrder(page, menu, [
      link("Home"),
      heading("Chapter"),
      link("Store"),
      heading("Officer"),
      link("Closing queue"),
      link("Free time"),
      link("Manage requirements"),
      link("Money"),
      link("Reports"),
      link("Group email"),
      link("Manage announcements"),
      link("Manage shared files"),
      link("Membership"),
      link("Groups and positions"),
      heading("Admin"),
      link("Permissions"),
      link("Audit log"),
      link("Setup checklist"),
    ]);
    // Chapter settings live in Settings, not in the Admin group.
    await expectNotInMenu(page, menu, [link("Chapter settings")]);
  } finally {
    await release();
  }
});

test("Confirm the menu shows an Officer page only to a member with its permission", async ({
  context,
  page,
}, testInfo) => {
  // Setup is finished and no one else's finishing is under way.
  const release = await holdSetupState(testInfo);
  try {
    await signIn(context, SEEDED.treasurer);
    await page.goto("/");
    const menu = await openMenu(page);
    await expectMenuOrder(page, menu, [heading("Officer"), link("Money")]);
    // Jordan's Treasurer position is in the Executive Board group, so the
    // executive board's permissions come too (Reports, Closing queue, ...).
    await expectMenuOrder(page, menu, [link("Closing queue"), link("Reports")]);
    await expectNotInMenu(page, menu, [
      heading("Admin"),
      link("Permissions"),
      link("Audit log"),
      link("Setup checklist"),
      link("Group email"),
      link("Groups and positions"),
    ]);
  } finally {
    await release();
  }
});

test("Confirm a member with no permissions sees no Officer or Admin group", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const menu = await openMenu(page);
  await expectMenuOrder(page, menu, [link("Home")]);
  await expectNotInMenu(page, menu, [
    heading("Officer"),
    heading("Admin"),
    link("Money"),
    link("Reports"),
    link("Membership"),
    link("Permissions"),
    link("Audit log"),
  ]);
});

test("Confirm the phone's tab bar holds the top group in order, as equal tabs, with no Chapter page and no More tab", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const height = page.viewportSize()!.height;
  const tabs: { name: string; width: number }[] = [];
  for (const item of await page.getByRole("link").all()) {
    const box = await item.boundingBox();
    if (!box || box.y < height - 80) continue;
    const name =
      (await item.getAttribute("aria-label")) ??
      ((await item.innerText()) || "");
    tabs.push({ name: name.trim(), width: box.width });
  }
  expect(tabs.map((t) => t.name)).toEqual([
    "Home",
    "Events",
    "Requirements",
    "What I owe",
  ]);
  for (const t of tabs)
    expect(Math.abs(t.width - tabs[0].width)).toBeLessThan(1.5);
  await shot(page, testInfo, "tab-bar");
});

test("Confirm the home page, a top-level page, has no back button and no way-back link", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  if (isPhone(page)) {
    // A top-level page keeps the menu button where a detail page has a back button.
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  }
  await expect(page.getByText("‹")).toHaveCount(0);
  await expect(control(page, /^Back/)).toHaveCount(0);
});

test("Confirm the account menu holds Your profile, Settings and Sign out", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await click(
    control(page, isPhone(page) ? /account|Avery/i : /Avery/).first(),
  );
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  for (const name of ["Your profile", "Settings", "Sign out"]) {
    await expect(menu.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(menu.getByText("Chapter settings")).toHaveCount(0);
  await shot(page, testInfo, "account-menu");
});

test("Confirm a keyboard user reaches a Skip to content link first, every top-group link, with focus always visible", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      return {
        name: (el.getAttribute("aria-label") || el.innerText || "").trim(),
        visible:
          (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) ||
          s.boxShadow !== "none",
      };
    });
    if (!info) continue;
    if (i === 0) expect(info.name).toBe("Skip to content");
    expect(info.visible, `focus is visible on "${info.name}"`).toBe(true);
    seen.add(info.name);
  }
  for (const name of ["Home", "Events", "Requirements", "What I owe"]) {
    expect(
      [...seen].some((n) => n === name),
      `Tab reaches "${name}"`,
    ).toBe(true);
  }
  // Using the skip link moves focus to the page's title.
  await page.reload();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeFocused();
  await shot(page, testInfo, "skip-link");
});

test("Confirm a page behind sign-in sends a signed-out visitor to the sign-in address, remembering the page", async ({
  page,
}) => {
  await page.goto("/tasks");
  // Sign-in is the home address while signed out (app/(app)/layout.tsx).
  expect(new URL(page.url()).pathname).toBe("/");
  expect(decodeURIComponent(new URL(page.url()).search)).toContain("/tasks");
});
