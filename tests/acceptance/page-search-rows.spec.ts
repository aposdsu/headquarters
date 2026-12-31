import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { makePoster, seedAnnouncement, tag } from "./announcements-helpers";
import { getDb } from "../../server/db/index.ts";
import { requirements, requirementTerms } from "../../server/db/schema.ts";
import { makePublisher, seedPost } from "./blog-helpers";
import { makeMember as makeNotified, note } from "./notifications-helpers";
import { SIZES, round } from "./page-width-helpers";
import {
  makeAccountType,
  makeMember as makeRostered,
  searchField,
  THIS_TERM,
} from "./roster-helpers";
import { SEEDED, needsDatabase } from "./shell-helpers";

// What narrows a list goes with the list: a search and its buttons sit in one
// row directly above it, and a lone Filter sits in the list's own header row.
// Never at the far end of the page's header, away from what it changes.

needsDatabase();

// Each test sets its own window sizes, so one run of it is enough.
test.beforeEach(() => {
  test.skip(
    test.info().project.name !== "desktop",
    "Sets its own window sizes",
  );
});

const EVERY_SIZE = ["wide", "laptop", "tablet", "phone"] as const;

const main = (page: Page) => page.getByRole("main");

const box = async (at: Locator) => {
  await expect(at).toBeVisible();
  return (await at.boundingBox())!;
};

/** Signs in and leaves a list with a search open. */
type Searched = {
  name: string;
  open: (page: Page) => Promise<void>;
  search: (page: Page) => Locator;
  /** The row's buttons, those this list has at this size. */
  buttons: (page: Page) => Locator;
  /** The box the list is drawn in. */
  list: (page: Page) => Locator;
};

test("Confirm a list's search and its buttons sit in one row directly above it, starting at its left edge and no wider than it", async ({
  page,
  context,
}) => {
  test.slow();
  const mark = tag();
  const poster = await makePoster();
  await seedAnnouncement(poster, { text: `Search row ${mark}` });
  const publisher = await makePublisher();
  await seedPost(publisher, `Search row ${mark}`, "published");
  // Members opens on its first account-type tab, which other specs can leave
  // empty, so this opens a tab with a member of its own.
  const type = await makeAccountType(`Row${mark}`);
  await makeRostered({ lastName: `Row${mark}`, typeId: type.id });

  const lists: Searched[] = [
    {
      name: "Announcements",
      open: (page) => page.goto("/announcements").then(() => {}),
      search: (page) =>
        main(page).getByRole("searchbox", { name: "Search announcements" }),
      buttons: (page) => main(page).getByRole("button", { name: /^Filter/ }),
      list: (page) =>
        main(page)
          .getByRole("list")
          .filter({ hasText: `Search row ${mark}` }),
    },
    {
      name: "Blog",
      open: async (page) => {
        await page.goto(`/blog?q=${mark}`);
      },
      search: (page) =>
        main(page).getByRole("searchbox", { name: "Search posts" }),
      buttons: (page) =>
        main(page).getByRole("button", { name: /^(Filter|Sort)/ }),
      list: (page) =>
        main(page)
          .getByRole("article")
          .or(main(page).getByRole("listitem"))
          .filter({ hasText: `Search row ${mark}` })
          .first(),
    },
    {
      name: "Members",
      open: async (page) => {
        await page.goto(`/members?tab=${type.id}`);
      },
      search: searchField,
      buttons: (page) =>
        main(page)
          .getByRole("button", { name: /^Filter/ })
          .or(main(page).getByRole("radiogroup", { name: "View" }))
          .or(main(page).getByRole("group", { name: "View" })),
      list: (page) =>
        main(page).getByRole("table").or(main(page).getByRole("list")).last(),
    },
  ];

  await signIn(context, publisher.email);
  const failures: string[] = [];
  for (const size of EVERY_SIZE) {
    await page.setViewportSize(SIZES[size]);
    for (const { name, open, search, buttons, list } of lists) {
      await open(page);
      const where = `${name} at ${SIZES[size].width}`;
      const field = await box(search(page));
      const below = await box(list(page));
      const row = [field];
      for (const button of await buttons(page).all()) {
        if (await button.isVisible()) row.push((await button.boundingBox())!);
      }
      const end = Math.max(...row.map((b) => b.x + b.width));
      const bottom = Math.max(...row.map((b) => b.y + b.height));
      // A boxed list's border and padding put its rows a little inside it.
      if (Math.abs(field.x - below.x) > 18)
        failures.push(
          `${where}: the search starts at ${round(field.x)}, the list at ${round(below.x)}`,
        );
      if (end > below.x + below.width + 18)
        failures.push(
          `${where}: the row ends at ${round(end)}, past the list's ${round(below.x + below.width)}`,
        );
      if (field.width > 642)
        failures.push(
          `${where}: the search field is ${round(field.width)} wide, over 640px`,
        );
      if (below.y - bottom < 0 || below.y - bottom > 72)
        failures.push(
          `${where}: the list starts ${round(below.y - bottom)} under the row`,
        );
      await test.info().attach(`search-row ${name} ${size}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  }
  expect(failures, failures.join("\n")).toEqual([]);
});

/** What's wrong with a Filter meant to end the list's own header row. */
async function filterProblem(
  page: Page,
  heading: Locator,
  list: Locator,
  where: string,
) {
  const filter = main(page).getByRole("button", { name: /^Filter/ });
  await expect(filter).toHaveCount(1);
  const button = await box(filter);
  const title = await box(heading);
  const around = await box(list);
  const failures: string[] = [];
  const off = button.y + button.height / 2 - (title.y + title.height / 2);
  if (Math.abs(off) > 12)
    failures.push(
      `${where}: Filter is ${round(Math.abs(off))} ${off < 0 ? "above" : "below"} the list's header row`,
    );
  const gap = around.x + around.width - (button.x + button.width);
  if (gap < -2 || gap > 18)
    failures.push(
      `${where}: Filter ends ${round(gap)} short of the list's right edge`,
    );
  return failures;
}

test("Confirm a list with only a Filter has it in the list's own header row, at the right end", async ({
  page,
  context,
}) => {
  test.slow();
  // A requirement of its own, named longer than the phone is wide, so the
  // board shown never depends on which requirement another spec left first.
  const longName = `Extraordinarily Long Requirement Name Needing Several Lines ${tag()}`;
  const [made] = await getDb()
    .insert(requirements)
    .values({ name: longName, color: "green", kind: "hours" })
    .returning({ id: requirements.id });
  await getDb()
    .insert(requirementTerms)
    .values({ requirementId: made!.id, termId: THIS_TERM });
  const member = await makeNotified();
  await note(member, { text: `Filter row ${tag()}` });

  const failures: string[] = [];
  for (const size of EVERY_SIZE) {
    await page.setViewportSize(SIZES[size]);
    const width = SIZES[size].width;

    await context.clearCookies();
    await signIn(context, SEEDED.exec);
    await page.goto("/leaderboards");
    const tab = page.getByRole("tab", { name: longName, exact: true });
    const more = page.getByRole("tab", { name: /^More/ });
    await expect(tab.or(more).first()).toBeVisible();
    if (await tab.isVisible()) {
      await tab.click();
    } else {
      await more.click();
      await page.getByRole("menuitem", { name: longName, exact: true }).click();
    }
    // The board's box; its header row starts with the count text.
    const board = main(page).getByRole("region").first();
    failures.push(
      ...(await filterProblem(
        page,
        board
          .getByText(/You're \d+\w* of \d+|\d+ members|\d+ PNM classes/)
          .first(),
        board,
        `Leaderboards at ${width}`,
      )),
    );

    await context.clearCookies();
    await signIn(context, member.email);
    await page.goto("/notifications");
    const first = main(page).getByRole("heading", { level: 2 }).first();
    failures.push(
      ...(await filterProblem(
        page,
        first,
        main(page).getByRole("list").filter({ hasText: "Filter row" }).first(),
        `Notifications at ${width}`,
      )),
    );
    await test.info().attach(`filter-row ${size}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  }
  expect(failures, failures.join("\n")).toEqual([]);
});
