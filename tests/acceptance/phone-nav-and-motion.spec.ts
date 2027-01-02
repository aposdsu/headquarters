import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makeAudienceEvent } from "./events-helpers";
import { makeMember, tag } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  openMenu,
  shot,
} from "./shell-helpers";

// The phone's bottom tab bar (safe areas, instant feedback, loading skeletons)
// and the one set of motion tokens every overlay uses: opening takes 0.2s on
// an ease-out curve, closing 0.15s on an ease-in curve, and reduced motion
// turns the movement off.
//
// Revised after it was first written: the client changed the bar from a
// full-width strip to a floating bar, on phones and tablets alike, so the
// size, spacing, current-tab and tablet cases describe that bar.

needsDatabase();

const OPEN = { duration: "0.2s", curve: "cubic-bezier(0.16, 1, 0.3, 1)" };
const CLOSE = { duration: "0.15s", curve: "cubic-bezier(0.4, 0, 1, 1)" };

const bar = (page: Page) =>
  page.locator('nav[aria-label="Main pages"][data-bottom-bar]');
const tab = (page: Page, name: string) =>
  bar(page).getByRole("link", { name, exact: true });

async function signedIn(page: Page, context: Parameters<typeof signIn>[0]) {
  const me = await makeMember({ lastName: `Nav${tag()}`, signIn: true });
  await signIn(context, me.email);
  return me;
}

/** Holds back the page and its data for one address, for `ms`. */
async function delay(page: Page, pathname: string, ms: number) {
  await page.route(
    (url) => url.pathname === pathname,
    async (route) => {
      await new Promise((r) => setTimeout(r, ms));
      await route.continue();
    },
  );
}

/** Starts recording the animation an element has the moment it opens or closes. */
async function watch(target: Locator) {
  await target.evaluate((el) => {
    const w = window as unknown as Record<string, unknown>;
    w.__motion = {};
    const read = () => {
      const s = getComputedStyle(el);
      return {
        name: s.animationName,
        duration: s.animationDuration,
        curve: s.animationTimingFunction,
      };
    };
    (w.__motion as Record<string, unknown>)[el.getAttribute("data-state")!] =
      read();
    new MutationObserver(() => {
      const state = el.getAttribute("data-state")!;
      (w.__motion as Record<string, unknown>)[state] = read();
    }).observe(el, { attributes: true, attributeFilter: ["data-state"] });
  });
}

type Motion = { name: string; duration: string; curve: string };
const recorded = (page: Page, state: string) =>
  page.evaluate(
    (s) =>
      ((window as unknown as Record<string, Record<string, Motion>>).__motion ??
        {})[s] ?? null,
    state,
  );

async function expectTokens(page: Page, label: string) {
  await expect
    .poll(() => recorded(page, "closed"), { message: `${label} closes` })
    .not.toBeNull();
  const open = (await recorded(page, "open"))!;
  const closed = (await recorded(page, "closed"))!;
  expect(open.duration, `${label} opens in 0.2s`).toBe(OPEN.duration);
  expect(open.curve, `${label} opens on the ease-out curve`).toBe(OPEN.curve);
  expect(closed.duration, `${label} closes in 0.15s`).toBe(CLOSE.duration);
  expect(closed.curve, `${label} closes on the ease-in curve`).toBe(
    CLOSE.curve,
  );
}

test("Confirm the page asks the phone to draw under its rounded corners and home bar", async ({
  page,
}) => {
  await page.goto("/about");
  await expect(page.locator("meta[name=viewport]")).toHaveAttribute(
    "content",
    /viewport-fit=cover/,
  );
});

test("Confirm the phone's tab bar floats 16px in from each side with rounded ends, a 1px border and 6px of padding, 12px above the bottom", async ({
  context,
  page,
}, testInfo) => {
  await signedIn(page, context);
  await page.goto("/");
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toHaveCSS("position", "fixed");
  await expect(bar(page)).toHaveCSS("border-top-width", "1px");
  await expect(bar(page)).toHaveCSS("padding-top", "6px");
  await expect(bar(page)).toHaveCSS("padding-left", "6px");
  const box = (await bar(page).boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x, "16px in from the left").toBeCloseTo(16, 0);
  expect(
    view.width - (box.x + box.width),
    "16px in from the right",
  ).toBeCloseTo(16, 0);
  // No safe area in a desktop-size browser, so the offset is its 12px floor.
  expect(
    view.height - (box.y + box.height),
    "12px above the bottom",
  ).toBeCloseTo(12, 0);
  const radius = parseFloat(
    await bar(page).evaluate((el) => getComputedStyle(el).borderTopLeftRadius),
  );
  expect(radius, "ends are rounded").toBeGreaterThanOrEqual(box.height / 2);
  await shot(page, testInfo, "tab-bar-floating");
});

test("Confirm every tab in the phone's tab bar is at least 48px tall and 44px wide, with a 24px radius", async ({
  context,
  page,
}) => {
  await signedIn(page, context);
  await page.goto("/");
  await expect(bar(page)).toBeVisible();
  const links = bar(page).getByRole("link");
  const count = await links.count();
  expect(count).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < count; i++) {
    const b = (await links.nth(i).boundingBox())!;
    expect(b.width, `tab ${i} is 44px wide`).toBeGreaterThanOrEqual(44);
    expect(b.height, `tab ${i} is 48px tall`).toBeGreaterThanOrEqual(48);
    await expect(links.nth(i)).toHaveCSS("border-top-left-radius", "24px");
  }
});

test("Confirm the current tab has a soft grey pill and a bolder icon, and no orange line", async ({
  context,
  page,
}, testInfo) => {
  await signedIn(page, context);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(bar(page)).toBeVisible();
  const current = bar(page).locator('a[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveCSS("background-color", "rgb(234, 238, 242)");
  await expect(current).toHaveCSS("border-top-left-radius", "24px");
  const stroke = (l: Locator) =>
    l
      .locator("svg")
      .first()
      .evaluate((el) => getComputedStyle(el).strokeWidth);
  expect(parseFloat(await stroke(current))).toBeCloseTo(2.25, 2);
  const others = bar(page).locator("a:not([aria-current])");
  expect(await others.count()).toBeGreaterThanOrEqual(1);
  for (let i = 0; i < (await others.count()); i++) {
    expect(parseFloat(await stroke(others.nth(i)))).toBeCloseTo(1.75, 2);
    await expect(others.nth(i)).toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
  }
  const line = await current.evaluate(
    (el) => getComputedStyle(el, "::before").content,
  );
  expect(["none", "normal"], "no line above the current tab").toContain(line);
  await shot(page, testInfo, "tab-bar-current-pill");
});

test("Confirm the page keeps room at its end for the floating tab bar, and a form's fixed action bar sits above it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/settings/chapter/general");
  await expect(bar(page)).toBeVisible();
  const nav = (await bar(page).boundingBox())!;
  const view = page.viewportSize()!;
  const room = nav.height + (view.height - (nav.y + nav.height));
  const padding = await page
    .locator("main")
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
  expect(
    padding,
    "main's bottom padding clears the bar",
  ).toBeGreaterThanOrEqual(room - 1);
  const actions = page.locator("div[data-bottom-bar]").first();
  await expect(actions).toBeVisible();
  await expect(actions).toHaveCSS("position", "fixed");
  const a = (await actions.boundingBox())!;
  expect(
    a.y + a.height,
    "the action bar's bottom is at the tab bar's top or above",
  ).toBeLessThanOrEqual(nav.y + 1);
  await shot(page, testInfo, "action-bar-above-tab-bar");
});

test(
  "Confirm the phone's tab bar is not displayed at desktop size",
  { tag: "@desktop" },
  async ({ context, page }) => {
    await signedIn(page, context);
    await page.goto("/");
    expect(isPhone(page)).toBe(false);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(bar(page)).toHaveCSS("display", "none");
  },
);

for (const name of ["Events", "Requirements"]) {
  test(`Confirm tapping the ${name} tab marks it as the current page at once, while the page is still loading, and the page then opens`, async ({
    context,
    page,
  }, testInfo) => {
    await signedIn(page, context);
    await page.goto("/");
    await expect(tab(page, name)).toBeVisible();
    const path = `/${name.toLowerCase()}`;
    await delay(page, path, 1500);
    await click(tab(page, name));
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page", {
      timeout: 300,
    });
    await shot(page, testInfo, `${name.toLowerCase()}-tab-marked`);
    await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 10_000 });
    await expect(
      page.getByRole("heading", { level: 1, name, exact: true }),
    ).toBeVisible();
    await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
  });

  test(`Confirm tapping the ${name} tab shows the ${name} title with a loading skeleton within half a second, while the page is held back`, async ({
    context,
    page,
  }, testInfo) => {
    await signedIn(page, context);
    await page.goto("/");
    await expect(tab(page, name)).toBeVisible();
    await delay(page, `/${name.toLowerCase()}`, 2500);
    await click(tab(page, name));
    await expect(page.locator("[aria-busy]").first()).toBeVisible({
      timeout: 500,
    });
    await expect(
      page.getByRole("heading", { level: 1, name, exact: true }),
    ).toBeVisible({ timeout: 500 });
    await shot(page, testInfo, `${name.toLowerCase()}-skeleton`);
  });
}

test("Confirm tapping the Events tab, then Back, leaves the Home tab as the current page and Events not", async ({
  context,
  page,
}) => {
  await signedIn(page, context);
  await page.goto("/");
  await expect(tab(page, "Events")).toBeVisible();
  await delay(page, "/events", 1000);
  await click(tab(page, "Events"));
  await expect(tab(page, "Events")).toHaveAttribute("aria-current", "page", {
    timeout: 300,
  });
  await expect(page).toHaveURL(/\/events$/, { timeout: 10_000 });
  await page.goBack();
  await expect(page).not.toHaveURL(/\/events$/);
  await expect(tab(page, "Home")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "Events")).not.toHaveAttribute("aria-current", "page");
});

test("Confirm opening an event from the Events list shows no Events list title or skeleton while the event loads", async ({
  context,
  page,
}) => {
  await signedIn(page, context);
  const title = `Loading ${tag()}`;
  const id = await makeAudienceEvent({ title, whoCanSee: "everyone" });
  await page.goto("/events");
  const link = page.getByRole("link", { name: title }).first();
  await expect(link).toBeVisible();
  await delay(page, `/events/${id}`, 2500);
  await click(link);
  await expect(page.locator("[aria-busy]").first()).toBeVisible({
    timeout: 1000,
  });
  await expect(
    page.getByRole("heading", { level: 1, name: "Events" }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`), {
    timeout: 10_000,
  });
});

test("Confirm the phone's menu drawer opens in 0.2s on the ease-out curve and closes in 0.15s on the ease-in curve", async ({
  context,
  page,
}, testInfo) => {
  await signedIn(page, context);
  await page.goto("/");
  await click(page.getByRole("button", { name: "Open menu" }));
  const drawer = page.getByRole("dialog").first();
  await expect(drawer).toBeVisible();
  await watch(drawer);
  await shot(page, testInfo, "drawer-open");
  await page.keyboard.press("Escape");
  await expectTokens(page, "the drawer");
});

test("Confirm with reduced motion the menu drawer has no animation", async ({
  context,
  page,
}) => {
  await signedIn(page, context);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await click(page.getByRole("button", { name: "Open menu" }));
  const drawer = page.getByRole("dialog").first();
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveCSS("animation-name", "none");
});

test(
  "Confirm the Report a bug dialog opens in 0.2s on the ease-out curve and closes in 0.15s on the ease-in curve",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    await signedIn(page, context);
    await page.goto("/events");
    const menu = await openMenu(page);
    await click(control(menu, "Report a bug"));
    const dialog = page.getByRole("dialog", { name: "Report a bug" });
    await expect(dialog).toBeVisible();
    await watch(dialog);
    await page.keyboard.press("Escape");
    await expectTokens(page, "the dialog");
    await shot(page, testInfo, "dialog-motion");
  },
);

test(
  "Confirm the account menu opens in 0.2s on the ease-out curve and closes in 0.15s on the ease-in curve",
  { tag: "@desktop" },
  async ({ context, page }, testInfo) => {
    const me = await signedIn(page, context);
    await page.goto("/");
    expect(isPhone(page)).toBe(false);
    await click(
      page.getByRole("button", { name: new RegExp(me.lastName) }).first(),
    );
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await watch(menu);
    await page.keyboard.press("Escape");
    await expectTokens(page, "the account menu");
    await shot(page, testInfo, "account-menu-motion");
  },
);

test.describe("tablet width", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("Confirm a tablet shows the same floating tab bar, capped at 480px wide and centred, with no left rail", async ({
    context,
    page,
  }, testInfo) => {
    await signedIn(page, context);
    await page.goto("/");
    await expect(bar(page)).toBeVisible();
    await expect(bar(page)).toHaveCSS("position", "fixed");
    const box = (await bar(page).boundingBox())!;
    const view = page.viewportSize()!;
    expect(box.width, "no wider than 480px").toBeLessThanOrEqual(480);
    expect(
      box.x,
      "left and right edges are the same distance from the sides",
    ).toBeCloseTo(view.width - (box.x + box.width), 0);
    expect(
      view.height - (box.y + box.height),
      "12px above the bottom",
    ).toBeCloseTo(12, 0);
    await expect(page.locator("nav[data-rail]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
    await shot(page, testInfo, "tablet-tab-bar");
  });

  test("Confirm on a tablet a form's fixed action bar spans the full width and sits above the tab bar", async ({
    context,
    page,
  }) => {
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/general");
    await expect(bar(page)).toBeVisible();
    const nav = (await bar(page).boundingBox())!;
    const actions = page.locator("div[data-bottom-bar]").first();
    await expect(actions).toBeVisible();
    await expect(actions).toHaveCSS("position", "fixed");
    const a = (await actions.boundingBox())!;
    expect(a.x, "starts at the left edge").toBeCloseTo(0, 0);
    expect(a.width, "spans the full width").toBeCloseTo(
      page.viewportSize()!.width,
      0,
    );
    expect(
      a.y + a.height,
      "bottom at the tab bar's top or above",
    ).toBeLessThanOrEqual(nav.y + 1);
  });
});
