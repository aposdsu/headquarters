import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { createEvent } from "../../server/actions/events.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { now } from "../../server/clock.ts";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { makeMember } from "./roster-helpers";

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
//   "Extra credit for running it", "Credit for drivers"); inside it a row has
//   a requirement select (a native select, or a button or combobox listing
//   options by name) labelled "Requirement" and a number field labelled
//   "Credit";
// - the organiser and chairs pickers are comboboxes named "Organiser" and
//   "Event chairs", and typing a name lists it as an option;
// - the rich-text editor's text area is a textbox named "Description".

needsDatabase();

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

/** Works for a native <select> and for a custom one that opens a list. */
async function choose(field: Locator, option: string | RegExp) {
  const isNative = await field.evaluate((el) => el.tagName === "SELECT");
  if (isNative) {
    await field.selectOption({ label: String(option) });
  } else {
    await click(field);
    await field.page().getByRole("option", { name: option }).first().click();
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
  await click(page.getByRole("option", { name: new RegExp(name) }).first());
  // A phone's sheet closes with Done; a popover closes with Escape.
  const done = page.getByRole("button", { name: "Done" });
  if (isPhone(page) && (await done.isVisible())) await click(done);
  else await page.keyboard.press("Escape");
}

const openNew = async (page: Page) => {
  await page.goto("/events");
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
  await openNew(page);

  // Defaults: today, the next whole hour, one hour long, the person creating it.
  const { timeZone } = await getChapterSettings(getDb());
  const today = formatChapterTime(now(), timeZone, "EEE, MMM d");
  await expect(page.getByLabel("Start date")).toContainText(today);
  const startTime = await page.getByLabel("Start time").inputValue();
  expect(startTime).toMatch(/^\d{1,2}:00 [AP]M$/);
  const endTime = await page.getByLabel("End time").inputValue();
  expect(endTime).toMatch(/^\d{1,2}:00 [AP]M$/);
  expect(endTime).not.toBe(startTime);
  await expect(page.getByLabel("Title")).toHaveValue("");
  await expect(page.getByLabel("Repeat")).toContainText("Does not repeat");
  await expect(MAIN(page).getByText("Everyone in the chapter")).toBeVisible();
  await expect(MAIN(page).getByText("Everyone who can see it")).toBeVisible();
  await expect(
    MAIN(page).getByText("Every member can see it and its details."),
  ).toBeVisible();
  await expect(
    MAIN(page).getByText("Anyone who can see it can sign up."),
  ).toBeVisible();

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
  for (const name of ["Extra credit for running it", "Credit for drivers"]) {
    await expect(list(page, name).getByLabel("Requirement")).toHaveCount(0);
  }
  await expect(page.getByRole("button", { name: "Add credit" })).toHaveCount(3);

  // Right-column sections and the volunteer checkbox, whatever the width.
  for (const heading of [
    "Who can see and sign up",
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

test("Confirm the time line keeps the event's length, takes typed times, hides times for All day and refuses an end before the start", async ({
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
});

test("Confirm credit rows are added and removed, a main requirement is needed, and empty rows say what to fix", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.exec);
  await openNew(page);
  await page.getByLabel("Title").fill(`No main ${tag()}`);

  // Add one row under each list; an empty row shows its messages on save.
  for (const name of [
    "Credit for attending",
    "Extra credit for running it",
    "Credit for drivers",
  ]) {
    await click(list(page, name).getByRole("button", { name: "Add credit" }));
  }
  await expect(
    list(page, "Credit for attending").getByLabel("Requirement"),
  ).toHaveCount(2);
  await expect(
    list(page, "Extra credit for running it").getByLabel("Requirement"),
  ).toHaveCount(1);
  await click(page.getByRole("button", { name: "Create event" }));
  await expect(page).toHaveURL(/\/events\/new$/);
  await expect(page.getByText("Choose a requirement.").first()).toBeVisible();
  await expect(page.getByText("Enter the credit, or 0.").first()).toBeVisible();

  // The x removes an extra row; the main row has "Main" instead of one.
  const extra = list(page, "Extra credit for running it");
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

  // Credit: a main requirement, an extra one with zero, running and driving.
  await fillRow(page, "Credit for attending", 0, service, "2h");
  await click(
    list(page, "Credit for attending").getByRole("button", {
      name: "Add credit",
    }),
  );
  await fillRow(page, "Credit for attending", 1, meetings, "0");
  await click(
    list(page, "Extra credit for running it").getByRole("button", {
      name: "Add credit",
    }),
  );
  await fillRow(page, "Extra credit for running it", 0, service, "1h");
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

test("Confirm a member without 'create events' has no New event button and the new event page refuses them", async ({
  context,
  page,
}) => {
  await signIn(context, SEEDED.plain);
  await page.goto("/events");
  await expect(control(page, "New event")).toHaveCount(0);
  const res = await page.goto("/events/new");
  const text = (await page.locator("body").innerText()).toLowerCase();
  const refused =
    [403, 404].includes(res?.status() ?? 0) ||
    /not found|don.t have permission|no permission/.test(text);
  expect(refused, "/events/new refuses this member").toBe(true);
  await expect(page.getByLabel("Title")).toHaveCount(0);
});
