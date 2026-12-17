import { signIn } from "../support/auth";
import { getDb } from "../../server/db/index.ts";
import { calendars } from "../../server/db/schema.ts";
import { test, expect, checkAccessibility } from "../support/test";
import { makeAudienceEvent } from "./events-helpers";
import { tag } from "./roster-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { choice, EMAIL_DOMAIN, recordResponses } from "./search-helpers";

// The Search page (/search?q=...&types=...). Chips carry their counts ("Members 1").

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

test("Confirm choosing a calendar shows a chip named by its visible text followed by ', remove', the page passes axe with the chip showing, and pressing the chip removes the filter", async ({
  context,
  page,
}, testInfo) => {
  const t = tag();
  const [rush] = await getDb()
    .insert(calendars)
    .values({ name: `Rush ${t}`, color: "blue" })
    .returning({ id: calendars.id });
  await makeAudienceEvent({
    title: `On Rush ${t}`,
    calendarId: rush!.id,
    whoCanSee: "everyone",
  });
  await makeAudienceEvent({ title: `Plain ${t}`, whoCanSee: "everyone" });
  const results = page.getByRole("main");
  const onRush = results.getByRole("link", {
    name: new RegExp(`On Rush ${t}`),
  });
  const plain = results.getByRole("link", { name: new RegExp(`Plain ${t}`) });

  await signIn(context, SEEDED.plain);
  await page.goto(`/search?q=${t}&types=events`);
  await expect(onRush).toBeVisible();
  await expect(plain).toBeVisible();

  await showFilters(page);
  await page
    .getByRole("combobox", { name: "Calendar" })
    .selectOption({ label: `Rush ${t}` });
  if (isPhone(page)) await page.keyboard.press("Escape");

  const chip = results.getByRole("button", {
    name: `Calendar Rush ${t}, remove`,
    exact: true,
  });
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(`Calendar Rush ${t}`);
  await expect(onRush).toBeVisible();
  await expect(plain).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "calendar-chip");

  await click(chip);
  await expect(chip).toHaveCount(0);
  await expect(page).not.toHaveURL(/calendar=/);
  await expect(plain).toBeVisible();
});
