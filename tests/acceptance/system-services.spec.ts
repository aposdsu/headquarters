import type { Page } from "@playwright/test";
import { expect } from "../support/test";
import { asSystemAdmin, signInMember, test } from "./system-page-helpers";
import { click, isPhone, openMenu, shot } from "./shell-helpers";
import { repoFileExists, repoFileOf } from "./system-services-helpers";

// The Services item in the system admin's menu, the Help page, and who may open
// either. Nothing here reads a service, so these run beside the other specs.
//
// Assumptions the build must meet:
// - The row's arrow is a button named "Show each of the services" (aria-expanded
//   false) or "Hide each of the services" (true); the name "Services" is a link.
// - A service in the list is a link to /system/services/<slug> that holds its logo
//   (an svg or img); the list has ten.
// - The choice is kept in the browser (storage), not on the server.

const serviceLinks = (page: Page, scope: Page | ReturnType<Page["locator"]>) =>
  // Only the menu's own list: on a wide screen the scope is the whole page,
  // whose table links to each service too. The arrow is looked for inside the
  // row, so it is built from the page, not from the scope.
  scope
    .getByRole("listitem")
    .filter({
      has: page.getByRole("button", {
        name: /(Show|Hide) each of the services/,
      }),
    })
    .locator('a[href^="/system/services/"]');

const arrow = (scope: Page | ReturnType<Page["locator"]>) =>
  scope.getByRole("button", { name: /(Show|Hide) each of the services/ });

test("Confirm the arrow beside Services lists every service with its logo without leaving the page, and the choice is kept in that browser", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    // Closed on a page that isn't Services.
    const menu = await openMenu(page);
    await expect(arrow(menu)).toHaveAttribute("aria-expanded", "false");
    await expect(serviceLinks(page, menu)).toHaveCount(0);

    await click(arrow(menu));
    await expect(page).toHaveURL(/\/system$/);
    await expect(arrow(menu)).toHaveAttribute("aria-expanded", "true");
    await expect(arrow(menu)).toHaveAccessibleName("Hide each of the services");
    await expect(serviceLinks(page, menu)).toHaveCount(10);
    for (const a of await serviceLinks(page, menu).all())
      await expect(a.locator("svg, img").first()).toBeVisible();
    await shot(page, testInfo, "services-menu-open");

    // Kept: it stays open on another page and after a reload.
    await page.goto("/system");
    const again = await openMenu(page);
    await expect(arrow(again)).toHaveAttribute("aria-expanded", "true");
    await expect(serviceLinks(page, again)).toHaveCount(10);

    // Closed by choice on Services, where it would start open, and kept closed.
    await page.goto("/system/services");
    const onServices = await openMenu(page);
    await click(arrow(onServices));
    await expect(page).toHaveURL(/\/system\/services$/);
    await expect(arrow(onServices)).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    const reloaded = await openMenu(page);
    await expect(arrow(reloaded)).toHaveAttribute("aria-expanded", "false");
  });
});

test("Confirm the Services list starts open on Services and on a service's page", async ({
  page,
}) => {
  await asSystemAdmin(page, async () => {
    await page.goto("/system/services");
    let menu = await openMenu(page);
    await expect(arrow(menu)).toHaveAttribute("aria-expanded", "true");
    await expect(serviceLinks(page, menu)).toHaveCount(10);

    // A phone shows a back link, not the menu, on a service's own page.
    await page.goto("/system/services/neon");
    if (isPhone(page)) {
      await expect(
        page.getByRole("banner").getByRole("link", { name: "Services" }),
      ).toBeVisible();
      return;
    }
    menu = await openMenu(page);
    await expect(arrow(menu)).toHaveAttribute("aria-expanded", "true");
    await expect(menu.getByRole("link", { name: /Neon/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

test("Confirm the tablet's rail has no list and Services there opens the page", async ({
  page,
}) => {
  test.skip(
    isPhone(page),
    "Checked once, at tablet width, from the desktop run",
  );
  await page.setViewportSize({ width: 820, height: 1100 });
  await asSystemAdmin(page, async () => {
    await expect(arrow(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Services" }).first().click();
    await expect(page).toHaveURL(/\/system\/services$/);
  });
});

const JOBS = [
  "Something is broken",
  "One feature isn't working",
  "An admin can't sign in",
  "A system admin can't sign in",
  "Something changed and you don't know why",
  "Handing the app over",
];
const BOXES = [
  "When something breaks",
  "Accounts and handover",
  "How the app works",
];

test("Confirm Help covers a system admin's jobs and documents, links the members' help once, and every document it links to exists", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    await page.goto("/system/help");
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "Help", level: 1 }),
    ).toBeVisible();
    await expect(main.getByText(/For system admins/)).toBeVisible();

    await expect(
      main.getByRole("heading", { name: "Common jobs" }),
    ).toBeVisible();
    for (const j of JOBS) await expect(main.getByText(j).first()).toBeVisible();

    const docsHeading = main.getByRole("heading", { name: "Documentation" });
    await expect(docsHeading).toBeVisible();
    let previous = (await docsHeading.boundingBox())!.y;
    for (const b of BOXES) {
      await expect(main.getByRole("heading", { name: b })).toBeVisible();
      const y = (await main.getByRole("heading", { name: b }).boundingBox())!.y;
      expect(y).toBeGreaterThan(previous);
      previous = y;
    }

    // The members' help, once; nothing written for members is shown here.
    await expect(main.locator('a[href="/help"]')).toHaveCount(1);
    await expect(main.getByText(/sign up for events/i)).toHaveCount(0);

    // Each document is a link to its file in the repository, which exists.
    const links = await main.locator('a[target="_blank"]').all();
    expect(links.length).toBeGreaterThanOrEqual(14);
    for (const a of links) {
      const href = (await a.getAttribute("href"))!;
      const file = repoFileOf(href);
      expect(file, `${href} points at a file in the repository`).not.toBeNull();
      expect(repoFileExists(file!), `${file} exists`).toBe(true);
    }
    await shot(page, testInfo, "system-help");
  });
});

const PAGES = ["/system/services", "/system/services/neon", "/system/help"];

test("Confirm a chapter admin who isn't a system admin can't see Services or Help", async ({
  page,
}) => {
  await signInMember(page.context(), { admin: true });
  for (const path of PAGES) {
    for (const headers of [{ RSC: "1" }, {}] as Record<string, string>[]) {
      const res = await page.request.get(path, { headers, maxRedirects: 0 });
      expect(res.status(), `${path} ${JSON.stringify(headers)}`).toBe(404);
      expect(await res.text(), path).not.toMatch(
        /Common jobs|Everything the app runs on|If it's down/,
      );
    }
  }
});

test("Confirm someone who isn't signed in can't see Services or Help", async ({
  page,
}) => {
  for (const path of PAGES) {
    const res = await page.request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).not.toBe(200);
    expect(await res.text(), path).not.toMatch(
      /Common jobs|Everything the app runs on|If it's down/,
    );
  }
});

test("Confirm Services in the collapsed sidebar strip opens the Services page", async ({
  page,
}, testInfo) => {
  test.skip(isPhone(page), "The phone has no sidebar to collapse.");
  await asSystemAdmin(page, async () => {
    await click(page.getByRole("button", { name: "Collapse sidebar" }));
    const strip = page.getByRole("navigation", { name: "Menu" });
    await expect(
      strip.getByRole("button", { name: "Expand sidebar" }),
    ).toBeVisible();
    await expect(arrow(strip)).toHaveCount(0);
    await shot(page, testInfo, "services-collapsed-strip");
    await click(strip.getByRole("link", { name: "Services" }));
    await expect(page).toHaveURL(/\/system\/services$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Services" }),
    ).toBeVisible();
  });
});

test("Confirm Services in the phone's bar opens the Services page", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "The phone's bar");
  await asSystemAdmin(page, async () => {
    const bar = page.getByRole("navigation", { name: "Main pages" });
    await expect(bar.getByRole("link", { name: "Services" })).toBeVisible();
    await shot(page, testInfo, "services-phone-bar");
    await click(bar.getByRole("link", { name: "Services" }));
    await expect(page).toHaveURL(/\/system\/services$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Services" }),
    ).toBeVisible();
  });
});
