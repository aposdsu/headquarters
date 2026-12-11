import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import {
  SEEDED,
  click,
  isPhone,
  needsDatabase,
  shot,
} from "./37-shell-helpers";
import { choice, EMAIL_DOMAIN, recordResponses } from "./186-search-helpers";

// Ticket 186: the Search page (/search?q=...&types=...), DESIGN.md › Screens
// designed so far › Search results page. Chips carry their counts ("Members 1").

needsDatabase();

const ALL = "members,groups,events,pages";
const queryField = (page: import("@playwright/test").Page) =>
  page
    .getByRole("main")
    .getByRole("searchbox")
    .or(page.getByRole("main").getByRole("textbox", { name: /search/i }))
    .first();

/** On a phone the filters are behind the Filter button; on a desktop they're a column. */
async function showFilters(page: import("@playwright/test").Page) {
  if (isPhone(page)) await click(page.getByRole("button", { name: /^Filter/ }));
}

test("Confirm the page shows the query, the result count and each type with its count, and changing the query searches again after a pause and updates the address", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=okafor&types=${ALL}`);
  await expect(queryField(page)).toHaveValue("okafor");
  await expect(page.getByText("1 result", { exact: true })).toBeVisible();
  await expect(choice(page, "Members 1")).toBeVisible();
  await expect(choice(page, "Groups and positions 0")).toBeVisible();
  await expect(choice(page, "Events 0")).toBeVisible();
  await expect(choice(page, "Pages 0")).toBeVisible();
  await shot(page, testInfo, "search-page");
  await queryField(page).fill("jamie");
  await expect(page).toHaveURL(/q=jamie/);
  await expect(choice(page, "Members 1")).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("link", { name: /Jamie Chen/ }),
  ).toBeVisible();
});

test("Confirm the Filter panel shows only the fields for the types that are on", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/search?q=a&types=members");
  await showFilters(page);
  await expect(
    page.getByText("Member status", { exact: true }).first(),
  ).toBeVisible();
  for (const hidden of ["Date", "Calendar", "Posted by", "Blog category"]) {
    await expect(page.getByText(hidden, { exact: true })).toHaveCount(0);
  }
  await page.goto("/search?q=a&types=events");
  await showFilters(page);
  await expect(page.getByText("Date", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByText("Calendar", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Member status", { exact: true })).toHaveCount(0);
});

test("Confirm Sort reorders the results: Best match puts the exact name first, A–Z puts it by the alphabet", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/search?q=requirements&types=pages");
  const main = page.getByRole("main");
  const exact = main.getByRole("link", { name: /^Requirements/ });
  const manage = main.getByRole("link", { name: /^Manage requirements/ });
  const above = async () =>
    (await exact.boundingBox())!.y < (await manage.boundingBox())!.y;
  await expect(exact).toBeVisible();
  await expect(manage).toBeVisible();
  expect(await above(), "Best match: the exact name first").toBe(true);
  await click(page.getByRole("button", { name: /^Sort/ }));
  await click(
    page
      .getByRole("menuitemradio", { name: "A–Z" })
      .or(page.getByRole("menuitem", { name: "A–Z" })),
  );
  await expect.poll(above).toBe(false);
});

test("Confirm an empty query and a query with no match show their states", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=&types=${ALL}`);
  await expect(
    page.getByText("Search members, groups, events and pages."),
  ).toBeVisible();
  await page.goto(`/search?q=zzqqxx&types=${ALL}`);
  await expect(page.getByText('Nothing matches "zzqqxx".')).toBeVisible();
});

test("Confirm the Search page sends no other member's email address to the browser", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const bodies = recordResponses(page);
  await page.goto(`/search?q=jamie.chen&types=${ALL}`);
  await expect(
    page.getByRole("main").getByRole("link", { name: /Jamie Chen/ }),
  ).toBeVisible();
  const others = (await bodies())
    .split(/[\s"'<>,\\]+/)
    .filter((w) => w.endsWith(EMAIL_DOMAIN) && w !== SEEDED.plain);
  expect(others, "other members' emails in responses").toEqual([]);
});
