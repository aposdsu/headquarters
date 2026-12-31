import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { parse } from "date-fns";
import { eq, inArray } from "drizzle-orm";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { checkAccessibility, test, expect } from "../support/test";
import { expect as quick } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendarAudiences,
  calendars,
  calendarEditors,
  events,
  eventSignUps,
  googleEventCopies,
  groups,
  members,
  notifications,
  storedFiles,
} from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import {
  createEvent,
  signUpForEvent,
  submitAttendance,
  updateEvent,
} from "../../server/actions/events.ts";
import { getEvent } from "../../server/events.ts";
import type { EventPart } from "@/lib/event-changes";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../../server/chapter-time.ts";
import { now } from "../../server/clock.ts";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import {
  givePosition,
  makeAccountType,
  makeMany,
  makeMember,
} from "./roster-helpers";
import { officer } from "./closing-helpers";
import { makePhoto, pickDate as chooseDay } from "./announcements-helpers";
import {
  answerDiscard,
  discardQuestion,
  expectNoDialog,
} from "./discard-helpers";
import { r2Keys } from "./stored-files-helpers";
import { makeAudienceEvent } from "./events-helpers";
import { loseAnswer } from "./lost-answer-helpers";
import { pickAudience } from "./audience-picker-helpers";
import { seedGroups } from "../../server/db/seed.ts";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

// Events, screens: /events/new (the form), /events/{id} (the event page) and
// /events/{id}/edit (the same form, filled in). The server rules (permission,
// switch, sanitising, credit amounts) are in events.test.ts (Vitest). With the
// switch off: events.switches-off.spec.ts.
//
// SHARED STATE: specs run in parallel against one seeded database, so every
// test makes its own requirement and members with a unique tag. The e2e
// database's current term is the seeded "Fall 2026".
//
// What the tests expect on the form (assumed where the design gives no exact
// accessible name):
// - the time line's fields are labelled "Start date", "Start time", "End time"
//   and "End date" (the date fields show "Thu, Mar 18", the time fields
//   "2:00 PM"), and the title field is labelled "Title";
// - each credit list is a group named by its label ("Credit for attending",
//   "Credit for drivers"); inside it a row has
//   a requirement select (a native select, or a button or combobox listing
//   options by name) labelled "Requirement" and a number field labelled
//   "Credit";
// - the organiser and chairs pickers are comboboxes named "Organiser" and
//   "Event chairs", and typing a name lists it as an option;
// - the rich-text editor's text area is a textbox named "Description";
// - under Repeat, "Ends" is a group (or radio group) named "Ends" holding two
//   radios named exactly "On" and "After", a date field labelled "Ends on" (so
//   its name starts "Ends on date", as the other date fields' do) and a number
//   field labelled "Number of events";
// - "Custom repeat" is a dialog with a field labelled "Repeat every", a select
//   beside it (day, week, month), day buttons named by the day, its own "Ends",
//   and "Done" and "Cancel".

needsDatabase();

// These run at one width, the phone's, since that's what most members use: what
// they check is saved, counted, shown or refused the same on any screen. Where
// one presses something drawn differently on a wider screen, it names the case
// that presses it at both.
const SAME_AT_ANY_WIDTH = "What this checks is the same at every width.";
// For a case that opens its own windows, so has no page to ask.
const isWide = (viewport: { width: number } | null) =>
  (viewport?.width ?? 0) >= 768;

const tag = () => randomUUID().slice(0, 6);
const MAIN = (page: Page) => page.getByRole("main");

async function makeRequirementNamed(name: string) {
  const db = getDb();
  const [exec] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  const r = await createRequirement(
    db,
    { memberId: exec!.id },
    { name, kind: "hours" },
  );
  if (!r.ok) throw new Error(`Couldn't make requirement: ${JSON.stringify(r)}`);
  return r.data.id;
}

const execId = async () =>
  (
    await getDb()
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, SEEDED.exec))
  )[0]!.id;

/** An option that isn't offered fails here, by name. */
const OPTION_MS = 10_000;

/** Works for a native <select> and for a custom one that opens a list. */
async function choose(field: Locator, option: string | RegExp) {
  const isNative = await field.evaluate((el) => el.tagName === "SELECT");
  if (isNative) {
    await field.selectOption({ label: String(option) }, { timeout: OPTION_MS });
  } else {
    await click(field);
    await field
      .page()
      .getByRole("option", { name: option })
      .first()
      .click({ timeout: OPTION_MS });
  }
}

const list = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });

async function fillRow(
  page: Page,
  listName: string,
  index: number,
  requirement: string,
  credit: string,
) {
  const rows = list(page, listName);
  await choose(rows.getByLabel("Requirement").nth(index), requirement);
  await rows.getByLabel("Credit", { exact: true }).nth(index).fill(credit);
}

async function pickPerson(page: Page, picker: string, name: string) {
  const field = page.getByRole("combobox", { name: picker, exact: true });
  await click(field);
  await page.keyboard.type(name);
  await page
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click({ timeout: OPTION_MS });
  // A phone's sheet closes with Done; a popover closes with Escape.
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
}

const openNew = async (page: Page) => {
  // The form offers "Create event" only to someone who can edit a calendar,
  // and "Submit for approval" otherwise. A fresh database gives the seeded
  // officer none, so make a requirement, whose calendar they then edit.
  await makeRequirementNamed(`Editable ${tag()}`);
  await page.goto("/events");
  // With no view in the address the page replaces it with the member's
  // remembered one, and a click before that lands is undone by it, so the
  // address ends on the calendar instead of the new event form.
  await expect(page).toHaveURL(/\/events\?view=/);
  await click(control(page, "New event").first());
  await expect(page).toHaveURL(/\/events\/new$/);
  await expect(
    page.getByRole("heading", { name: "New event", level: 1 }),
  ).toBeVisible();
};

test("Confirm New event opens with sensible defaults, the credit list starts with one empty main row, and the form's sections are all there", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const { timeZone } = await getChapterSettings(getDb());
  const startDay = (at: Date) =>
    formatChapterTime(
      new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000 + 3_600_000),
      timeZone,
      "EEE, MMM d",
    );
  const before = now();
  await openNew(page);
  const after = now();

  // Defaults: the next whole hour (which is tomorrow from 11:00 PM to midnight
  // chapter time), one hour long, the person creating it. The page may be built
  // just before or just after an hour boundary, so either clock reading counts.
  await expect(page.getByLabel("Start date")).toContainText(
    new RegExp(`(${startDay(before)}|${startDay(after)})(?!\\d)`),
  );
  const startTime = await page.getByLabel("Start time").inputValue();
  expect(startTime).toMatch(/^\d{1,2}:00 [AP]M$/);
  const endTime = await page.getByLabel("End time").inputValue();
  expect(endTime).toMatch(/^\d{1,2}:00 [AP]M$/);
  expect(endTime).not.toBe(startTime);
  await expect(page.getByLabel("Title")).toHaveValue("");
  await expect(page.getByLabel("Repeat")).toContainText("Does not repeat");
  await expect(audienceSelect(page, "Visibility")).toContainText(
    "Everyone in the chapter",
  );
  await expect(audienceSelect(page, "Sign-up access")).toContainText(
    "Everyone who can see it",
  );
  // The chosen option says it, so neither has a line under it.
  await expect(
    MAIN(page).getByText("Every member can see it and its details."),
  ).toHaveCount(0);
  await expect(
    MAIN(page).getByText("Anyone who can see it can sign up."),
  ).toHaveCount(0);

  // The organiser is the person creating it.
  await expect(
    page.getByRole("combobox", { name: "Organiser", exact: true }),
  ).toContainText("Avery Lin");

  // One empty main row in "Credit for attending", marked Main and with no
  // remove button; the other lists start empty; each has "Add credit".
  const attend = list(page, "Credit for attending");
  await expect(attend.getByLabel("Requirement")).toHaveCount(1);
  await expect(attend.getByText("Main", { exact: true })).toBeVisible();
  await expect(attend.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expect(
    list(page, "Credit for drivers").getByLabel("Requirement"),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add credit" })).toHaveCount(2);

  // Right-column sections and the volunteer checkbox, whatever the width.
  for (const heading of [
    "Visibility and sign-up access",
    "Organiser and chairs",
    "Sign-up limit and lock",
  ]) {
    await expect(
      page.getByText(heading, { exact: true }).first(),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("checkbox", { name: "Let members volunteer to chair" }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: "Create event" }),
  ).toBeVisible();
  await shot(page, testInfo, "new-event-defaults");

  // On a desktop the right column sits beside the details; on a phone and a
  // tablet it follows them.
  const detailsY = (await page.getByLabel("Title").boundingBox())!.y;
  const sections = page
    .getByText("Organiser and chairs", { exact: true })
    .first();
  const attendBox = (await attend.boundingBox())!;
  const sectionBox = (await sections.boundingBox())!;
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    expect(sectionBox.x).toBeGreaterThan(attendBox.x + attendBox.width - 1);
  } else {
    expect(sectionBox.y).toBeGreaterThan(attendBox.y);
    expect(sectionBox.x).toBeLessThan(attendBox.x + attendBox.width);
  }
  expect(detailsY).toBeGreaterThan(0);
});

test("Confirm the time line keeps the event's length, takes typed times, hides times for All day, refuses an end before the start and writes a date's year only when it isn't this year", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);

  // Typing a time reads "2pm" and "14:30"; moving the start moves the end.
  const start = page.getByLabel("Start time");
  const end = page.getByLabel("End time");
  await start.fill("2pm");
  await start.press("Enter");
  await expect(start).toHaveValue("2:00 PM");
  await expect(end).toHaveValue("3:00 PM");
  await start.fill("14:30");
  await start.press("Enter");
  await expect(start).toHaveValue("2:30 PM");
  await expect(end).toHaveValue("3:30 PM");

  // The start's list offers a time every 15 minutes.
  await click(start);
  await expect(
    page.getByRole("option", { name: "2:45 PM", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // The date field opens a month calendar.
  await click(page.getByLabel("Start date"));
  await expect(
    page
      .getByRole("button", { name: /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+$/ })
      .first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // An end before the start.
  await end.fill("1pm");
  await end.press("Enter");
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(
    page.getByText("Enter an end time after the start time.").first(),
  ).toBeVisible();
  await shot(page, testInfo, "end-before-start");

  // Repeat's choices, worded from the start date.
  await click(page.getByLabel("Repeat"));
  for (const choice of [
    "Does not repeat",
    "Every day",
    /^Every week on \w+day$/,
    /^Every month on the (first|second|third|fourth|last) \w+day$/,
    "Custom…",
  ]) {
    await expect(page.getByRole("option", { name: choice })).toBeVisible();
  }
  await page.keyboard.press("Escape");

  // All day hides the times and keeps the dates.
  await page.getByRole("checkbox", { name: "All day" }).check();
  await expect(page.getByLabel("Start time")).toBeHidden();
  await expect(page.getByLabel("End time")).toBeHidden();
  await expect(page.getByLabel("Start date")).toBeVisible();
  await expect(page.getByLabel("End date")).toBeVisible();

  // "This year" is the chapter's, whatever the computer running this says.
  const { timeZone } = await getChapterSettings(getDb());
  const [year, month, day] = chapterToday(timeZone).split("-").map(Number);
  const startDate = page.getByLabel("Start date");
  /** A day picked, and how it reads. Noon UTC, so no zone moves it. */
  const choose = async (y: number, m: number, d: number) => {
    const date = new Date(Date.UTC(y, m, d, 12));
    await chooseDay(page, startDate, date);
    return formatChapterTime(date, "UTC", "EEE, MMM d");
  };

  const later = await choose(year! + 1, 0, 15);
  await expect(startDate).toContainText(`${later}, ${year! + 1}`);
  await expect(startDate).toHaveAccessibleName(
    `Start date, ${later}, ${year! + 1}`,
  );

  const thisYear = await choose(year!, month! - 1, day!);
  await expect(startDate).toHaveAccessibleName(`Start date, ${thisYear}`);
  await expect(startDate).not.toContainText(String(year));
});

test("Confirm credit rows are added and removed, a main requirement is needed, and empty rows say what to fix", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await page.getByLabel("Title").fill(`No main ${tag()}`);

  // Add one row under each list; an empty row shows its messages on save.
  for (const name of ["Credit for attending", "Credit for drivers"]) {
    await click(list(page, name).getByRole("button", { name: "Add credit" }));
  }
  await expect(
    list(page, "Credit for attending").getByLabel("Requirement"),
  ).toHaveCount(2);
  await expect(
    list(page, "Credit for drivers").getByLabel("Requirement"),
  ).toHaveCount(1);
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/new$/);
  await expect(page.getByText("Choose a requirement.").first()).toBeVisible();
  await expect(page.getByText("Enter the credit, or 0.").first()).toBeVisible();

  // The x removes an extra row; the main row has "Main" instead of one.
  const extra = list(page, "Credit for drivers");
  await click(extra.getByRole("button", { name: /^Remove/ }));
  await expect(extra.getByLabel("Requirement")).toHaveCount(0);
  const attend = list(page, "Credit for attending");
  await expect(attend.getByRole("button", { name: /^Remove/ })).toHaveCount(1);
});

test("Confirm an organiser creates an event with locations, a formatted description, main and extra credit and chairs, and the event page and Edit event show it", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const t = tag();
  const title = `Beach cleanup ${t}`;
  const service = `Service ${t}`;
  const meetings = `Meetings ${t}`;
  await makeRequirementNamed(service);
  await makeRequirementNamed(meetings);
  await makeMember({ lastName: `Chair${t}`, signIn: true });
  await openNew(page);

  await page.getByLabel("Title").fill(title);

  // Locations: an address typed in full with a note, then a meeting link.
  const place = `3000 N Mission Bay Dr ${t}, San Diego, CA 92109`;
  await page.getByPlaceholder("Add a place, address or call link").fill(place);
  await page.getByLabel("Note").first().fill("Drop-off 2");
  await click(page.getByRole("button", { name: "Add another location" }));
  await page
    .getByPlaceholder("Add a place, address or call link")
    .last()
    .fill("https://us02web.zoom.us/j/123456789");
  await expect(page.getByText("Zoom", { exact: true }).first()).toBeVisible();

  // Description: bold text through the toolbar, and a bulleted list.
  const description = page.getByRole("textbox", { name: "Description" });
  await click(page.getByRole("button", { name: "Bold" }));
  await description.pressSequentially("Bring water");
  await click(page.getByRole("button", { name: "Bold" }));
  await description.press("Enter");
  await click(page.getByRole("button", { name: "Bulleted list" }));
  await description.pressSequentially("Gloves");

  // Credit: a main requirement, an extra one with zero, and driving.
  await fillRow(page, "Credit for attending", 0, service, "2h");
  await click(
    list(page, "Credit for attending").getByRole("button", {
      name: "Add credit",
    }),
  );
  await fillRow(page, "Credit for attending", 1, meetings, "0");
  await click(
    list(page, "Credit for drivers").getByRole("button", {
      name: "Add credit",
    }),
  );
  await fillRow(page, "Credit for drivers", 0, service, "1h");

  // Chairs, and room for volunteers.
  await pickPerson(page, "Event chairs", `Chair${t}`);
  await page
    .getByRole("checkbox", { name: "Let members volunteer to chair" })
    .check();
  await shot(page, testInfo, "event-form-filled");
  await click(page.getByRole("button", { name: "Create event" }));

  // The event page.
  await expect(
    page.getByText("Event created.").filter({ visible: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  const main = MAIN(page);
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
  await expect(main.getByText(place).filter({ visible: true })).toBeVisible();
  await expect(
    main.getByText("Drop-off 2").filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main.getByText("Zoom", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main
      .locator("strong", { hasText: "Bring water" })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("listitem").filter({ hasText: "Gloves" }),
  ).toBeVisible();
  await expect(
    main.getByText(service).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    main.getByText(meetings).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    main.getByText("Avery Lin").filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    main.getByText(`Chair${t}`).filter({ visible: true }).first(),
  ).toBeVisible();
  await shot(page, testInfo, "event-page");

  // Edit event: the same form, filled in, with the danger buttons at the bottom.
  await click(control(page, /^Edit( event)?$/).first());
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}\/edit$/);
  await expect(
    page.getByRole("heading", { name: "Edit event", level: 1 }),
  ).toBeVisible();
  await expect(page.getByLabel("Title").filter({ visible: true })).toHaveValue(
    title,
  );
  await expect(
    page
      .getByPlaceholder("Add a place, address or call link")
      .filter({ visible: true })
      .first(),
  ).toHaveValue(place);
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel event…" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Delete event…" }),
  ).toBeVisible();
  const attend = list(page, "Credit for attending");
  await expect(
    attend.getByLabel("Requirement").filter({ visible: true }),
  ).toHaveCount(2);
  await expect(
    attend.getByText("Main", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await page
    .getByLabel("Title")
    .filter({ visible: true })
    .fill(`${title} renamed`);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: `${title} renamed`, level: 1 }),
  ).toBeVisible();
});

test("Confirm a member who can sign up sees Volunteer to chair on an event that allows it, and pressing it makes them a chair", async ({
  browser,
}) => {
  const t = tag();
  const service = await makeRequirementNamed(`Service ${t}`);
  const made = await createEvent(
    getDb(),
    { memberId: await execId() },
    {
      title: `Volunteer ${t}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      attendCredit: [{ requirementId: service, credit: "1h" }],
      volunteerChairs: 2,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const volunteer = await makeMember({
    firstName: "Vi",
    lastName: `Volunteer${t}`,
    signIn: true,
  });
  const other = await browser.newContext();
  try {
    await signIn(other, volunteer.email);
    const mine = await other.newPage();
    await mine.goto(`/events/${made.data.id}`);
    await click(control(mine, "Volunteer to chair").first());
    await expect(
      mine.getByText(`You're a chair for Volunteer ${t}.`),
    ).toBeVisible();
    await expect(
      mine.getByRole("button", { name: "Volunteer to chair" }),
    ).toHaveCount(0);
    await expect(MAIN(mine).getByText(`Volunteer${t}`).first()).toBeVisible();
  } finally {
    await other.close();
  }
});

test("Confirm a member who can't edit any calendar has no New event button and the new event page says they can't add events yet", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.plain);
  await page.goto("/events");
  await expect(control(page, "New event")).toHaveCount(0);
  await page.goto("/events/new");
  await expect(page.getByText("You can't add events yet")).toBeVisible();
  await expect(
    page.getByText("Ask the President or a calendar's editor for edit access."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to Events" }),
  ).toBeVisible();
  await expect(page.getByLabel("Title")).toHaveCount(0);
});

// ---- signing up, cancelling and the event's list -------------------------------
//
// What these tests expect on the event page (assumed where the design gives no
// exact accessible name):
// - "Add a note" opens a field labelled "Note"; the member saves it with the
//   visible "Save" or "Sign up" button, and the note is sent with the sign-up;
// - a person on the list is a list item showing their preferred first name and
//   last name, and the word "Cancelled" once they have cancelled;
// - the copy buttons for the organiser are named "Copy emails" and "Copy phone
//   numbers";
// - the editor's link popover is the toolbar's "Link" button, a field labelled
//   "Link address" and an "Add link" button.

/** An event 2030 never reaches, so the real clock only matters for the lock and open times. */
async function makeSignUpEvent(over: Record<string, unknown> = {}) {
  const t = tag();
  const service = await makeRequirementNamed(`Service ${t}`);
  const made = await createEvent(
    getDb(),
    { memberId: await execId() },
    {
      title: `Sign-up ${t}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      attendCredit: [{ requirementId: service, credit: "1h" }],
      ...over,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id, title: `Sign-up ${t}`, t };
}

async function asNewMember(
  browser: Browser,
  input: Parameters<typeof makeMember>[0],
) {
  const member = await makeMember({ ...input, signIn: true });
  const context = await browser.newContext();
  await signIn(context, member.email);
  return { member, context, page: await context.newPage() };
}

const rowFor = (page: Page, text: string) =>
  MAIN(page)
    .getByRole("listitem")
    .filter({ hasText: text })
    .filter({ visible: true });

/** The smallest box holding both the status words and the button. */
async function sharedBoxHeight(status: Locator, button: Locator) {
  return status.evaluate(
    (s, b) => {
      let el: Element | null = s;
      while (el && !el.contains(b as Element)) el = el.parentElement;
      return el ? el.getBoundingClientRect().height : Infinity;
    },
    await button.elementHandle(),
  );
}

test("Confirm a member who signs up with a note is on the event's list with their note, and sees they are signed up", async ({
  browser,
}, testInfo) => {
  const ev = await makeSignUpEvent();
  const { member, context, page } = await asNewMember(browser, {
    lastName: `Joiner${ev.t}`,
  });
  try {
    await page.goto(`/events/${ev.id}`);
    await click(control(page, "Add a note").first());
    await page
      .getByRole("textbox", { name: "Note", exact: true })
      .fill("Can drive two people");
    await click(
      page
        .getByRole("button", { name: /^(Save|Sign up)$/ })
        .filter({ visible: true })
        .last(),
    );
    await expect(page.getByText("You're signed up").first()).toBeVisible();
    await expect(rowFor(page, `Joiner${ev.t}`)).toHaveCount(1);
    const rows = await getDb().select().from(eventSignUps);
    expect(rows.filter((r) => r.memberId === member.id)).toHaveLength(1);
    await shot(page, testInfo, "signed-up-with-note");
  } finally {
    await context.close();
  }
});

test("Confirm a member who cancels stays on the list marked cancelled, and the page offers no way to cancel again", async ({
  browser,
}, testInfo) => {
  const ev = await makeSignUpEvent();
  const { context, page } = await asNewMember(browser, {
    lastName: `Leaver${ev.t}`,
  });
  try {
    await page.goto(`/events/${ev.id}`);
    await click(control(page, "Sign up").first());
    await expect(page.getByText("You're signed up").first()).toBeVisible();
    await click(control(page, "Cancel sign-up").first());
    await expect(rowFor(page, `Leaver${ev.t}`)).toContainText(/cancelled/i);
    await expect(control(page, "Cancel sign-up")).toHaveCount(0);
    await shot(page, testInfo, "cancelled-sign-up");
  } finally {
    await context.close();
  }
});

test("Confirm when sign-ups have locked the page says so and offers no way to sign up or cancel, and before they open it says when they open", async ({
  browser,
  viewport,
}, testInfo) => {
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const locked = await makeSignUpEvent({ signUpsLock: "2020-01-01T09:00" });
  const notOpen = await makeSignUpEvent({ signUpsOpen: "2031-03-01T09:00" });
  const { context, page } = await asNewMember(browser, {
    lastName: `Late${locked.t}`,
  });
  try {
    await page.goto(`/events/${locked.id}`);
    await expect(page.getByText("Sign-ups are locked").first()).toBeVisible();
    await expect(control(page, "Sign up")).toHaveCount(0);
    await expect(control(page, "Cancel sign-up")).toHaveCount(0);
    await shot(page, testInfo, "sign-ups-locked");

    await page.goto(`/events/${notOpen.id}`);
    await expect(
      MAIN(page)
        .getByText(/open.*Mar 1/i)
        .first(),
    ).toBeVisible();
    await expect(
      control(page, "Sign up").filter({ visible: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "sign-ups-not-open");
  } finally {
    await context.close();
  }
});

test("Confirm a member who is signed up sees the status and Cancel sign-up together in the action box or bar, and once sign-ups lock reads that in the action box on desktop and in the spots fact on phones", async ({
  browser,
}, testInfo) => {
  const ev = await makeSignUpEvent();
  // Someone else organises it, so there is a person to tell.
  const organiser = await makeMember({ lastName: `Organiser${ev.t}` });
  await getDb()
    .update(events)
    .set({ organiserMemberId: organiser.id })
    .where(eq(events.id, ev.id));
  const { context, page } = await asNewMember(browser, {
    lastName: `Boxed${ev.t}`,
  });
  try {
    await page.goto(`/events/${ev.id}`);
    await click(control(page, "Sign up").first());
    const status = page.getByText("You're signed up").first();
    await expect(status).toBeVisible();
    const cancel = control(page, "Cancel sign-up").first();
    await expect(cancel).toBeVisible();
    // One box or bar holds both, not a label floating somewhere else. Read
    // again until it settles: signing up redraws the page, and an element found
    // a moment before can be one that was just replaced, which reads as no box
    // (or throws) rather than the new one.
    await expect
      .poll(() => sharedBoxHeight(status, cancel).catch(() => Infinity))
      .toBeLessThan(260);
    await expect(
      status.locator("xpath=..").locator("svg.lucide-circle-check"),
    ).toBeVisible();
    if (!isPhone(page)) {
      // The top of the right column.
      await expect
        .poll(
          async () => (await status.boundingBox().catch(() => null))?.x ?? 0,
        )
        .toBeGreaterThan(900);
    }
    await shot(page, testInfo, "signed-up-status");

    // The one visible copy of the line: in the action box with the status on
    // desktop, and in the spots fact, never the bar, on phones.
    const spotsFact = page
      .getByRole("listitem")
      .filter({ hasText: "1 signed up" });
    const expectLockedLine = async (words: string) => {
      const line = page
        .getByText(words, { exact: true })
        .filter({ visible: true });
      await expect(line).toHaveCount(1);
      const inFact = spotsFact
        .getByText(words, { exact: true })
        .filter({ visible: true });
      if (isPhone(page)) {
        await expect(inFact).toHaveCount(1);
        await expect(
          page
            .locator("[data-bottom-bar]")
            .getByText(/Sign-ups are locked/)
            .filter({ visible: true }),
        ).toHaveCount(0);
      } else {
        await expect(inFact).toHaveCount(0);
        await expect
          .poll(() => sharedBoxHeight(status, line).catch(() => Infinity))
          .toBeLessThan(260);
      }
    };

    await getDb()
      .update(events)
      .set({ signUpsLockAt: new Date(Date.now() - 60_000) })
      .where(eq(events.id, ev.id));
    await page.reload();
    await expect(status).toBeVisible();
    await expectLockedLine(
      `Sign-ups are locked. If you can't come, tell Pat Organiser${ev.t}.`,
    );
    for (const name of ["Cancel sign-up", "Edit note", "Sign up"]) {
      await expect(control(page, name).filter({ visible: true })).toHaveCount(
        0,
      );
    }
    await shot(page, testInfo, "signed-up-locked");

    // The opening is moved past the lock, so sign-ups never will open, and the
    // organiser leaves the chapter, so there is nobody to tell.
    await getDb()
      .update(events)
      .set({ signUpsOpenAt: new Date(Date.now() + 24 * 60 * 60_000) })
      .where(eq(events.id, ev.id));
    await getDb()
      .update(members)
      .set({ removedAt: now() })
      .where(eq(members.id, organiser.id));
    await page.reload();
    await expect(status).toBeVisible();
    await expectLockedLine("Sign-ups are locked.");
    await expect(page.getByText(/If you can't come, tell/)).toHaveCount(0);
    await expect(
      page.getByText(/Sign-ups open|Sign-ups aren't open yet/),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("Confirm the event's list shows everyone with their preferred first name and state and no Show more, and on phones the whole list is in the page", async ({
  page,
  context,
}, testInfo) => {
  const ev = await makeSignUpEvent();
  const kind = await makeAccountType(`Listed ${ev.t}`);
  const ids = await makeMany(`Many${ev.t}`, 61, kind.id);
  await getDb()
    .insert(eventSignUps)
    .values(ids.map((memberId) => ({ eventId: ev.id, memberId })));
  const named = await makeMember({
    firstName: `Given${ev.t}`,
    preferredFirstName: `Pref${ev.t}`,
    lastName: `Named${ev.t}`,
  });
  await getDb()
    .insert(eventSignUps)
    .values({ eventId: ev.id, memberId: named.id });

  await signIn(context, SEEDED.plain);
  await page.goto(`/events/${ev.id}`);
  const row = rowFor(page, `Named${ev.t}`);
  await expect(row).toContainText(`Pref${ev.t}`);
  await expect(row).not.toContainText(`Given${ev.t}`);
  await expect(rowFor(page, `Many${ev.t}`)).toHaveCount(61);
  await expect(page.getByRole("button", { name: /show more/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /show more/i })).toHaveCount(0);

  if (isPhone(page)) {
    // The page scrolls, not a box inside it.
    const insideScroller = await row.first().evaluate((el) => {
      for (
        let p = el.parentElement;
        p && p !== document.body;
        p = p.parentElement
      ) {
        const y = getComputedStyle(p).overflowY;
        if ((y === "auto" || y === "scroll") && p.scrollHeight > p.clientHeight)
          return true;
      }
      return false;
    });
    expect(insideScroller).toBe(false);
  }
  await shot(page, testInfo, "sign-up-list");
});

test("Confirm the organiser's Copy emails and Copy phone numbers each copy everyone signed up, and other members don't see them", async ({
  context,
  page,
}, testInfo) => {
  const ev = await makeSignUpEvent();
  const people = await Promise.all(
    ["A", "B", "C"].map((x) =>
      makeMember({
        lastName: `Copy${x}${ev.t}`,
        email: `copy-${x.toLowerCase()}-${ev.t}@example.test`,
        phone: `555-01${x.charCodeAt(0)}-${ev.t}`,
      }),
    ),
  );
  await getDb()
    .insert(eventSignUps)
    .values(people.map((p) => ({ eventId: ev.id, memberId: p.id })));

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${ev.id}`);
  const read = () => page.evaluate(() => navigator.clipboard.readText());

  await click(control(page, /^Copy emails$/i).first());
  await expect.poll(read).toContain(people[0]!.email);
  const emails = await read();
  for (const p of people) expect(emails).toContain(p.email);

  await click(control(page, /^Copy phone numbers$/i).first());
  await expect.poll(read).toContain(people[0]!.phone!);
  const phones = await read();
  for (const p of people) expect(phones).toContain(p.phone!);
  await shot(page, testInfo, "copied-everyone");
});

test("Confirm a member who isn't the organiser or a chair sees no copy buttons", async ({
  context,
  page,
}) => {
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  const ev = await makeSignUpEvent();
  await signIn(context, SEEDED.plain);
  await page.goto(`/events/${ev.id}`);
  await expect(
    MAIN(page).getByRole("heading", { name: ev.title, level: 1 }),
  ).toBeVisible();
  await expect(control(page, /^Copy emails$/i)).toHaveCount(0);
  await expect(control(page, /^Copy phone numbers$/i)).toHaveCount(0);
});

test("Confirm the event page's description keeps its formatting: a bulleted item shows a bullet", async ({
  context,
  page,
}) => {
  const ev = await makeSignUpEvent({
    description: "<p>Bring:</p><ul><li>Gloves</li><li>Water</li></ul>",
  });
  await signIn(context, SEEDED.plain);
  await page.goto(`/events/${ev.id}`);
  const item = MAIN(page)
    .getByRole("listitem")
    .filter({ hasText: "Gloves" })
    .filter({ visible: true });
  await expect(item).toBeVisible();
  expect(await item.evaluate((el) => getComputedStyle(el).listStyleType)).toBe(
    "disc",
  );
});

test("Confirm the description editor's link popover adds a typed link with nothing selected and with selected words", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  const description = page.getByRole("textbox", { name: "Description" });
  const addLink = async (address: string) => {
    await click(page.getByRole("button", { name: "Link", exact: true }));
    await page.getByLabel("Link address").fill(address);
    await click(page.getByRole("button", { name: "Add link" }));
  };

  // Nothing selected: the address becomes the link's words.
  await click(description);
  await addLink("https://example.com/sign-up");
  const bare = description.getByRole("link", {
    name: "https://example.com/sign-up",
  });
  await expect(bare).toBeVisible();
  await expect(bare).toHaveAttribute("href", "https://example.com/sign-up");

  // Selected words become the link.
  await description.press("Enter");
  await description.pressSequentially("read the guide");
  await description.press("Shift+Home");
  await addLink("https://example.com/guide");
  const words = description.getByRole("link", { name: "read the guide" });
  await expect(words).toBeVisible();
  await expect(words).toHaveAttribute("href", "https://example.com/guide");
});

// ---- who can see and sign up -------------------------------------------------
//
// What these tests expect on the event form (assumed where the design gives no
// exact accessible name):
// - "Visibility" and "Sign-up access" are selects found by those labels
//   (exact), with the options "Everyone in the chapter" / "Only some people" and
//   "Everyone who can see it" / "Only some people";
// - choosing "Only some people" shows a picker whose placeholder is "Search
//   account types, groups and positions" (the see picker comes first on the
//   page, the sign-up picker second once both show one); typing a name lists
//   it as an option, and a phone's sheet closes with "Done";
// - the picker's chosen list shows "Covers N members" under it, and a chosen
//   row outside who can see it shows "<name> can't see this event. Add them to
//   who can see it first.";
// - saving a change that leaves signed-up people outside the new audience opens
//   a dialog named "Save these changes?" holding their names and the buttons
//   "Save changes" and "Cancel". Its count reads "1 person on the list isn't
//   in the new audience." (or "N people ... aren't ...");
// - an event page for a member who can see it but not sign up has no "Sign up"
//   button, and an event the member can't see answers not found (status 404).

const audienceSelect = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true }).filter({ visible: true }).first();

async function openEdit(page: Page, id: string) {
  await page.goto(`/events/${id}/edit`);
  await expect(
    page.getByRole("heading", { name: "Edit event", level: 1 }),
  ).toBeVisible();
}

test("Confirm an event visible to one account type and one group doesn't appear for a member outside them, whose event page answers not found, while members inside see it", async ({
  browser,
  viewport,
}, testInfo) => {
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const t = tag();
  const inType = await makeAccountType(`Insiders ${t}`);
  const outType = await makeAccountType(`Outsiders ${t}`);
  const title = `Hidden gathering ${t}`;
  const id = await makeAudienceEvent({
    title,
    whoCanSee: {
      accountTypeIds: [inType.id],
      groupIds: [seedGroups.service.id],
    },
  });

  const outsider = await asNewMember(browser, {
    lastName: `Outsider${t}`,
    typeId: outType.id,
  });
  const byType = await asNewMember(browser, {
    lastName: `ByType${t}`,
    typeId: inType.id,
  });
  const byGroup = await asNewMember(browser, {
    lastName: `ByGroup${t}`,
    typeId: outType.id,
  });
  await givePosition(byGroup.member.id, `Helper ${t}`);
  // The same id with its first character written as a code, such as "%33" for
  // "3". These are fetched rather than opened, because a browser may write the
  // character plainly again before sending the address.
  const codedId = `%${id.charCodeAt(0).toString(16)}${id.slice(1)}`;
  try {
    const res = await outsider.page.goto(`/events/${id}`);
    expect(res?.status()).toBe(404);
    await expect(outsider.page.getByText(title)).toHaveCount(0);
    await shot(outsider.page, testInfo, "event-hidden-from-outsider");
    for (const rest of ["", "/calendar.ics", `/files/${randomUUID()}`]) {
      const coded = await outsider.page.request.get(
        `/events/${codedId}${rest}`,
      );
      expect(coded.status(), rest).toBe(404);
      expect(new URL(coded.url()).pathname).toBe(`/events/${id}${rest}`);
    }

    for (const inside of [byType, byGroup]) {
      await inside.page.goto(`/events/${id}`);
      await expect(
        inside.page.getByRole("heading", { name: title, level: 1 }),
      ).toBeVisible();
      const coded = await inside.page.request.get(`/events/${codedId}`);
      expect(coded.status()).toBe(200);
      expect(new URL(coded.url()).pathname).toBe(`/events/${id}`);
    }
  } finally {
    for (const w of [outsider, byType, byGroup]) await w.context.close();
  }
});

test("Confirm an event only one account type can sign up for shows to another member without a way to sign up, and the server refuses them", async ({
  browser,
  viewport,
}, testInfo) => {
  // Sign up is pressed at both widths by the member who signs up with a note.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const t = tag();
  const canType = await makeAccountType(`Joiners ${t}`);
  const watchType = await makeAccountType(`Watchers ${t}`);
  const title = `Joiners only ${t}`;
  const id = await makeAudienceEvent({
    title,
    whoCanSignUp: { accountTypeIds: [canType.id] },
  });
  const watcher = await asNewMember(browser, {
    lastName: `Watcher${t}`,
    typeId: watchType.id,
  });
  const joiner = await asNewMember(browser, {
    lastName: `Joiner${t}`,
    typeId: canType.id,
  });
  try {
    await watcher.page.goto(`/events/${id}`);
    await expect(
      watcher.page.getByRole("heading", { name: title, level: 1 }),
    ).toBeVisible();
    await expect(
      control(watcher.page, "Sign up").filter({ visible: true }),
    ).toHaveCount(0);
    await shot(watcher.page, testInfo, "event-visible-not-signable");

    const refused = await signUpForEvent(
      getDb(),
      { memberId: watcher.member.id },
      { id },
    );
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });

    await joiner.page.goto(`/events/${id}`);
    await click(control(joiner.page, "Sign up").first());
    await expect(
      joiner.page.getByText("You're signed up").first(),
    ).toBeVisible();
  } finally {
    await watcher.context.close();
    await joiner.context.close();
  }
});

test("Confirm an event open to the whole chapter is seen by any member", async ({
  browser,
  viewport,
}, testInfo) => {
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const t = tag();
  const type = await makeAccountType(`Anyone ${t}`);
  const title = `Everyone welcome ${t}`;
  const id = await makeAudienceEvent({ title });
  const member = await asNewMember(browser, {
    lastName: `Anyone${t}`,
    typeId: type.id,
  });
  try {
    await member.page.goto(`/events/${id}`);
    await expect(
      member.page.getByRole("heading", { name: title, level: 1 }),
    ).toBeVisible();
    await shot(member.page, testInfo, "event-for-everyone");
  } finally {
    await member.context.close();
  }
});

test("Confirm the organiser chooses who can see and who can sign up from the form, sees how many members it covers, and the choices are kept when editing", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const t = tag();
  const typeA = await makeAccountType(`Alpha ${t}`);
  const typeB = await makeAccountType(`Bravo ${t}`);
  await makeMany(`Cover${t}`, 3, typeA.id);
  const id = await makeAudienceEvent({ title: `Audience form ${t}` });

  await openEdit(page, id);
  await expect(audienceSelect(page, "Visibility")).toContainText(
    "Everyone in the chapter",
  );
  await expect(audienceSelect(page, "Sign-up access")).toContainText(
    "Everyone who can see it",
  );

  await choose(audienceSelect(page, "Visibility"), "Only some people");
  await pickAudience(page, 0, typeA.name);
  await pickAudience(page, 0, typeB.name);
  await expect(page.getByText("Covers 3 members")).toBeVisible();
  await choose(audienceSelect(page, "Sign-up access"), "Only some people");
  await pickAudience(page, 1, typeA.name);
  await shot(page, testInfo, "audience-chosen");
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByRole("heading", { name: `Audience form ${t}`, level: 1 }),
  ).toBeVisible();

  await openEdit(page, id);
  await expect(audienceSelect(page, "Visibility")).toContainText(
    "Only some people",
  );
  await expect(audienceSelect(page, "Sign-up access")).toContainText(
    "Only some people",
  );
  await expect(page.getByText(typeA.name).first()).toBeVisible();
  await expect(page.getByText(typeB.name).first()).toBeVisible();
});

test("Confirm choosing people for sign-up who can't see the event is an error on the form and nothing is saved", async ({
  context,
  page,
}, testInfo) => {
  // The picker and Save changes are used at both widths by the organiser who
  // chooses who can see and sign up.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const typeA = await makeAccountType(`Seers ${t}`);
  const typeB = await makeAccountType(`Blind ${t}`);
  const id = await makeAudienceEvent({ title: `Audience error ${t}` });

  await openEdit(page, id);
  await choose(audienceSelect(page, "Sign-up access"), "Only some people");
  await pickAudience(page, 0, typeB.name);
  await choose(audienceSelect(page, "Visibility"), "Only some people");
  await pickAudience(page, 0, typeA.name);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText(`${typeB.name} can't see this event.`, { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText("Add them to who can see it first.").first(),
  ).toBeVisible();
  await shot(page, testInfo, "audience-error");
  await expect(page).toHaveURL(/\/edit$/);
});

test("Confirm changing who can sign up when people have already signed up says who is no longer allowed before saving, and they keep their spot", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const t = tag();
  const stays = await makeAccountType(`Stays ${t}`);
  const leaves = await makeAccountType(`Leaves ${t}`);
  const insider = await makeMember({
    lastName: `Inside${t}`,
    typeId: stays.id,
  });
  const outsider = await makeMember({
    lastName: `Outside${t}`,
    typeId: leaves.id,
  });
  const id = await makeAudienceEvent({ title: `Narrowing ${t}` });
  for (const who of [insider, outsider]) {
    const r = await signUpForEvent(getDb(), { memberId: who.id }, { id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  }

  await openEdit(page, id);
  await choose(audienceSelect(page, "Sign-up access"), "Only some people");
  await pickAudience(page, 0, stays.name);
  await click(page.getByRole("button", { name: "Save changes" }));

  const dialog = page.getByRole("dialog", { name: "Save these changes?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    /1 person on the list isn't in the new audience/,
  );
  await expect(dialog).toContainText(`Outside${t}`);
  await expect(dialog).not.toContainText(`Inside${t}`);
  await shot(page, testInfo, "audience-change-confirmation");

  // Cancel saves nothing.
  await click(dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toHaveCount(0);
  const rows = async () =>
    (await getDb().select().from(eventSignUps)).filter((r) => r.eventId === id);
  expect(await rows()).toHaveLength(2);

  // Saving keeps everyone on the list.
  await click(page.getByRole("button", { name: "Save changes" }));
  await click(
    page
      .getByRole("dialog", { name: "Save these changes?" })
      .getByRole("button", { name: "Save changes" }),
  );
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  const after = await rows();
  expect(after).toHaveLength(2);
  expect(after.every((r) => r.cancelledAt === null)).toBe(true);
});

test("Confirm saving an audience change nobody on the list is affected by opens no confirmation", async ({
  context,
  page,
}) => {
  // The picker and Save changes are used at both widths by the organiser who
  // chooses who can see and sign up.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const type = await makeAccountType(`Quiet ${t}`);
  const id = await makeAudienceEvent({ title: `Quiet change ${t}` });
  await openEdit(page, id);
  await choose(audienceSelect(page, "Sign-up access"), "Only some people");
  await pickAudience(page, 0, type.name);
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Save these changes?" }),
  ).toHaveCount(0);
});

test("Confirm saving an audience that holds a group removed after the form opened shows an error on who can see it and saves nothing", async ({
  context,
  page,
}, testInfo) => {
  // The picker and Save changes are used at both widths by the organiser who
  // chooses who can see and sign up.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const name = `Doomed group ${t}`;
  const [group] = await getDb().insert(groups).values({ name }).returning();
  const id = await makeAudienceEvent({ title: `Removed group ${t}` });

  await openEdit(page, id);
  await choose(audienceSelect(page, "Visibility"), "Only some people");
  await pickAudience(page, 0, name);
  await expect(page.getByText(name).first()).toBeVisible();

  // Removed by someone else while this form is open.
  await getDb()
    .update(groups)
    .set({ deletedAt: new Date() })
    .where(eq(groups.id, group!.id));
  await click(page.getByRole("button", { name: "Save changes" }));

  await expect(audienceSelect(page, "Visibility")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await shot(page, testInfo, "audience-removed-group");
  await expect(page).toHaveURL(/\/edit$/);
  expect((await getEvent(getDb(), id))!.whoCanSee).toBe("everyone");
});

// ---- submitting attendance ------------------------------------------------------
//
// What these tests expect on the event page once the event has ended:
// - "Submit attendance" opens a dialog (a sheet on phones) with a radio group
//   "Summary" / "Times"; Summary has a textbox "Work done", Times has the
//   fields "Arrived" and "Left", which read "2:00 PM" as the event form's do;
// - an event is closed once events.closedAt is set.

/** An event long over, so the real clock is past its end at any time the suite runs. */
const makeEndedEvent = () =>
  makeSignUpEvent({
    starts: "2020-03-02T14:00",
    ends: "2020-03-02T16:00",
  });

/** Signing up locks when an event ends, so the list is filled directly. */
const putOnList = (eventId: string, memberId: string) =>
  getDb().insert(eventSignUps).values({ eventId, memberId });

const attendance = async (eventId: string) =>
  (await getEvent(getDb(), eventId))!.attendance;

// Closing with the chapter's second approval off sets both at once; a close
// with only closed_at set is still waiting for approval, not Closed.
const close = (eventId: string) => {
  const at = now();
  return getDb()
    .update(events)
    .set({ closedAt: at, closeApprovedAt: at })
    .where(eq(events.id, eventId));
};

test("Confirm a member on an ended event's list submits a short summary, sees it waiting for approval, and can edit it, in a box that grows to show every line", async ({
  browser,
}, testInfo) => {
  const ev = await makeEndedEvent();
  const { member, context, page } = await asNewMember(browser, {
    lastName: `Summary${ev.t}`,
  });
  try {
    await putOnList(ev.id, member.id);
    await page.goto(`/events/${ev.id}`);
    await click(control(page, "Submit attendance").first());
    const sheet = page.getByRole("dialog", { name: "Submit attendance" });
    await expect(
      sheet.getByText(
        "Submitted for approval. Credit is given when the event is closed.",
      ),
    ).toBeVisible();
    await click(sheet.getByRole("radio", { name: "Summary" }));
    const what = sheet.getByRole("textbox", { name: "Work done" });
    await expect(what).toHaveAttribute(
      "placeholder",
      "For example, came at 10 and sorted cans until noon.",
    );
    // The box grows with the text, so six lines show without scrolling in it.
    await what.fill("One\nTwo\nThree\nFour\nFive\nSix");
    const heights = await what.evaluate(({ scrollHeight, clientHeight }) => ({
      scrollHeight,
      clientHeight,
    }));
    expect(
      heights.scrollHeight,
      `6 lines take ${heights.scrollHeight}px and the box shows ${heights.clientHeight}px`,
    ).toBeLessThanOrEqual(heights.clientHeight);
    await what.fill("Came at 2 and sorted cans");
    await expect(sheet.getByRole("button", { name: "Cancel" })).toBeVisible();
    await click(sheet.getByRole("button", { name: "Submit attendance" }));

    await expect(
      page.getByText("Attendance sent.").filter({ visible: true }),
    ).toBeVisible();
    await expect(sheet).toBeHidden();
    await expect(
      page.getByText("Waiting for approval").filter({ visible: true }),
    ).toBeVisible();
    await expect(control(page, "Submit attendance")).toHaveCount(0);
    await shot(page, testInfo, "attendance-waiting-for-approval");

    // Still there after a reload, and the same sheet opens filled in.
    await page.reload();
    await click(control(page, "Edit attendance").first());
    const again = page.getByRole("dialog");
    await expect(again.getByRole("textbox", { name: "Work done" })).toHaveValue(
      "Came at 2 and sorted cans",
    );
    await again
      .getByRole("textbox", { name: "Work done" })
      .fill("Came at 2 and drove the cans over");
    await click(again.getByRole("button", { name: "Save changes" }));
    await expect(again).toBeHidden();
    expect(await attendance(ev.id)).toEqual([
      {
        memberId: member.id,
        summary: "Came at 2 and drove the cans over",
        arrived: null,
        left: null,
      },
    ]);
  } finally {
    await context.close();
  }
});

test("Confirm a member sends the times they arrived and left, starting on the event's own, and a leaving time before the arrival is refused with what was typed kept, the sheet asking before discarding a summary or a new time and not after only switching between Summary and Times", async ({
  browser,
}, testInfo) => {
  const ev = await makeEndedEvent();
  const { member, context, page } = await asNewMember(browser, {
    lastName: `Times${ev.t}`,
  });
  try {
    await putOnList(ev.id, member.id);
    await page.goto(`/events/${ev.id}`);
    const open = () => click(control(page, "Submit attendance").first());
    const sheet = page.getByRole("dialog", { name: "Submit attendance" });
    const summary = sheet.getByRole("radio", { name: "Summary" });
    const times = sheet.getByRole("radio", { name: "Times" });
    const what = sheet.getByRole("textbox", { name: "Work done" });
    const arrived = sheet.getByLabel("Arrived", { exact: true });
    const left = sheet.getByLabel("Left", { exact: true });

    // Only switching between Summary and Times leaves nothing to lose.
    await open();
    await click(times);
    await expect(arrived).toHaveValue("2:00 PM");
    await page.keyboard.press("Escape");
    await expectNoDialog(page);
    await open();
    await click(times);
    await click(summary);
    await page.keyboard.press("Escape");
    await expectNoDialog(page);

    // A typed summary asks, from either side.
    await open();
    await what.fill("Sorted cans");
    await click(times);
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Keep editing");
    await click(summary);
    await expect(what).toHaveValue("Sorted cans");
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Discard");
    await expectNoDialog(page);

    // So does a different time.
    await open();
    await click(times);
    await left.fill("3pm");
    await left.press("Enter");
    await page.keyboard.press("Escape");
    await answerDiscard(page, "Keep editing");
    await expect(left).toHaveValue("3:00 PM");
    // Focus is back on the field, whose list may take the next Escape.
    await click(sheet.getByRole("button", { name: "Close" }));
    await answerDiscard(page, "Discard");
    await expectNoDialog(page);

    await open();
    await click(times);
    await expect(arrived).toHaveValue("2:00 PM");
    await expect(left).toHaveValue("4:00 PM");

    await left.fill("1pm");
    await left.press("Enter");
    await click(sheet.getByRole("button", { name: "Submit attendance" }));
    await expect(
      sheet.getByText("Enter a time you left after the time you arrived."),
    ).toBeVisible();
    await expect(left).toHaveValue("1:00 PM");
    expect(await attendance(ev.id)).toEqual([]);
    await shot(page, testInfo, "left-before-arrived");

    await arrived.fill("2:15pm");
    await arrived.press("Enter");
    await left.fill("3:45pm");
    await left.press("Enter");
    await click(sheet.getByRole("button", { name: "Submit attendance" }));
    await expect(
      page.getByText("Waiting for approval").filter({ visible: true }),
    ).toBeVisible();
    expect(await attendance(ev.id)).toEqual([
      { memberId: member.id, summary: null, arrived: "14:15", left: "15:45" },
    ]);

    await click(control(page, "Edit attendance").first());
    const again = page.getByRole("dialog");
    await expect(again.getByLabel("Arrived", { exact: true })).toHaveValue(
      "2:15 PM",
    );
    await expect(again.getByLabel("Left", { exact: true })).toHaveValue(
      "3:45 PM",
    );
  } finally {
    await context.close();
  }
});

test("Confirm Submit attendance shows to a member on an ended event's list, and not before the end or to a member who isn't on it", async ({
  browser,
}, testInfo) => {
  const over = await makeEndedEvent();
  const upcoming = await makeSignUpEvent();
  const notMine = await makeEndedEvent();
  const cancelled = await makeEndedEvent();
  const { member, context, page } = await asNewMember(browser, {
    lastName: `Shown${over.t}`,
  });
  try {
    await putOnList(over.id, member.id);
    await putOnList(upcoming.id, member.id);
    await getDb().insert(eventSignUps).values({
      eventId: cancelled.id,
      memberId: member.id,
      cancelledAt: now(),
    });

    await page.goto(`/events/${over.id}`);
    await expect(control(page, "Submit attendance").first()).toBeVisible();
    // Signing up has locked too. On phones and tablets the bar is kept for
    // where they stand and what to do, and the spots fact says it's locked;
    // on desktop the action box says it.
    if (isPhone(page)) {
      const bar = page.locator("[data-bottom-bar]");
      await expect(
        control(bar, "Submit attendance").filter({ visible: true }),
      ).toBeVisible();
      // A narrow phone drops the "You're".
      await expect(
        bar.getByText(/^(You're s|S)igned up$/).filter({ visible: true }),
      ).toBeVisible();
      await expect(
        bar.getByText(/Sign-ups are locked/).filter({ visible: true }),
      ).toHaveCount(0);
    }
    await expect(
      page
        .getByText(/Sign-ups are locked/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await shot(page, testInfo, "submit-attendance-after-the-end");

    for (const ev of [upcoming, notMine, cancelled]) {
      await page.goto(`/events/${ev.id}`);
      await expect(
        MAIN(page).getByRole("heading", { name: ev.title, level: 1 }),
      ).toBeVisible();
      await expect(control(page, "Submit attendance")).toHaveCount(0);
    }
  } finally {
    await context.close();
  }
});

test("Confirm sending attendance after the event closed says it was closed in the sheet, disables the button and saves nothing", async ({
  browser,
  viewport,
}, testInfo) => {
  // The sheet's Submit button is used at both widths by the member who submits
  // a short summary.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const ev = await makeEndedEvent();
  const { member, context, page } = await asNewMember(browser, {
    lastName: `TooLate${ev.t}`,
  });
  try {
    await putOnList(ev.id, member.id);
    await page.goto(`/events/${ev.id}`);
    await click(control(page, "Submit attendance").first());
    const sheet = page.getByRole("dialog", { name: "Submit attendance" });
    await click(sheet.getByRole("radio", { name: "Summary" }));
    await sheet.getByRole("textbox", { name: "Work done" }).fill("Sorted cans");
    // The closer closes it while the sheet is open.
    await close(ev.id);
    const send = sheet.getByRole("button", { name: "Submit attendance" });
    await click(send);
    await expect(
      sheet.getByText(
        "This event was closed, so attendance can't be sent. Ask the organiser.",
      ),
    ).toBeVisible();
    await expect(send).toBeDisabled();
    expect(await attendance(ev.id)).toEqual([]);
    await shot(page, testInfo, "closed-while-sending");
  } finally {
    await context.close();
  }
});

test("Confirm a closed event shows Closed and no way to send or edit attendance", async ({
  browser,
  viewport,
}, testInfo) => {
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const ev = await makeEndedEvent();
  const { member, context, page } = await asNewMember(browser, {
    lastName: `Shut${ev.t}`,
  });
  try {
    await putOnList(ev.id, member.id);
    const sent = await submitAttendance(
      getDb(),
      { memberId: member.id },
      { id: ev.id, summary: "Sorted cans" },
    );
    expect(sent.ok, JSON.stringify(sent)).toBe(true);
    await close(ev.id);
    await page.goto(`/events/${ev.id}`);
    // The done label shows under the title and again with the event details.
    const labels = MAIN(page)
      .getByText("Closed", { exact: true })
      .filter({ visible: true });
    await expect(labels).toHaveCount(2);
    await expect(
      page
        .getByRole("complementary", { name: "Event details" })
        .getByText("Closed", { exact: true }),
    ).toBeVisible();
    await expect(control(page, "Submit attendance")).toHaveCount(0);
    await expect(control(page, "Edit attendance")).toHaveCount(0);
    await shot(page, testInfo, "closed-event");
  } finally {
    await context.close();
  }
});

// ---- attendance limits --------------------------------------------------------
//
// An event's attendance limit caps its list. The page says how many spots are
// taken, replaces "Sign up" with "Join waiting list" when none are left, and a
// sign-up that loses the race for the last spot is refused in words that say
// the event is full. The waiting list's own rules are tested in the
// waiting-list files. The server rules (numbers, notes, raising the limit) are
// in events.test.ts.

const FULL = /\bfull\b/i;
const visible = (l: Locator) => l.filter({ visible: true }).first();

/** Puts members straight on an event's list, as the sign-up action does. */
async function signUpAll(eventId: string, memberIds: string[]) {
  for (const memberId of memberIds) {
    const r = await signUpForEvent(getDb(), { memberId }, { id: eventId });
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
}

const newPeople = (t: string, count: number) =>
  Promise.all(
    Array.from({ length: count }, (_, i) =>
      makeMember({ lastName: `Limit${t}${i}` }),
    ),
  );

test("Confirm an event with spots left shows how many are taken and lets a member sign up, and once it is full the page offers Join waiting list and no Sign up", async ({
  browser,
  viewport,
}, testInfo) => {
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const ev = await makeSignUpEvent({ attendanceLimit: 2 });
  const [early] = await newPeople(ev.t, 1);
  await signUpAll(ev.id, [early!.id]);
  const { context, page } = await asNewMember(browser, {
    lastName: `Joiner${ev.t}`,
  });
  try {
    await page.goto(`/events/${ev.id}`);
    await expect(visible(page.getByText("1 of 2 signed up"))).toBeVisible();
    await expect(visible(control(page, "Sign up"))).toBeVisible();
    await expect(visible(page.getByText(FULL))).toHaveCount(0);
    await shot(page, testInfo, "spots-left");

    const [last] = await newPeople(`${ev.t}z`, 1);
    await signUpAll(ev.id, [last!.id]);
    await page.reload();
    await expect(visible(page.getByText("2 of 2 signed up"))).toBeVisible();
    await expect(visible(control(page, "Join waiting list"))).toBeVisible();
    await expect(
      control(page, "Sign up").filter({ visible: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "event-full");
  } finally {
    await context.close();
  }
});

test("Confirm a member whose page was open when the last spot went is refused with a message that the event is full, and is not on the list", async ({
  browser,
  viewport,
}, testInfo) => {
  // Sign up is pressed at both widths by the member who signs up with a note.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const ev = await makeSignUpEvent({ attendanceLimit: 2 });
  const [early, taker] = await newPeople(ev.t, 2);
  await signUpAll(ev.id, [early!.id]);
  const { member, context, page } = await asNewMember(browser, {
    lastName: `Slow${ev.t}`,
  });
  try {
    await page.goto(`/events/${ev.id}`);
    await expect(visible(control(page, "Sign up"))).toBeVisible();
    // Someone else takes the last spot while this page still shows one.
    await signUpAll(ev.id, [taker!.id]);
    await click(control(page, "Sign up").first());
    await expect(visible(page.getByText(FULL))).toBeVisible();
    await expect(page.getByText("You're signed up")).toHaveCount(0);
    const rows = await getDb()
      .select()
      .from(eventSignUps)
      .where(eq(eventSignUps.eventId, ev.id));
    expect(rows.map((r) => r.memberId)).not.toContain(member.id);
    expect(rows).toHaveLength(2);
    await shot(page, testInfo, "refused-event-full");
  } finally {
    await context.close();
  }
});

test("Confirm a member who cancels from a full event frees a spot, and the next member signs up from the page", async ({
  browser,
  viewport,
}, testInfo) => {
  // Sign up and Cancel sign-up are pressed at both widths by the cases that
  // sign up and cancel.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const ev = await makeSignUpEvent({ attendanceLimit: 2 });
  const [other] = await newPeople(ev.t, 1);
  const leaver = await asNewMember(browser, { lastName: `Leaver${ev.t}` });
  const next = await asNewMember(browser, { lastName: `Next${ev.t}` });
  try {
    await leaver.page.goto(`/events/${ev.id}`);
    await click(control(leaver.page, "Sign up").first());
    await expect(
      leaver.page.getByText("You're signed up").first(),
    ).toBeVisible();
    await signUpAll(ev.id, [other!.id]);

    await next.page.goto(`/events/${ev.id}`);
    await expect(
      visible(control(next.page, "Join waiting list")),
    ).toBeVisible();
    await expect(
      control(next.page, "Sign up").filter({ visible: true }),
    ).toHaveCount(0);

    await click(control(leaver.page, "Cancel sign-up").first());
    await expect(visible(control(leaver.page, "Sign up"))).toBeVisible();

    await next.page.reload();
    await expect(
      visible(next.page.getByText("1 of 2 signed up")),
    ).toBeVisible();
    await click(control(next.page, "Sign up").first());
    await expect(next.page.getByText("You're signed up").first()).toBeVisible();
    await expect(
      visible(next.page.getByText("2 of 2 signed up")),
    ).toBeVisible();
    await shot(next.page, testInfo, "spot-freed-and-taken");
  } finally {
    await leaver.context.close();
    await next.context.close();
  }
});

test("Confirm two members racing for the last spot at the same moment on the real database get exactly one, every time", async ({
  viewport,
}) => {
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  // Several rounds: a check made before the event is locked would let both in
  // on some of them.
  for (let round = 0; round < 6; round++) {
    const ev = await makeSignUpEvent({ attendanceLimit: 1 });
    const [a, b] = await newPeople(`${ev.t}r${round}`, 2);
    const results = await Promise.all(
      [a!, b!].map((m) =>
        signUpForEvent(getDb(), { memberId: m.id }, { id: ev.id }),
      ),
    );
    expect(
      results.filter((r) => r.ok),
      `round ${round}: ${JSON.stringify(results)}`,
    ).toHaveLength(1);
    const refused = results.find((r) => !r.ok);
    expect(JSON.stringify(refused)).toMatch(FULL);
    const rows = await getDb()
      .select()
      .from(eventSignUps)
      .where(eq(eventSignUps.eventId, ev.id));
    expect(rows.filter((r) => r.cancelledAt === null)).toHaveLength(1);
  }
});

// ---- repeating events -----------------------------------------------------------

test.describe("Repeating events", () => {
  const DAY = 86_400_000;
  const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
  /** Dates here are noon UTC, so the words come out the same in any zone. */
  const short = (d: Date) => formatChapterTime(d, "UTC", "EEE, MMM d");

  /** A start date no run has to guess at: next month's first Tuesday. */
  async function nextTuesday() {
    const { timeZone } = await getChapterSettings(getDb());
    const [y, m] = chapterToday(timeZone).split("-").map(Number);
    const d = new Date(Date.UTC(y!, m!, 1, 12));
    while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
    return d;
  }

  /** Opens a date field's calendar, turns to the month and picks the day. */
  async function pickDate(page: Page, field: Locator, date: Date) {
    await click(field);
    const grid = page.getByRole("group", { name: /^[A-Z][a-z]+ \d{4}$/ });
    const month = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth();
    for (let turns = 0; turns < 36; turns++) {
      const shown = parse(
        (await grid.getAttribute("aria-label"))!,
        "MMMM yyyy",
        new Date(0),
      );
      const away = month(date) - (shown.getFullYear() * 12 + shown.getMonth());
      if (away === 0) break;
      await click(
        page.getByRole("button", {
          name: away > 0 ? "Next month" : "Previous month",
        }),
      );
    }
    await click(page.getByRole("button", { name: short(date), exact: true }));
  }

  const repeatField = (page: Page) =>
    page.getByLabel("Repeat", { exact: true });
  async function chooseRepeat(page: Page, option: string) {
    await click(repeatField(page));
    await click(page.getByRole("option", { name: option, exact: true }));
  }
  const endsGroup = (scope: Page | Locator) =>
    scope
      .getByRole("radiogroup", { name: "Ends" })
      .or(scope.getByRole("group", { name: "Ends" }))
      .first();
  const radio = (scope: Locator, name: string) =>
    scope.getByRole("radio", { name, exact: true });

  /** The New event form with a title, a main requirement and a Tuesday start. */
  async function openRepeatForm(page: Page) {
    const t = tag();
    const service = `Service ${t}`;
    await makeRequirementNamed(service);
    await openNew(page);
    const title = `Weekly meeting ${t}`;
    await page.getByLabel("Title").fill(title);
    await fillRow(page, "Credit for attending", 0, service, "1h");
    const start = await nextTuesday();
    await pickDate(page, page.getByLabel("Start date"), start);
    return { title, start };
  }

  const titled = async (title: string) =>
    (await getDb().select().from(events).where(eq(events.title, title))).sort(
      (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
    );

  async function localDates(rows: { startsAt: Date }[]) {
    const { timeZone } = await getChapterSettings(getDb());
    return rows.map((r) =>
      formatChapterTime(r.startsAt, timeZone, "EEE, MMM d"),
    );
  }

  test("Confirm an organiser makes an event repeat weekly on Tuesdays until a date and HQ creates the series, ending on that date", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const { title, start } = await openRepeatForm(page);
    const last = plusDays(start, 28);

    await chooseRepeat(page, "Every week on Tuesday");
    const ends = endsGroup(page);
    await click(radio(ends, "On"));
    await pickDate(page, page.getByLabel("Ends on date"), last);
    await click(page.getByRole("button", { name: "Create event" }));
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);

    const rows = await titled(title);
    expect(await localDates(rows)).toEqual(
      [0, 7, 14, 21, 28].map((n) => short(plusDays(start, n))),
    );
    await expect(
      MAIN(page).getByText("Repeats every Tuesday").filter({ visible: true }),
    ).toBeVisible();
    await expect(
      MAIN(page)
        .getByText(`Until ${short(last)} · 5 events`)
        .filter({ visible: true }),
    ).toBeVisible();
    await shot(page, testInfo, "weekly-series-created");
  });

  test("Confirm choosing a repeat shows Ends, on a date or after a number of events and never Never, with the series in words under it", async ({
    context,
    page,
  }, testInfo) => {
    // The repeat and date fields are saved at both widths by the weekly series
    // case.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const { start } = await openRepeatForm(page);
    await expect(endsGroup(page)).toHaveCount(0);

    await chooseRepeat(page, "Every week on Tuesday");
    const ends = endsGroup(page);
    await expect(ends).toBeVisible();
    await expect(ends.getByRole("radio")).toHaveCount(2);
    await expect(radio(ends, "On")).toBeVisible();
    await expect(radio(ends, "After")).toBeVisible();
    await expect(page.getByText("Never", { exact: true })).toHaveCount(0);

    await click(radio(ends, "After"));
    await page.getByLabel("Number of events").fill("8");
    await expect(
      page.getByText(
        `Every Tuesday, 8 events, until ${short(plusDays(start, 49))}.`,
      ),
    ).toBeVisible();
    await shot(page, testInfo, "repeat-ends");
  });

  test("Confirm Custom… opens the Custom repeat dialog, and Done repeats the event every 2 weeks on Tuesday and Thursday", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const { title, start } = await openRepeatForm(page);

    await chooseRepeat(page, "Custom…");
    const dialog = page.getByRole("dialog", { name: "Custom repeat" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
    await dialog.getByLabel("Repeat every", { exact: true }).fill("2");
    await click(
      dialog
        .getByRole("combobox")
        .filter({ hasText: /^(days?|weeks?|months?)$/ }),
    );
    for (const unit of [/^days?$/, /^weeks?$/, /^months?$/]) {
      await expect(page.getByRole("option", { name: unit })).toBeVisible();
    }
    await click(page.getByRole("option", { name: /^weeks?$/ }));

    // The event's own day starts on.
    const day = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await expect(day("Tuesday")).toHaveAttribute("aria-pressed", "true");
    await expect(day("Thursday")).toHaveAttribute("aria-pressed", "false");
    await click(day("Thursday"));
    await click(radio(endsGroup(dialog), "After"));
    await dialog.getByLabel("Number of events").fill("6");
    await shot(page, testInfo, "custom-repeat-dialog");
    await click(dialog.getByRole("button", { name: "Done" }));

    await expect(repeatField(page)).toContainText(
      "Every 2 weeks on Tuesday and Thursday",
    );
    await expect(
      page.getByText(
        `Every 2 weeks on Tuesday and Thursday, 6 events, until ${short(plusDays(start, 30))}.`,
      ),
    ).toBeVisible();
    await click(page.getByRole("button", { name: "Create event" }));
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    expect(await localDates(await titled(title))).toEqual(
      [0, 2, 14, 16, 28, 30].map((n) => short(plusDays(start, n))),
    );
  });

  test("Confirm a repeat with no end can't be saved, and the form says what the series needs", async ({
    context,
    page,
  }, testInfo) => {
    // Create event is pressed at both widths by the weekly series case.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const { title } = await openRepeatForm(page);
    await chooseRepeat(page, "Every week on Tuesday");
    await click(radio(endsGroup(page), "After"));
    await page.getByLabel("Number of events").fill("");
    await click(page.getByRole("button", { name: "Create event" }));
    await expect(
      page.getByText("A series needs at least 2 events.").first(),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events\/new$/);
    expect(await titled(title)).toHaveLength(0);
    await shot(page, testInfo, "series-with-no-end");
  });

  // Three Tuesdays in March 2030: the 5th, 12th and 19th.
  async function makeSeries(over: Record<string, unknown> = {}) {
    const t = tag();
    const service = await makeRequirementNamed(`Service ${t}`);
    const title = `Series ${t}`;
    const fields = {
      title,
      starts: "2030-03-05T18:00",
      ends: "2030-03-05T20:00",
      attendCredit: [{ requirementId: service, credit: "1h" }],
      ...over,
    };
    const actor = { memberId: await execId() };
    const made = await createEvent(getDb(), actor, {
      ...fields,
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
    });
    if (!made.ok) throw new Error(JSON.stringify(made));
    const ids = (await titled(title)).map((r) => r.id);
    expect(ids).toHaveLength(3);
    return { ids, title, fields, actor };
  }

  /** The dates' titles, in the series' order. */
  async function titlesOf(ids: string[]) {
    const rows = await getDb()
      .select()
      .from(events)
      .where(inArray(events.id, ids));
    return ids.map((id) => rows.find((r) => r.id === id)!.title);
  }

  /** Renames a date on its edit form and presses Save changes. */
  async function rename(page: Page, id: string, title: string) {
    await page.goto(`/events/${id}/edit`);
    await page.getByLabel("Title").filter({ visible: true }).fill(title);
    await click(page.getByRole("button", { name: "Save changes" }));
    const dialog = page.getByRole("dialog", { name: "Change which events?" });
    await expect(dialog).toBeVisible();
    return dialog;
  }

  async function saveFor(page: Page, dialog: Locator, choice: RegExp) {
    await click(dialog.getByRole("radio", { name: choice }));
    await click(dialog.getByRole("button", { name: "Save changes" }));
    await expect(
      page.getByText("Saved.").filter({ visible: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  }

  for (const [narrowed, said] of [
    [[2], "Saved. 1 date still shows to fewer people, as it was set."],
    [[1, 2], "Saved. 2 dates still show to fewer people, as they were set."],
  ] as const) {
    test(`Confirm showing every date to everyone says how many still show to fewer people: ${narrowed.length}`, async ({
      context,
      page,
    }, testInfo) => {
      // The which-events question is answered at both widths by the case that
      // changes only one date of a series.
      test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
      await signIn(context, SEEDED.exec);
      const db = getDb();
      const t = tag();
      const [one, two] = await db
        .insert(groups)
        .values([{ name: `Crew ${t}` }, { name: `Cast ${t}` }])
        .returning();
      const only = (...ids: string[]) => ({
        accountTypeIds: [],
        groupIds: ids,
        positionIds: [],
      });
      const { ids, fields, actor } = await makeSeries({
        whoCanSee: only(one!.id, two!.id),
      });
      for (const n of narrowed) {
        const day = ["05", "12", "19"][n]!;
        const r = await updateEvent(db, actor, {
          ...fields,
          starts: `2030-03-${day}T18:00`,
          ends: `2030-03-${day}T20:00`,
          id: ids[n]!,
          whoCanSee: only(one!.id),
        });
        expect(r.ok, JSON.stringify(r)).toBe(true);
      }

      await openEdit(page, ids[0]!);
      await choose(audienceSelect(page, "Visibility"), "Everyone");
      await click(page.getByRole("button", { name: "Save changes" }));
      const dialog = page.getByRole("dialog", { name: "Change which events?" });
      await click(dialog.getByRole("radio", { name: /^All events/ }));
      await click(dialog.getByRole("button", { name: "Save changes" }));
      await expect(page.getByText(said, { exact: true })).toBeVisible();
      await shot(page, testInfo, `fewer-people-${narrowed.length}`);
    });
  }

  test("Confirm saving a change to one date of a series asks which events, with This event chosen, and This event changes only that date", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const { ids, title } = await makeSeries();
    const dialog = await rename(page, ids[1]!, `${title} moved`);

    await expect(dialog.getByRole("radio")).toHaveCount(3);
    await expect(
      dialog.getByRole("radio", { name: /^This event/ }),
    ).toBeChecked();
    await expect(
      dialog.getByRole("radio", { name: /^This and following events/ }),
    ).not.toBeChecked();
    await expect(
      dialog.getByRole("radio", { name: /^All events/ }),
    ).not.toBeChecked();
    for (const words of [
      "Only Tue, Mar 12 changes.",
      "Tue, Mar 12 and every date after it.",
      "Every date in the series.",
    ]) {
      await expect(dialog.getByText(words)).toBeVisible();
    }
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
    // Nothing is saved until the question is answered.
    expect(await titlesOf(ids)).toEqual([title, title, title]);
    await shot(page, testInfo, "change-which-events");

    await saveFor(page, dialog, /^This event/);
    expect(await titlesOf(ids)).toEqual([title, `${title} moved`, title]);
  });

  test("Confirm This and following events changes that date and the later ones, and All events changes every date", async ({
    context,
    page,
  }) => {
    // The which-events question is answered at both widths by the case that
    // changes only one date of a series.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const { ids, title } = await makeSeries();

    const later = `${title} later`;
    await saveFor(
      page,
      await rename(page, ids[1]!, later),
      /^This and following events/,
    );
    expect(await titlesOf(ids)).toEqual([title, later, later]);

    const every = `${title} every`;
    await saveFor(page, await rename(page, ids[1]!, every), /^All events/);
    expect(await titlesOf(ids)).toEqual([every, every, every]);
  });

  test("Confirm a date changed on its own says Changed for this date only on its event page and edit form, and other dates don't", async ({
    context,
    page,
  }, testInfo) => {
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const mine = await makeSeries();
    const together = await makeSeries();
    for (const [series, applyTo] of [
      [mine, "this"],
      [together, "all"],
    ] as const) {
      const r = await updateEvent(getDb(), series.actor, {
        ...series.fields,
        starts: "2030-03-12T18:00",
        ends: "2030-03-12T20:00",
        locations: [{ text: "Room 204" }],
        id: series.ids[1]!,
        applyTo,
      });
      if (!r.ok) throw new Error(JSON.stringify(r));
    }
    const label = () =>
      page
        .getByText("Changed for this date only", { exact: true })
        .filter({ visible: true });
    const heading = (name: string) =>
      expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

    await page.goto(`/events/${mine.ids[1]}`);
    await expect(label()).toBeVisible();
    await shot(page, testInfo, "changed-date-event-page");
    await page.goto(`/events/${mine.ids[1]}/edit`);
    await expect(label()).toBeVisible();
    await shot(page, testInfo, "changed-date-edit-form");

    // Another date of that series, and a series changed all at once.
    for (const id of [mine.ids[0]!, together.ids[1]!]) {
      await page.goto(`/events/${id}`);
      await heading(id === mine.ids[0] ? mine.title : together.title);
      await expect(label()).toHaveCount(0);
      await page.goto(`/events/${id}/edit`);
      await heading("Edit event");
      await expect(label()).toHaveCount(0);
    }
  });

  // ---- narrowing who can sign up on a date of a series ----------------------------

  /**
   * A series of three dates with sign-ups on chosen dates (by index), each by a
   * member of the type that leaves or the one that stays. Returns the series,
   * the names of who is on the list, and a way to narrow who can sign up from
   * the second date's form up to the point the scope question is on screen.
   */
  async function narrowingWorld(
    signed: Record<string, { on: number[]; stays?: boolean }>,
  ) {
    const t = tag();
    const series = await makeSeries();
    const stays = await makeAccountType(`Stays ${t}`);
    const leaves = await makeAccountType(`Leaves ${t}`);
    const names: Record<string, string> = {};
    for (const [key, who] of Object.entries(signed)) {
      names[key] = `${key}${t}`;
      const member = await makeMember({
        lastName: names[key],
        typeId: who.stays ? stays.id : leaves.id,
      });
      for (const date of who.on) {
        const r = await signUpForEvent(
          getDb(),
          { memberId: member.id },
          { id: series.ids[date]! },
        );
        expect(r.ok, JSON.stringify(r)).toBe(true);
      }
    }
    const scopeQuestion = (page: Page) =>
      page.getByRole("dialog", { name: "Change which events?" });
    const confirmation = (page: Page) =>
      page.getByRole("dialog", { name: "Save these changes?" });
    /** Narrows who can sign up on the second date and presses Save changes. */
    async function narrow(page: Page) {
      await openEdit(page, series.ids[1]!);
      await choose(audienceSelect(page, "Sign-up access"), "Only some people");
      await pickAudience(page, 0, stays.name);
      await click(page.getByRole("button", { name: "Save changes" }));
      // A date of a series asks which events first, and nothing else yet.
      await expect(scopeQuestion(page)).toBeVisible();
      await expect(confirmation(page)).toHaveCount(0);
    }
    /** Chooses a scope in the question and presses its Save changes. */
    async function chooseScope(page: Page, scope: RegExp) {
      const question = scopeQuestion(page);
      await click(question.getByRole("radio", { name: scope }));
      await click(question.getByRole("button", { name: "Save changes" }));
    }
    const signUpAudiences = async () =>
      Promise.all(
        series.ids.map(
          async (id) => (await getEvent(getDb(), id))!.whoCanSignUp,
        ),
      );
    const activeSignUps = async () =>
      (await getDb().select().from(eventSignUps)).filter(
        (r) => series.ids.includes(r.eventId) && r.cancelledAt === null,
      ).length;
    return {
      ...series,
      names,
      narrow,
      chooseScope,
      confirmation,
      signUpAudiences,
      activeSignUps,
    };
  }

  /** How many times a name is written in the dialog. */
  async function timesListed(dialog: Locator, name: string) {
    return ((await dialog.textContent()) ?? "").split(name).length - 1;
  }

  test("Confirm narrowing who can sign up for one date of a series with This event chosen lists only the people signed up on that date", async ({
    context,
    page,
  }, testInfo) => {
    // The which-events question is answered at both widths by the case that
    // changes one date, and Save these changes by the case about people who are
    // no longer allowed to sign up.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const w = await narrowingWorld({
      Inside: { on: [0, 1, 2], stays: true },
      Earlier: { on: [0] },
      Edited: { on: [1] },
      Later: { on: [2] },
    });
    await w.narrow(page);
    await w.chooseScope(page, /^This event/);

    const dialog = w.confirmation(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      /1 person on the list isn't in the new audience\./,
    );
    await expect(dialog).toContainText(w.names.Edited!);
    for (const other of ["Inside", "Earlier", "Later"]) {
      await expect(dialog).not.toContainText(w.names[other]!);
    }
    await shot(page, testInfo, "series-this-event-confirmation");

    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toHaveCount(0);
    expect(await w.signUpAudiences()).toEqual(
      Array(3).fill("everyone-who-can-see"),
    );
  });

  test("Confirm narrowing who can sign up with All events chosen lists everyone signed up on any date once each, and Cancel saves nothing", async ({
    context,
    page,
  }, testInfo) => {
    // The which-events question is answered at both widths by the case that
    // changes one date, and Save these changes by the case about people who are
    // no longer allowed to sign up.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const w = await narrowingWorld({
      Inside: { on: [0, 1, 2], stays: true },
      Earlier: { on: [0] },
      Both: { on: [1, 2] },
      Later: { on: [2] },
    });
    await w.narrow(page);
    await w.chooseScope(page, /^All events/);

    const dialog = w.confirmation(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      /3 people on the list aren't in the new audience\./,
    );
    for (const name of ["Earlier", "Both", "Later"]) {
      expect(await timesListed(dialog, w.names[name]!)).toBe(1);
    }
    await expect(dialog).not.toContainText(w.names.Inside!);
    await shot(page, testInfo, "series-all-events-confirmation");

    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toHaveCount(0);
    expect(await w.signUpAudiences()).toEqual(
      Array(3).fill("everyone-who-can-see"),
    );
    expect(await w.activeSignUps()).toBe(7);
  });

  test("Confirm narrowing who can sign up with This and following events chosen lists the edited date's and later dates' sign-ups and leaves out earlier dates", async ({
    context,
    page,
  }) => {
    // The which-events question is answered at both widths by the case that
    // changes one date, and Save these changes by the case about people who are
    // no longer allowed to sign up.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const w = await narrowingWorld({
      Inside: { on: [0, 1, 2], stays: true },
      Earlier: { on: [0] },
      Edited: { on: [1] },
      Both: { on: [1, 2] },
    });
    await w.narrow(page);
    await w.chooseScope(page, /^This and following events/);

    const dialog = w.confirmation(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      /2 people on the list aren't in the new audience\./,
    );
    expect(await timesListed(dialog, w.names.Edited!)).toBe(1);
    expect(await timesListed(dialog, w.names.Both!)).toBe(1);
    await expect(dialog).not.toContainText(w.names.Earlier!);
    await expect(dialog).not.toContainText(w.names.Inside!);

    // Saving keeps everyone's spot and changes the edited date and the later one.
    await click(dialog.getByRole("button", { name: "Save changes" }));
    await expect(
      page.getByText("Saved.").filter({ visible: true }),
    ).toBeVisible();
    const [first, second, third] = await w.signUpAudiences();
    expect(first).toBe("everyone-who-can-see");
    expect(second).not.toBe("everyone-who-can-see");
    expect(third).not.toBe("everyone-who-can-see");
    expect(await w.activeSignUps()).toBe(7);
  });

  test("Confirm narrowing who can sign up for a date of a series opens no confirmation when nobody the change reaches is left out", async ({
    context,
    page,
  }) => {
    // The which-events question is answered at both widths by the case that
    // changes one date, and Save these changes by the case about people who are
    // no longer allowed to sign up.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    // The one person left out is on an earlier date, which This event doesn't reach.
    const w = await narrowingWorld({
      Inside: { on: [0, 1], stays: true },
      Earlier: { on: [0] },
    });
    await w.narrow(page);
    await w.chooseScope(page, /^This event/);

    await expect(
      page.getByText("Saved.").filter({ visible: true }),
    ).toBeVisible();
    await expect(w.confirmation(page)).toHaveCount(0);
    const [first, second, third] = await w.signUpAudiences();
    expect(first).toBe("everyone-who-can-see");
    expect(second).not.toBe("everyone-who-can-see");
    expect(third).toBe("everyone-who-can-see");
    expect(await w.activeSignUps()).toBe(3);
  });
});

// ---- cancelling and deleting an event -------------------------------------------
//
// What these tests expect on the event page and the edit form (assumed where
// the design gives no exact accessible name):
// - on the event page the organiser's "More actions" button (a menu button)
//   opens a menu with the menu items "Cancel event…" and "Delete event…"; a
//   cancelled event's menu has only "Delete event…". On the edit form the same
//   two are buttons at the bottom of the main column;
// - the dialogs are named by their title ("Cancel this event?", "Delete this
//   event?"); the cancel dialog has a field labelled "Message"; a series adds
//   a radio group of "This event", "This and following events" and "All
//   events" (This event chosen), as "Change which events?" does;
// - the cancel dialog's box says "3 people are told" and lists the first
//   people's names; the delete dialog's box has one row per change: "3 members
//   lose their spot", "3 members get a notification in the app" (with "And by email
//   or push, if they turned it on." under it), "It comes off the Service
//   calendar in Google" (several: "the Service and Fellowship calendars", with
//   "Guests get Google's cancellation." under it, only when a date in scope has
//   a copy in Google) and "2 files are deleted", each left out when it doesn't
//   apply;
// - "Cancel it instead" is a link or button inside the delete dialog;
// - a cancelled event shows the label "Cancelled" under its title and a flash
//   "<name> cancelled this event on <Wed, Dec 16>." with the message in quotes.

test.describe("Cancelling and deleting an event", () => {
  // Opening a confirmation asks the server what it would change first, and
  // deleting runs a whole cascade before the page moves on, so these wait
  // longer than the default for each answer (never a fixed sleep).
  test.describe.configure({ timeout: 120_000 });
  const expect = quick.configure({ timeout: 30_000 });
  const CANCEL = "Cancel event…";
  const DELETE = "Delete event…";
  /** Server-side actions this ticket adds, loaded late so this file still compiles before they exist. */
  const lifecycle = async () =>
    (await import("../../server/actions/events.ts")) as unknown as Record<
      string,
      (...args: unknown[]) => Promise<{ ok: boolean; data?: unknown }>
    >;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const read = async (id: string) => (await getEvent(getDb(), id)) as any;

  const today = async () => {
    const { timeZone } = await getChapterSettings(getDb());
    return formatChapterTime(now(), timeZone, "EEE, MMM d");
  };

  type Made = {
    id: string;
    title: string;
    t: string;
    going: { id: string; lastName: string; email: string }[];
  };

  /** An event of the seeded executive board member, with people on its list. */
  async function makeEventWith(
    options: {
      going?: number;
      left?: number;
      files?: number;
      chairIds?: string[];
    } = {},
  ): Promise<Made> {
    const base = await makeSignUpEvent(
      options.chairIds ? { chairIds: options.chairIds } : {},
    );
    const people = async (n: number, kind: string) =>
      Promise.all(
        Array.from({ length: n }, async (_, i) => {
          const lastName = `${kind}${i}${base.t}`;
          const m = await makeMember({ lastName, signIn: true });
          return { id: m.id, lastName, email: m.email };
        }),
      );
    const going = await people(options.going ?? 0, "Going");
    const left = await people(options.left ?? 0, "Left");
    const db = getDb();
    const rows = [...going, ...left].map((p) => ({
      eventId: base.id,
      memberId: p.id,
      ...(left.includes(p) ? { cancelledAt: new Date() } : {}),
    }));
    if (rows.length) await db.insert(eventSignUps).values(rows);
    const files = options.files ?? 0;
    for (let i = 0; i < files + 1; i++) {
      await db.insert(storedFiles).values({
        key: `files/${randomUUID()}`,
        bucket: "e2e",
        kind: "event-file",
        size: 1000,
        contentType: "image/png",
        confirmedAt: new Date(),
        belongsToType: "event",
        belongsToId: base.id,
        // One more than asked for was already removed, and isn't counted.
        ...(i === files
          ? { deletedAt: new Date(), deleteReason: "Removed by an organiser" }
          : {}),
      });
    }
    return { ...base, going };
  }

  /** Three Tuesdays in March 2030 (the 5th, 12th and 19th), in date order. */
  async function makeSeriesEvent() {
    const t = tag();
    const service = await makeRequirementNamed(`Service ${t}`);
    const title = `Cancel series ${t}`;
    const made = await createEvent(
      getDb(),
      { memberId: await execId() },
      {
        title,
        starts: "2030-03-05T18:00",
        ends: "2030-03-05T20:00",
        attendCredit: [{ requirementId: service, credit: "1h" }],
        repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
      },
    );
    if (!made.ok) throw new Error(JSON.stringify(made));
    const rows = await getDb()
      .select()
      .from(events)
      .where(eq(events.title, title));
    return {
      title,
      ids: rows
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
        .map((r) => r.id),
    };
  }

  const dialogNamed = (page: Page, name: string) =>
    page.getByRole("dialog", { name });

  /** Opens the event page's More actions menu and presses one of its items. */
  async function chooseFromMenu(page: Page, item: string) {
    await click(
      page
        .getByRole("button", { name: "More actions" })
        .filter({ visible: true })
        .first(),
    );
    await click(page.getByRole("menuitem", { name: item }));
  }
  async function openFromPage(page: Page, id: string, item: string) {
    await page.goto(`/events/${id}`);
    await chooseFromMenu(page, item);
  }
  async function openFromForm(page: Page, id: string, item: string) {
    await page.goto(`/events/${id}/edit`);
    await click(page.getByRole("button", { name: item, exact: true }));
  }
  // The event's own label, not the "Cancelled" a member's cancelled sign-up
  // shows in a row of the sign-up list.
  const cancelledLabel = (page: Page) =>
    MAIN(page)
      .getByText("Cancelled", { exact: true })
      .locator("xpath=self::*[not(ancestor::li)]")
      .filter({ visible: true })
      .first();
  const toast = (page: Page, text: string) =>
    page.getByText(text, { exact: true }).filter({ visible: true }).first();

  test("Confirm Cancel event… asks first who is told and for an optional message, offers Keep event and never a plain Cancel, and Keep event leaves the event as it was", async ({
    context,
    page,
  }, testInfo) => {
    // The cancel dialog is confirmed at both widths by the organiser who
    // cancels an event.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 3, left: 1 });
    await openFromPage(page, ev.id, CANCEL);

    const dialog = dialogNamed(page, "Cancel this event?");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "It stays in the app, marked cancelled, and never counts toward anyone's progress. Everyone signed up is told in the app, and by email unless they've turned that email off.",
      ),
    ).toBeVisible();
    await expect(dialog.getByLabel("Message")).toBeVisible();
    await expect(dialog.getByText("Added to the email.")).toBeVisible();
    // The person who cancelled their sign-up isn't told.
    await expect(dialog.getByText("3 people are told")).toBeVisible();
    for (const p of ev.going) {
      await expect(dialog.getByText(p.lastName).first()).toBeVisible();
    }
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Cancel event", exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Keep event", exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Cancel", exact: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "cancel-event-dialog");

    await click(dialog.getByRole("button", { name: "Keep event" }));
    await expect(dialog).toHaveCount(0);
    expect((await read(ev.id)).cancelled).toBeNull();
    await expect(cancelledLabel(page)).toHaveCount(0);
  });

  test("Confirm cancelling an event keeps it, marks it Cancelled with who cancelled it, when and the message, says everyone signed up is being told, and takes away signing up, notes and Cancel event…", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 2 });
    await openFromPage(page, ev.id, CANCEL);

    const dialog = dialogNamed(page, "Cancel this event?");
    await dialog.getByLabel("Message").fill("Rain moved us indoors");
    await click(
      dialog.getByRole("button", { name: "Cancel event", exact: true }),
    );
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();

    await expect(cancelledLabel(page)).toBeVisible();
    await expect(
      MAIN(page)
        .getByText(`Avery Lin cancelled this event on ${await today()}`)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expect(
      MAIN(page)
        .getByText(/["“]Rain moved us indoors["”]/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: ev.title, level: 1 }),
    ).toBeVisible();
    for (const name of ["Sign up", "Cancel sign-up", "Add a note"]) {
      await expect(control(page, name).filter({ visible: true })).toHaveCount(
        0,
      );
    }
    // The event is still there, and its list too.
    for (const p of ev.going) {
      await expect(rowFor(page, p.lastName)).toHaveCount(1);
    }
    await shot(page, testInfo, "cancelled-event-organiser");

    const stored = await read(ev.id);
    expect(stored.cancelled).toMatchObject({
      byId: await execId(),
      message: "Rain moved us indoors",
    });
    expect(stored.signedUpIds).toHaveLength(2);

    // A cancelled event's menu has only Delete event….
    await click(
      page
        .getByRole("button", { name: "More actions" })
        .filter({ visible: true })
        .first(),
    );
    await expect(page.getByRole("menuitem", { name: DELETE })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: CANCEL })).toHaveCount(0);
  });

  test("Confirm a member who was signed up sees a cancelled event marked Cancelled with who cancelled it and why, and has no sign-up, note, cancel or delete controls", async ({
    browser,
    viewport,
  }, testInfo) => {
    test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
    const ev = await makeEventWith();
    const { member, context, page } = await asNewMember(browser, {
      lastName: `Told${ev.t}`,
    });
    try {
      await getDb()
        .insert(eventSignUps)
        .values({ eventId: ev.id, memberId: member.id });
      const cancelled = await (
        await lifecycle()
      ).cancelEvent!(
        getDb(),
        { memberId: await execId() },
        { id: ev.id, message: "The venue closed" },
      );
      expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);

      await page.goto(`/events/${ev.id}`);
      await expect(cancelledLabel(page)).toBeVisible();
      await expect(
        MAIN(page)
          .getByText(`Avery Lin cancelled this event on ${await today()}`)
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      await expect(
        MAIN(page)
          .getByText(/["“]The venue closed["”]/)
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
      for (const name of [
        "Sign up",
        "Cancel sign-up",
        "Add a note",
        "Edit note",
        "Edit event",
        CANCEL,
        DELETE,
      ]) {
        await expect(control(page, name).filter({ visible: true })).toHaveCount(
          0,
        );
      }
      await shot(page, testInfo, "cancelled-event-member");
    } finally {
      await context.close();
    }
  });

  test("Confirm Delete event… asks first what will change: who loses their spot, who is notified and how many files go, with Cancel it instead, and Cancel changes nothing", async ({
    context,
    page,
  }, testInfo) => {
    // The delete dialog is confirmed at both widths by the organiser who
    // deletes an event.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 3, left: 1, files: 2 });
    await openFromPage(page, ev.id, DELETE);

    const dialog = dialogNamed(page, "Delete this event?");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "This can't be undone. The app deletes its sign-up list, files and check-ins. Members signed up get a notification.",
      ),
    ).toBeVisible();
    // Only the three still signed up, and only the two files not already gone.
    await expect(dialog.getByText(/3 members.* lose their spot/)).toBeVisible();
    await expect(
      dialog.getByText("3 members get a notification in the app"),
    ).toBeVisible();
    await expect(
      dialog.getByText("And by email or push, if they turned it on."),
    ).toBeVisible();
    await expect(dialog.getByText("2 files are deleted")).toBeVisible();
    await expect(
      dialog.getByText(
        "To keep it in the app and email everyone signed up, cancel it instead.",
      ),
    ).toBeVisible();
    await expect(control(dialog, "Cancel it instead")).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Delete event", exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Cancel", exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "delete-event-dialog");

    // Nothing has happened yet, and Cancel keeps it.
    expect(await read(ev.id)).not.toBeNull();
    await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
    await expect(dialog).toHaveCount(0);
    expect(await read(ev.id)).not.toBeNull();
    expect(
      await getDb()
        .select()
        .from(eventSignUps)
        .where(eq(eventSignUps.eventId, ev.id)),
    ).toHaveLength(4);
  });

  test("Confirm the delete dialog's Cancel it instead link swaps it for the cancel dialog, which cancels the event", async ({
    context,
    page,
  }) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 2 });
    await openFromPage(page, ev.id, DELETE);
    const del = dialogNamed(page, "Delete this event?");
    await click(control(del, "Cancel it instead"));
    await expect(del).toHaveCount(0);
    const dialog = dialogNamed(page, "Cancel this event?");
    await expect(dialog).toBeVisible();
    await click(
      dialog.getByRole("button", { name: "Cancel event", exact: true }),
    );
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();
    expect((await read(ev.id)).cancelled).not.toBeNull();
  });

  test("Confirm deleting an event removes it and its list and files, opens the Events page with Deleted. Everyone signed up was notified., and the members who were signed up (not those who had cancelled) get a notification in the app", async ({
    browser,
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 2, left: 1, files: 1 });
    await openFromPage(page, ev.id, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    await click(
      dialog.getByRole("button", { name: "Delete event", exact: true }),
    );

    // The toast comes with the answer and lasts a few seconds; the Events
    // page can take longer than that to open, so look for the toast first.
    await expect(
      toast(page, "Deleted. Everyone signed up was notified."),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events(\?.*)?$/);
    await shot(page, testInfo, "event-deleted");

    expect(await read(ev.id)).toBeNull();
    expect(
      await getDb()
        .select()
        .from(eventSignUps)
        .where(eq(eventSignUps.eventId, ev.id)),
    ).toHaveLength(0);
    const files = await getDb()
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.belongsToId, ev.id));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f.deletedAt).not.toBeNull();
    await page.goto(`/events/${ev.id}`);
    await expect(
      page.getByRole("heading", { name: ev.title, level: 1 }),
    ).toHaveCount(0);
    await expect(control(page, "Sign up")).toHaveCount(0);

    const told = await getDb()
      .select()
      .from(notifications)
      .where(eq(notifications.kind, "event-deleted"));
    const mine = told.filter((n) =>
      n.key.startsWith(`event-deleted:${ev.id}:`),
    );
    expect(mine.map((n) => n.memberId).sort()).toEqual(
      ev.going.map((p) => p.id).sort(),
    );

    // One of them reads it on the Notifications page.
    const reader = await browser.newContext();
    try {
      await signIn(reader, ev.going[0]!.email);
      const readerPage = await reader.newPage();
      await readerPage.goto("/notifications");
      await expect(
        MAIN(readerPage)
          .getByText(
            `${ev.title} on Sat, Mar 2 was deleted. You're no longer signed up.`,
          )
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    } finally {
      await reader.close();
    }
  });

  test("Confirm deleting an event nobody is signed up for says only Deleted. and the dialog lists no spots or notifications", async ({
    context,
    page,
  }) => {
    // The delete dialog is confirmed at both widths by the organiser who
    // deletes an event.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith();
    await openFromPage(page, ev.id, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    // The dialog has to be on screen before anything is said to be missing
    // from it. Its fixed description also says "get a notification", so only
    // the rows of what changes are looked at.
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("This can't be undone.", { exact: false }),
    ).toBeVisible();
    await expect(dialog.getByText(/(lose|loses) their spot/)).toHaveCount(0);
    await expect(
      dialog.getByText(/(get|gets) a notification in the app/),
    ).toHaveCount(0);
    await expect(dialog.getByText(/files? (is|are) deleted/)).toHaveCount(0);
    await click(
      dialog.getByRole("button", { name: "Delete event", exact: true }),
    );
    await expect(toast(page, "Deleted.")).toBeVisible();
    await expect(page).toHaveURL(/\/events(\?.*)?$/);
    expect(await read(ev.id)).toBeNull();
  });

  /** A Google calendar HQ knows by name, holding a copy of each of these events. */
  async function copiesOn(name: string, eventIds: string[]) {
    // Calendar names are unique ignoring case, so reuse one already named.
    const [known] = await getDb()
      .select()
      .from(calendars)
      .where(eq(calendars.name, name));
    const googleCalendarId = known?.googleCalendarId ?? `gcal-${randomUUID()}`;
    if (!known)
      await getDb()
        .insert(calendars)
        .values({ name, color: "blue", googleCalendarId });
    else if (!known.googleCalendarId)
      await getDb()
        .update(calendars)
        .set({ googleCalendarId })
        .where(eq(calendars.id, known.id));
    await getDb()
      .insert(googleEventCopies)
      .values(eventIds.map((eventId) => ({ eventId, googleCalendarId })));
  }

  test("Confirm the delete dialog says the event comes off its calendar in Google, with Guests get Google's cancellation. under it, only when a copy is there", async ({
    context,
    page,
  }, testInfo) => {
    // The delete dialog is confirmed at both widths by the organiser who
    // deletes an event.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 2 });
    const calendar = `Service ${ev.t}`;

    // No copy in Google yet: the dialog has no such row.
    await openFromPage(page, ev.id, DELETE);
    const bare = dialogNamed(page, "Delete this event?");
    await expect(bare.getByText(/(lose|loses) their spot/)).toBeVisible();
    await expect(bare.getByText(/in Google/)).toHaveCount(0);
    await expect(bare.getByText(/Google's cancellation/)).toHaveCount(0);
    await click(bare.getByRole("button", { name: "Cancel", exact: true }));
    await expect(bare).toHaveCount(0);

    await copiesOn(calendar, [ev.id]);
    await openFromPage(page, ev.id, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    await expect(
      dialog.getByText(`It comes off the ${calendar} calendar in Google`),
    ).toBeVisible();
    await expect(
      dialog.getByText("Guests get Google's cancellation."),
    ).toBeVisible();
    await shot(page, testInfo, "delete-event-dialog-google");

    // Asking changed nothing.
    await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
    await expect(dialog).toHaveCount(0);
    expect(await read(ev.id)).not.toBeNull();
  });

  test("Confirm for a series the delete dialog names the Google calendars of the dates the chosen events reach: none for This event, one for This and following events, both for All events", async ({
    context,
    page,
  }) => {
    // The series choices are picked and confirmed at both widths by the case
    // that deletes dates of a series.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const { ids } = await makeSeriesEvent();
    const t = tag();
    const first = `Tabling ${t}`;
    const last = `Mixers ${t}`;
    // The first date's copy is on one calendar, the last on another, the middle has none.
    await copiesOn(first, [ids[0]!]);
    await copiesOn(last, [ids[2]!]);

    await openFromPage(page, ids[1]!, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    await expect(dialog.getByRole("radio")).toHaveCount(3);
    await expect(
      dialog.getByRole("radio", { name: /^This event/ }),
    ).toBeChecked();
    await expect(dialog.getByText(/in Google/)).toHaveCount(0);

    await click(
      dialog.getByRole("radio", { name: /^This and following events/ }),
    );
    await expect(
      dialog.getByText(`It comes off the ${last} calendar in Google`),
    ).toBeVisible();
    await expect(dialog.getByText(first)).toHaveCount(0);

    await click(dialog.getByRole("radio", { name: /^All events/ }));
    await expect(
      dialog.getByText(
        new RegExp(
          `It comes off the (${first} and ${last}|${last} and ${first}) calendars in Google`,
        ),
      ),
    ).toBeVisible();
  });

  test("Confirm the edit form ends with danger buttons Cancel event… and Delete event… that open the same confirmations, and each can be completed from there", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const first = await makeEventWith({ going: 2 });
    await page.goto(`/events/${first.id}/edit`);
    await expect(
      page.getByRole("button", { name: CANCEL, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: DELETE, exact: true }),
    ).toBeVisible();
    await shot(page, testInfo, "edit-form-cancel-delete");

    await click(page.getByRole("button", { name: CANCEL, exact: true }));
    const cancel = dialogNamed(page, "Cancel this event?");
    await expect(cancel).toBeVisible();
    await click(cancel.getByRole("button", { name: "Keep event" }));
    await expect(cancel).toHaveCount(0);
    await click(page.getByRole("button", { name: DELETE, exact: true }));
    const del = dialogNamed(page, "Delete this event?");
    await expect(del).toBeVisible();
    await expect(del.getByText(/2 members.* lose their spot/)).toBeVisible();
    await click(del.getByRole("button", { name: "Cancel", exact: true }));
    await expect(del).toHaveCount(0);
    expect((await read(first.id)).cancelled).toBeNull();

    await click(page.getByRole("button", { name: CANCEL, exact: true }));
    await click(
      cancel.getByRole("button", { name: "Cancel event", exact: true }),
    );
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();
    expect((await read(first.id)).cancelled).not.toBeNull();

    const second = await makeEventWith({ going: 1 });
    await openFromForm(page, second.id, DELETE);
    await click(
      dialogNamed(page, "Delete this event?").getByRole("button", {
        name: "Delete event",
        exact: true,
      }),
    );
    await expect(
      toast(page, "Deleted. Everyone signed up was notified."),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events(\?.*)?$/);
    expect(await read(second.id)).toBeNull();
  });

  test("Confirm on a phone a cancellation that fails says so in the dialog, above the message, with no toast, and the button keeps the focus and works again", async ({
    context,
    page,
  }, testInfo) => {
    test.skip(
      !isPhone(page),
      "Where a toast would cover the dialog's buttons.",
    );
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 1 });
    await openFromPage(page, ev.id, CANCEL);
    const dialog = dialogNamed(page, "Cancel this event?");
    const message = dialog.getByLabel("Message");
    const confirm = dialog.getByRole("button", {
      name: "Cancel event",
      exact: true,
    });
    const words = `Rain moved us indoors ${tag()}`;
    let failed = 0;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (
        request.headers()["next-action"] &&
        request.postData()?.includes(words)
      ) {
        failed += 1;
        await route.abort("failed");
      } else await route.fallback();
    });
    await message.fill(words);

    const alert = dialog
      .getByRole("alert")
      .filter({ hasText: "Couldn't cancel the event. Try again." });
    const toasts = page.locator("[data-sonner-toast]");
    const expectInTheDialog = async () => {
      await expect(alert).toBeVisible();
      await expect(toasts).toHaveCount(0);
      const said = (await alert.boundingBox())!;
      expect(said.y + said.height).toBeLessThanOrEqual(
        (await message.boundingBox())!.y,
      );
      await expect(confirm).toBeFocused();
      // What's at the button's middle is the button, so it can be pressed.
      expect(
        await confirm.evaluate((el) => {
          const at = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(
              at.x + at.width / 2,
              at.y + at.height / 2,
            ),
          );
        }),
      ).toBe(true);
    };

    await click(confirm);
    await expectInTheDialog();
    await shot(page, testInfo, "cancel-failed-in-the-dialog");

    // Marked, to tell the second failure's alert from the first's.
    await alert.evaluate((el) => el.setAttribute("data-first", ""));
    await click(confirm);
    await expect(dialog.locator("[data-first]")).toHaveCount(0);
    await expectInTheDialog();
    expect(failed).toBe(2);
    expect((await read(ev.id)).cancelled).toBeNull();

    await page.unroute("**/*");
    await click(confirm);
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
  });

  test("Confirm cancelling a date of a series asks which events with This event chosen, and This and following events cancels that date and the later ones", async ({
    context,
    page,
  }, testInfo) => {
    // The cancel dialog is confirmed at both widths by the organiser who
    // cancels an event. Its choices of date are the delete dialog's, confirmed
    // at both widths too.
    test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
    await signIn(context, SEEDED.exec);
    const { ids } = await makeSeriesEvent();
    await openFromPage(page, ids[1]!, CANCEL);

    const dialog = dialogNamed(page, "Cancel this event?");
    await expect(dialog.getByRole("radio")).toHaveCount(3);
    await expect(
      dialog.getByRole("radio", { name: /^This event/ }),
    ).toBeChecked();
    await expect(
      dialog.getByRole("radio", { name: /^This and following events/ }),
    ).not.toBeChecked();
    await expect(
      dialog.getByRole("radio", { name: /^All events/ }),
    ).not.toBeChecked();
    await shot(page, testInfo, "cancel-series-dialog");

    await click(
      dialog.getByRole("radio", { name: /^This and following events/ }),
    );
    await click(
      dialog.getByRole("button", { name: "Cancel event", exact: true }),
    );
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();
    expect((await read(ids[0]!)).cancelled).toBeNull();
    expect((await read(ids[1]!)).cancelled).not.toBeNull();
    expect((await read(ids[2]!)).cancelled).not.toBeNull();
  });

  for (const { again, title, said } of [
    {
      again: "Moved to the gym",
      title: "another message",
      said: "Your first try did go through for Tue, Mar 12, so people signed up for it didn't get your new message. The dates cancelled just now have it.",
    },
    {
      again: null,
      title: "the message taken out",
      said: "Your first try did go through for Tue, Mar 12, with the message you had then. The dates cancelled just now have none.",
    },
  ]) {
    test(`Confirm cancelling a whole series after one date's answer was lost, with ${title}, says what that date's people were told`, async ({
      context,
      page,
    }, testInfo) => {
      await signIn(context, SEEDED.exec);
      const { ids } = await makeSeriesEvent();
      const t = tag();
      const first = `Rain ${t}`;
      const second = again ? `${again} ${t}` : "";
      await openFromPage(page, ids[1]!, CANCEL);
      const dialog = dialogNamed(page, "Cancel this event?");
      const message = dialog.getByLabel("Message");
      const confirm = dialog.getByRole("button", {
        name: "Cancel event",
        exact: true,
      });
      const usual = page.getByText(
        "Cancelled. Everyone signed up is being told.",
      );

      // The first try is saved, and the page never hears that it was.
      const seen = await loseAnswer(page, first);
      await message.fill(first);
      await click(confirm);
      await expect(
        toast(page, "Couldn't cancel the event. Try again."),
      ).toBeVisible();
      expect(seen.lost, "the answer to the cancellation was lost").toBe(1);
      expect((await read(ids[1]!)).cancelled).not.toBeNull();
      expect((await read(ids[0]!)).cancelled).toBeNull();
      await expect(dialog).toBeVisible();

      await click(dialog.getByRole("radio", { name: /^All events/ }));
      await message.fill(second);
      await click(confirm);

      const shown = page
        .locator("[data-sonner-toast]")
        .filter({ has: page.getByText(said, { exact: true }) });
      await expect(shown).toBeVisible();
      // An error's toast, with nothing to press but what dismisses it.
      await expect(shown.getByRole("button")).toHaveCount(1);
      await expect(
        shown.getByRole("button", { name: "Dismiss" }),
      ).toBeVisible();
      await expect(usual).toHaveCount(0);
      await expect(page.getByText(/Your first try did go through/)).toHaveCount(
        1,
      );
      await expect(dialog).toHaveCount(0);
      await shot(page, testInfo, `series-cancelled-twice-${again ? 1 : 2}`);

      // The date cancelled first keeps what its people were told.
      const flash = MAIN(page)
        .getByText(/cancelled this event on/)
        .filter({ visible: true })
        .first();
      await expect(flash).toBeVisible();
      await expect(
        MAIN(page).getByText(first).filter({ visible: true }).first(),
      ).toBeVisible();
      if (second) await expect(MAIN(page).getByText(second)).toHaveCount(0);

      // A date cancelled just now has the second try's message, or none.
      await page.goto(`/events/${ids[0]}`);
      await expect(flash).toBeVisible();
      await expect(MAIN(page).getByText(first)).toHaveCount(0);
      if (second)
        await expect(
          MAIN(page).getByText(second).filter({ visible: true }).first(),
        ).toBeVisible();
    });
  }

  test("Confirm an event someone else cancelled while the cancel dialog was open keeps their message and says yours wasn't sent", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith({ going: 1 });
    await openFromPage(page, ev.id, CANCEL);
    const dialog = dialogNamed(page, "Cancel this event?");
    await expect(dialog).toBeVisible();

    const t = tag();
    const theirs = `The field is flooded ${t}`;
    const mine = `Rain moved us indoors ${t}`;
    // Someone else who may cancel it, as an editor of every calendar.
    const other = await officer(`Raman${t}`, "edit-all-calendars");
    const done = await (
      await lifecycle()
    ).cancelEvent!(
      getDb(),
      { memberId: other.id },
      { id: ev.id, message: theirs },
    );
    expect(done.ok, JSON.stringify(done)).toBe(true);

    await dialog.getByLabel("Message").fill(mine);
    await click(
      dialog.getByRole("button", { name: "Cancel event", exact: true }),
    );
    // "Pat" is the first name a made member has when none is given.
    const said = `Pat Raman${t} had already cancelled this event, so your message wasn't sent.`;
    const shown = page
      .locator("[data-sonner-toast]")
      .filter({ has: page.getByText(said, { exact: true }) });
    await expect(shown).toBeVisible();
    await expect(shown.getByRole("button", { name: "Dismiss" })).toBeVisible();
    await expect(
      page.getByText("Cancelled. Everyone signed up is being told."),
    ).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
    await expect(
      MAIN(page).getByText(theirs).filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(MAIN(page).getByText(mine)).toHaveCount(0);
    await shot(page, testInfo, "cancelled-by-someone-else");
  });

  test("Confirm deleting a date of a series asks which events, and All events deletes every date while This event, the default, deletes only that one", async ({
    context,
    page,
  }) => {
    await signIn(context, SEEDED.exec);
    const { ids } = await makeSeriesEvent();
    await openFromPage(page, ids[2]!, DELETE);
    const one = dialogNamed(page, "Delete this event?");
    await expect(one.getByRole("radio")).toHaveCount(3);
    await expect(one.getByRole("radio", { name: /^This event/ })).toBeChecked();
    await click(one.getByRole("button", { name: "Delete event", exact: true }));
    await expect(page).toHaveURL(/\/events(\?.*)?$/);
    expect(await read(ids[2]!)).toBeNull();
    expect(await read(ids[0]!)).not.toBeNull();
    expect(await read(ids[1]!)).not.toBeNull();

    await openFromPage(page, ids[0]!, DELETE);
    const all = dialogNamed(page, "Delete this event?");
    await click(all.getByRole("radio", { name: /^All events/ }));
    await click(all.getByRole("button", { name: "Delete event", exact: true }));
    await expect(page).toHaveURL(/\/events(\?.*)?$/);
    expect(await read(ids[0]!)).toBeNull();
    expect(await read(ids[1]!)).toBeNull();
  });

  test("Confirm a member who isn't the organiser, a chair or an admin never sees Cancel event… or Delete event…, and an event's chair who edits its calendar does", async ({
    browser,
    viewport,
  }, testInfo) => {
    // The More actions menu is used at both widths by the organiser who cancels
    // an event.
    test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
    const chairMember = await makeMember({
      lastName: `Chair${tag()}`,
      signIn: true,
    });
    const ev = await makeEventWith({ going: 1, chairIds: [chairMember.id] });
    // Chairs cancel and delete only while a chapter setting is on, which a
    // shared run can't turn on, so this chair reaches them as an editor of the
    // event's calendar.
    const [serviceCalendar] = await getDb()
      .select()
      .from(calendars)
      .where(eq(calendars.name, `Service ${ev.t}`));
    await getDb()
      .insert(calendarEditors)
      .values({ calendarId: serviceCalendar!.id, memberId: chairMember.id });
    const stranger = await asNewMember(browser, { lastName: `Plain${ev.t}` });
    const chairContext = await browser.newContext();
    await signIn(chairContext, chairMember.email);
    const chairPage = await chairContext.newPage();
    try {
      for (const path of [`/events/${ev.id}`, `/events/${ev.id}/edit`]) {
        await stranger.page.goto(path);
        for (const name of [CANCEL, DELETE]) {
          await expect(
            control(stranger.page, name).filter({ visible: true }),
          ).toHaveCount(0);
        }
      }
      // Even the page's More actions menu, if there is one, has neither.
      await stranger.page.goto(`/events/${ev.id}`);
      const more = stranger.page
        .getByRole("button", { name: "More actions" })
        .filter({ visible: true });
      if (await more.count()) {
        await click(more.first());
        await expect(
          stranger.page.getByRole("menuitem", { name: CANCEL }),
        ).toHaveCount(0);
        await expect(
          stranger.page.getByRole("menuitem", { name: DELETE }),
        ).toHaveCount(0);
      }
      await shot(stranger.page, testInfo, "event-page-no-cancel-delete");

      await chairPage.goto(`/events/${ev.id}`);
      await click(
        chairPage
          .getByRole("button", { name: "More actions" })
          .filter({ visible: true })
          .first(),
      );
      await expect(
        chairPage.getByRole("menuitem", { name: CANCEL }),
      ).toBeVisible();
      await expect(
        chairPage.getByRole("menuitem", { name: DELETE }),
      ).toBeVisible();
    } finally {
      await stranger.context.close();
      await chairContext.close();
    }
  });
});

test("Confirm in a time field's list, Down and then Enter takes the highlighted time", async ({
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  const start = page.getByLabel("Start time");
  await start.fill("2am");
  await start.press("Enter");
  await expect(start).toHaveValue("2:00 AM");
  // Leave and come back, so the list opens on the time the field holds.
  await start.blur();
  await start.focus();
  await expect(
    page.getByRole("option", { name: "2:00 AM", exact: true }),
  ).toHaveAttribute("aria-selected", "true");

  await start.press("ArrowDown");
  await expect(
    page.getByRole("option", { name: "2:15 AM", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await start.press("Enter");
  await expect(start).toHaveValue("2:15 AM");
  await shot(page, testInfo, "time-chosen-with-the-keyboard");
});

test("Confirm on a phone an open time list is wholly inside the window and the page doesn't scroll sideways", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!isPhone(page), "Phone width");
  await signIn(context, SEEDED.exec);
  await openNew(page);
  const { width, height } = page.viewportSize()!;
  // A phone zooms out to fit a page that is too wide, so the page is held
  // against the screen's width rather than the window's reported one.
  const pageWidth = () =>
    page.evaluate(() => document.documentElement.scrollWidth);
  expect(await pageWidth(), "before the list opens").toBeLessThanOrEqual(width);

  await click(page.getByLabel("Start time"));
  const list = page
    .getByRole("listbox")
    .filter({ has: page.getByRole("option", { name: "2:45 PM" }) });
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  await shot(page, testInfo, "time-list-on-a-phone");
  expect.soft(await pageWidth(), "the page's width").toBeLessThanOrEqual(width);
  expect(box.x, "the list's left edge").toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, "the list's right edge").toBeLessThanOrEqual(width);
  expect(box.y, "the list's top").toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, "the list's bottom").toBeLessThanOrEqual(height);
});

test("Confirm after a typed time, Down and then Enter steps on from the time the field now holds", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  const start = page.getByLabel("Start time");
  await start.fill("5pm");
  await start.press("Enter");
  await expect(start).toHaveValue("5:00 PM");
  await start.press("ArrowDown");
  await start.press("Enter");
  await expect(start).toHaveValue("5:15 PM");
});

test("Confirm from a time between quarter hours, Down and Up take the next and the earlier quarter hour, and Enter alone keeps it", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  const start = page.getByLabel("Start time");
  /** Puts 2:07 PM in the field and comes back to it, so its list opens afresh. */
  const reopenAtSevenPast = async () => {
    await start.fill("2:07 PM");
    await start.press("Enter");
    await expect(start).toHaveValue("2:07 PM");
    await start.blur();
    await start.focus();
    await expect(start).toHaveAttribute("aria-expanded", "true");
  };

  await reopenAtSevenPast();
  await start.press("Enter");
  await expect(start).toHaveValue("2:07 PM");

  await reopenAtSevenPast();
  await start.press("ArrowDown");
  await start.press("Enter");
  await expect(start).toHaveValue("2:15 PM");

  await reopenAtSevenPast();
  await start.press("ArrowUp");
  await start.press("Enter");
  await expect(start).toHaveValue("2:00 PM");
});

// ---- two people editing one event ------------------------------------------------

const PLACE_FIELD = "Add a place, address or call link";
const CHANGED = "This changed while you had it open, so nothing was saved.";
const CHOOSE = "What you typed is still here. Choose which to keep.";
const NOTHING_SAVED = "Not saved yet.";

/** The part is where the keyboard is, or holds what is. */
async function expectFocus(part: Locator) {
  await expect
    .poll(() =>
      part.evaluate((el) => {
        const at = document.activeElement;
        if (!at || at === document.body || at.tagName === "MAIN") return false;
        return el.contains(at) || at.contains(el);
      }),
    )
    .toBe(true);
}

/** A status saying this, as what's read aloud after a choice does. */
const said = (page: Page, words: string) =>
  page.getByRole("status").filter({ hasText: words });

const toasts = (page: Page) =>
  page.getByRole("region", { name: /^Notifications/ }).getByRole("listitem");

/** Two officers, both on Edit event for the same new event. */
async function twoEditors(
  browser: Browser,
  over: Record<string, unknown> = {},
  { sameOfficer = false }: { sameOfficer?: boolean } = {},
) {
  const t = tag();
  const db = getDb();
  const first = await officer(`First${t}`, "edit-all-calendars");
  const second = await officer(`Second${t}`, "edit-all-calendars");
  const made = await createEvent(
    db,
    { memberId: await execId() },
    {
      title: `Shared ${t}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      locations: [{ text: "Room 1" }],
      attendCredit: [
        {
          requirementId: await makeRequirementNamed(`Service ${t}`),
          credit: "1h",
        },
      ],
      ...over,
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id as string;
  const openAs = async (email: string) => {
    const context = await browser.newContext();
    await signIn(context, email);
    const page = await context.newPage();
    await openEdit(page, id);
    return page;
  };
  const a = await openAs(first.email);
  const b = await openAs(sameOfficer ? first.email : second.email);
  const titleField = (page: Page) =>
    page.getByLabel("Title", { exact: true }).filter({ visible: true });
  const placeField = (page: Page) =>
    page.getByPlaceholder(PLACE_FIELD).filter({ visible: true }).first();
  const save = (page: Page) =>
    click(
      page
        .getByRole("button", { name: "Save changes" })
        .filter({ visible: true })
        .first(),
    );
  const saved = async (page: Page) => {
    await save(page);
    await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
  };
  const stored = async () => {
    const e = (await getEvent(db, id))!;
    return { title: e.title, places: e.locations.map((l) => l.text) };
  };
  const close = () => Promise.all([a.context().close(), b.context().close()]);
  return {
    t,
    id,
    a,
    b,
    firstName: `Pat First${t}`,
    firstId: first.id,
    titleField,
    placeField,
    save,
    saved,
    stored,
    close,
  };
}

test("Confirm one officer's new location and another's new title, from a form opened before it, both stay", async ({
  browser,
  viewport,
}, testInfo) => {
  // Save changes is used at both widths by the organiser who creates and then
  // edits an event.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const s = await twoEditors(browser);
  try {
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.titleField(s.b).fill(`Renamed ${s.t}`);
    await s.saved(s.b);
    await expect(
      s.b.getByRole("heading", { name: `Renamed ${s.t}`, level: 1 }),
    ).toBeVisible();
    await expect(
      MAIN(s.b).getByText("Dock 3").filter({ visible: true }).first(),
    ).toBeVisible();
    expect(await s.stored()).toEqual({
      title: `Renamed ${s.t}`,
      places: ["Dock 3"],
    });
    await shot(s.b, testInfo, "both-edits-kept");
  } finally {
    await s.close();
  }
});

for (const keep of ["Keep mine", "Use theirs"] as const) {
  test(`Confirm changing the location someone else just changed says who changed it, keeps what was typed, and ${keep} saves that location`, async ({
    browser,
  }, testInfo) => {
    const s = await twoEditors(browser);
    try {
      await s.placeField(s.a).fill("Dock 3");
      await s.saved(s.a);
      await s.placeField(s.b).fill("Annex");
      await s.titleField(s.b).fill(`Renamed ${s.t}`);
      await s.save(s.b);

      const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
      await expect(alert).toContainText(CHOOSE);
      await expect(alert).toContainText(
        `Location: ${s.firstName} changed it to Dock 3.`,
      );
      await expectFocus(alert);
      const theirs = alert.getByRole("button", {
        name: "Use theirs for Location",
        exact: true,
      });
      const mine = alert.getByRole("button", {
        name: "Keep mine for Location",
        exact: true,
      });
      await expect(theirs).toHaveText("Use theirs");
      await expect(mine).toHaveText("Keep mine");
      await expect(s.b).toHaveURL(/\/edit$/);
      await expect(s.placeField(s.b)).toHaveValue("Annex");
      await expect(s.titleField(s.b)).toHaveValue(`Renamed ${s.t}`);
      expect(await s.stored()).toEqual({
        title: `Shared ${s.t}`,
        places: ["Dock 3"],
      });
      await shot(s.b, testInfo, "changed-since-you-opened");
      await click(alert.getByRole("link", { name: "Location", exact: true }));
      await expect(s.placeField(s.b)).toBeFocused();

      const place = keep === "Keep mine" ? "Annex" : "Dock 3";
      await click(keep === "Keep mine" ? mine : theirs);
      await expect(s.placeField(s.b)).toHaveValue(place);
      const taken = `Location: now has ${s.firstName}'s change.`;
      // With the only row chosen as theirs, the flash says the same words.
      await expect(
        said(
          s.b,
          keep === "Keep mine"
            ? "Location keeps what you typed."
            : `now has ${s.firstName}'s change.`,
        ),
      ).not.toHaveCount(0);
      const status = s.b.getByRole("status").filter({ hasText: NOTHING_SAVED });
      await expect(status).toBeVisible();
      await expect(alert).toHaveCount(0);
      const left = s.b.getByRole("button", { name: /(for Location)$/ });
      if (keep === "Keep mine") {
        await expect(left).toHaveCount(0);
      } else {
        await expect(status).toContainText(taken);
        await expect(left).toHaveCount(1);
        await expect(left).toHaveAccessibleName("Put mine back for Location");
        await expect(left).toHaveText("Put mine back");
      }
      await expect(toasts(s.b)).toHaveCount(0);
      await s.saved(s.b);
      expect(await s.stored()).toEqual({
        title: `Renamed ${s.t}`,
        places: [place],
      });
    } finally {
      await s.close();
    }
  });
}

test("Confirm Put mine back brings back what was typed, even after the field was edited again, its row goes, and saving saves it", async ({
  browser,
}, testInfo) => {
  const s = await twoEditors(browser);
  try {
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.placeField(s.b).fill("Annex");
    await s.save(s.b);
    await click(
      s.b.getByRole("button", { name: "Use theirs for Location", exact: true }),
    );
    await expect(s.placeField(s.b)).toHaveValue("Dock 3");
    const status = s.b.getByRole("status").filter({ hasText: NOTHING_SAVED });
    await expect(status).toContainText(
      `Location: now has ${s.firstName}'s change.`,
    );
    await expectFocus(status);
    await expect(toasts(s.b)).toHaveCount(0);
    await shot(s.b, testInfo, "theirs-used");
    // This page was signed in by the test, so nothing else checks it.
    await checkAccessibility(s.b);

    await s.placeField(s.b).fill("Elsewhere");
    const back = s.b.getByRole("button", {
      name: "Put mine back for Location",
      exact: true,
    });
    await click(back);
    await expect(s.placeField(s.b)).toHaveValue("Annex");
    await expect(back).toHaveCount(0);
    await expect(status).not.toContainText("now has");
    await expect(said(s.b, "Location is back to what you typed.")).toHaveCount(
      1,
    );
    await expectFocus(status);
    await s.saved(s.b);
    expect((await s.stored()).places).toEqual(["Annex"]);
  } finally {
    await s.close();
  }
});

test("Confirm a row chosen as theirs stays under Not saved yet after a save that fails, and Put mine back still works", async ({
  browser,
}) => {
  const s = await twoEditors(browser);
  try {
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.placeField(s.b).fill("Annex");
    await s.save(s.b);
    await click(
      s.b.getByRole("button", { name: "Use theirs for Location", exact: true }),
    );
    const status = s.b.getByRole("status").filter({ hasText: NOTHING_SAVED });
    await expect(status).toBeVisible();

    // The connection drops as the form is sent.
    await s.b.route("**/*", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await s.save(s.b);
    await expect(toasts(s.b)).toContainText(
      "Couldn't save the event. Try again.",
    );
    await s.b.unroute("**/*");

    await expect(status).toContainText(
      `Location: now has ${s.firstName}'s change.`,
    );
    // By keyboard: the error toast can sit over the row on a narrow screen.
    await s.b
      .getByRole("button", {
        name: "Put mine back for Location",
        exact: true,
      })
      .press("Enter");
    await expect(s.placeField(s.b)).toHaveValue("Annex");
    await s.saved(s.b);
    expect((await s.stored()).places).toEqual(["Annex"]);
  } finally {
    await s.close();
  }
});

// ---- choosing and undoing by keyboard --------------------------------------------

/** Both changed the title and the location, and the second officer was refused. */
async function twoRefused(browser: Browser) {
  const s = await twoEditors(browser);
  await s.titleField(s.a).fill(`Theirs ${s.t}`);
  await s.placeField(s.a).fill("Dock 3");
  await s.saved(s.a);
  await s.titleField(s.b).fill(`Mine ${s.t}`);
  await s.placeField(s.b).fill("Annex");
  await s.save(s.b);
  const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
  const button = (name: string) =>
    s.b.getByRole("button", { name, exact: true });
  await expect(button("Use theirs for Title")).toBeVisible();
  const putBack = (part: string) => button(`Put mine back for ${part}`);
  const status = s.b.getByRole("status").filter({ hasText: NOTHING_SAVED });
  const theirs = (part: string) => `${part}: now has ${s.firstName}'s change.`;
  /** Focuses a row's button and presses Enter on it. */
  const press = async (name: string) => {
    await button(name).focus();
    await s.b.keyboard.press("Enter");
  };
  return {
    ...s,
    theirTitle: `Theirs ${s.t}`,
    myTitle: `Mine ${s.t}`,
    alert,
    button,
    putBack,
    status,
    theirs,
    press,
  };
}

test("Confirm from the keyboard, each choice moves focus to the next row still to choose, then to the flash, and says what it did", async ({
  browser,
}) => {
  const s = await twoRefused(browser);
  try {
    await s.press("Use theirs for Title");
    await expect(s.titleField(s.b)).toHaveValue(s.theirTitle);
    await expect(s.button("Use theirs for Location")).toBeFocused();
    await expect(said(s.b, `now has ${s.firstName}'s change.`)).toHaveCount(1);
    await expect(s.alert).toContainText(s.theirs("Title"));
    await expect(s.putBack("Title")).toHaveText("Put mine back");
    await expect(s.button("Use theirs for Title")).toHaveCount(0);
    await expect(s.button("Keep mine for Title")).toHaveCount(0);
    await expect(toasts(s.b)).toHaveCount(0);

    await s.press("Put mine back for Title");
    await expect(s.titleField(s.b)).toHaveValue(s.myTitle);
    await expect(said(s.b, "Title is back to what you typed.")).toHaveCount(1);
    await expect(s.putBack("Title")).toHaveCount(0);
    await expect(s.alert).not.toContainText("Title: now has");
    await expect(s.button("Use theirs for Location")).toBeFocused();
    await expect(s.placeField(s.b)).toHaveValue("Annex");

    await s.press("Keep mine for Location");
    await expect(said(s.b, "Location keeps what you typed.")).toHaveCount(1);
    await expectFocus(s.status);
    await expect(s.button("Keep mine for Location")).toHaveCount(0);
    await expect(s.placeField(s.b)).toHaveValue("Annex");
  } finally {
    await s.close();
  }
});

test("Confirm a held Enter chooses only the row it was pressed on", async ({
  browser,
}) => {
  const s = await twoRefused(browser);
  /** Enter held on a button, as far as the focus moving on and repeats after. */
  const hold = async (name: string) => {
    await s.button(name).focus();
    await s.b.keyboard.down("Enter");
    // Downs with no up between them are sent as repeats, and these land on the
    // row that focus has moved to.
    await expect(s.button("Use theirs for Location")).toBeFocused();
    for (let repeats = 0; repeats < 3; repeats++) {
      await s.b.keyboard.down("Enter");
    }
    await s.b.keyboard.up("Enter");
  };
  const locationUntouched = async () => {
    await expect(s.button("Use theirs for Location")).toBeFocused();
    await expect(s.button("Keep mine for Location")).toBeVisible();
    await expect(s.putBack("Location")).toHaveCount(0);
    await expect(s.placeField(s.b)).toHaveValue("Annex");
  };
  try {
    await hold("Use theirs for Title");
    await expect(s.putBack("Title")).toBeVisible();
    await expect(s.titleField(s.b)).toHaveValue(s.theirTitle);
    await locationUntouched();

    await hold("Put mine back for Title");
    await expect(s.putBack("Title")).toHaveCount(0);
    await expect(s.titleField(s.b)).toHaveValue(s.myTitle);
    await locationUntouched();
  } finally {
    await s.close();
  }
});

test("Confirm with both rows chosen as theirs, both stay under Not saved yet, and putting one back leaves the other", async ({
  browser,
}, testInfo) => {
  const s = await twoRefused(browser);
  try {
    await s.press("Use theirs for Title");
    await expect(s.button("Use theirs for Location")).toBeFocused();
    await s.b.keyboard.press("Enter");
    await expectFocus(s.status);
    await expect(s.status).toContainText(s.theirs("Title"));
    await expect(s.status).toContainText(s.theirs("Location"));
    await shot(s.b, testInfo, "both-theirs");

    await s.press("Put mine back for Title");
    await expect(s.titleField(s.b)).toHaveValue(s.myTitle);
    await expect(s.placeField(s.b)).toHaveValue("Dock 3");
    await expect(s.putBack("Title")).toHaveCount(0);
    await expect(s.putBack("Location")).toBeVisible();
    await expect(s.status).toContainText(s.theirs("Location"));
    await expectFocus(s.status);
  } finally {
    await s.close();
  }
});

test("Confirm two changed parts get a row each, a chosen row goes and focus moves on, and Save changes with a row still open saves nothing", async ({
  browser,
}, testInfo) => {
  const s = await twoEditors(browser);
  try {
    await s.titleField(s.a).fill(`Theirs ${s.t}`);
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.titleField(s.b).fill(`Mine ${s.t}`);
    await s.placeField(s.b).fill("Annex");
    await s.save(s.b);

    const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
    await expect(alert).toContainText(
      `Title: ${s.firstName} changed it to "Theirs ${s.t}".`,
    );
    await expect(alert).toContainText(
      `Location: ${s.firstName} changed it to Dock 3.`,
    );
    const button = (name: string) =>
      alert.getByRole("button", { name, exact: true });
    await expect(alert.getByRole("button")).toHaveCount(4);
    for (const words of ["Use theirs", "Keep mine"]) {
      await expect(button(`${words} for Title`)).toHaveAccessibleDescription(
        `Title: ${s.firstName} changed it to "Theirs ${s.t}".`,
      );
      await expect(button(`${words} for Location`)).toHaveAccessibleDescription(
        `Location: ${s.firstName} changed it to Dock 3.`,
      );
    }
    await shot(s.b, testInfo, "two-parts-changed");

    await click(button("Keep mine for Title"));
    await expect(button("Use theirs for Title")).toHaveCount(0);
    await expect(button("Keep mine for Title")).toHaveCount(0);
    await expect(button("Use theirs for Location")).toBeFocused();

    await s.save(s.b);
    await expectFocus(alert);
    await expect(button("Use theirs for Location")).toBeVisible();
    await expect(s.b).toHaveURL(/\/edit$/);
    expect(await s.stored()).toEqual({
      title: `Theirs ${s.t}`,
      places: ["Dock 3"],
    });

    await click(button("Keep mine for Location"));
    await expect(said(s.b, "Location keeps what you typed.")).toHaveCount(1);
    await expect(
      s.b.getByRole("status").filter({ hasText: NOTHING_SAVED }),
    ).toBeVisible();
    await expect(alert).toHaveCount(0);
    await s.saved(s.b);
    expect(await s.stored()).toEqual({
      title: `Mine ${s.t}`,
      places: ["Annex"],
    });
  } finally {
    await s.close();
  }
});

for (const keep of ["Keep this", "Use that"] as const) {
  test(`Confirm an officer's own change from another window is named as theirs, and ${keep} saves the chosen limit`, async ({
    browser,
    viewport,
  }) => {
    // Keep mine and Use theirs are used at both widths by the changed-location
    // case.
    test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
    const s = await twoEditors(browser, {}, { sameOfficer: true });
    try {
      const limit = (page: Page) =>
        page
          // The label goes on to "(Optional)"; a row's button only ends with it.
          .getByLabel(/^Attendance limit/)
          .filter({ visible: true });
      await limit(s.a).fill("20");
      await s.saved(s.a);
      await limit(s.b).fill("25");
      await s.save(s.b);

      const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
      await expect(alert).toContainText(
        "Attendance limit: You changed it to 20 in another window.",
      );
      for (const words of ["Use that", "Keep this"]) {
        await expect(
          alert.getByRole("button", { name: new RegExp(`^${words}`) }),
        ).toHaveText(words);
      }
      await click(alert.getByRole("button", { name: new RegExp(`^${keep}`) }));
      if (keep === "Use that") {
        await expect(
          s.b.getByRole("status").filter({ hasText: NOTHING_SAVED }),
        ).toContainText("Attendance limit: now has your other change.");
        await expect(
          s.b.getByRole("button", { name: /^Put this back/ }),
        ).toHaveText("Put this back");
      }
      const chosen = keep === "Keep this" ? 25 : 20;
      await expect(limit(s.b)).toHaveValue(String(chosen));
      await s.saved(s.b);
      expect((await getEvent(getDb(), s.id))!.attendanceLimit).toBe(chosen);
    } finally {
      await s.close();
    }
  });
}

test("Confirm changing only the title from a form that still says everyone keeps the event limited to whom someone else chose", async ({
  browser,
  viewport,
}, testInfo) => {
  // The group picker and Save changes are used at both widths by the organiser
  // who chooses who can see and sign up.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const name = `Limit ${tag()}`;
  const [group] = await getDb().insert(groups).values({ name }).returning();
  const s = await twoEditors(browser);
  try {
    await choose(audienceSelect(s.a, "Visibility"), "Only some people");
    await pickAudience(s.a, 0, name);
    await s.saved(s.a);

    await s.titleField(s.b).fill(`Renamed ${s.t}`);
    await s.saved(s.b);
    const event = (await getEvent(getDb(), s.id))!;
    expect(event.title).toBe(`Renamed ${s.t}`);
    expect(event.whoCanSee).toMatchObject({ groupIds: [group!.id] });
    await shot(s.b, testInfo, "limit-kept");
  } finally {
    await s.close();
  }
});

test("Confirm the event form refuses the same requirement on two rows of one list, under the second row, and saves once it's changed", async ({
  context,
  page,
}, testInfo) => {
  // Add credit and Create event are used at both widths by the organiser who
  // creates an event.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const title = `Twice ${t}`;
  const service = `Service ${t}`;
  const meetings = `Meetings ${t}`;
  await makeRequirementNamed(service);
  await makeRequirementNamed(meetings);
  await openNew(page);
  await page.getByLabel("Title").fill(title);
  const attending = list(page, "Credit for attending");
  await fillRow(page, "Credit for attending", 0, service, "2h");
  await click(attending.getByRole("button", { name: "Add credit" }));
  await fillRow(page, "Credit for attending", 1, service, "1h");
  const create = page
    .getByRole("button", { name: "Create event" })
    .filter({ visible: true })
    .first();
  await click(create);

  const rows = attending.getByRole("listitem");
  const twice = "This requirement is already on the list. Choose another one.";
  await expect(rows.nth(1).getByText(twice)).toBeVisible();
  await expect(rows.nth(0).getByText(twice)).toHaveCount(0);
  await expect(page).toHaveURL(/\/events\/new$/);
  const saved = async () =>
    (await getDb().$client.query("select 1 from events where title = $1", [
      title,
    ]))!.rows.length;
  expect(await saved()).toBe(0);
  await shot(page, testInfo, "requirement-listed-twice");

  await choose(attending.getByLabel("Requirement").nth(1), meetings);
  await click(create);
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  expect(await saved()).toBe(1);
});

// ---- parts filled in beside the rows, and the toasts ------------------------------

/** Everything the Edit event form sends for a new event with these choices. */
async function formValues(t: string) {
  const service = await makeRequirementNamed(`Service ${t}`);
  return {
    service,
    values: {
      title: `Shared ${t}`,
      starts: "2030-03-02T14:00",
      ends: "2030-03-02T16:00",
      allDay: false,
      locations: [{ text: "Room 1" }],
      description: "",
      attendCredit: [{ requirementId: service, credit: "1h" }],
      driverCredit: [],
      organiserId: await execId(),
      chairIds: [],
      chairCredits: [],
      volunteerChairs: null,
      attendanceLimit: null,
      signUpsOpen: null,
      signUpsLock: null,
      whoCanSee: "everyone",
      whoCanSignUp: "everyone-who-can-see",
      checkInOpens: "30-before-start",
      checkInCloses: "at-end",
      offersTypedCode: false,
      reminder: "evening-before",
    } as Record<string, unknown>,
  };
}

/** A save by this member from a form that showed `shows` just now. */
async function saveAs(
  memberId: string,
  id: string,
  shows: Record<string, unknown>,
  changes: Record<string, unknown>,
) {
  const r = await updateEvent(
    getDb(),
    { memberId },
    { ...shows, ...changes, id, loaded: { at: now().getTime(), ...shows } },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

test("Confirm a part someone else changed that was left alone fills in beside the rows, and is still listed after the last choice", async ({
  browser,
}, testInfo) => {
  const s = await twoEditors(browser);
  try {
    await s.titleField(s.a).fill(`Theirs ${s.t}`);
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.placeField(s.b).fill("Annex");
    await s.save(s.b);

    const latest = "These also show the latest: Title";
    const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
    await expect(alert).toContainText(latest);
    await expect(
      alert.getByRole("link", { name: "Title", exact: true }),
    ).toBeVisible();
    await expect(s.titleField(s.b)).toHaveValue(`Theirs ${s.t}`);
    await shot(s.b, testInfo, "also-shows-the-latest");

    await click(alert.getByRole("button", { name: "Keep mine for Location" }));
    await expect(said(s.b, "Location keeps what you typed.")).toHaveCount(1);
    const status = s.b.getByRole("status").filter({ hasText: NOTHING_SAVED });
    await expect(status).toContainText(latest);
    await click(status.getByRole("link", { name: "Title", exact: true }));
    await expect(s.titleField(s.b)).toBeFocused();
  } finally {
    await s.close();
  }
});

test("Confirm a part two other people changed says Someone else, and Use theirs says the location now has the other change", async ({
  browser,
  viewport,
}) => {
  // Keep mine and Use theirs are used at both widths by the changed-location
  // case.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const t = tag();
  const { values } = await formValues(t);
  const s = await twoEditors(browser, values);
  try {
    await saveAs(await execId(), s.id, values, { title: `Third ${t}` });
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.placeField(s.b).fill("Annex");
    await s.save(s.b);

    const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
    await expect(alert).toContainText(
      "Location: Someone else changed it to Dock 3.",
    );
    await click(alert.getByRole("button", { name: "Use theirs for Location" }));
    await expect(
      s.b.getByRole("status").filter({ hasText: NOTHING_SAVED }),
    ).toContainText("Location: now has the other change.");
    await expect(
      s.b.getByRole("button", {
        name: "Put mine back for Location",
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    await s.close();
  }
});

test("Confirm Use theirs raises no toast, and the rows it leaves go with the save", async ({
  browser,
  viewport,
}) => {
  // Keep mine and Use theirs are used at both widths by the changed-location
  // case.
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const s = await twoEditors(browser);
  try {
    await s.titleField(s.a).fill(`Theirs ${s.t}`);
    await s.placeField(s.a).fill("Dock 3");
    await s.saved(s.a);
    await s.titleField(s.b).fill(`Mine ${s.t}`);
    await s.placeField(s.b).fill("Annex");
    await s.save(s.b);

    for (const name of ["Title", "Location"]) {
      await s.b
        .getByRole("button", { name: `Use theirs for ${name}` })
        .press("Enter");
    }
    const back = s.b.getByRole("button", { name: /^Put mine back for / });
    await expect(back).toHaveCount(2);
    await expect(
      s.b.getByRole("status").filter({ hasText: NOTHING_SAVED }),
    ).toBeVisible();
    await expect(toasts(s.b)).toHaveCount(0);
    await s.saved(s.b);
    await expect(back).toHaveCount(0);
    await expect(s.b.getByText(NOTHING_SAVED)).toHaveCount(0);
    expect(await s.stored()).toEqual({
      title: `Theirs ${s.t}`,
      places: ["Dock 3"],
    });
  } finally {
    await s.close();
  }
});

// ---- the main requirement changed on an event someone has since limited ----------

for (const ending of ["Keep mine", "Use theirs", "Put mine back"] as const) {
  test(`Confirm changing only the main requirement of an event someone has since limited asks who it's for, and ${ending === "Put mine back" ? "Use theirs then Put mine back" : ending} saves that choice`, async ({
    browser,
    viewport,
  }, testInfo) => {
    // Keep mine and Use theirs are used at both widths by the changed-location
    // case. Put mine back is used at both widths by the case that edits the
    // field again first.
    test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
    const t = tag();
    const { values, service } = await formValues(t);
    const next = `Fellowship ${t}`;
    const nextId = await makeRequirementNamed(next);
    const [group] = await getDb()
      .insert(groups)
      .values({ name: `Limit ${t}` })
      .returning();
    const s = await twoEditors(browser, values);
    try {
      await saveAs(s.firstId, s.id, values, {
        whoCanSee: {
          accountTypeIds: [],
          groupIds: [group!.id],
          positionIds: [],
        },
      });
      const who = audienceSelect(s.b, "Visibility");
      const requirement = list(s.b, "Credit for attending")
        .getByLabel("Requirement")
        .first();
      await choose(requirement, next);
      await s.save(s.b);

      const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
      await expect(alert).toContainText(
        `Audience: ${s.firstName} changed it. Visibility:`,
      );
      await expect(who).toContainText("Everyone");
      const unsaved = (await getEvent(getDb(), s.id))!;
      expect(unsaved.attendCredit[0]!.requirementId).toBe(service);
      await shot(s.b, testInfo, "limited-before-new-requirement");

      const use = ending === "Keep mine" ? "Keep mine" : "Use theirs";
      await click(alert.getByRole("button", { name: `${use} for Audience` }));
      if (ending === "Put mine back") {
        await click(
          s.b.getByRole("button", { name: "Put mine back for Audience" }),
        );
      }
      await s.saved(s.b);
      const event = (await getEvent(getDb(), s.id))!;
      expect(event.attendCredit[0]!.requirementId).toBe(nextId);
      if (ending === "Use theirs") {
        expect(event.whoCanSee).toMatchObject({ groupIds: [group!.id] });
      } else {
        expect(event.whoCanSee).toBe("everyone");
      }
    } finally {
      await s.close();
    }
  });
}

// ---- every part of the form changed by both -------------------------------------

type PartEntry =
  | {
      /** The part's name on its row. */
      name: string;
      /** What the first officer saves. */
      theirs: Record<string, unknown>;
      /** The second officer's choice, made on the form. */
      enter: (page: Page) => Promise<unknown>;
      /** The part as the database has it. */
      read: () => Promise<unknown>;
      saved: { theirs: unknown; mine: unknown };
    }
  | {
      /** A part two people can't clash on, so it never gets a row. */
      noRow: string;
      why: string;
      theirs: Record<string, unknown>;
      enter: (page: Page) => Promise<unknown>;
      read: () => Promise<unknown>;
      saved: unknown;
    };

/** An event, and for each part of its form one officer's value and another's. */
async function everyPart(browser: Browser) {
  const t = tag();
  const db = getDb();
  const { values, service } = await formValues(t);
  // The pickers list members who can sign in.
  const person = (lastName: string) => makeMember({ lastName, signIn: true });
  const organisers = [
    await person(`Orgtheirs${t}`),
    await person(`Orgmine${t}`),
  ];
  const chairs = [
    await person(`Chairtheirs${t}`),
    await person(`Chairmine${t}`),
  ];
  const [theirGroup, myGroup] = await db
    .insert(groups)
    .values([{ name: `Theirgroup ${t}` }, { name: `Mygroup ${t}` }])
    .returning();
  const limited = (id: string) => ({
    accountTypeIds: [],
    groupIds: [id],
    positionIds: [],
  });
  const { timeZone } = await getChapterSettings(db);
  const wall = (d: Date | null) =>
    d && formatChapterTime(d, timeZone, "yyyy-MM-dd HH:mm");
  // Next month's 15th, which the date picker reaches in one press.
  const [year, month] = chapterToday(timeZone).split("-").map(Number);
  const lock = new Date(Date.UTC(year!, month!, 15, 12));

  const s = await twoEditors(browser, values);
  const row = async () =>
    (await db.select().from(events).where(eq(events.id, s.id)))[0]!;
  const event = async () => (await getEvent(db, s.id))!;
  const credit = async (of: "attendCredit" | "driverCredit") =>
    (await event())[of].map((c) => c.amount);

  const parts: Record<EventPart, PartEntry> = {
    title: {
      name: "Title",
      theirs: { title: `Theirs ${t}` },
      enter: (page) => s.titleField(page).fill(`Mine ${t}`),
      read: async () => (await row()).title,
      saved: { theirs: `Theirs ${t}`, mine: `Mine ${t}` },
    },
    times: {
      name: "Date and time",
      theirs: { starts: "2030-03-02T18:00", ends: "2030-03-02T20:00" },
      enter: async (page) => {
        for (const [label, time] of [
          ["Start time", "9:00 AM"],
          ["End time", "11:00 AM"],
        ] as const) {
          const field = page.getByLabel(label).filter({ visible: true });
          await field.fill(time);
          await field.press("Enter");
        }
      },
      read: async () => {
        const e = await row();
        return [wall(e.startsAt), wall(e.endsAt)];
      },
      saved: {
        theirs: ["2030-03-02 18:00", "2030-03-02 20:00"],
        mine: ["2030-03-02 09:00", "2030-03-02 11:00"],
      },
    },
    locations: {
      name: "Location",
      theirs: { locations: [{ text: "Dock 3" }] },
      enter: (page) => s.placeField(page).fill("Annex"),
      read: async () => (await event()).locations.map((l) => l.text),
      saved: { theirs: ["Dock 3"], mine: ["Annex"] },
    },
    description: {
      name: "Description",
      theirs: { description: "<p>Bring water</p>" },
      enter: (page) =>
        page.getByRole("textbox", { name: "Description" }).fill("Bring gloves"),
      read: async () => (await event()).descriptionHtml,
      // Text typed into an empty editor has no paragraph around it.
      saved: { theirs: "<p>Bring water</p>", mine: "Bring gloves" },
    },
    attendCredit: {
      name: "Credit for attending",
      theirs: { attendCredit: [{ requirementId: service, credit: "2h" }] },
      enter: (page) =>
        list(page, "Credit for attending")
          .getByLabel("Credit", { exact: true })
          .first()
          .fill("3h"),
      read: () => credit("attendCredit"),
      saved: { theirs: [120], mine: [180] },
    },
    driverCredit: {
      name: "Credit for drivers",
      theirs: { driverCredit: [{ requirementId: service, credit: "4h" }] },
      enter: async (page) => {
        await click(
          list(page, "Credit for drivers").getByRole("button", {
            name: "Add credit",
          }),
        );
        await fillRow(page, "Credit for drivers", 0, `Service ${t}`, "5h");
      },
      read: () => credit("driverCredit"),
      saved: { theirs: [240], mine: [300] },
    },
    organiser: {
      name: "Organiser",
      theirs: { organiserId: organisers[0]!.id },
      enter: async (page) => {
        // It starts as whoever made the event, and takes typing once cleared.
        await click(
          page
            .getByRole("combobox", { name: "Organiser", exact: true })
            .getByRole("button", { name: /^Clear / }),
        );
        await pickPerson(page, "Organiser", `Orgmine${t}`);
      },
      read: async () => (await row()).organiserMemberId,
      saved: { theirs: organisers[0]!.id, mine: organisers[1]!.id },
    },
    chairs: {
      name: "Event chairs",
      theirs: { chairIds: [chairs[0]!.id] },
      enter: (page) => pickPerson(page, "Event chairs", `Chairmine${t}`),
      read: async () => (await event()).chairIds,
      saved: { theirs: [chairs[0]!.id], mine: [chairs[1]!.id] },
    },
    volunteerChairs: {
      name: "Volunteer to chair",
      theirs: { volunteerChairs: 3 },
      enter: async (page) => {
        await page
          .getByRole("checkbox", { name: "Let members volunteer to chair" })
          .check();
        await page.locator("#event-volunteerChairs").fill("4");
      },
      read: async () => (await row()).volunteerChairs,
      saved: { theirs: 3, mine: 4 },
    },
    attendanceLimit: {
      name: "Attendance limit",
      theirs: { attendanceLimit: 20 },
      enter: (page) =>
        page
          .getByLabel("Attendance limit")
          .filter({ visible: true })
          .fill("25"),
      read: async () => (await row()).attendanceLimit,
      saved: { theirs: 20, mine: 25 },
    },
    signUps: {
      name: "Sign-ups",
      theirs: { signUpsOpen: "2030-02-01T09:00" },
      enter: async (page) => {
        await click(page.getByRole("button", { name: /^Sign-ups lock date/ }));
        await click(page.getByRole("button", { name: "Next month" }));
        await click(
          page.getByRole("button", {
            name: formatChapterTime(lock, "UTC", "EEE, MMM d"),
            exact: true,
          }),
        );
      },
      read: async () => {
        const e = await row();
        return [wall(e.signUpsOpenAt), wall(e.signUpsLockAt)];
      },
      saved: {
        theirs: ["2030-02-01 09:00", null],
        mine: [null, `${lock.toISOString().slice(0, 10)} 17:00`],
      },
    },
    audience: {
      name: "Audience",
      theirs: { whoCanSee: limited(theirGroup!.id) },
      enter: async (page) => {
        await choose(audienceSelect(page, "Visibility"), "Only some people");
        await pickAudience(page, 0, myGroup!.name);
      },
      read: async () => {
        const see = (await event()).whoCanSee;
        return see === "everyone" ? see : see.groupIds;
      },
      saved: { theirs: [theirGroup!.id], mine: [myGroup!.id] },
    },
    checkIn: {
      name: "Check-in",
      theirs: { checkInOpens: "at-start", checkInCloses: "30-before-end" },
      enter: (page) =>
        choose(
          page.getByRole("combobox", { name: "Check-in closes" }),
          /^Halfway through/,
        ),
      read: async () => {
        const e = await row();
        return [e.checkInOpens, e.checkInCloses];
      },
      saved: {
        theirs: ["at-start", "30-before-end"],
        mine: ["30-before-start", "halfway"],
      },
    },
    typedCode: {
      noRow: "Typed code",
      why: "It's on or off, so two people who both change it choose the same.",
      theirs: { offersTypedCode: true },
      enter: (page) =>
        page
          .getByRole("checkbox", { name: /^Members can type the code/ })
          .check(),
      read: async () => (await row()).offersTypedCode,
      saved: true,
    },
    reminder: {
      name: "Reminder",
      theirs: { reminder: "2-hours-before" },
      enter: (page) =>
        choose(
          page.getByRole("combobox", { name: "Reminder" }),
          /^24 hours before/,
        ),
      read: async () => (await row()).reminder,
      saved: { theirs: "2-hours-before", mine: "24-hours-before" },
    },
  };

  /** Both change every part, and the second officer is refused. */
  const clash = async () => {
    const all = Object.values(parts);
    await saveAs(
      s.firstId,
      s.id,
      values,
      Object.assign({}, ...all.map((p) => p.theirs)),
    );
    for (const p of all) await p.enter(s.b);
    await s.save(s.b);
    const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
    await expect(alert).toBeVisible();
    for (const p of all) {
      if ("noRow" in p) {
        await expect(alert).not.toContainText(`${p.noRow}:`);
        await expect(
          alert.getByRole("button", { name: new RegExp(`for ${p.noRow}$`) }),
        ).toHaveCount(0);
        continue;
      }
      for (const words of ["Use theirs", "Keep mine"]) {
        await expect(
          alert.getByRole("button", {
            name: `${words} for ${p.name}`,
            exact: true,
          }),
        ).toBeVisible();
      }
    }
    const rows = all.filter((p) => !("noRow" in p)).length;
    await expect(alert.getByRole("button")).toHaveCount(rows * 2);
  };
  /** Presses a row's button for every part that has a row, then saves. */
  const chooseAll = async (
    words: "Use theirs" | "Keep mine",
    putBack = false,
  ) => {
    for (const p of Object.values(parts)) {
      if ("noRow" in p) continue;
      await s.b
        .getByRole("button", { name: `${words} for ${p.name}`, exact: true })
        .press("Enter");
      if (putBack) {
        await s.b
          .getByRole("button", {
            name: `Put mine back for ${p.name}`,
            exact: true,
          })
          .press("Enter");
      }
    }
    await expect(
      s.b.getByRole("status").filter({ hasText: NOTHING_SAVED }),
    ).toBeVisible();
    await s.saved(s.b);
  };
  /** Every part as the database has it, beside what it should be. */
  const expectSaved = async (whose: "theirs" | "mine") => {
    const got: Record<string, unknown> = {};
    const want: Record<string, unknown> = {};
    for (const [part, p] of Object.entries(parts)) {
      got[part] = await p.read();
      want[part] = "noRow" in p ? p.saved : p.saved[whose];
    }
    expect(got).toEqual(want);
  };
  return { clash, chooseAll, expectSaved, close: s.close };
}

for (const { title, words, putBack, whose } of [
  {
    title: "Keep mine on every row saves the second officer's every part",
    words: "Keep mine",
    putBack: false,
    whose: "mine",
  },
  {
    title: "Use theirs on every row saves the first officer's every part",
    words: "Use theirs",
    putBack: false,
    whose: "theirs",
  },
  {
    title:
      "Use theirs then Put mine back on every row saves the second officer's every part",
    words: "Use theirs",
    putBack: true,
    whose: "mine",
  },
] as const) {
  test(`Confirm with every part changed by two officers, ${title}`, async ({
    browser,
    page,
  }) => {
    // Long, and the rows work the same at both widths.
    test.skip(isPhone(page), "Desktop only");
    test.slow();
    const s = await everyPart(browser);
    try {
      await s.clash();
      await s.chooseAll(words, putBack);
      await s.expectSaved(whose);
    } finally {
      await s.close();
    }
  });
}

// ---- an audience holding deleted groups ------------------------------------------

/** An event limited to two new groups, this many of them deleted since. */
async function limitedEvent(deleted: 1 | 2) {
  const t = tag();
  const db = getDb();
  const made = await db
    .insert(groups)
    .values([{ name: `Kept ${t}` }, { name: `Gone ${t}` }])
    .returning();
  const [live] = await db
    .insert(groups)
    .values({ name: `Added ${t}` })
    .returning();
  const id = await makeAudienceEvent({
    title: `Deleted choices ${t}`,
    whoCanSee: { groupIds: made.map((g) => g.id) },
  });
  for (const g of made.slice(2 - deleted)) {
    await db
      .update(groups)
      .set({ deletedAt: new Date() })
      .where(eq(groups.id, g.id));
  }
  const stored = async () =>
    (await db.select().from(events).where(eq(events.id, id)))[0]!;
  return { t, id, kept: made[0]!, live: live!, stored };
}

/** Save changes, then the event's page: nothing held the save back. */
async function saveEdit(page: Page, id: string) {
  await click(
    page
      .getByRole("button", { name: "Save changes" })
      .filter({ visible: true })
      .first(),
  );
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
}

test("Confirm adding a group to an event limited to two, one of them since deleted, saves it for the two live groups", async ({
  context,
  page,
}, testInfo) => {
  // The group picker and Save changes are used at both widths by the organiser
  // who chooses who can see and sign up.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const s = await limitedEvent(1);
  await openEdit(page, s.id);
  await pickAudience(page, 0, s.live.name);
  await saveEdit(page, s.id);
  const see = (await s.stored()).whoCanSee!;
  expect([...see.groupIds!].sort()).toEqual([s.kept.id, s.live.id].sort());
  await shot(page, testInfo, "added-beside-a-deleted-group");
});

test("Confirm an event whose chosen groups were all deleted can be renamed without choosing anybody, stays limited, and saves a live choice", async ({
  context,
  page,
}, testInfo) => {
  // The group picker and Save changes are used at both widths by the organiser
  // who chooses who can see and sign up.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const s = await limitedEvent(2);
  const before = (await s.stored()).whoCanSee;
  await openEdit(page, s.id);
  await page.getByLabel("Title").filter({ visible: true }).fill(`New ${s.t}`);
  await saveEdit(page, s.id);
  const renamed = await s.stored();
  expect(renamed.title).toBe(`New ${s.t}`);
  expect(renamed.whoCanSee).toEqual(before);

  await openEdit(page, s.id);
  await pickAudience(page, 0, s.live.name);
  await saveEdit(page, s.id);
  expect((await s.stored()).whoCanSee).toMatchObject({
    groupIds: [s.live.id],
  });
  await shot(page, testInfo, "all-choices-deleted");
});

// ---- check-in that no longer fits ------------------------------------------------

for (const alsoMoved of [false, true]) {
  test(`Confirm shortening an event after someone set a check-in close that only fits a long one${alsoMoved ? " and moved it" : ""} is refused, shows their choice with its error, and saves once a time fits`, async ({
    browser,
    viewport,
  }, testInfo) => {
    // Save changes is used at both widths by the organiser who creates and then
    // edits an event.
    test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
    const s = await twoEditors(browser, { ends: "2030-03-02T17:00" });
    try {
      const closes = (page: Page) =>
        page.getByRole("combobox", { name: "Check-in closes" });
      const endTime = s.b.getByLabel("End time").filter({ visible: true });
      const stored = async () => {
        const [e] = await getDb()
          .select()
          .from(events)
          .where(eq(events.id, s.id));
        return {
          title: e!.title,
          minutes: (e!.endsAt.getTime() - e!.startsAt.getTime()) / 60_000,
          closes: e!.checkInCloses,
        };
      };

      await choose(closes(s.a), /^1 hour before the end/);
      if (alsoMoved) await s.placeField(s.a).fill("Dock 3");
      await s.saved(s.a);

      await endTime.fill("3:00 PM");
      await endTime.press("Enter");
      await s.titleField(s.b).fill(`Short ${s.t}`);
      await s.save(s.b);

      const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
      await expect(alert).toContainText(
        alsoMoved
          ? "What you typed is still here. These now show the latest: Location, Check-in"
          : "What you typed is still here. This now shows the latest: Check-in",
      );
      for (const name of alsoMoved ? ["Location", "Check-in"] : ["Check-in"]) {
        await expect(
          alert.getByRole("link", { name, exact: true }),
        ).toBeVisible();
      }
      if (alsoMoved) await expect(s.placeField(s.b)).toHaveValue("Dock 3");
      await expect(
        alert.getByRole("link", { name: /Choose a (time|later time)/ }),
      ).toBeVisible();
      await expect(alert.getByRole("button")).toHaveCount(0);
      await expect(closes(s.b)).toContainText("1 hour before the end");
      await expect(closes(s.b)).toHaveAttribute("aria-invalid", "true");
      await expect(
        s.b.getByText(/Choose a (time|later time)/).first(),
      ).toBeVisible();
      await expect(s.titleField(s.b)).toHaveValue(`Short ${s.t}`);
      await expect(endTime).toHaveValue("3:00 PM");
      await expect(s.b).toHaveURL(/\/edit$/);
      expect(await stored()).toEqual({
        title: `Shared ${s.t}`,
        minutes: 180,
        closes: "1h-before-end",
      });
      await shot(s.b, testInfo, "check-in-no-longer-fits");

      await choose(closes(s.b), /^Halfway through/);
      await s.saved(s.b);
      expect(await stored()).toEqual({
        title: `Short ${s.t}`,
        minutes: 60,
        closes: "halfway",
      });
    } finally {
      await s.close();
    }
  });
}

// ---- a group made after the form opened ------------------------------------------

for (const keep of ["Keep mine", "Use theirs"] as const) {
  test(`Confirm limiting an event that someone limited to a group made since the form opened names that group, and ${keep} saves without a second refusal`, async ({
    browser,
    viewport,
  }, testInfo) => {
    // The group picker and Save changes are used at both widths by the
    // organiser who chooses who can see and sign up. Keep mine and Use theirs
    // are used at both widths by the changed-location case.
    test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
    const t = tag();
    const db = getDb();
    const group = async (name: string) =>
      (await db.insert(groups).values({ name }).returning())[0]!;
    const older = await group(`Older ${t}`);
    const s = await twoEditors(browser);
    try {
      // Made after both forms opened, so only a fresh one offers it.
      const newer = await group(`Newer ${t}`);
      await s.a.reload();
      await choose(audienceSelect(s.a, "Visibility"), "Only some people");
      await pickAudience(s.a, 0, newer.name);
      await s.saved(s.a);

      await choose(audienceSelect(s.b, "Visibility"), "Only some people");
      await pickAudience(s.b, 0, older.name);
      await s.titleField(s.b).fill(`Renamed ${s.t}`);
      await s.save(s.b);

      const alert = s.b.getByRole("alert").filter({ hasText: CHANGED });
      await expect(alert).toContainText(
        `Audience: ${s.firstName} changed it. Visibility:`,
      );
      await expect(alert).toContainText(newer.name);
      await click(
        alert.getByRole("button", {
          name: `${keep} for Audience`,
          exact: true,
        }),
      );

      const chosen = keep === "Keep mine" ? older : newer;
      const dropped = keep === "Keep mine" ? newer : older;
      await expect(
        s.b.getByRole("button", { name: `Remove ${chosen.name}` }),
      ).toBeVisible();
      await expect(
        s.b.getByRole("button", { name: `Remove ${dropped.name}` }),
      ).toHaveCount(0);
      await shot(s.b, testInfo, "group-made-since");

      await s.saved(s.b);
      const event = (await getEvent(db, s.id))!;
      expect(event.title).toBe(`Renamed ${s.t}`);
      expect(event.whoCanSee).toMatchObject({ groupIds: [chosen.id] });
    } finally {
      await s.close();
    }
  });
}

// ---- the chapter's public Google calendar -------------------------------------

const HIDES_IN_HQ =
  "This only hides it in the app. People outside the chapter can still see its title, time, place and description on the chapter's public Google calendar.";
const HIDE_THERE_TOO =
  "To hide it there too, choose a calendar only some people can see.";
const ANY_HIDES_IN_APP = /This only hides it in the app\./;
const KEPT_FROM_OUTSIDE =
  "People outside the chapter can't see it, because it was on a calendar only some people can see.";
const WILL_BE_SEEN =
  "People outside the chapter will see its title, time, place and description on the public Google calendar.";
const ASK_TITLE = "Let people outside the chapter see this event?";
const ASK_BODY =
  "Its title, time, place and description go on the chapter's public Google calendar. Until now, only some people could see it.";
const ASK_SAVE = "Save and show outside the chapter";
const CHOSEN = "Only the account types, groups and positions you choose.";

/** A chapter calendar for everyone, and one only a new group can see. */
async function openAndLimitedCalendars(t: string) {
  const db = getDb();
  const [open, limited] = await db
    .insert(calendars)
    .values([
      { name: `Open ${t}`, color: "blue" },
      { name: `Limited ${t}`, color: "green" },
    ])
    .returning();
  const [group] = await db
    .insert(groups)
    .values({ name: `Few ${t}` })
    .returning();
  await db
    .insert(calendarAudiences)
    .values({ calendarId: limited!.id, groupId: group!.id });
  return {
    open: open!,
    limited: limited!,
    remove: () =>
      db
        .delete(calendars)
        .where(inArray(calendars.id, [open!.id, limited!.id])),
  };
}

const formSays = (page: Page, sentence: string) =>
  MAIN(page)
    .getByText(sentence, { exact: true })
    .filter({ visible: true })
    .first();

const whoCanSee = (page: Page) => audienceSelect(page, "Visibility");

async function onlySomePeople(page: Page) {
  await choose(whoCanSee(page), "Only some people");
  await expect(formSays(page, CHOSEN)).toBeVisible();
}

async function everyoneInTheChapter(page: Page) {
  await choose(whoCanSee(page), "Everyone in the chapter");
  await expect(formSays(page, CHOSEN)).toHaveCount(0);
}

const save = (page: Page) =>
  click(page.getByRole("button", { name: "Save changes" }));

const eventPage = (page: Page, title: string) =>
  page.getByRole("heading", { name: title, level: 1 });

const question = (page: Page) =>
  page
    .getByRole("dialog", { name: ASK_TITLE })
    .or(page.getByRole("alertdialog", { name: ASK_TITLE }));

test("Confirm choosing Only some people for an event on a calendar for everyone says it only hides it in the app and how to hide it outside the chapter too", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  const whole = `${HIDES_IN_HQ} ${HIDE_THERE_TOO}`;
  try {
    const onOpen = await makeAudienceEvent({
      title: `Open social ${t}`,
      calendarId: c.open.id,
    });
    const onLimited = await makeAudienceEvent({
      title: `Small social ${t}`,
      calendarId: c.limited.id,
    });

    await openEdit(page, onOpen);
    await expect(whoCanSee(page)).toContainText("Everyone in the chapter");
    await expect(MAIN(page).getByText(ANY_HIDES_IN_APP)).toHaveCount(0);
    await onlySomePeople(page);
    await expect(formSays(page, whole)).toBeVisible();
    await shot(page, testInfo, "only-hides-in-hq");
    await everyoneInTheChapter(page);
    await expect(MAIN(page).getByText(ANY_HIDES_IN_APP)).toHaveCount(0);

    await openEdit(page, onLimited);
    await onlySomePeople(page);
    await expect(MAIN(page).getByText(ANY_HIDES_IN_APP)).toHaveCount(0);
  } finally {
    await c.remove();
  }
});

test("Confirm someone who can't choose a calendar only some people can see is told Only some people hides the event only in HQ, without being told to choose one", async ({
  browser,
  viewport,
}, testInfo) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  test.skip(isWide(viewport), SAME_AT_ANY_WIDTH);
  const t = tag();
  const editor = await asNewMember(browser, { lastName: `Editor${t}` });
  const c = await openAndLimitedCalendars(t);
  try {
    // They edit the calendar for everyone alone, so the other isn't offered.
    await getDb()
      .insert(calendarEditors)
      .values({ calendarId: c.open.id, memberId: editor.member.id });
    const id = await makeAudienceEvent({
      title: `Edited social ${t}`,
      calendarId: c.open.id,
    });
    const { page } = editor;

    await openEdit(page, id);
    await onlySomePeople(page);
    await expect(formSays(page, HIDES_IN_HQ)).toBeVisible();
    await expect(MAIN(page).getByText(HIDE_THERE_TOO)).toHaveCount(0);
    await shot(page, testInfo, "only-hides-in-hq-no-limited-calendar");
  } finally {
    await editor.context.close();
    await c.remove();
  }
});

test("Confirm an event moved from a calendar for some people to one for everyone says people outside the chapter can't see it, before and after saving", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  // Save changes is used at both widths by the organiser who creates and then
  // edits an event.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  try {
    const title = `Moving social ${t}`;
    const id = await makeAudienceEvent({ title, calendarId: c.limited.id });
    await openEdit(page, id);
    await expect(audienceSelect(page, "Calendar")).toContainText(
      c.limited.name,
    );
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toHaveCount(0);

    await choose(audienceSelect(page, "Calendar"), c.open.name);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toBeVisible();
    await onlySomePeople(page);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toBeVisible();
    await expect(MAIN(page).getByText(ANY_HIDES_IN_APP)).toHaveCount(0);
    await shot(page, testInfo, "kept-from-people-outside");

    await choose(audienceSelect(page, "Calendar"), c.limited.name);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toHaveCount(0);

    // Its main requirement's calendar is for everyone too.
    await choose(audienceSelect(page, "Calendar"), /\(main requirement\)/);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toBeVisible();

    await openEdit(page, id);
    await choose(audienceSelect(page, "Calendar"), c.open.name);
    await save(page);
    await expect(eventPage(page, title)).toBeVisible();

    await openEdit(page, id);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toBeVisible();
    await onlySomePeople(page);
    await expect(MAIN(page).getByText(ANY_HIDES_IN_APP)).toHaveCount(0);
  } finally {
    await c.remove();
  }
});

test("Confirm choosing Everyone in the chapter for an event that came from a calendar for some people asks before saving, and saves only once confirmed", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  try {
    const title = `Opening social ${t}`;
    const id = await makeAudienceEvent({ title, calendarId: c.limited.id });
    const stored = async () => (await getEvent(getDb(), id))!;

    await openEdit(page, id);
    await choose(audienceSelect(page, "Calendar"), c.open.name);
    await onlySomePeople(page);
    await everyoneInTheChapter(page);
    await expect(formSays(page, WILL_BE_SEEN)).toBeVisible();
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toHaveCount(0);
    await shot(page, testInfo, "will-be-seen-outside");

    await save(page);
    const dialog = question(page);
    await expect(dialog.getByText(ASK_BODY, { exact: true })).toBeVisible();
    await shot(page, testInfo, "show-outside-question");
    await click(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/edit$/);
    await expect(audienceSelect(page, "Calendar")).toContainText(c.open.name);
    await expect(whoCanSee(page)).toContainText("Everyone in the chapter");
    await expect(formSays(page, WILL_BE_SEEN)).toBeVisible();
    expect((await stored()).calendarId).toBe(c.limited.id);

    await save(page);
    await click(question(page).getByRole("button", { name: ASK_SAVE }));
    await expect(eventPage(page, title)).toBeVisible();
    expect((await stored()).calendarId).toBe(c.open.id);
    expect((await stored()).keepOffPublic).toBe(false);

    await openEdit(page, id);
    await expect(audienceSelect(page, "Calendar")).toContainText(c.open.name);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toHaveCount(0);
    await expect(formSays(page, WILL_BE_SEEN)).toHaveCount(0);
  } finally {
    await c.remove();
  }
});

test("Confirm changing the calendar after choosing Everyone in the chapter takes the choice back, and saving then asks nothing", async ({
  context,
  page,
}) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  // Save changes is used at both widths by the organiser who creates and then
  // edits an event.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  try {
    const title = `Undecided social ${t}`;
    const id = await makeAudienceEvent({ title, calendarId: c.limited.id });

    await openEdit(page, id);
    await choose(audienceSelect(page, "Calendar"), c.open.name);
    await onlySomePeople(page);
    await everyoneInTheChapter(page);
    await expect(formSays(page, WILL_BE_SEEN)).toBeVisible();

    await choose(audienceSelect(page, "Calendar"), /\(main requirement\)/);
    await expect(formSays(page, WILL_BE_SEEN)).toHaveCount(0);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toBeVisible();

    await save(page);
    await expect(eventPage(page, title)).toBeVisible();
    expect((await getEvent(getDb(), id))!.keepOffPublic).toBe(true);
  } finally {
    await c.remove();
  }
});

test("Confirm an ordinary event with Everyone in the chapter picked again shows no line about people outside the chapter and saves without a question", async ({
  context,
  page,
}) => {
  // Save changes is used at both widths by the organiser who creates and then
  // edits an event.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  try {
    const id = await makeAudienceEvent({
      title: `Ordinary social ${t}`,
      calendarId: c.open.id,
    });
    const renamed = `Renamed social ${t}`;

    await openEdit(page, id);
    await onlySomePeople(page);
    await everyoneInTheChapter(page);
    await expect(MAIN(page).getByText(ANY_HIDES_IN_APP)).toHaveCount(0);
    await expect(formSays(page, KEPT_FROM_OUTSIDE)).toHaveCount(0);
    await expect(formSays(page, WILL_BE_SEEN)).toHaveCount(0);

    await page.getByLabel("Title").fill(renamed);
    await save(page);
    await expect(eventPage(page, renamed)).toBeVisible();
  } finally {
    await c.remove();
  }
});

/** Three weekly dates moved together from the limited calendar to the open one. */
async function seriesKeptOff(
  t: string,
  c: Awaited<ReturnType<typeof openAndLimitedCalendars>>,
) {
  const title = `Weekly social ${t}`;
  const renamed = `${title} for all`;
  const actor = { memberId: await execId() };
  const fields = {
    title,
    starts: "2030-03-05T18:00",
    ends: "2030-03-05T20:00",
    attendCredit: [
      {
        requirementId: await makeRequirementNamed(`Service ${t}`),
        credit: "1h",
      },
    ],
  };
  const made = await createEvent(getDb(), actor, {
    ...fields,
    calendarId: c.limited.id,
    repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const ids = (
    await getDb().select().from(events).where(eq(events.title, title))
  )
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((e) => e.id);
  expect(ids).toHaveLength(3);
  const moved = await updateEvent(getDb(), actor, {
    ...fields,
    id: ids[0]!,
    calendarId: c.open.id,
    applyTo: "all",
  });
  expect(moved.ok, JSON.stringify(moved)).toBe(true);

  return { ids, title, renamed };
}

const MANY_TITLE = "Let people outside the chapter see these events?";
const manyBody = (dates: number) =>
  `The title, time, place and description of ${dates} dates go on the chapter's public Google calendar. Until now, only some people could see them.`;

const asking = (page: Page, title: string) =>
  page
    .getByRole("dialog", { name: title })
    .or(page.getByRole("alertdialog", { name: title }));

/** Chooses Everyone in the chapter on a date and saves those dates, up to the question. */
async function saveDatesForEveryone(
  page: Page,
  id: string,
  renamed: string,
  dates: RegExp,
  ask: { title: string; body: string },
) {
  const whichEvents = page.getByRole("dialog", {
    name: "Change which events?",
  });
  await openEdit(page, id);
  await onlySomePeople(page);
  await everyoneInTheChapter(page);
  await expect(formSays(page, WILL_BE_SEEN)).toBeVisible();
  await page.getByLabel("Title").filter({ visible: true }).fill(renamed);
  await save(page);
  await expect(whichEvents).toBeVisible();
  await expect(asking(page, ASK_TITLE)).toHaveCount(0);
  await expect(asking(page, MANY_TITLE)).toHaveCount(0);
  await click(whichEvents.getByRole("radio", { name: dates }));
  await click(whichEvents.getByRole("button", { name: "Save changes" }));
  await expect(
    asking(page, ask.title).getByText(ask.body, { exact: true }),
  ).toBeVisible();
}

test("Confirm a date of a series that came from a calendar for some people asks which events first and then about people outside the chapter, and saves only once confirmed", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  // The question is cancelled and confirmed at both widths by the single event
  // that came from a limited calendar. The which-events question is answered at
  // both widths by the case that changes only one date of a series.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  try {
    const { ids, title, renamed } = await seriesKeptOff(t, c);
    const stored = async () =>
      Promise.all(
        ids.map(async (id) => {
          const event = (await getEvent(getDb(), id))!;
          return [event.title, event.keepOffPublic];
        }),
      );
    const one = { title: ASK_TITLE, body: ASK_BODY };
    const two = { title: MANY_TITLE, body: manyBody(2) };
    const three = { title: MANY_TITLE, body: manyBody(3) };
    const saveForEveryone = (dates: RegExp, ask: typeof one) =>
      saveDatesForEveryone(page, ids[1]!, renamed, dates, ask);
    const cancel = async (question: string) => {
      await click(
        asking(page, question).getByRole("button", { name: "Cancel" }),
      );
      await expect(asking(page, question)).toHaveCount(0);
      await expect(page).toHaveURL(/\/edit$/);
      expect(await stored()).toEqual(Array(3).fill([title, true]));
    };

    await saveForEveryone(/^This event/, one);
    await cancel(one.title);
    await saveForEveryone(/^This and following events/, two);
    await cancel(MANY_TITLE);
    await saveForEveryone(/^All events/, three);
    await shot(page, testInfo, "series-show-outside-question");
    await cancel(MANY_TITLE);

    await saveForEveryone(/^All events/, three);
    await click(
      asking(page, MANY_TITLE).getByRole("button", { name: ASK_SAVE }),
    );
    await expect(
      page.getByText("Saved.").filter({ visible: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
    expect(await stored()).toEqual(Array(3).fill([renamed, false]));
  } finally {
    await c.remove();
  }
});

test("Confirm the question about several dates counts only those people outside the chapter couldn't see, and names the date when that is one", async ({
  context,
  page,
}, testInfo) => {
  test.skip(
    !switchOn("google-calendars"),
    "Google calendars are switched off in this run.",
  );
  // The question is cancelled and confirmed at both widths by the single event
  // that came from a limited calendar. The which-events question is answered at
  // both widths by the case that changes only one date of a series.
  test.skip(!isPhone(page), SAME_AT_ANY_WIDTH);
  await signIn(context, SEEDED.exec);
  const t = tag();
  const c = await openAndLimitedCalendars(t);
  try {
    const { ids, renamed } = await seriesKeptOff(t, c);
    const change = (id: string, values: Partial<typeof events.$inferInsert>) =>
      getDb().update(events).set(values).where(eq(events.id, id));
    const named = {
      title: "Let people outside the chapter see Tue, Mar 12?",
      body: ASK_BODY,
    };
    const ask = async (dates: RegExp, expected: typeof named) => {
      await saveDatesForEveryone(page, ids[1]!, renamed, dates, expected);
      await click(
        asking(page, expected.title).getByRole("button", { name: "Cancel" }),
      );
    };

    // A cancelled date isn't counted.
    await change(ids[2]!, { cancelledAt: new Date() });
    await ask(/^All events/, { title: MANY_TITLE, body: manyBody(2) });
    await ask(/^This and following events/, named);

    // Nor is one people outside the chapter can see already.
    await change(ids[0]!, { keepOffPublic: false });
    await ask(/^All events/, named);
    await shot(page, testInfo, "one-date-named");
  } finally {
    await c.remove();
  }
});

// ---- tables in the description editor ------------------------------------------

const TABLE_HTML =
  "<table><tbody><tr><th><p>Name</p></th><th><p>Job</p></th></tr><tr><td><p>Ana</p></td><td><p>Water</p></td></tr></tbody></table>";

/** How many of each table part a saved description holds. */
const tableParts = (html: string | null) => ({
  tables: (html?.match(/<table[\s>]/g) ?? []).length,
  rows: (html?.match(/<tr[\s>]/g) ?? []).length,
  headers: (html?.match(/<th[\s>]/g) ?? []).length,
  cells: (html?.match(/<td[\s>]/g) ?? []).length,
});

async function savedDescription(id: string) {
  const event = await getEvent(getDb(), id);
  return (event as unknown as { descriptionHtml: string | null })
    .descriptionHtml;
}

/** Saves the open Edit event form and waits until the saved description satisfies `done`. */
async function saveDescription(
  page: Page,
  id: string,
  done: (parts: ReturnType<typeof tableParts>) => boolean,
) {
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  await expect
    .poll(async () => done(tableParts(await savedDescription(id))), {
      message: "the saved description has the table as changed",
    })
    .toBe(true);
}

test(
  "Confirm the Table button adds a two-column table with a header row and one more row, Tab in its last cell adds a row, and the saved description holds them",
  // The toolbar scrolls sideways on a phone, so reaching the Table button and
  // Tab in a cell differ by size.
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeSignUpEvent();
    await page.goto(`/events/${ev.id}/edit`);
    const description = page.getByRole("textbox", { name: "Description" });
    await click(description);
    await click(page.getByRole("button", { name: "Table", exact: true }));

    // Outside a table the button just inserts one: no menu opens.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(description.locator("table")).toHaveCount(1);
    await expect(description.locator("tr")).toHaveCount(2);
    await expect(description.locator("th")).toHaveCount(2);
    await expect(description.locator("td")).toHaveCount(2);
    await shot(page, testInfo, "description-table-added");

    // Tab in the last cell adds a row.
    await click(description.locator("td").last());
    await description.press("Tab");
    await expect(description.locator("tr")).toHaveCount(3);
    await expect(description.locator("td")).toHaveCount(4);

    await saveDescription(
      page,
      ev.id,
      (p) => p.tables === 1 && p.rows === 3 && p.headers === 2 && p.cells === 4,
    );
  },
);

test(
  "Confirm with the cursor in a table the Table button opens a menu of Add row, Add column, Delete row, Delete column and Delete table, and each does what it says to the saved description",
  // The toolbar scrolls sideways on a phone, so reaching the Table button
  // differs by size; the menu and what it does are the same.
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeSignUpEvent({ description: TABLE_HTML });
    expect(tableParts(await savedDescription(ev.id))).toEqual({
      tables: 1,
      rows: 2,
      headers: 2,
      cells: 2,
    });

    const choose = async (
      item: string,
      done: (parts: ReturnType<typeof tableParts>) => boolean,
    ) => {
      await page.goto(`/events/${ev.id}/edit`);
      const description = page.getByRole("textbox", { name: "Description" });
      await click(description.locator("td").first());
      const tableButton = page.getByRole("button", {
        name: "Table",
        exact: true,
      });
      await tableButton.scrollIntoViewIfNeeded();
      await click(tableButton);
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem")).toHaveText([
        "Add row",
        "Add column",
        "Delete row",
        "Delete column",
        "Delete table",
      ]);
      // A divider sits between the adding and the deleting.
      await expect(menu.getByRole("separator")).toHaveCount(1);
      if (item === "Add row") await shot(page, testInfo, "table-menu");
      await click(menu.getByRole("menuitem", { name: item, exact: true }));
      await saveDescription(page, ev.id, done);
    };

    await choose("Add row", (p) => p.rows === 3 && p.cells === 4);
    await choose("Add column", (p) => p.headers === 3 && p.cells === 6);
    await choose("Delete row", (p) => p.rows === 2 && p.cells === 3);
    await choose("Delete column", (p) => p.headers === 2 && p.cells === 2);
    await choose("Delete table", (p) => p.tables === 0);
    expect(tableParts(await savedDescription(ev.id))).toEqual({
      tables: 0,
      rows: 0,
      headers: 0,
      cells: 0,
    });
  },
);

test(
  "Confirm after Delete table, with the cursor out of any table, the Table button adds a new table instead of opening the menu",
  // The toolbar scrolls sideways on a phone, so reaching the Table button
  // differs by size; what the button does is the same.
  { tag: "@both" },
  async ({ context, page }) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeSignUpEvent({ description: TABLE_HTML });
    await page.goto(`/events/${ev.id}/edit`);
    const description = page.getByRole("textbox", { name: "Description" });
    const table = page.getByRole("button", { name: "Table", exact: true });
    await click(description.locator("td").first());
    await table.scrollIntoViewIfNeeded();
    await click(table);
    await click(
      page.getByRole("menu").getByRole("menuitem", {
        name: "Delete table",
        exact: true,
      }),
    );
    await expect(description.locator("table")).toHaveCount(0);

    await table.scrollIntoViewIfNeeded();
    await click(table);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(description.locator("table")).toHaveCount(1);
    await saveDescription(page, ev.id, (p) => p.tables === 1);
  },
);

// ---- a picture added to a description before the event is saved -----------------
//
// Assumed: the description's toolbar has an "Image" button that opens the file
// chooser, the picture appears in the "Description" textbox as an image, and
// Cancel on the form goes back, asking "Discard changes?" first if it does.

/** Adds a picture to the new event's description and returns its stored file. */
async function addDescriptionPicture(page: Page, browser: Browser) {
  const photo = await makePhoto(browser, 800, 600, "meeting-point.jpg");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(page.getByRole("button", { name: "Image", exact: true })),
  ]);
  await chooser.setFiles(photo);
  const picture = page
    .getByRole("textbox", { name: "Description" })
    .locator("img");
  await expect(picture).toHaveCount(1);
  const id = await picture.getAttribute("data-file-id");
  expect(id).toBeTruthy();
  const row = () =>
    getDb()
      .select()
      .from(storedFiles)
      .where(eq(storedFiles.id, id!))
      .then((rows) => rows[0]!);
  await expect.poll(async () => (await row()).confirmedAt).not.toBeNull();
  return { id: id!, row };
}

test("Confirm cancelling a new event deletes the picture added to its description, from storage and its record", async ({
  browser,
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await page.getByLabel("Title").fill(`Discarded ${tag()}`);
  const picture = await addDescriptionPicture(page, browser);
  const { key } = await picture.row();
  expect(await r2Keys()).toContain(key);

  await click(page.getByRole("button", { name: "Cancel", exact: true }));
  if (
    await discardQuestion(page)
      .waitFor({ timeout: 2000 })
      .then(() => true)
      .catch(() => false)
  ) {
    await answerDiscard(page, "Discard");
  }
  await expect(page).not.toHaveURL(/\/events\/new$/);

  await expect
    .poll(async () => (await picture.row()).deletedAt, { timeout: 15_000 })
    .not.toBeNull();
  await expect.poll(() => r2Keys(), { timeout: 15_000 }).not.toContain(key);
  await shot(page, testInfo, "cancelled-event-picture-deleted");
});

test("Confirm saving a new event keeps the picture added to its description", async ({
  browser,
  context,
  page,
}, testInfo) => {
  await signIn(context, SEEDED.exec);
  const t = tag();
  const service = `Service ${t}`;
  await makeRequirementNamed(service);
  await openNew(page);
  await page.getByLabel("Title").fill(`Kept ${t}`);
  await fillRow(page, "Credit for attending", 0, service, "1h");
  const picture = await addDescriptionPicture(page, browser);
  const { key } = await picture.row();

  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("heading", { name: `Kept ${t}`, level: 1 }),
  ).toBeVisible();

  // Past any clean-up that a wrong rule would run on leaving the form.
  await page.waitForTimeout(3000);
  expect((await picture.row()).deletedAt).toBeNull();
  expect(await r2Keys()).toContain(key);
  await shot(page, testInfo, "saved-event-picture-kept");
});
