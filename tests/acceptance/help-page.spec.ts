import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { appName, getChapterSettings } from "../../server/chapter-settings.ts";
import { getDb } from "../../server/db/index.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { makeMember, tag } from "./roster-helpers";
import { click, isPhone, needsDatabase, openMenu, shot } from "./shell-helpers";

// The help page at /help: a reading page with a "Help" title, an "On this page"
// list and its sections, each an h2 with its own anchor. Anyone can open it.
// Signed out it has the reading pages' header and footer; signed in it opens
// inside the app shell, with Help marked as the current page.
//
// The words of the sections are the chapter's to approve, so these tests check
// the headings, the anchors and that each section has text under it, never a
// sentence. The e2e server is built with CHAPTER_NAME=APO (playwright.config.ts).

/** Every section in the order the page shows them: [heading, anchor]. */
const ALL_SECTIONS = [
  ["Signing in", "signing-in"],
  ["Adding the app to your home screen", "home-screen"],
  ["Checking your progress", "progress"],
  ["Signing up for events", "signing-up"],
  ["Checking in", "checking-in"],
  ["Sending attendance", "attendance"],
  ["Tasks", "tasks"],
  ["Dues and what you owe", "dues"],
  ["Notifications", "notifications"],
  // There only while private messages are switched on.
  ["Messages", "messages"],
  ["Reporting a bug", "report-a-bug"],
] as const;
/** The ones this run's page has. */
const SECTIONS = ALL_SECTIONS.filter(
  ([, id]) => id !== "messages" || switchOn("messages"),
);

const MAIN = (page: Page) => page.getByRole("main");
const section = (page: Page, name: string) =>
  MAIN(page).getByRole("heading", { level: 2, name, exact: true });
const jump = (page: Page, name: string) =>
  MAIN(page).getByRole("link", { name, exact: true }).first();

/** The title, the "On this page" list and the sections, in order. */
async function expectHelpContent(page: Page) {
  const main = MAIN(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  const title = page.getByRole("heading", {
    level: 1,
    name: "Help",
    exact: true,
  });
  await expect(title).toBeVisible();

  // "On this page" sits under the title and above the first section.
  const label = main.getByText(/^On this page:?$/);
  await expect(label).toBeVisible();
  const titleY = (await title.boundingBox())!.y;
  const labelY = (await label.boundingBox())!.y;
  const firstY = (await section(page, SECTIONS[0][0]).boundingBox())!.y;
  expect(labelY, "On this page is under the title").toBeGreaterThan(titleY);
  expect(firstY, "the sections come after On this page").toBeGreaterThan(
    labelY,
  );

  // Every section is one h2 with its own anchor, in this order.
  for (const [name, id] of SECTIONS) {
    await expect(section(page, name), `${name} is one h2`).toHaveCount(1);
    await expect(section(page, name)).toHaveAttribute("id", id);
  }
  const ids = await main
    .getByRole("heading", { level: 2 })
    .evaluateAll((els) => els.map((el) => el.id));
  expect(
    ids.filter((id) => SECTIONS.some(([, anchor]) => anchor === id)),
    "the sections' order",
  ).toEqual(SECTIONS.map(([, id]) => id));

  if (!switchOn("messages")) {
    await expect(section(page, "Messages")).toHaveCount(0);
    await expect(jump(page, "Messages")).toHaveCount(0);
  }

  // Each section has text under it, up to the next section.
  for (const [name] of SECTIONS) {
    const length = await section(page, name).evaluate((h2) => {
      const main = h2.closest("main")!;
      const all = [...main.querySelectorAll("h2")];
      const next = all[all.indexOf(h2 as HTMLHeadingElement) + 1];
      const range = document.createRange();
      range.setStartAfter(h2);
      if (next) range.setEndBefore(next);
      else range.setEnd(main, main.childNodes.length);
      return range.toString().trim().length;
    });
    expect(length, `${name} has text under it`).toBeGreaterThanOrEqual(80);
  }

  // The "On this page" list links to every section, in order, before
  // anything else on the page links to one.
  const jumps = await main.getByRole("link").evaluateAll((els) =>
    (els as HTMLAnchorElement[])
      .filter((a) => a.hash && a.pathname === location.pathname)
      .map((a) => ({
        name: (a.textContent ?? "").replace(/\s+/g, " ").trim(),
        hash: a.hash,
      })),
  );
  expect(jumps.slice(0, SECTIONS.length)).toEqual(
    SECTIONS.map(([name, id]) => ({ name, hash: `#${id}` })),
  );
}

/** The heading is on screen and nothing (a bar, a tab bar) is drawn over it. */
async function expectLanded(heading: Locator) {
  await expect(heading).toBeInViewport();
  await expect
    .poll(
      () =>
        heading.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(
            r.left + 4,
            r.top + r.height / 2,
          );
          return (
            !!hit &&
            el.contains(hit) &&
            r.top >= -1 &&
            r.bottom <= window.innerHeight + 1
          );
        }),
      { message: "the heading is in view and not covered" },
    )
    .toBe(true);
}

/** Following each "On this page" link lands on its heading. */
async function followEveryLink(page: Page) {
  for (const [name, id] of SECTIONS) {
    await click(jump(page, name));
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expectLanded(section(page, name));
  }
}

test("Confirm /help shows the Help title, an On this page list and its sections in order, each heading with its own anchor", async ({
  page,
}, testInfo) => {
  await page.goto("/help");
  await expectHelpContent(page);
  await shot(page, testInfo, "help-signed-out");
});

test("Confirm following each On this page link lands on its section's heading, and so does opening an address with the anchor", async ({
  page,
}, testInfo) => {
  await page.goto("/help");
  await followEveryLink(page);
  await shot(page, testInfo, "help-anchor-followed");

  for (const id of ["home-screen", "report-a-bug"]) {
    await page.goto(`/help#${id}`);
    const [name] = SECTIONS.find(([, anchor]) => anchor === id)!;
    await expectLanded(section(page, name));
  }
});

test("Confirm on a phone each On this page link is a row at least 44px tall, so neighbouring links never overlap under a finger", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone rules");
  await page.goto("/help");
  let previousBottom = -Infinity;
  for (const [name] of SECTIONS) {
    const box = (await jump(page, name).boundingBox())!;
    expect(box.height, `${name} is 44px tall`).toBeGreaterThanOrEqual(43.5);
    expect(
      box.y,
      `${name} starts below the link before it`,
    ).toBeGreaterThanOrEqual(previousBottom - 0.5);
    previousBottom = box.y + box.height;
  }
  await shot(page, testInfo, "help-phone-link-rows");
});

test("Confirm signed out /help has the reading pages' header and footer, no app menu, and the app's name in the tab title", async ({
  page,
}) => {
  await page.goto("/about");
  const aboutHeader = (await page.getByRole("banner").boundingBox())!;

  await page.goto("/help");
  await expect(page).toHaveTitle(/APO App/);
  const header = page.getByRole("banner");
  await expect(
    header.getByRole("link", { name: /APO App/ }).first(),
  ).toHaveAttribute("href", "/");
  await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    "/",
  );
  // The same header as About and Privacy.
  const box = (await header.boundingBox())!;
  expect(Math.abs(box.height - aboutHeader.height)).toBeLessThanOrEqual(1);
  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "About" })).toHaveAttribute(
    "href",
    "/about",
  );
  await expect(
    footer.getByRole("link", { name: "Privacy notice" }),
  ).toHaveAttribute("href", "/privacy");

  // No app shell: no menu, signed out.
  await expect(page.getByRole("navigation", { name: "Menu" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open menu" })).toHaveCount(0);

  // The text stays in the 720px reading column.
  for (const heading of await MAIN(page).getByRole("heading").all()) {
    expect((await heading.boundingBox())!.width).toBeLessThanOrEqual(721);
  }
});

// "Static, no database connection": checked in the build output, as About and
// Privacy are. The route must be fully prerendered, so a request runs no code
// and opens no connection.
test("Confirm /help is served as a static page", async ({ request }) => {
  const file = path.join(process.cwd(), ".next", "prerender-manifest.json");
  expect(existsSync(file), "run the build first").toBe(true);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as {
    routes: Record<string, unknown>;
  };
  expect(Object.keys(manifest.routes)).toEqual(
    expect.arrayContaining(["/help"]),
  );
  const res = await request.get("/help");
  expect(res.status()).toBe(200);
  // Prerendered pages are served from the build's cache, not rendered per request.
  expect(res.headers()["x-nextjs-cache"] ?? "HIT").not.toBe("MISS");
  expect(res.headers()["cache-control"] ?? "").not.toContain("no-store");
});

test.describe("signed in", () => {
  needsDatabase();

  const member = () => makeMember({ lastName: `Help${tag()}`, signIn: true });
  // The signed-in app goes by the name the chapter has saved.
  const savedName = async () => appName(await getChapterSettings(getDb()));

  test("Confirm in-app Help keeps Help and the app's name in the tab title, opened directly or by a link, and the next page drops Help", async ({
    context,
    page,
  }) => {
    const me = await member();
    await signIn(context, me.email);
    const name = await savedName();
    const heading = page.getByRole("heading", {
      level: 1,
      name: "Help",
      exact: true,
    });
    const follow = async (name: string) => {
      const menu = await openMenu(page);
      await click(
        menu
          .getByRole("link", { name, exact: true })
          .filter({ visible: true })
          .first(),
      );
    };

    await page.goto("/help");
    await expect(heading).toBeVisible();
    await expect(page).toHaveTitle(`Help · ${name}`);
    await follow("Home");
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page).toHaveTitle(name);

    await follow("Help");
    await expect(page).toHaveURL(/\/help$/);
    await expect(heading).toBeVisible();
    await expect(page).toHaveTitle(`Help · ${name}`);
    await follow("Home");
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page).toHaveTitle(name);
  });

  test("Confirm a signed-in member opens /help inside the app shell, with Help marked as the current page, one Help title and no Sign in link", async ({
    context,
    page,
  }, testInfo) => {
    const me = await member();
    await signIn(context, me.email);
    await page.goto("/help");
    await expect(page).toHaveTitle(`Help · ${await savedName()}`);

    // One title, and the shell's Sign in link is nowhere.
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(
      page.getByRole("heading", { level: 1, name: "Help", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /^Sign in/ })).toHaveCount(0);
    await expectHelpContent(page);

    if (isPhone(page)) {
      // The app bar and the menu drawer, with Help marked in the drawer.
      await expect(
        page.getByRole("button", { name: "Open menu" }),
      ).toBeVisible();
      const drawer = await openMenu(page);
      await expect(
        drawer.getByRole("link", { name: "Help", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await shot(page, testInfo, "help-signed-in-drawer");
    } else {
      // The sidebar, with Help marked, and the text on the page's left edge.
      const sidebar = page.getByRole("navigation", { name: "Menu" });
      await expect(
        sidebar.getByRole("link", { name: "Help", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      const x = (await page.getByRole("heading", { level: 1 }).boundingBox())!
        .x;
      expect(x).toBeGreaterThanOrEqual(288);
      expect(x).toBeLessThanOrEqual(304);
      for (const heading of await MAIN(page).getByRole("heading").all()) {
        expect((await heading.boundingBox())!.width).toBeLessThanOrEqual(721);
      }
      await shot(page, testInfo, "help-signed-in-sidebar");
    }
  });

  test("Confirm choosing Help in the menu opens the help page inside the app", async ({
    context,
    page,
  }, testInfo) => {
    const me = await member();
    await signIn(context, me.email);
    await page.goto("/");
    const menu = isPhone(page)
      ? await openMenu(page)
      : page.getByRole("navigation", { name: "Menu" });
    await click(menu.getByRole("link", { name: "Help", exact: true }));
    await expect(page).toHaveURL(/\/help$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Help", exact: true }),
    ).toBeVisible();
    // Still the app: the menu is there to go back.
    if (isPhone(page)) {
      await expect(
        page.getByRole("button", { name: "Open menu" }),
      ).toBeVisible();
    } else {
      await expect(
        page.getByRole("navigation", { name: "Menu" }),
      ).toBeVisible();
    }
    await shot(page, testInfo, "help-opened-from-menu");
  });

  test("Confirm signed in, each On this page link lands on its section's heading with nothing drawn over it", async ({
    context,
    page,
  }) => {
    const me = await member();
    await signIn(context, me.email);
    await page.goto("/help");
    await followEveryLink(page);
  });

  test("Confirm the help page passes the accessibility check signed out and signed in, in light and dark", async ({
    context,
    page,
  }, testInfo) => {
    await page.goto("/help");
    await checkAccessibility(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await checkAccessibility(page);
    await shot(page, testInfo, "help-signed-out-dark");
    await page.emulateMedia({ colorScheme: null });

    const me = await member();
    await signIn(context, me.email);
    await page.goto("/help");
    await checkAccessibility(page);
    await click(jump(page, "Reporting a bug"));
    await expect(page).toHaveURL(/#report-a-bug$/);
    await checkAccessibility(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await checkAccessibility(page);
    await shot(page, testInfo, "help-signed-in-dark");
  });
});
