import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makePoster, seedAnnouncement, tag } from "./announcements-helpers";
import { seedPost } from "./blog-helpers";
import { endedEvent, execId } from "./closing-helpers";
import {
  LEFT,
  SIZES,
  boxEdges,
  lineUnder,
  near,
  rightMargin,
  round,
} from "./page-width-helpers";
import { makeMember } from "./roster-helpers";
import { SEEDED, click, needsDatabase } from "./shell-helpers";

// A page's top bar (the way back, title, buttons, tabs and their lines) runs
// the whole width of the window, and the content under it is as wide as what it
// holds: tables the whole width, lists and records up to 1280px, a feed up to
// 800px, and settings lists up to 1280px in all with form fields at 640px.

needsDatabase();

// Each test sets its own window sizes, so one run of it is enough.
test.beforeEach(() => {
  test.skip(
    test.info().project.name !== "desktop",
    "Sets its own window sizes",
  );
});

type Width = "whole" | "lists" | "feed" | "settings";

type Visit = {
  name: string;
  path: string;
  width: Width;
};

/** A closed-out queue row, an event and an announcement to look at. */
async function arrange() {
  const event = await endedEvent(await execId());
  const poster = await makePoster();
  await seedAnnouncement(poster, { text: `Width check ${tag()}` });
  const member = await makeMember({ lastName: `Width${tag()}` });
  return { eventId: event.id as string, memberId: member.id as string };
}

/** Opens a page and waits for its title and content to be drawn. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(
    page.getByRole("main").getByRole("heading", { level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("main").locator("[aria-busy=true]")).toHaveCount(
    0,
  );
}

const header = (page: Page) =>
  lineUnder(page.getByRole("main").getByRole("heading", { level: 1 }));

/** Where content of this kind ends, in this window. */
const contentEnd = (page: Page, width: Width, margin: number) => {
  const left = LEFT(page.viewportSize()!.width);
  const most = { whole: Infinity, lists: 1280, feed: 800, settings: 1280 };
  return Math.min(margin, left + most[width]);
};

/** Where it starts: a desktop's settings menu takes 220px and a 24px gap. */
const contentStart = (page: Page, width: Width) => {
  const window = page.viewportSize()!.width;
  return LEFT(window) + (width === "settings" && window >= 1024 ? 244 : 0);
};

/** What's wrong with the content's width on the page now open, if anything. */
async function contentProblem(page: Page, width: Width, where: string) {
  const margin = await rightMargin(page);
  const bottom =
    (await header(page))?.bottom ??
    (await page
      .getByRole("main")
      .getByRole("heading", { level: 1 })
      .boundingBox())!.y;
  const edges = await boxEdges(page, bottom);
  const left = contentStart(page, width);
  const end = contentEnd(page, width, margin);
  if (edges && near(edges.left, left) && near(edges.right, end)) return [];
  return [
    `${where}: content runs from ${round(edges?.left)} to ${round(edges?.right)}, not ${left}px to ${round(end)}`,
  ];
}

const pages = (made: Awaited<ReturnType<typeof arrange>>): Visit[] => [
  { name: "Approvals", path: "/approvals", width: "whole" },
  { name: "Tasks", path: "/tasks", width: "lists" },
  {
    name: "Closing an event",
    path: `/events/${made.eventId}/close`,
    width: "whole",
  },
  { name: "Members", path: "/members", width: "whole" },
  { name: "Manage requirements", path: "/requirements", width: "whole" },
  { name: "Money", path: "/money", width: "whole" },
  { name: "Reports", path: "/reports", width: "whole" },
  { name: "Custom reports", path: "/reports/custom", width: "whole" },
  { name: "An event", path: `/events/${made.eventId}`, width: "lists" },
  { name: "Leaderboards", path: "/leaderboards", width: "lists" },
  { name: "Permissions", path: "/permissions", width: "lists" },
  { name: "Role assignments", path: "/roles", width: "lists" },
  { name: "Announcements", path: "/announcements", width: "feed" },
  {
    name: "Manage announcements",
    path: "/announcements/manage",
    width: "feed",
  },
  {
    name: "Account types settings",
    path: "/settings/chapter/account-types",
    width: "settings",
  },
  {
    name: "Terms settings",
    path: "/settings/chapter/terms",
    width: "settings",
  },
  {
    name: "Profile fields settings",
    path: "/settings/chapter/profile-fields",
    width: "settings",
  },
];

test("Confirm in a wide window the title line and its line reach the right margin on every page, with the buttons at the right end", async ({
  page,
  context,
}) => {
  test.slow();
  const made = await arrange();
  await signIn(context, SEEDED.admin);

  const bars: { path: string; button?: RegExp }[] = [
    { path: "/approvals" },
    { path: "/settings/chapter/account-types" },
    { path: "/announcements/manage", button: /^New announcement$/ },
    { path: "/requirements", button: /^New (requirement|task)$/ },
    { path: "/group-email", button: /^New email$/ },
    { path: "/leaderboards" },
    { path: `/events/${made.eventId}/close` },
    { path: "/tasks/new" },
    { path: "/settings/chapter/general" },
  ];

  const failures: string[] = [];
  for (const size of ["wide", "laptop"] as const) {
    await page.setViewportSize(SIZES[size]);
    for (const { path, button } of bars) {
      await open(page, path);
      const where = `${path} at ${SIZES[size].width}`;
      const margin = await rightMargin(page);
      const line = await header(page);
      if (!line || !near(line.left, LEFT(SIZES[size].width)))
        failures.push(
          `${where}: the title line starts at ${round(line?.left)}`,
        );
      if (!line || !near(line.right, margin))
        failures.push(
          `${where}: the title line ends at ${round(line?.right)}, not ${margin}px`,
        );
      if (button) {
        const main = page.getByRole("main");
        const action = main
          .getByRole("link", { name: button })
          .or(main.getByRole("button", { name: button }))
          .first();
        const box = await action.boundingBox();
        const end = box ? box.x + box.width : null;
        if (!near(end, margin))
          failures.push(
            `${where}: the header's button ends at ${round(end)}, not ${margin}px`,
          );
      }
      await test.info().attach(`title-line ${path} ${size}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});

test("Confirm each page's content has the width of what it holds: tables the whole width, lists and records up to 1280px, feeds up to 800px, settings lists up to 1280px in all", async ({
  page,
  context,
}) => {
  test.slow();
  const made = await arrange();
  await signIn(context, SEEDED.admin);

  const failures: string[] = [];
  for (const size of ["wide", "laptop"] as const) {
    await page.setViewportSize(SIZES[size]);
    for (const { name, path, width } of pages(made)) {
      await open(page, path);
      failures.push(
        ...(await contentProblem(
          page,
          width,
          `${name} at ${SIZES[size].width}`,
        )),
      );
    }

    // Form fields stay short however wide the bar over them is.
    for (const path of ["/tasks/new", "/settings/chapter/general"]) {
      await open(page, path);
      const fields = page.getByRole("main").getByRole("textbox");
      await expect(fields.first()).toBeVisible();
      for (const field of await fields.all()) {
        const box = await field.boundingBox();
        if (box && box.width > 642)
          failures.push(
            `${path} at ${SIZES[size].width}: a field is ${round(box.width)} wide, over 640px`,
          );
      }
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});

test("Confirm changing tabs changes the width of neither the top bar nor the content", async ({
  page,
  context,
}) => {
  test.slow();
  await arrange();
  // A draft of the signed-in person's own, so Your drafts has a list to show.
  const [admin] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.admin));
  await seedPost(admin!, `Width check ${tag()}`, "draft");
  await signIn(context, SEEDED.admin);
  await page.setViewportSize(SIZES.wide);

  const tabbed: {
    path: string;
    tabs: RegExp[];
    /** The name of the row of links, where the tabs are links. */
    links?: string;
    width: Width;
    /** The tab it opens on has a column beside it, so only its lines count. */
    besideAsOpened?: boolean;
  }[] = [
    // The Feed has the Archive beside it.
    {
      path: "/blog",
      tabs: [/^Your drafts/],
      width: "feed",
      besideAsOpened: true,
    },
    { path: "/roles", tabs: [/^Assignments/, /^Admins/], width: "lists" },
    {
      path: "/announcements/manage",
      tabs: [/^Scheduled/, /^Posted/],
      width: "feed",
    },
    {
      path: "/requirements",
      tabs: [/^Tasks/, /^Requirements/],
      width: "whole",
    },
    {
      path: "/money",
      tabs: [/^Dues and fees/, /^Ledger/, /^Budgets/],
      width: "whole",
    },
    // Reports' tabs are links, each with an address of its own.
    {
      path: "/reports",
      tabs: [/^Member progress/, /^Profiles/, /^Custom reports/],
      links: "Reports",
      width: "whole",
    },
  ];

  const failures: string[] = [];
  for (const { path, tabs, links, width, besideAsOpened } of tabbed) {
    await open(page, path);
    const margin = await rightMargin(page);
    const main = page.getByRole("main");
    for (const name of [null, ...tabs]) {
      if (name) {
        const tab = links
          ? main
              .getByRole("navigation", { name: links })
              .getByRole("link", { name })
          : main.getByRole("tab", { name });
        await click(tab);
        await expect(tab).toHaveAttribute(
          links ? "aria-current" : "aria-selected",
          links ? "page" : "true",
        );
        await expect(main.locator("[aria-busy=true]")).toHaveCount(0);
      }
      const where = `${path}, ${name ? `after the ${name.source.slice(1)} tab` : "as opened"}`;
      const title = await header(page);
      const line = await lineUnder(
        links
          ? main.getByRole("navigation", { name: links })
          : main.getByRole("tablist").first(),
      );
      for (const [what, end] of [
        ["title line", title?.right ?? null],
        ["tabs line", line?.right ?? null],
      ] as const)
        if (!near(end, margin))
          failures.push(
            `${where}: the ${what} ends at ${round(end)}, not ${margin}px`,
          );
      if (name || !besideAsOpened)
        failures.push(...(await contentProblem(page, width, where)));
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});

test("Confirm a member's profile is as wide as before, two columns up to 1280px from the left edge", async ({
  page,
  context,
}) => {
  const failures: string[] = [];
  // Seeded with a history to show, so the profile has its right column.
  const id = await execId();
  await signIn(context, SEEDED.exec);
  for (const size of ["wide", "laptop"] as const) {
    await page.setViewportSize(SIZES[size]);
    for (const path of ["/profile", `/members/${id}`]) {
      await open(page, path);
      const main = page.getByRole("main");
      const name = (await main
        .getByRole("heading", { level: 1 })
        .boundingBox())!;
      const aside = (await main
        .getByRole("region", { name: "Timeline" })
        .boundingBox())!;
      const end = contentEnd(page, "lists", await rightMargin(page));
      const where = `${path} at ${SIZES[size].width}`;
      if (!near(aside.x + aside.width, end))
        failures.push(
          `${where}: the right column ends at ${round(aside.x + aside.width)}, not ${end}px`,
        );
      // The name stays at the head of the left column, beside the rest.
      if (name.x + name.width > aside.x || name.x > 296 + 320)
        failures.push(`${where}: the name isn't in a column on the left`);
      await test.info().attach(`profile ${path} ${size}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});

test("Confirm on a tablet and a phone the top bar and the content still fill the window between its margins", async ({
  page,
  context,
}) => {
  test.slow();
  const made = await arrange();
  await signIn(context, SEEDED.admin);

  const failures: string[] = [];
  for (const size of ["tablet", "phone"] as const) {
    await page.setViewportSize(SIZES[size]);
    for (const { name, path } of pages(made)) {
      // Settings shows its menu beside the page on a tablet.
      if (path.startsWith("/settings") && size === "tablet") continue;
      await open(page, path);
      const where = `${name} at ${SIZES[size].width}`;
      const margin = await rightMargin(page);
      const line = await header(page);
      if (
        !line ||
        !near(line.left, LEFT(SIZES[size].width)) ||
        !near(line.right, margin)
      )
        failures.push(
          `${where}: the title line runs from ${round(line?.left)} to ${round(line?.right)}`,
        );
      failures.push(...(await contentProblem(page, "whole", where)));
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});
