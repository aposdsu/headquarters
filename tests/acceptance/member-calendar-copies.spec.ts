import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { getDb } from "../../server/db/index.ts";
import { handlers } from "../../server/jobs/handlers.ts";
import { processOutbox } from "../../server/jobs/outbox.ts";
import { googleURL } from "../support/ports";
import { eventSignUps, members, terms } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { expect, test } from "../support/test";
import {
  ADDING_SCOPE,
  SCOPES,
  connect,
  fakeGet,
  makeMember,
  setGoogle,
} from "./calendar-helpers";
import { SEEDED, click, control, needsDatabase, shot } from "./shell-helpers";

// Members' signed-up events in their own Google Calendar, the screens: the
// "Events you sign up for" box and its catch-up offer on Google Calendar
// settings, and the event page's calendar line, "Add to Google Calendar"
// button and "Add to calendar" menu. The server rules (copies, ids, outbox)
// are in google-calendars.test.ts. A run may leave "calendar-reading" or
// "calendar-adding" off: the tests that need a connected calendar, or HQ adding
// events to it, then skip, and the "Add to calendar" menu's tests still run.
// The second server has every switch off, where the pages answer not found
// (calendar-connection.switches-off.spec.ts, events.switches-off.spec.ts).
//
// Google is the fake in fake-google-server.ts, and the outbox isn't
// delivered in these tests, so a copy HQ added is stood in for by an event
// already in the member's Google calendar. Each test makes its own member,
// Google address and event.
//
// What the tests expect on the screen (assumed where the design gives no exact
// accessible name):
// - the box "Events you sign up for" is a group or region with that name; its
//   switch is named "Add events I sign up for to Google Calendar", and its
//   "Add them to" field is a select (native, or a button or combobox listing
//   options by name) that shows the calendar's name;
// - the catch-up offer is a flash with the text and the button given in the
//   design; the "Add to calendar" menu's entries are menu items (or links,
//   or buttons) named as in the design;
// - the event page's facts box shows "In your Google Calendar (Personal)";
// - the member's own Google calendars are "Personal" and "CS classes".

needsDatabase();

// A minimal valid page, so the accessibility check on the new tab passes.
const GOOGLE_PAGE = `<!doctype html><html lang="en"><head><title>Google Calendar</title></head><body><main>Google</main></body></html>`;
const SETTINGS = "/settings/google-calendar";
const MAIN = (page: Page) => page.getByRole("main");
const tag = () => randomUUID().slice(0, 6);

// Connecting a Google Calendar and everything HQ reads from it needs calendar
// reading; HQ adding events to it needs calendar adding on top.
const canRead = () => switchOn("calendar-reading");
const canAdd = () => canRead() && switchOn("calendar-adding");
const NO_READING = "Calendar reading is switched off in this run";
const NO_ADDING =
  "Calendar reading or adding events to Google Calendar is switched off in this run";

/** A member whose Google Calendar is connected with the adding permission. */
async function connectedMember() {
  const m = await makeMember();
  await setGoogle(m.address, [
    { id: m.address, name: "Personal", events: [] },
    {
      id: `classes-${tag()}@group.calendar.google.com`,
      name: "CS classes",
      events: [],
    },
  ]);
  await connect(m.userId, m.address, [...SCOPES, ADDING_SCOPE]);
  return m;
}

async function memberId(email: string) {
  const [row] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, email));
  return row!.id;
}

/** An event on the last day of the current term, so it's "this term's". */
async function termEvent(title = `Beach cleanup ${tag()}`) {
  const db = getDb();
  const [exec] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, SEEDED.exec));
  const requirement = await createRequirement(
    db,
    { memberId: exec!.id },
    { name: `Service ${tag()}`, kind: "hours" },
  );
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const [term] = await db
    .select({ endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.isCurrent, true));
  const made = await createEvent(
    db,
    { memberId: exec!.id },
    {
      title,
      starts: `${term!.endsOn}T18:00`,
      ends: `${term!.endsOn}T19:00`,
      locations: [{ text: "Mission Beach" }],
      attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
    },
  );
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id, title, day: term!.endsOn };
}

/** Signs the member up without going through the page (nothing is queued). */
async function signUp(email: string, eventId: string) {
  await getDb()
    .insert(eventSignUps)
    .values({ eventId, memberId: await memberId(email) });
}

/** The member's own copy of the event, as it would sit in their Google Calendar. */
const copyOf = (
  ev: { id: string; title: string; day: string },
  origin: string,
) => ({
  title: ev.title,
  start: `${ev.day}T18:00:00-08:00`,
  end: `${ev.day}T19:00:00-08:00`,
  description: `Deleting this doesn't cancel your sign-up. Cancel it in the app: ${origin}/events/${ev.id}`,
});

const flash = (page: Page, text: string | RegExp) =>
  MAIN(page).getByText(text).filter({ visible: true });
test("Confirm a connected member sees the Events you sign up for box with adding on, their main calendar chosen and the hint under it", async ({
  page,
  context,
}, info) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  await signIn(context, m.email);
  await page.goto(SETTINGS);

  await expect(
    page.getByText("Events you sign up for", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("switch", {
      name: "Add events I sign up for to Google Calendar",
    }),
  ).toBeChecked();
  await expect(page.getByLabel("Add them to")).toContainText("Personal");
  await expect(
    page.getByText("Cancelling in the app takes the event off again."),
  ).toBeVisible();
  await shot(page, info, "events-you-sign-up-for");
});

test("Confirm turning adding off saves at once and hides the calendar choice, and it stays off after a reload", async ({
  page,
  context,
}) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  await signIn(context, m.email);
  await page.goto(SETTINGS);
  const adding = page.getByRole("switch", {
    name: "Add events I sign up for to Google Calendar",
  });
  await click(adding);
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(adding).not.toBeChecked();
  await expect(page.getByLabel("Add them to")).toHaveCount(0);

  await page.reload();
  await expect(adding).not.toBeChecked();
});

test("Confirm choosing another calendar in Add them to saves at once and is still chosen after a reload", async ({
  page,
  context,
}) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  await signIn(context, m.email);
  await page.goto(SETTINGS);
  const field = page.getByLabel("Add them to");
  if ((await field.evaluate((el) => el.tagName)) === "SELECT")
    await field.selectOption({ label: "CS classes" });
  else {
    await click(field);
    await page.getByRole("option", { name: "CS classes" }).click();
  }
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Add them to")).toContainText("CS classes");
});

test("Confirm the catch-up offer counts this term's signed-up events that aren't in Google Calendar, and Add 2 events adds them with a toast and the offer goes", async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  const [a, b, there] = [
    await termEvent(),
    await termEvent(),
    await termEvent(),
  ];
  for (const ev of [a, b, there]) await signUp(m.email, ev.id);
  // One was already saved from Google's link, so it isn't counted or added again.
  await setGoogle(m.address, [
    {
      id: m.address,
      name: "Personal",
      events: [{ ...copyOf(there, baseURL!), id: "savedbefore1" }],
    },
  ]);
  await signIn(context, m.email);
  await page.goto(SETTINGS);

  await expect(
    flash(
      page,
      "You're signed up for 2 events this term that aren't in your Google Calendar.",
    ),
  ).toBeVisible();
  await shot(page, info, "catch-up-offer");
  await click(control(page, "Add 2 events to Personal"));
  await expect(page.getByText("Added 2 events.")).toBeVisible();
  await expect(flash(page, /signed up for \d+ events this term/)).toHaveCount(
    0,
  );
  await shot(page, info, "catch-up-added");
});

test("Confirm no catch-up offer shows when every signed-up event this term is already in Google Calendar", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  const ev = await termEvent();
  await signUp(m.email, ev.id);
  await setGoogle(m.address, [
    { id: m.address, name: "Personal", events: [copyOf(ev, baseURL!)] },
  ]);
  await signIn(context, m.email);
  await page.goto(SETTINGS);
  await expect(
    page.getByText("Events you sign up for", { exact: true }),
  ).toBeVisible();
  await expect(flash(page, /signed up for \d+ events? this term/)).toHaveCount(
    0,
  );
});

test("Confirm the event page says In your Google Calendar (Personal) whenever the event is there, before signing up too", async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(!canRead(), NO_READING);
  const m = await connectedMember();
  const ev = await termEvent();
  await setGoogle(m.address, [
    { id: m.address, name: "Personal", events: [copyOf(ev, baseURL!)] },
  ]);
  await signIn(context, m.email);

  await page.goto(`/events/${ev.id}`);
  await expect(
    MAIN(page).getByText("In your Google Calendar (Personal)").first(),
  ).toBeVisible();
  await shot(page, info, "event-in-google-calendar");

  await signUp(m.email, ev.id);
  await page.reload();
  await expect(
    MAIN(page).getByText("In your Google Calendar (Personal)").first(),
  ).toBeVisible();
});

test("Confirm a connected member with adding off sees Add to Google Calendar on a signed-up event, pressing it adds the event with a toast, and the line then shows", async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  const ev = await termEvent();
  await signUp(m.email, ev.id);
  await signIn(context, m.email);
  await page.goto(SETTINGS);
  await click(
    page.getByRole("switch", {
      name: "Add events I sign up for to Google Calendar",
    }),
  );
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.goto(`/events/${ev.id}`);
  await expect(page.getByText("In your Google Calendar")).toHaveCount(0);
  await shot(page, info, "add-to-google-calendar-button");
  await click(
    control(page, "Add to Google Calendar").filter({ visible: true }).first(),
  );
  await expect(page.getByText("Added to Google Calendar.")).toBeVisible();

  // The click queued the work. Deliver the outbox here, as QStash would, with
  // the handlers pointed at the fake Google (the app server's own settings).
  Object.assign(process.env, {
    GOOGLE_TEST_URL: googleURL,
    GOOGLE_MEMBERS_CLIENT_ID: "e2e-members-client",
    GOOGLE_MEMBERS_CLIENT_SECRET: "e2e-members-secret",
  });
  await processOutbox(getDb(), handlers);

  const added = await fakeGet<{ title: string; description?: string }[]>(
    "/__fake/events",
    m.address,
  );
  expect(added.map((e) => e.title)).toEqual([ev.title]);
  expect(added[0]!.description).toContain(`${baseURL}/events/${ev.id}`);
  await page.reload();
  await expect(
    MAIN(page).getByText("In your Google Calendar (Personal)").first(),
  ).toBeVisible();
  await expect(control(page, "Add to Google Calendar")).toHaveCount(0);
});

test("Confirm a connected member with adding on is offered no Add to calendar button after signing up", async ({
  page,
  context,
}) => {
  test.skip(!canAdd(), NO_ADDING);
  const m = await connectedMember();
  const ev = await termEvent();
  await signIn(context, m.email);
  await page.goto(`/events/${ev.id}`);
  await click(control(page, "Sign up").filter({ visible: true }).first());
  await expect(page.getByText("You're signed up").first()).toBeVisible();
  await expect(control(page, "Add to calendar")).toHaveCount(0);
  await expect(control(page, "Add to Google Calendar")).toHaveCount(0);
});

test("Confirm a signed-up member who hasn't connected sees Add to calendar with Google Calendar, Apple, Outlook or another app and Connect Google Calendar, and cancelling the sign-up removes it", async ({
  page,
  context,
}, info) => {
  const m = await makeMember();
  const ev = await termEvent();
  await signIn(context, m.email);
  await page.goto(`/events/${ev.id}`);
  await expect(control(page, "Add to calendar")).toHaveCount(0); // not signed up

  await click(control(page, "Sign up").filter({ visible: true }).first());
  await expect(page.getByText("You're signed up").first()).toBeVisible();
  const open = control(page, "Add to calendar")
    .filter({ visible: true })
    .first();
  await click(open);
  const item = (name: string) =>
    page
      .getByRole("menuitem", { name })
      .or(page.getByRole("link", { name }))
      .or(page.getByRole("button", { name }))
      .filter({ visible: true })
      .first();
  await expect(item("Google Calendar").first()).toBeVisible();
  await expect(item("Apple, Outlook or another app")).toBeVisible();
  if (canRead()) await expect(item("Connect Google Calendar")).toBeVisible();
  await shot(page, info, "add-to-calendar-menu");
  await page.keyboard.press("Escape");

  await click(
    control(page, "Cancel sign-up").filter({ visible: true }).first(),
  );
  await expect(control(page, "Add to calendar")).toHaveCount(0);
});

test("Confirm Apple, Outlook or another app downloads a one-event file with the chapter event's iCalendar UID and HQ's link, and nothing is sent to Google", async ({
  page,
  context,
  baseURL,
}) => {
  const m = await makeMember();
  const ev = await termEvent();
  await signUp(m.email, ev.id);
  await signIn(context, m.email);
  await page.goto(`/events/${ev.id}`);
  await click(
    control(page, "Add to calendar").filter({ visible: true }).first(),
  );
  const download = page.waitForEvent("download");
  await click(
    page
      .getByRole("menuitem", { name: "Apple, Outlook or another app" })
      .or(page.getByRole("link", { name: "Apple, Outlook or another app" }))
      .or(page.getByRole("button", { name: "Apple, Outlook or another app" }))
      .filter({ visible: true })
      .first(),
  );
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.ics$/);
  // The file is saved without leaving the event.
  await expect(page).toHaveURL(new RegExp(`/events/${ev.id}$`));
  await expect(
    page.getByRole("heading", { name: ev.title, level: 1 }),
  ).toBeVisible();
  const text = (await import("node:fs/promises"))
    .readFile((await file.path())!, "utf8")
    .then((t) => t.replace(/\r?\n[ \t]/g, ""));
  const ics = await text;
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain(`UID:${ev.id.replaceAll("-", "")}@google.com`);
  expect(ics).toContain(`SUMMARY:${ev.title}`);
  expect(ics).toContain(`${baseURL}/events/${ev.id}`);
  expect(ics).not.toMatch(/ATTENDEE|METHOD:/);
  const added = await fakeGet<unknown[]>("/__fake/events", m.address);
  expect(added).toEqual([]);
});

test("Confirm Google Calendar in the Add to calendar menu opens Google's new-event page in a new tab with the event filled in", async ({
  page,
  context,
  baseURL,
}) => {
  const m = await makeMember();
  const ev = await termEvent();
  await signUp(m.email, ev.id);
  await signIn(context, m.email);
  // Nothing in a test ever reaches the real Google.
  await context.route("https://calendar.google.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: GOOGLE_PAGE }),
  );
  await page.goto(`/events/${ev.id}`);
  await click(
    control(page, "Add to calendar").filter({ visible: true }).first(),
  );
  const popup = context.waitForEvent("page");
  await click(
    page
      .getByRole("menuitem", { name: "Google Calendar", exact: true })
      .or(page.getByRole("link", { name: "Google Calendar", exact: true }))
      .or(page.getByRole("button", { name: "Google Calendar", exact: true }))
      .filter({ visible: true })
      .first(),
  );
  const url = new URL((await popup).url());
  expect(url.origin + url.pathname).toBe(
    "https://calendar.google.com/calendar/render",
  );
  expect(url.searchParams.get("action")).toBe("TEMPLATE");
  expect(url.searchParams.get("text")).toBe(ev.title);
  expect(url.searchParams.get("details")).toContain(
    `${baseURL}/events/${ev.id}`,
  );
});

test("Confirm Connect Google Calendar in the Add to calendar menu opens Google Calendar settings", async ({
  page,
  context,
}) => {
  test.skip(!canRead(), NO_READING);
  const m = await makeMember();
  const ev = await termEvent();
  await signUp(m.email, ev.id);
  await signIn(context, m.email);
  await page.goto(`/events/${ev.id}`);
  await click(
    control(page, "Add to calendar").filter({ visible: true }).first(),
  );
  await click(
    page
      .getByRole("menuitem", { name: "Connect Google Calendar" })
      .or(page.getByRole("link", { name: "Connect Google Calendar" }))
      .or(page.getByRole("button", { name: "Connect Google Calendar" }))
      .filter({ visible: true })
      .first(),
  );
  await page.waitForURL(new RegExp(SETTINGS));
});

test("Confirm a member who isn't signed up and hasn't connected sees nothing about Google Calendar on the event page", async ({
  page,
  context,
}) => {
  const m = await makeMember();
  const ev = await termEvent();
  await signIn(context, m.email);
  await page.goto(`/events/${ev.id}`);
  await expect(
    page.getByRole("heading", { name: ev.title }).first(),
  ).toBeVisible();
  await expect(
    MAIN(page).getByText(/Google Calendar|Add to calendar/),
  ).toHaveCount(0);
});
