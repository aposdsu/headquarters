import { randomUUID } from "node:crypto";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { makeAccountType, makeMember } from "./roster-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";
import {
  choice,
  closeSearch,
  EMAIL_DOMAIN,
  openSearch,
  recordResponses,
  result,
} from "./search-helpers";

// The search dialog. Seeded chapter: Avery (President,
// executive board), Riley (admin), Taylor (alumnus, no grants), Sam Okafor
// (Service Chair), Jamie Chen (PNM). Page results come from the menu
// (server/menu.ts) with its current names; "tasks" finds Requirements.
// Blog posts have no table yet: those cases are fixme below. Announcements
// are in announcements.spec.ts, and the Search page in search-page.spec.ts.

needsDatabase();

const type = async (page: import("@playwright/test").Page, text: string) => {
  await page.getByRole("combobox").first().fill(text);
};

test("Confirm typing part of a name or an email finds the member, and the result opens their profile", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await openSearch(page);
  await type(page, "okafor");
  await expect(result(page, /Sam Okafor/)).toBeVisible();
  await expect(result(page, /Sam Okafor/)).toContainText("Active");
  await type(page, "jamie.chen");
  await expect(result(page, /Jamie Chen/)).toBeVisible();
  await shot(page, testInfo, "member-found-by-email");
  await click(result(page, /Jamie Chen.*Potential New Member/));
  await expect(page).toHaveURL(/\/members\/[0-9a-f-]{36}/);
});

test("Confirm typing Treasurer or a group's name finds the position or group, and it opens its page", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await openSearch(page);
  await type(page, "Treasurer");
  // The seeded one only: other tests make positions with "Treasurer" in them.
  await expect(
    result(page, /^Treasurer( \([^)]*\))?\s*Position/),
  ).toBeVisible();
  await type(page, "Service Committee");
  await expect(result(page, /Service Committee.*Group/)).toBeVisible();
  await click(result(page, /Service Committee.*Group/));
  await expect(page).toHaveURL(/\/groups\//);
});

test("Confirm typing a page's name finds it with where it lives, and tasks or requirements finds Requirements", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await openSearch(page);
  await type(page, "closing queue");
  await expect(result(page, /Closing queue.*Officer/)).toBeVisible();
  await type(page, "leaderboards");
  await expect(result(page, /Leaderboards.*Chapter/)).toBeVisible();
  await type(page, "dues");
  await expect(result(page, /What I owe/)).toBeVisible();
  for (const word of ["tasks", "requirements"]) {
    await type(page, word);
    await expect(result(page, /^Requirements/)).toBeVisible();
    await expect(result(page, /Manage requirements.*Officer/)).toBeVisible();
  }
  await type(page, "closing queue");
  await click(result(page, /Closing queue.*Officer/));
  await expect(page).toHaveURL(/\/closing-queue/);
});

test("Confirm an admin finds Groups and positions under Officer and Audit log under Admin", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  await openSearch(page);
  await type(page, "groups and positions");
  await expect(result(page, /Groups and positions.*Officer/)).toBeVisible();
  await type(page, "audit");
  await expect(result(page, /Audit log.*Admin/)).toBeVisible();
});

test("Confirm the chapter's general settings are found as General with Settings › Chapter beside it, by typing logo or chapter settings", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  await openSearch(page);
  const found = result(page, /^General\s*Settings › Chapter/);
  for (const word of ["logo", "chapter settings"]) {
    await type(page, word);
    await expect(found).toBeVisible();
    await expect(result(page, /^Chapter settings/)).toHaveCount(0);
  }
  await click(found);
  await expect(page).toHaveURL(/\/settings\/chapter\/general$/);
});

test("Confirm Feature switches is never a result, even for an admin", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  await openSearch(page);
  for (const text of ["switches", "feature"]) {
    await type(page, text);
    // Wait for this search to finish: the live region says "No results", or rows show.
    await expect(
      page
        .getByText(`Nothing matches "${text}".`)
        .or(page.getByRole("option").first()),
    ).toBeVisible();
    await expect(result(page, /Feature switches/)).toHaveCount(0);
  }
});

test("Confirm a member without officer permissions never gets an officer or admin page", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await openSearch(page);
  for (const text of [
    "Closing queue",
    "Manage requirements",
    "Groups and positions",
    "Audit log",
    "Setup checklist",
  ]) {
    await type(page, text);
    await expect(page.getByText(`Nothing matches "${text}".`)).toBeVisible();
  }
  await type(page, "tasks");
  await expect(result(page, /^Requirements/)).toBeVisible();
  await expect(result(page, /Manage requirements/)).toHaveCount(0);
});

test("Confirm searching by another member's email sends no email address to the browser", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  const bodies = recordResponses(page);
  await openSearch(page);
  await type(page, "jamie.chen");
  await expect(result(page, /Jamie Chen/)).toBeVisible();
  await type(page, "okafor");
  await expect(result(page, /Sam Okafor/)).toBeVisible();
  const everything = await bodies();
  // The member's own sign-in email may be on the page; nobody else's is.
  const others = everything
    .split(/[\s"'<>,\\]+/)
    .filter((w) => w.endsWith(EMAIL_DOMAIN) && w !== SEEDED.plain);
  expect(others, "other members' emails in responses").toEqual([]);
});

test("Confirm / or Ctrl+K opens search with the cursor in it outside a text field, and Escape closes it", async ({
  context,
  page,
}) => {
  test.skip(isPhone(page), "Keyboard shortcuts are for a desktop");
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await page.keyboard.press("/");
  await expect(page.getByRole("combobox").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox")).toHaveCount(0);
});

test("Confirm the arrow keys move through the results and Enter opens one", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  await openSearch(page);
  await type(page, "tasks");
  const options = page.getByRole("option");
  await expect(options.nth(1)).toBeVisible();
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  const chosen = (await options.nth(1).innerText()).startsWith("Manage")
    ? /\/requirements/
    : /\/tasks/;
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(chosen);
});

test("Confirm Members, Groups and positions, Events and Pages are on to start, and reset every time search opens", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await openSearch(page);
  for (const name of ["Members", "Groups and positions", "Events", "Pages"]) {
    await expect(choice(page, name)).toHaveAttribute("aria-pressed", "true");
  }
  await click(choice(page, "Members"));
  await expect(choice(page, "Members")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await closeSearch(page);
  await openSearch(page);
  await expect(choice(page, "Members")).toHaveAttribute("aria-pressed", "true");
});

test("Confirm turning a choice off takes its results away, and with every choice off search says Choose what to search.", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/");
  await openSearch(page);
  await type(page, "okafor");
  await expect(result(page, /Sam Okafor/)).toBeVisible();
  await click(choice(page, "Members"));
  await expect(result(page, /Sam Okafor/)).toHaveCount(0);
  for (const name of ["Groups and positions", "Events", "Pages"]) {
    await click(choice(page, name));
  }
  await expect(page.getByText("Choose what to search.")).toBeVisible();
  await shot(page, testInfo, "every-choice-off");
  await click(choice(page, "Members"));
  await expect(result(page, /Sam Okafor/)).toBeVisible();
});

test("Confirm each group has at most 5 rows and the last row, See all results, opens the Search page with the query and choices", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.admin);
  await page.goto("/");
  await openSearch(page);
  await type(page, "e");
  const members = page.getByRole("group", { name: "Members" });
  await expect(members.getByRole("option")).toHaveCount(5);
  const seeAll = result(page, /See all results for "e"/);
  await expect(seeAll).toBeVisible();
  await expect(page.getByRole("option").last()).toHaveText(/See all results/);
  await click(seeAll);
  await expect(page).toHaveURL(/\/search\?.*q=e(&|$)/);
  await expect(page).toHaveURL(/types=[^&]*members/);
});

test("Confirm a member's search shows only what they may read in the Search page's counts too", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/search?q=audit+log&types=members,groups,events,pages");
  await expect(choice(page, "Pages 0")).toBeVisible();
  await context.clearCookies();
  await signIn(context, SEEDED.admin);
  await page.goto("/search?q=audit+log&types=members,groups,events,pages");
  await expect(choice(page, "Pages 1")).toBeVisible();
});

// Waiting on features that don't exist yet. Written as fixme so they're recorded and don't fail.
const waits = (type: string, description: string) => ({
  annotation: { type, description },
});

// Event results. Each test makes its own members, account type and events
// under a unique word, so it never changes what another spec sees.
const word = () => randomUUID().slice(0, 8);

async function signedInMember(
  context: import("@playwright/test").BrowserContext,
  lastName: string,
  typeId?: string,
) {
  const member = await makeMember({ lastName, typeId, signIn: true });
  await signIn(context, member.email);
  return member;
}

test("Confirm matching events show upcoming first, then past, with the event's date", async ({
  context,
  page,
}, testInfo) => {
  const t = word();
  const make = (name: string, day: string) =>
    makeAudienceEvent({
      title: `${t} ${name}`,
      starts: `${day}T14:00`,
      ends: `${day}T16:00`,
    });
  await make("past older", "2020-02-01");
  await make("upcoming later", "2030-04-01");
  await make("past recent", "2020-05-01");
  await make("upcoming soon", "2030-03-02");
  await signedInMember(context, `Searcher${t}`);

  const order = [
    ["upcoming soon", "Sat, Mar 2 · 2:00 PM"],
    ["upcoming later", "Mon, Apr 1 · 2:00 PM"],
    ["past recent", "Fri, May 1 · 2:00 PM · Past"],
    ["past older", "Sat, Feb 1 · 2:00 PM · Past"],
  ] as const;

  // The dialog: each row names the event with its date line, in that order.
  await page.goto("/");
  await openSearch(page);
  await type(page, t);
  const events = page.getByRole("group", { name: "Events" });
  const rows = events.getByRole("option");
  await expect(rows).toHaveCount(4);
  for (const [i, [name, date]] of order.entries()) {
    await expect(rows.nth(i)).toContainText(`${t} ${name}`);
    await expect(rows.nth(i)).toContainText(date);
  }
  await shot(page, testInfo, "events-found-upcoming-then-past");

  // The Search page: the same order and dates.
  await page.goto(`/search?q=${t}&types=events`);
  const links = page.getByRole("main").getByRole("link").filter({ hasText: t });
  await expect(links).toHaveCount(4);
  for (const [i, [name, date]] of order.entries()) {
    await expect(links.nth(i)).toContainText(`${t} ${name}`);
    await expect(links.nth(i)).toContainText(date);
  }
});

test("Confirm an event hidden from a member whose title contains budget gives no result, no count and no matches line", async ({
  browser,
}, testInfo) => {
  const t = word();
  const seers = await makeAccountType(`Seers ${t}`);
  const others = await makeAccountType(`Others ${t}`);
  // A word only this test's event has, so other specs' events never match.
  const q = `budget${t}`;
  const title = `${q} planning`;
  await makeAudienceEvent({ title, whoCanSee: { accountTypeIds: [seers.id] } });

  const asMember = async (lastName: string, typeId: string) => {
    const context = await browser.newContext();
    await signedInMember(context, lastName, typeId);
    return { context, page: await context.newPage() };
  };
  const hidden = await asMember(`Hidden${t}`, others.id);
  const allowed = await asMember(`Allowed${t}`, seers.id);
  try {
    const body = recordResponses(hidden.page);
    await hidden.page.goto("/");
    await openSearch(hidden.page);
    await type(hidden.page, q);
    await expect(
      hidden.page.getByText(`Nothing matches "${q}".`),
    ).toBeVisible();
    await expect(result(hidden.page, new RegExp(q))).toHaveCount(0);

    await hidden.page.goto(`/search?q=${q}&types=members,groups,events,pages`);
    await expect(choice(hidden.page, "Events 0")).toBeVisible();
    await expect(hidden.page.getByText("0 results")).toBeVisible();
    await expect(hidden.page.getByText(/\d+ matches/i)).toHaveCount(0);
    await expect(hidden.page.getByText(title)).toHaveCount(0);
    expect(await body()).not.toContain(title);
    await shot(hidden.page, testInfo, "hidden-event-not-found-in-search");

    await allowed.page.goto(`/search?q=${q}&types=members,groups,events,pages`);
    await expect(choice(allowed.page, "Events 1")).toBeVisible();
    await expect(allowed.page.getByText("1 result")).toBeVisible();
    await expect(
      allowed.page.getByRole("main").getByRole("link", { name: new RegExp(q) }),
    ).toBeVisible();
  } finally {
    await hidden.context.close();
    await allowed.context.close();
  }
});

test.fixme(
  "Confirm a private profile field never matches or appears for a member who may not see it",
  waits("fixme", "waits for profile-field visibility"),
  async () => {},
);
