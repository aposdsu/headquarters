import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { parse } from "date-fns";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { events, members, scheduledJob } from "../../server/db/schema.ts";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../../server/chapter-time.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";

// The event form's Reminder field, on /events/new and /events/{id}/edit. When
// a reminder goes out and what it says are in reminders-and-behind-notices.test.ts
// (Vitest).
//
// What the tests expect on the form (assumed where the design gives no exact
// accessible name):
// - a section headed "Reminder" (a level 2 heading) holds a select labelled
//   "Reminder", a combobox showing the chosen choice's name; each choice in its
//   list has its description under its name, and the chosen choice's
//   description shows under the select;
// - under the select one line says when the reminder goes out, in the words the
//   tests spell out, with a circle-alert icon beside it only when that time has
//   passed; a repeating event adds a second line;
// - the start date and time are the form's own "Start date" and "Start time"
//   fields.
//
// The server's clock can't be moved from a test, so the lines that depend on
// today are made to read the same on any day: a start date about six weeks away
// on a day with no clock change near it, for the lines that name a date; the
// new form's own starting time (within the hour) for "That time has passed",
// which is past for every choice whatever the hour is; and a start ten hours
// from now for the evening before that falls back to 2 hours before.
// Every test makes its own event and requirement.

needsDatabase();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const tag = () => randomUUID().slice(0, 6);

const CHOICES = [
  {
    label: "6 PM the evening before",
    description: "Or 2 hours before, for an event made less than a day ahead",
  },
  { label: "24 hours before", description: "At this time the day before" },
  { label: "2 hours before", description: "Two hours before it starts" },
  { label: "No reminder", description: "Nobody is reminded" },
];
const PASSED =
  "That time has passed, so no reminder goes out. Choose 2 hours before, or another time.";
const EACH_DATE = "Each date's reminder goes out at its own time.";

/** Dates here are noon UTC, so their words come out the same in any zone. */
const short = (d: Date) => formatChapterTime(d, "UTC", "EEE, MMM d");
const ymd = (d: Date) => formatChapterTime(d, "UTC", "yyyy-MM-dd");
const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const noon = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 12));
};

/**
 * A chapter day about six weeks away with no clock change within a day before
 * it or a week after it, so "24 hours before" is the same time of day.
 */
async function farDay() {
  const { timeZone } = await getChapterSettings(getDb());
  const today = noon(chapterToday(timeZone));
  const offset = (at: Date) =>
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")!.value;
  for (let ahead = 42; ; ahead++) {
    const day = plusDays(today, ahead);
    if (offset(plusDays(day, -2)) === offset(plusDays(day, 8))) return day;
  }
}

async function execId() {
  const [exec] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  return exec!.id;
}

async function makeRequirementNamed(name: string) {
  const r = await createRequirement(
    getDb(),
    { memberId: await execId() },
    { name, kind: "hours" },
  );
  if (!r.ok) throw new Error(`Couldn't make requirement: ${JSON.stringify(r)}`);
  return r.data.id as string;
}

/** An event the seeded executive board member makes, with a title only this test uses. */
async function makeEvent(over: Record<string, unknown> = {}) {
  const t = tag();
  const title = `Reminder ${t}`;
  const day = await farDay();
  const made = await createEvent(
    getDb(),
    { memberId: await execId() },
    {
      title,
      starts: `${ymd(day)}T14:00`,
      ends: `${ymd(day)}T16:00`,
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
  return { id: made.data.id as string, title, day, t };
}

const titled = async (title: string) =>
  (await getDb().select().from(events).where(eq(events.title, title))).sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );

// ---- the form ---------------------------------------------------------------

const reminderField = (page: Page) =>
  page.getByRole("combobox", { name: "Reminder", exact: true });
/** A line of words on the form, as long as it is on screen. */
const say = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).filter({ visible: true });
const options = (page: Page) => page.getByRole("option");
const choiceIn = (page: Page, label: string) =>
  options(page).filter({ hasText: new RegExp(`^${label}`) });

async function openNew(page: Page) {
  await page.goto("/events/new");
  await expect(
    page.getByRole("heading", { name: "New event", level: 1 }),
  ).toBeVisible();
}

async function openEdit(page: Page, id: string) {
  await page.goto(`/events/${id}/edit`);
  await expect(
    page.getByRole("heading", { name: "Edit event", level: 1 }),
  ).toBeVisible();
}

async function chooseReminder(page: Page, label: string) {
  await click(reminderField(page));
  await click(choiceIn(page, label));
  await expect(options(page)).toHaveCount(0);
  await expect(reminderField(page)).toContainText(label);
}

/** A typed time is committed on Enter. */
async function setTime(page: Page, label: string, time: string) {
  const field = page.getByLabel(label);
  await field.fill(time);
  await field.press("Enter");
  await expect(field).toHaveValue(time);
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

async function startOn(page: Page, date: Date) {
  const field = page.getByLabel("Start date");
  if (!(await field.textContent())?.includes(short(date)))
    await pickDate(page, field, date);
  await expect(field).toContainText(short(date));
}

/** Works for a native <select> and for a custom one that opens a list. */
async function choose(field: Locator, option: string) {
  if (await field.evaluate((el) => el.tagName === "SELECT")) {
    await field.selectOption({ label: option });
  } else {
    await click(field);
    await field.page().getByRole("option", { name: option }).first().click();
  }
}

// ---- the field and its choices -------------------------------------------------

test("Confirm the event form has a Reminder section after Sign-up limit and lock, with a Reminder select that starts on 6 PM the evening before, offers four choices with a line each, and says the chosen one's line under it", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);

  const heading = page.getByRole("heading", {
    name: "Reminder",
    level: 2,
    exact: true,
  });
  await expect(heading).toBeVisible();
  const lock = page
    .getByText("Sign-up limit and lock", { exact: true })
    .first();
  expect((await heading.boundingBox())!.y).toBeGreaterThan(
    (await lock.boundingBox())!.y,
  );

  await expect(reminderField(page)).toContainText("6 PM the evening before");
  await expect(say(page, CHOICES[0]!.description)).toBeVisible();
  await shot(page, info, "event-form-reminder");

  await click(reminderField(page));
  await expect(options(page)).toHaveCount(CHOICES.length);
  for (const { label, description } of CHOICES) {
    await expect(
      choiceIn(page, label).getByText(description, { exact: true }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(options(page)).toHaveCount(0);

  for (const { label, description } of CHOICES.slice(1)) {
    await chooseReminder(page, label);
    await expect(say(page, description)).toBeVisible();
    await expect(say(page, CHOICES[0]!.description)).toHaveCount(0);
    await chooseReminder(page, CHOICES[0]!.label);
    await expect(say(page, CHOICES[0]!.description)).toBeVisible();
    await expect(say(page, description)).toHaveCount(0);
  }
});

// ---- the line under it -----------------------------------------------------------

test("Confirm the line under Reminder says when it goes out for the form's start date and time, follows a change of either, and No reminder shows no line", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  const day = await farDay();
  const before = plusDays(day, -1);
  await openNew(page);
  await startOn(page, day);
  await setTime(page, "Start time", "2:00 PM");

  // The evening before is 6:00 PM the day before the start date.
  const evening = say(page, `Goes out ${short(before)} at 6:00 PM.`);
  await expect(evening).toBeVisible();
  await expect(evening.locator("xpath=..").locator("svg")).toHaveCount(0);
  await shot(page, info, "reminder-goes-out");

  await chooseReminder(page, "24 hours before");
  await expect(
    say(page, `Goes out ${short(before)} at 2:00 PM.`),
  ).toBeVisible();
  await expect(evening).toHaveCount(0);

  await chooseReminder(page, "2 hours before");
  await expect(say(page, `Goes out ${short(day)} at 12:00 PM.`)).toBeVisible();

  // Changing the start time moves it, and so does changing the start date.
  await setTime(page, "Start time", "5:30 PM");
  await expect(say(page, `Goes out ${short(day)} at 3:30 PM.`)).toBeVisible();
  await startOn(page, plusDays(day, 1));
  await expect(
    say(page, `Goes out ${short(plusDays(day, 1))} at 3:30 PM.`),
  ).toBeVisible();

  await chooseReminder(page, "No reminder");
  await expect(say(page, "Nobody is reminded")).toBeVisible();
  await expect(page.getByText(/^Goes out /)).toHaveCount(0);
  await expect(say(page, PASSED)).toHaveCount(0);
});

test("Confirm a reminder time that has already passed says so with an alert icon, and the event still saves with the choice and no reminder to send", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  const t = tag();
  const title = `Soon ${t}`;
  const service = `Service ${t}`;
  await makeRequirementNamed(service);
  await openNew(page);

  // The new form starts within the hour, so every reminder time is behind it.
  const passed = say(page, PASSED);
  const icon = passed.locator("xpath=..").locator("svg.lucide-circle-alert");
  await expect(passed).toBeVisible();
  await expect(icon).toBeVisible();
  for (const label of ["24 hours before", "2 hours before"]) {
    await chooseReminder(page, label);
    await expect(passed).toBeVisible();
    await expect(icon).toBeVisible();
  }
  await shot(page, info, "reminder-passed");

  await chooseReminder(page, "No reminder");
  await expect(say(page, PASSED)).toHaveCount(0);
  await chooseReminder(page, "2 hours before");
  await expect(passed).toBeVisible();

  await page.getByLabel("Title").fill(title);
  const attend = page.getByRole("group", {
    name: "Credit for attending",
    exact: true,
  });
  await choose(attend.getByLabel("Requirement").first(), service);
  await attend.getByLabel("Credit", { exact: true }).first().fill("1h");
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(
    page.getByText("Event created.").filter({ visible: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);

  const [saved] = await titled(title);
  expect(saved!.reminder).toBe("2-hours-before");
  expect(
    await getDb()
      .select()
      .from(scheduledJob)
      .where(eq(scheduledJob.key, `event-reminder:${saved!.id}`)),
  ).toEqual([]);
});

test("Confirm an event less than a day away with the evening before chosen says its reminder goes out 2 hours before, and 24 hours before has passed", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  const { timeZone } = await getChapterSettings(getDb());
  const wall = (at: Date, pattern: string) =>
    formatChapterTime(at, timeZone, pattern);
  // Ten hours from now, on the hour, so there is no evening before to wait for.
  const starts = new Date(Math.ceil((Date.now() + 10 * HOUR) / HOUR) * HOUR);
  const twoBefore = new Date(starts.getTime() - 2 * HOUR);
  await openNew(page);
  await startOn(page, noon(wall(starts, "yyyy-MM-dd")));
  await setTime(page, "Start time", wall(starts, "h:mm a"));

  await expect(
    say(
      page,
      `Goes out 2 hours before, at ${wall(twoBefore, "h:mm a")}: this event is less than a day away.`,
    ),
  ).toBeVisible();
  await shot(page, info, "reminder-less-than-a-day");

  await chooseReminder(page, "2 hours before");
  await expect(
    say(
      page,
      `Goes out ${wall(twoBefore, "EEE, MMM d")} at ${wall(twoBefore, "h:mm a")}.`,
    ),
  ).toBeVisible();

  await chooseReminder(page, "24 hours before");
  await expect(say(page, PASSED)).toBeVisible();
});

test("Confirm a repeating event's line adds for this date and a second line saying each date's reminder goes out at its own time", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  const day = await farDay();
  const before = short(plusDays(day, -1));
  await openNew(page);
  await startOn(page, day);
  await setTime(page, "Start time", "2:00 PM");
  await expect(say(page, `Goes out ${before} at 6:00 PM.`)).toBeVisible();
  await expect(say(page, EACH_DATE)).toHaveCount(0);

  await click(page.getByLabel("Repeat", { exact: true }));
  await click(
    page.getByRole("option", {
      name: `Every week on ${formatChapterTime(day, "UTC", "EEEE")}`,
      exact: true,
    }),
  );
  const ends = page
    .getByRole("radiogroup", { name: "Ends" })
    .or(page.getByRole("group", { name: "Ends" }))
    .first();
  await click(ends.getByRole("radio", { name: "After", exact: true }));
  await page.getByLabel("Number of events").fill("3");

  await expect(
    say(page, `Goes out ${before} at 6:00 PM for this date.`),
  ).toBeVisible();
  await expect(say(page, EACH_DATE)).toBeVisible();
  await shot(page, info, "reminder-repeating");
});

// ---- saving it ----------------------------------------------------------------------

test("Confirm an event made with 2 hours before opens its edit form on that choice and line, and changing the choice and saving keeps it", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  const { id, title, day } = await makeEvent({ reminder: "2-hours-before" });

  await openEdit(page, id);
  await expect(reminderField(page)).toContainText("2 hours before");
  await expect(say(page, "Two hours before it starts")).toBeVisible();
  await expect(say(page, `Goes out ${short(day)} at 12:00 PM.`)).toBeVisible();
  await shot(page, info, "edit-form-reminder");

  await chooseReminder(page, "24 hours before");
  await expect(
    say(page, `Goes out ${short(plusDays(day, -1))} at 2:00 PM.`),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
  expect((await titled(title))[0]!.reminder).toBe("24-hours-before");

  await openEdit(page, id);
  await expect(reminderField(page)).toContainText("24 hours before");
  await expect(say(page, "At this time the day before")).toBeVisible();
  await expect(
    say(page, `Goes out ${short(plusDays(day, -1))} at 2:00 PM.`),
  ).toBeVisible();
});

test("Confirm changing the reminder of one date of a series asks which events, and This event changes only that date", async ({
  context,
  page,
}, info) => {
  await signIn(context, SEEDED.exec);
  const day = await farDay();
  const code = short(day).slice(0, 2).toUpperCase();
  const { title } = await makeEvent({
    repeat: { every: 1, unit: "week", days: [code], ends: { after: 3 } },
  });
  const dates = await titled(title);
  expect(dates).toHaveLength(3);
  expect(dates.map((d) => d.reminder)).toEqual([
    "evening-before",
    "evening-before",
    "evening-before",
  ]);

  // The second date, a week after the first.
  const second = plusDays(day, 7);
  await openEdit(page, dates[1]!.id);
  await expect(reminderField(page)).toContainText("6 PM the evening before");
  await expect(
    say(
      page,
      `Goes out ${short(plusDays(second, -1))} at 6:00 PM for this date.`,
    ),
  ).toBeVisible();
  await expect(say(page, EACH_DATE)).toBeVisible();

  await chooseReminder(page, "2 hours before");
  await expect(
    say(page, `Goes out ${short(second)} at 12:00 PM for this date.`),
  ).toBeVisible();
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page.getByRole("dialog", { name: "Change which events?" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("radio", { name: /^This event/ }),
  ).toBeChecked();
  await shot(page, info, "reminder-change-which-events");
  await click(dialog.getByRole("button", { name: "Save changes" }));
  await expect(
    page.getByText("Saved.").filter({ visible: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);

  expect((await titled(title)).map((d) => d.reminder)).toEqual([
    "evening-before",
    "2-hours-before",
    "evening-before",
  ]);
});
