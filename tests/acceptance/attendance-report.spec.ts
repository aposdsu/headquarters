import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
} from "../../server/db/schema.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { execId, officer, tag } from "./closing-helpers";
import { choose, makeMember } from "./roster-helpers";
import { click, isPhone, needsDatabase, shot } from "./shell-helpers";
import { sidewaysScroll } from "./layout-helpers";

// The attendance across events screen (/reports/attendance) at phone and desktop
// width. Which events and people it holds and what each cell says are covered in
// attendance-report.test.ts.
//
// Names the screen must carry: the title "Attendance across events", reached from
// a link of that name under Reports; filters "From", "To" and "Requirement"
// ("All requirements"), in the address as ?from=&to=, and on phones behind
// "Filter" in a sheet "Filter attendance" whose apply button reads
// "Show <n> events"; From and To are HQ's date picker, a button named
// "From date, <day>" or "To date, <day>" that opens a calendar with "Previous
// month" and one button per day ("Tue, May 15"); a table captioned
// "Attendance across events, ..." with
// columns Member, Attended, then one per event, newest first; a blank cell is
// read as "Not signed up".
//
// SHARED STATE: every test makes its own officer, requirements, events and
// members. Events are dated in 2019, and the tests that count choose their own
// requirement, so no other test's events are counted.

needsDatabase();

const main = (page: Page) => page.getByRole("main");
const REPORT = "/reports/attendance";
const YEAR = `${REPORT}?from=2019-01-01&to=2019-12-31`;

/**
 * Two requirements and two closed events: "Cleanup" (first requirement, Mar 15)
 * with one member who attended, one who didn't and one excused, and "Mixer"
 * (second requirement, Apr 20) that only the first member signed up for.
 */
async function closedEvents() {
  const t = tag();
  const db = getDb();
  const actor = { memberId: await execId() };
  const requirement = async (name: string) => {
    const r = await createRequirement(db, actor, { name, kind: "hours" });
    if (!r.ok) throw new Error(JSON.stringify(r));
    return { id: r.data.id as string, name };
  };
  const rush = await requirement(`Rush${t}`);
  const other = await requirement(`Other${t}`);
  const person = async (firstName: string) => {
    const m = await makeMember({ firstName, lastName: `Att${t}` });
    return { id: m.id, name: `${firstName} Att${t}` };
  };
  const avery = await person("Avery");
  const blake = await person("Blake");
  const casey = await person("Casey");

  const closedEvent = async (
    title: string,
    day: string,
    requirementId: string,
    people: [string, "approved" | "rejected" | "excused"][],
  ) => {
    const startsAt = new Date(`${day}T19:00:00Z`);
    const [event] = await db
      .insert(events)
      .values({
        title,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 60 * 60_000),
        closedAt: startsAt,
        closeApprovedAt: startsAt,
      })
      .returning({ id: events.id });
    const eventId = event!.id;
    await db.insert(eventCredits).values({
      eventId,
      kind: "attending",
      position: 0,
      requirementId,
      amount: 60,
    });
    for (const [memberId, decision] of people) {
      await db.insert(eventSignUps).values({ eventId, memberId });
      await db
        .insert(eventAttendanceDecisions)
        .values({ eventId, memberId, decision });
    }
    return { id: eventId, title };
  };
  const cleanup = await closedEvent(`Cleanup ${t}`, "2019-03-15", rush.id, [
    [avery.id, "approved"],
    [blake.id, "rejected"],
    [casey.id, "excused"],
  ]);
  const mixer = await closedEvent(`Mixer ${t}`, "2019-04-20", other.id, [
    [avery.id, "approved"],
  ]);
  return { t, rush, other, avery, blake, casey, cleanup, mixer };
}

const table = (page: Page) =>
  main(page).getByRole("table", { name: /^Attendance across events/ });
const rowOf = (page: Page, name: string | RegExp) =>
  table(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name }) });
/** A row's cells after the member's name: Attended, then each event. */
const cellsOf = (page: Page, name: string | RegExp) =>
  rowOf(page, name).getByRole("cell");

async function expectCells(page: Page, name: string, cells: string[]) {
  await expect(cellsOf(page, name)).toHaveCount(cells.length);
  for (const [i, text] of cells.entries()) {
    await expect(cellsOf(page, name).nth(i)).toHaveAccessibleName(text);
  }
}

/** Chooses a requirement, through the filter sheet on a phone. */
async function chooseRequirement(page: Page, name: string, shown: string) {
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Filter/ }));
    await expect(
      page.getByRole("dialog", { name: "Filter attendance" }),
    ).toBeVisible();
  }
  await choose(page, "Requirement", name);
  if (isPhone(page)) {
    await click(page.getByRole("button", { name: `Show ${shown}` }));
  }
}

test("Confirm an officer with View reports sees members against closed events for the chosen dates, marked Attended, Didn't attend or Excused, and blank where they never signed up", async ({
  context,
  page,
}, testInfo) => {
  const w = await closedEvents();
  const viewer = await officer(`View${tag()}`, "view-reports", "download-csvs");
  await signIn(context, viewer.email);

  await page.goto("/reports");
  const report = main(page).getByRole("link", {
    name: "Attendance across events",
  });
  // The ready-made reports may sit under the "Custom reports" tab.
  const tab = page.getByRole("link", { name: "Custom reports" });
  await expect(report.or(tab).first()).toBeVisible();
  if (!(await report.count())) await click(tab.first());
  await click(report);
  await expect(page).toHaveURL(new RegExp(`${REPORT}$`));
  await expect(
    page.getByRole("heading", { name: "Attendance across events" }),
  ).toBeVisible();

  await page.goto(YEAR);
  const headers = table(page).getByRole("columnheader");
  await expect(headers.first()).toContainText("Member");
  await expect(headers.nth(1)).toContainText("Attended");
  // Other runs' events may share the dates, so only these two's order counts.
  await expect(table(page).getByText(w.cleanup.title)).toBeVisible();
  const texts = await headers.allInnerTexts();
  const at = (title: string) => texts.findIndex((h) => h.includes(title));
  expect(at(w.mixer.title), "newest first").toBeLessThan(at(w.cleanup.title));

  await chooseRequirement(page, w.rush.name, "1 event");
  await expect(headers).toHaveCount(3);
  await expect(headers.nth(2)).toContainText(w.cleanup.title);
  await expect(headers.nth(2)).toContainText("Mar 15, 2019");
  await expect(
    headers.nth(2).getByRole("link", { name: w.cleanup.title }),
  ).toHaveAttribute("href", `/events/${w.cleanup.id}`);
  await expect(main(page).getByText("3 members")).toBeVisible();
  await expectCells(page, w.avery.name, ["1 of 1", "Attended"]);
  await expectCells(page, w.blake.name, ["0 of 1", "Didn't attend"]);
  await expectCells(page, w.casey.name, ["0 of 0", "Excused"]);
  await expectCells(page, "Total", ["1 of 2", "1 of 2"]);
  await shot(page, testInfo, "attendance across events");

  // Back to every requirement, where Blake never signed up for the Mixer.
  await page.goto(YEAR);
  await expect(table(page).getByText(w.mixer.title)).toBeVisible();
  const all = await headers.allInnerTexts();
  const column = all.findIndex((h) => h.includes(w.mixer.title));
  await expect(
    cellsOf(page, w.blake.name).nth(column - 1),
  ).toHaveAccessibleName("Not signed up");
});

test("Confirm filtering by requirement shows only that requirement's events, and Download CSV gives a file of what is shown", async ({
  context,
  page,
}, testInfo) => {
  const w = await closedEvents();
  const viewer = await officer(`View${tag()}`, "view-reports", "download-csvs");
  await signIn(context, viewer.email);
  await page.goto(YEAR);
  await expect(table(page).getByText(w.mixer.title)).toBeVisible();

  await chooseRequirement(page, w.other.name, "1 event");
  await expect(table(page).getByText(w.cleanup.title)).toHaveCount(0);
  await expect(table(page).getByText(w.mixer.title)).toBeVisible();
  await expect(rowOf(page, w.blake.name)).toHaveCount(0);
  await expectCells(page, w.avery.name, ["1 of 1", "Attended"]);

  const file = `attendance-other${w.t}-2019-01-01-to-2019-12-31.csv`;
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(page.getByRole("button", { name: "Download CSV", exact: true })),
  ]);
  expect(download.suggestedFilename()).toBe(file);
  await expect(page.getByText(`Downloaded ${file}.`)).toBeVisible();
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain(`${w.mixer.title}, Apr 20, 2019`);
  expect(csv).toContain(w.avery.name);
  expect(csv).not.toContain(w.cleanup.title);
  expect(csv).not.toContain(w.blake.name);
  await shot(page, testInfo, "attendance filtered and downloaded");
});

test("Confirm a member without View reports is refused attendance across events", async ({
  context,
  page,
}, testInfo) => {
  const w = await closedEvents();
  const member = await officer(`Plain${tag()}`, "download-csvs");
  await signIn(context, member.email);
  await page.goto(YEAR);
  await expect(
    main(page).getByText("You don't have permission to see this."),
  ).toBeVisible();
  await expect(page.getByText(w.avery.name)).toHaveCount(0);
  await expect(page.getByText(w.cleanup.title)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download CSV" })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "attendance refused");
});

test("Confirm an officer without Download CSVs sees attendance across events with no Download CSV button", async ({
  context,
  page,
}, testInfo) => {
  const w = await closedEvents();
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  await page.goto(YEAR);
  await expect(rowOf(page, w.avery.name)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download CSV" })).toHaveCount(
    0,
  );
  await shot(page, testInfo, "attendance without download");
});

test("Confirm a To date before the From date is explained, and filters that match nothing can be cleared", async ({
  context,
  page,
}, testInfo) => {
  const w = await closedEvents();
  const viewer = await officer(`View${tag()}`, "view-reports");
  await signIn(context, viewer.email);
  // A month with no events at all.
  const EMPTY = `${REPORT}?from=1990-06-01&to=1990-06-30`;
  await page.goto(EMPTY);
  await expect(
    main(page).getByText("Nothing matches these filters."),
  ).toBeVisible();

  if (isPhone(page)) {
    await click(page.getByRole("button", { name: /^Filter/ }));
  }
  // To moves to the month before From, through the picker's calendar.
  await click(page.getByRole("button", { name: /^To date, / }));
  await click(page.getByRole("button", { name: "Previous month" }));
  await click(page.getByRole("button", { name: "Tue, May 15" }));
  await expect(
    page.getByText("Choose a To date on or after the From date."),
  ).toBeVisible();
  await shot(page, testInfo, "attendance dates the wrong way round");

  await page.goto(EMPTY);
  // Phones also offer "Clear filters" after the filter chips, so this one is
  // the button in the box, which is named by its "0 members" header.
  const box = main(page).getByRole("region", { name: /members$/ });
  await click(box.getByRole("button", { name: "Clear filters" }));
  // The dates go back to this term, which holds none of the 2019 events.
  await expect(
    main(page).getByText("Nothing matches these filters."),
  ).toHaveCount(0);
  await expect(page.getByText(w.cleanup.title)).toHaveCount(0);
});

test("Confirm a tablet's attendance table with many events scrolls inside its box, never the whole page", async ({
  context,
  page,
}, testInfo) => {
  test.skip(isPhone(page), "Sets its own width");
  const t = tag();
  const viewer = await officer(`Wide${t}`, "view-reports");
  const person = await makeMember({
    firstName: "Anastasia-Gabrielle",
    lastName: `Featherstonehaughvanderbiltworthington ${t}`,
  });
  const db = getDb();
  // A year no other test dates events in, and the person at the newest one
  // only, so the columns further right read "Not signed up".
  for (let day = 1; day <= 10; day++) {
    const startsAt = new Date(Date.UTC(2016, 2, day, 19));
    const [event] = await db
      .insert(events)
      .values({
        title: `Service day ${day} ${t}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        closedAt: startsAt,
        closeApprovedAt: startsAt,
      })
      .returning({ id: events.id });
    if (day === 10) {
      await db
        .insert(eventSignUps)
        .values({ eventId: event!.id, memberId: person.id });
      await db.insert(eventAttendanceDecisions).values({
        eventId: event!.id,
        memberId: person.id,
        decision: "approved",
      });
    }
  }
  await signIn(context, viewer.email);
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(`${REPORT}?from=2016-01-01&to=2016-12-31`);
  await expect(table(page)).toContainText(t);
  expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
  await shot(page, testInfo, "tablet-attendance-table");
});
