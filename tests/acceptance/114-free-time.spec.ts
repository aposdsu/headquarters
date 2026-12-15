import type { Browser, Locator, Page, TestInfo } from "@playwright/test";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { everythingKept } from "./113-helpers";
import {
  cellLabel,
  connect,
  makeAccountTypeAudience,
  makeGroupOf,
  personal,
  plusDays,
  setGoogle,
  sundayAhead,
  type Person,
} from "./114-helpers";
import { SEEDED, openMenu } from "./37-shell-helpers";

// Ticket 114 (free-time heat map, first version), the screens. The server side
// is in 114-free-time.test.ts; the switch-off pages in
// 114-free-time.switches-off.spec.ts. Google is the fake in
// 113-fake-google-server.ts.
//
// Words come from DESIGN.md: Layout > Free time and the create-event form, and
// Components > Heat map (free time). Assumptions the build must match:
// - The page is /free-time. The audience is in the address: ?accountTypes=<ids>
//   &groups=<ids>&positions=<ids> (comma-separated ids), and ?week=yyyy-mm-dd
//   (the week's Sunday) shows that week. The picker updates the address too.
// - Each cell of the grid is a table cell whose accessible name holds the
//   design's text, "Wednesday, February 10, 10:00 AM: 1 of 2 free".
// - HQ keeps a member's busy times when they use HQ, so each test has the
//   member open /events once after connecting ("uses HQ"). The officer is the
//   seeded president (create events); the plain member has no permissions.
// - A member's own hide switch is the "Show in HQ" switch on
//   /settings/google-calendar (#113).

const PAGE = "/free-time";
const WEEK = sundayAhead(2);
const WEDNESDAY = plusDays(WEEK, 3);

const shot = (page: Page, info: TestInfo) =>
  page.screenshot({ path: info.outputPath(`${info.title.slice(0, 60)}.png`) });

/** Outlines the target so QA can annotate the step, then clicks it. */
async function click(target: Locator) {
  await target.evaluate(
    (el) => ((el as HTMLElement).style.outline = "3px solid #e5484d"),
  );
  await target.click();
}

const url = (
  audience: { typeId?: string; groupId?: string; positionId?: string },
  week = WEEK,
) => {
  const q = new URLSearchParams({ week });
  if (audience.typeId) q.set("accountTypes", audience.typeId);
  if (audience.groupId) q.set("groups", audience.groupId);
  if (audience.positionId) q.set("positions", audience.positionId);
  return `${PAGE}?${q}`;
};

const cell = (page: Page, date: string, time: string, counts: string) =>
  page.getByRole("cell", { name: `${cellLabel(date, time)}: ${counts}` });

/** A member opens HQ, as they would any day, so HQ refreshes what it keeps of their calendar. */
async function usesHq(
  browser: Browser,
  baseURL: string | undefined,
  p: Person,
) {
  const context = await browser.newContext({ baseURL });
  await signIn(context, p.email);
  const response = await context.request.get("/events");
  expect(response.ok()).toBe(true);
  await context.close();
}

async function asOfficer(page: Page, context: Parameters<typeof signIn>[0]) {
  await signIn(context, SEEDED.exec);
  return page;
}

test("Confirm an officer who chooses an account type sees how many of those members are free at each time and day", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  const audience = await makeAccountTypeAudience(3);
  const [a, b] = audience.people; // the third is in the audience, never connected
  for (const [person, from, to] of [
    [a, "10:00", "11:00"],
    [b, "10:30", "11:30"],
  ] as const) {
    await setGoogle(person.address, [
      personal(person.address, WEDNESDAY, from, to, "Dentist visit"),
    ]);
    await connect(person.userId, person.address);
    await usesHq(browser, baseURL, person);
  }
  await asOfficer(page, context);

  await page.goto(url({ typeId: audience.typeId }));
  await expect(
    page.getByRole("heading", { name: "Free time", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "How many people are free at each time, from those who connected Google Calendar.",
    ),
  ).toBeVisible();
  // Who the map is for, and how many people that is.
  await expect(page.locator("main")).toContainText(audience.name);
  await expect(page.locator("main")).toContainText("3 people");

  // A grid of days and half hours: of the two who connected, how many are free.
  await expect(cell(page, WEDNESDAY, "9:30 AM", "2 of 2 free")).toBeVisible();
  await expect(cell(page, WEDNESDAY, "10:00 AM", "1 of 2 free")).toBeVisible();
  await expect(cell(page, WEDNESDAY, "10:30 AM", "0 of 2 free")).toBeVisible();
  await expect(cell(page, WEDNESDAY, "11:00 AM", "1 of 2 free")).toBeVisible();
  await expect(cell(page, WEDNESDAY, "11:30 AM", "2 of 2 free")).toBeVisible();
  // Another day, nobody busy.
  await expect(
    cell(page, plusDays(WEEK, 5), "10:00 AM", "2 of 2 free"),
  ).toBeVisible();
  await expect(page.getByText("Fewer free")).toBeVisible();
  await shot(page, info);
});

test("Confirm an officer can choose the audience from the picker, from account types, groups and positions", async ({
  page,
  context,
}, info) => {
  const audience = await makeAccountTypeAudience(2);
  const group = await makeGroupOf(audience.people);
  await asOfficer(page, context);

  await page.goto(`${PAGE}?week=${WEEK}`);
  await expect(
    page.getByText("Choose who to see when they're free."),
  ).toBeVisible();

  const search = page.getByLabel("Search account types, groups and positions");
  if (!(await search.isVisible()))
    await click(page.getByRole("button", { name: /^Choose who/ }));
  await search.fill(audience.name);
  await click(
    page
      .getByRole("checkbox", { name: audience.name })
      .or(page.getByRole("option", { name: audience.name }))
      .or(page.getByRole("menuitemcheckbox", { name: audience.name })),
  );
  await expect(page.locator("main")).toContainText("2 people");
  await shot(page, info);

  // Groups and positions are offered too, not single members.
  await search.fill(group.name);
  await expect(
    page
      .getByText(group.name)
      .or(page.getByRole("option", { name: group.name })),
  ).toBeVisible();
  await search.fill("Gwen");
  await expect(page.getByRole("option", { name: /Gwen/ })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /Gwen/ })).toHaveCount(0);
});

test("Confirm a group's members, who hold its positions, are an audience too", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  const audience = await makeAccountTypeAudience(2);
  const group = await makeGroupOf(audience.people);
  const [a] = audience.people;
  await setGoogle(a.address, [
    personal(a.address, WEDNESDAY, "13:00", "14:00", "Lab"),
  ]);
  await connect(a.userId, a.address);
  await usesHq(browser, baseURL, a);
  await asOfficer(page, context);

  await page.goto(url({ groupId: group.groupId }));
  await expect(page.locator("main")).toContainText("2 people");
  await expect(cell(page, WEDNESDAY, "1:00 PM", "0 of 1 free")).toBeVisible();
  await page.goto(url({ positionId: group.positionId }));
  await expect(cell(page, WEDNESDAY, "1:00 PM", "0 of 1 free")).toBeVisible();
  await shot(page, info);
});

test("Confirm the heat map gives counts only, never names or event details, and says how many have connected", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  const audience = await makeAccountTypeAudience(3);
  const [a, b] = audience.people;
  for (const person of [a, b]) {
    await setGoogle(person.address, [
      personal(person.address, WEDNESDAY, "10:00", "11:00", "Secret dentist"),
    ]);
    await connect(person.userId, person.address);
    await usesHq(browser, baseURL, person);
  }
  await asOfficer(page, context);

  await page.goto(url({ typeId: audience.typeId }));
  await expect(cell(page, WEDNESDAY, "10:00 AM", "0 of 2 free")).toBeVisible();
  await expect(page.locator("main")).toContainText(
    /2 of 3\s+have connected Google Calendar/,
  );
  await shot(page, info);

  const html = await page.content();
  for (const secret of [
    "Secret dentist",
    a.email,
    b.email,
    a.address,
    b.address,
    a.email.split("@")[0],
    ...audience.people.map((p) => p.email.slice(5, 13)), // their made-up name tags
  ])
    expect(html, `the page shows "${secret}"`).not.toContain(secret);
  // Nothing on the map can be opened to see who: no links or buttons in the grid.
  await expect(page.getByRole("table").getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("table").getByRole("button")).toHaveCount(0);
});

test("Confirm HQ keeps busy times without titles, and refreshes them when the member uses HQ again", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  const audience = await makeAccountTypeAudience(1);
  const [a] = audience.people;
  await setGoogle(a.address, [
    personal(a.address, WEDNESDAY, "10:00", "11:00", "Private clinic visit"),
  ]);
  await connect(a.userId, a.address);
  await usesHq(browser, baseURL, a);
  await asOfficer(page, context);

  await page.goto(url({ typeId: audience.typeId }));
  await expect(cell(page, WEDNESDAY, "10:00 AM", "0 of 1 free")).toBeVisible();
  expect(await everythingKept()).not.toContain("Private clinic visit");

  // The event moves in Google; the next time the member uses HQ, the map follows.
  await setGoogle(a.address, [
    personal(a.address, WEDNESDAY, "15:00", "16:00", "Private clinic visit"),
  ]);
  await usesHq(browser, baseURL, a);
  await expect(async () => {
    await page.reload();
    await expect(cell(page, WEDNESDAY, "10:00 AM", "1 of 1 free")).toBeVisible({
      timeout: 2_000,
    });
    await expect(cell(page, WEDNESDAY, "3:00 PM", "0 of 1 free")).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  expect(await everythingKept()).not.toContain("Private clinic visit");
  await shot(page, info);
});

test("Confirm when nobody in the audience has connected a calendar it says so, and when one has, the map shows", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  const audience = await makeAccountTypeAudience(3);
  await asOfficer(page, context);

  await page.goto(url({ typeId: audience.typeId }));
  await expect(page.getByText("No calendars connected")).toBeVisible();
  await expect(
    page.getByText(
      "None of these 3 members have connected Google Calendar. The map shows as soon as one does.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: /free/ })).toHaveCount(0);
  await shot(page, info);

  const [a] = audience.people;
  await setGoogle(a.address, [
    personal(a.address, WEDNESDAY, "10:00", "11:00", "Dentist visit"),
  ]);
  await connect(a.userId, a.address);
  await usesHq(browser, baseURL, a);
  await page.reload();
  await expect(page.getByText("No calendars connected")).toHaveCount(0);
  await expect(cell(page, WEDNESDAY, "10:00 AM", "0 of 1 free")).toBeVisible();
  await expect(page.locator("main")).toContainText(
    /1 of 3\s+have connected Google Calendar/,
  );
  await shot(page, info);
});

test("Confirm a calendar a member hid leaves its busy times out of the counts", async ({
  page,
  context,
  browser,
  baseURL,
}, info) => {
  const audience = await makeAccountTypeAudience(1);
  const [a] = audience.people;
  const lab = personal(a.address, WEDNESDAY, "10:00", "11:00", "x").events[0];
  await setGoogle(a.address, [
    personal(a.address, WEDNESDAY, "14:00", "15:00", "Dentist visit"),
    {
      id: "cs-classes@group.calendar.google.com",
      name: "CS classes",
      events: [
        {
          ...lab,
          title: "CS 210 lab",
        },
      ],
    },
  ]);
  await connect(a.userId, a.address);
  await usesHq(browser, baseURL, a);
  await asOfficer(page, context);

  await page.goto(url({ typeId: audience.typeId }));
  await expect(cell(page, WEDNESDAY, "10:00 AM", "0 of 1 free")).toBeVisible();
  await expect(cell(page, WEDNESDAY, "2:00 PM", "0 of 1 free")).toBeVisible();

  // The member hides "CS classes" with its Show in HQ switch, as in #113.
  const member = await browser.newContext({ baseURL });
  await signIn(member, a.email);
  const memberPage = await member.newPage();
  await memberPage.goto("/settings/google-calendar");
  await click(memberPage.getByRole("switch", { name: "CS classes" }));
  await expect(memberPage.getByText("Saved.")).toBeVisible();
  await member.close();

  await expect(async () => {
    await page.reload();
    await expect(cell(page, WEDNESDAY, "10:00 AM", "1 of 1 free")).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  // The calendar still shown still counts.
  await expect(cell(page, WEDNESDAY, "2:00 PM", "0 of 1 free")).toBeVisible();
  await shot(page, info);
});

test("Confirm the week row moves between weeks, and this week can't be gone back from", async ({
  page,
  context,
}, info) => {
  const audience = await makeAccountTypeAudience(1);
  await asOfficer(page, context);

  await page.goto(`${PAGE}?accountTypes=${audience.typeId}`);
  await expect(
    page.getByRole("button", { name: "Previous week" }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: "This week" })).toBeDisabled();
  await click(page.getByRole("button", { name: "Next week" }));
  await expect(page).toHaveURL(new RegExp(`week=${sundayAhead(1)}`));
  await expect(
    page.getByRole("button", { name: "Previous week" }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "This week" })).toBeEnabled();
  await shot(page, info);
  await click(page.getByRole("button", { name: "This week" }));
  await expect(
    page.getByRole("button", { name: "Previous week" }),
  ).toBeDisabled();
});

test("Confirm a member without Create events is refused with the no-permission state", async ({
  page,
  context,
}, info) => {
  const audience = await makeAccountTypeAudience(1);
  await signIn(context, SEEDED.plain);

  await page.goto(url({ typeId: audience.typeId }));
  await expect(
    page.getByText("You don't have permission to see this."),
  ).toBeVisible();
  await expect(
    page.getByText("Ask an admin if you think you should."),
  ).toBeVisible();
  await expect(page.getByRole("cell", { name: /free/ })).toHaveCount(0);
  await expect(page.getByText("No calendars connected")).toHaveCount(0);
  await shot(page, info);

  // The menu doesn't offer it either.
  const menu = await openMenu(page);
  await expect(menu.getByRole("link", { name: "Free time" })).toHaveCount(0);
});

test("Confirm an officer with Create events finds Free time in the menu", async ({
  page,
  context,
}, info) => {
  await signIn(context, SEEDED.exec);
  await page.goto("/");
  const menu = await openMenu(page);
  await click(menu.getByRole("link", { name: "Free time" }));
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(
    page.getByRole("heading", { name: "Free time", level: 1 }),
  ).toBeVisible();
  // Nobody chosen yet.
  await expect(
    page.getByText("Choose who to see when they're free."),
  ).toBeVisible();
  await shot(page, info);
});
