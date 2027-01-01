import type { Locator, Page, TestInfo } from "@playwright/test";
import { signIn } from "../support/auth";
import { GOOGLE_PORT } from "../support/ports";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  ADDING_SCOPE,
  connect,
  connectionRows,
  everythingKept,
  fakeGet,
  makeMember,
  setGoogle,
  setMode,
  SCOPES,
  twoCalendars,
} from "./calendar-helpers";
import {
  chooseShow,
  chooseView,
  main,
  makeCalendarEvent,
  open,
  openFilter,
} from "./events-calendar-helpers";

// Connecting Google Calendar and seeing your own events, the screens. The
// server side is in calendar-reading.test.ts. Google is the fake in
// fake-google-server.ts (port 3103), which the app talks to in test mode.
// Each test makes its own member and Google address (example.com).
//
// Assumed markup: an own Google event is a listitem in the Events list that
// contains its title and its Google calendar's name, and is not a link; a
// Google calendar's "Show in the app" row is a switch named after the calendar; the
// Filter panel's rows are checkboxes (or menu checkbox items).

const SETTINGS = "/settings/google-calendar";

// How long a step that goes to the server and redraws may take.
const SAVED = 20_000;

const shot = (page: Page, info: TestInfo) =>
  page.screenshot({ path: info.outputPath(`${info.title.slice(0, 60)}.png`) });

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name }).or(scope.getByRole("link", { name }));

/** Outlines the target so QA can annotate the step, then clicks it. */
async function click(target: Locator) {
  await target.evaluate(
    (el) => ((el as HTMLElement).style.outline = "3px solid #e5484d"),
  );
  await target.click();
}

const eventRow = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ hasText: title });

const calendarBox = (scope: Page | Locator, name: string) =>
  scope
    .getByRole("checkbox", { name })
    .or(scope.getByRole("menuitemcheckbox", { name }));

test("Confirm HQ asks Google for the member's list of calendars and their events read-only, and for nothing more than adding events they own", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, { personal: "Dentist", classes: "CS 210 lab" }),
  );
  await signIn(context, m.email);

  await page.goto(SETTINGS);
  await expect(page.getByText("Google Calendar isn't connected")).toBeVisible();
  // It says the app adds events only while it can.
  const adds = switchOn("calendar-adding");
  await expect(
    page.getByText(
      `Connect it to see your own events next to the chapter's${adds ? " and add events you sign up for to your calendar" : ""}. Officers only ever see how many people are free, never who or why.`,
      { exact: true },
    ),
  ).toBeVisible();
  await click(button(page, "Connect Google Calendar"));

  // Google's permission screen.
  await page.waitForURL(
    new RegExp(`localhost:${GOOGLE_PORT}/o/oauth2/v2/auth`),
  );
  await page.getByLabel("Google account").fill(m.address);
  await click(page.getByRole("button", { name: "Allow" }));

  // Back on HQ's settings, connected.
  await page.waitForURL(new RegExp(`${SETTINGS}`));
  await expect(page.getByText("Connected.")).toBeVisible();
  await expect(page.getByRole("main").getByText(m.address)).toBeVisible();
  await expect(page.getByRole("switch", { name: "Personal" })).toBeChecked();
  await expect(page.getByRole("switch", { name: "CS classes" })).toBeChecked();
  await shot(page, info);

  const [asked] = await fakeGet<string[]>("/__fake/auth-requests", m.address);
  const scopes = (new URLSearchParams(asked).get("scope") ?? "")
    .split(" ")
    .filter(Boolean);
  // While adding is on, the one extra permission is the one for adding events
  // to calendars they own; never calendars they don't own.
  expect(scopes.sort()).toEqual(
    [...SCOPES, ...(adds ? [ADDING_SCOPE] : [])].sort(),
  );
});

test("Confirm cancelling on Google's screen leaves Google Calendar not connected, with a flash saying so", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto(SETTINGS);
  await click(button(page, "Connect Google Calendar"));
  await page.waitForURL(
    new RegExp(`localhost:${GOOGLE_PORT}/o/oauth2/v2/auth`),
  );
  await page.getByLabel("Google account").fill(m.address);
  await click(page.getByRole("button", { name: "Cancel" }));

  await page.waitForURL(new RegExp(`${SETTINGS}`));
  await expect(
    page.getByText(
      "Google Calendar wasn't connected. Connect it when you're ready.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Google Calendar isn't connected")).toBeVisible();
  await shot(page, info);
  expect(await connectionRows(m.userId)).toBe(0);
});

test("Confirm a member who hasn't connected is offered Connect Google Calendar in the Events filter", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await signIn(context, m.email);
  await page.goto("/events?view=list");
  const panel = await openFilter(page);
  await expect(
    panel.getByText("See your own events next to the chapter's."),
  ).toBeVisible();
  await shot(page, info);
  await click(button(panel, "Connect Google Calendar"));
  // A first visit to the settings page can take a while to open.
  await expect(page).toHaveURL(new RegExp(SETTINGS), { timeout: SAVED });
  await expect(page.getByText("Google Calendar isn't connected")).toBeVisible();
});

test("Confirm a connected member's own events show in the Events list as muted Google rows, fetched live and not stored", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await connect(m.userId, m.address);
  await signIn(context, m.email);

  await page.goto("/events?view=list");
  await expect(eventRow(page, "Dentist visit")).toContainText("Personal");
  await expect(eventRow(page, "CS 210 lab")).toContainText("CS classes");
  // Their own Google events aren't links: there's no page to open.
  await expect(page.getByRole("link", { name: /Dentist visit/ })).toHaveCount(
    0,
  );
  await shot(page, info);

  const before = (await fakeGet<{ reads: number }>("/__fake/reads", m.address))
    .reads;
  expect(before).toBeGreaterThan(0);

  // Google changes; the next look shows it, because HQ asks again.
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Moved dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await page.reload();
  await expect(eventRow(page, "Moved dentist visit")).toBeVisible();
  await expect(page.getByText("Dentist visit", { exact: true })).toHaveCount(0);
  expect(
    (await fakeGet<{ reads: number }>("/__fake/reads", m.address)).reads,
  ).toBeGreaterThan(before);

  // Nothing about the events is in HQ's database.
  const kept = await everythingKept();
  for (const title of ["Dentist visit", "Moved dentist visit", "CS 210 lab"])
    expect(kept, `the database keeps "${title}"`).not.toContain(title);
});

test("Confirm Settings has one Count as busy switch per Google calendar, on by default and with no show or hide, and turning it off keeps the events showing", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await connect(m.userId, m.address);
  await signIn(context, m.email);

  await page.goto(SETTINGS);
  await expect(page.getByText("Count as busy", { exact: true })).toBeVisible();
  await expect(page.getByText(/Show in /)).toHaveCount(0);
  await expect(
    page.getByText(
      "A calendar you don't count still shows on Events, but it won't mark clashes or change Fits your free time.",
    ),
  ).toBeVisible();
  const classes = page.getByRole("switch", { name: "CS classes" });
  await expect(classes).toBeChecked();
  await expect(page.getByRole("switch", { name: "Personal" })).toBeChecked();
  await click(classes);
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(classes).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Personal" })).toBeChecked();
  await page.reload();
  await expect(
    page.getByRole("switch", { name: "CS classes" }),
  ).not.toBeChecked();

  // Not counting as busy is not hiding: both calendars' events still show.
  await page.goto("/events?view=list");
  await expect(eventRow(page, "Dentist visit")).toBeVisible();
  await expect(eventRow(page, "CS 210 lab")).toBeVisible();
  await shot(page, info);
});

test("Confirm every Google calendar shows on Events by default, and unticking one in the Filter hides its events, is remembered, and leaves Settings' Count as busy on", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await connect(m.userId, m.address);
  await signIn(context, m.email);

  await page.goto("/events?view=list");
  await expect(eventRow(page, "Dentist visit")).toBeVisible();
  await expect(eventRow(page, "CS 210 lab")).toBeVisible();
  const panel = await openFilter(page);
  await expect(
    panel.getByText(
      "Hiding only changes what's shown. Busy times are set in Google Calendar settings.",
    ),
  ).toBeVisible();
  await expect(
    panel.getByText("Hidden calendars don't count toward your free time."),
  ).toHaveCount(0);
  await expect(calendarBox(panel, "Personal")).toBeChecked();
  await click(calendarBox(panel, "CS classes"));
  await page.keyboard.press("Escape");
  // Saving and redrawing the list is a round trip to the server.
  await expect(page.getByText("CS 210 lab")).toHaveCount(0, {
    timeout: SAVED,
  });
  await expect(eventRow(page, "Dentist visit")).toBeVisible();
  await shot(page, info);

  // Still hidden after a reload; Settings still counts it as busy.
  await page.reload();
  await expect(page.getByText("CS 210 lab")).toHaveCount(0);
  await page.goto(SETTINGS);
  await expect(page.getByRole("switch", { name: "CS classes" })).toBeChecked();
  await expect(page.getByText(/Hidden calendars/)).toHaveCount(0);
});

test("Confirm disconnecting deletes the connection HQ kept and stops HQ reading the calendar", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await connect(m.userId, m.address);
  await signIn(context, m.email);

  await page.goto(SETTINGS);
  await click(button(page, "Disconnect Google Calendar…"));
  const confirm = page.getByRole("dialog", {
    name: "Disconnect Google Calendar?",
  });
  await expect(
    confirm.getByText(
      `The app stops reading your calendars and deletes the busy times it kept.${switchOn("calendar-adding") ? " Events it added to your Google Calendar stay there." : ""}`,
      { exact: true },
    ),
  ).toBeVisible();
  await click(confirm.getByRole("button", { name: "Disconnect", exact: true }));

  await expect(page.getByText("Disconnected.")).toBeVisible();
  await expect(page.getByText("Google Calendar isn't connected")).toBeVisible();
  await shot(page, info);
  expect(await connectionRows(m.userId)).toBe(0);

  // HQ no longer asks Google for anything of theirs.
  const reads = (await fakeGet<{ reads: number }>("/__fake/reads", m.address))
    .reads;
  await page.goto("/events?view=list");
  await expect(page.getByText("Dentist visit")).toHaveCount(0);
  expect(
    (await fakeGet<{ reads: number }>("/__fake/reads", m.address)).reads,
  ).toBe(reads);
});

test("Confirm when Google is down the Events page says the calendar couldn't be loaded and the rest of the page works", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await connect(m.userId, m.address);
  await setMode(m.address, "500");
  await signIn(context, m.email);

  await page.goto("/events?view=list");
  // HQ may retry Google for a few seconds before giving up.
  await expect(
    page.getByText(
      "Couldn't load your Google Calendar. Chapter events are still here.",
    ),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByRole("heading", { name: "Events", level: 1 }),
  ).toBeAttached();
  const panel = await openFilter(page);
  await expect(panel.getByText("Google Calendar settings")).toBeVisible();
  await page.keyboard.press("Escape");
  await shot(page, info);

  // Google is back: Try again shows the events.
  await setMode(m.address, "ok");
  await click(page.getByRole("button", { name: "Try again" }));
  // HQ asks Google again, which can take a few seconds.
  await expect(eventRow(page, "Dentist visit")).toBeVisible({
    timeout: SAVED,
  });
  await expect(
    page.getByText(
      "Couldn't load your Google Calendar. Chapter events are still here.",
    ),
  ).toHaveCount(0);
});

/**
 * For a connected member whose Google Calendar HQ can't read (Events says so
 * with `flash`): after they choose Fits your free time, List, Month and the
 * large screen's box each say the app can't tell what fits, nothing offers to
 * connect, and an event they could otherwise sign up for isn't listed.
 */
async function expectCantTellWhatFits(
  page: Page,
  info: TestInfo,
  flash: string,
) {
  const cantTell =
    "The app can't tell what fits until it can read your Google Calendar.";
  const event = await makeCalendarEvent();
  // HQ may retry Google for a few seconds before giving up.
  const slow = { timeout: 20_000 };
  // The right-hand box gives way below a wide window.
  if (!info.project.name.startsWith("phone"))
    await page.setViewportSize({ width: 1700, height: 900 });
  await open(page, "list");
  await expect(page.getByText(flash)).toBeVisible(slow);
  await expect(main(page).getByText(event.title)).toBeVisible();
  await chooseShow(page, "Fits your free time");
  await expect(page).toHaveURL(/show=fits/);

  for (const view of ["List", "Month"]) {
    if (view !== "List") await chooseView(page, view);
    await expect(main(page).getByText(cantTell), view).toBeVisible(slow);
    await expect(
      page.getByRole("main").getByText(/Connect Google Calendar/),
      view,
    ).toHaveCount(0);
    await expect(main(page).getByText(event.title), view).toHaveCount(0);
    if (!info.project.name.startsWith("phone")) {
      const column = page.getByRole("complementary").filter({
        has: page.getByRole("heading", { name: /^Fits your free time/ }),
      });
      await expect(
        column.getByRole("heading", { name: /^Fits your free time/ }),
      ).toBeVisible();
      await expect(column.getByText(cantTell), view).toBeVisible();
      await expect(
        column.getByRole("region", { name: /^Fits your free time/ }),
      ).toHaveCount(0);
    }
    await page.screenshot({ path: info.outputPath(`cant-tell-${view}.png`) });
  }
}

test("Confirm when Google is down, Fits your free time tells a connected member the app can't tell what fits, in List, Month and its box, and doesn't ask them to connect", async ({
  page,
  context,
}, info) => {
  test.slow();
  const m = await makeMember();
  await setGoogle(
    m.address,
    twoCalendars(m.address, {
      personal: "Dentist visit",
      classes: "CS 210 lab",
    }),
  );
  await connect(m.userId, m.address);
  await setMode(m.address, "500");
  await signIn(context, m.email);

  await expectCantTellWhatFits(
    page,
    info,
    "Couldn't load your Google Calendar. Chapter events are still here.",
  );
});

test("Confirm when Google access has ended, Fits your free time tells the member the app can't tell what fits, in List, Month and its box, and doesn't ask them to connect", async ({
  page,
  context,
}, info) => {
  test.slow();
  const m = await makeMember();
  // A connection without the permissions HQ reads calendars with.
  await connect(m.userId, m.address, []);
  await signIn(context, m.email);

  await expectCantTellWhatFits(
    page,
    info,
    "Reconnect Google Calendar to see your own events.",
  );
});
