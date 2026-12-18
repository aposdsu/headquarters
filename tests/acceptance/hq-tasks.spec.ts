import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { closeEvent, saveDecisions } from "../../server/actions/closing.ts";
import { submitAttendance } from "../../server/actions/events.ts";
import { getChapterSettings } from "../../server/chapter-settings.ts";
import { formatChapterTime } from "../../server/chapter-time.ts";
import { click, control, needsDatabase, shot } from "./shell-helpers";
import { officer, sessionFor, tag } from "./closing-helpers";
import { pastEvent } from "./hq-tasks-helpers";

// The tasks HQ adds, as rows in the Tasks list. When each appears, who gets it and
// when it ticks off are in hq-tasks.test.ts. These rely on the second approval being
// off and the Close task going to the organiser and chairs, the starting values.

needsDatabase();

test("Confirm HQ's tasks show as rows with no checkbox that open the event or its close page, and once done say when and why", async ({
  browser,
}, testInfo) => {
  const organiser = await officer(`Org${tag()}`);
  const closer = await officer(`Closer${tag()}`, "close-events");
  // Whoever can close an event records themselves on its Close page, so the
  // Submit attendance rows are another member's.
  const attendee = await officer(`Attendee${tag()}`);
  const on = { memberId: attendee.id };
  const sent = await pastEvent(organiser.id, on);
  const decided = await pastEvent(organiser.id, on);
  const page = await sessionFor(browser, attendee.email);
  const organiserPage = await sessionFor(browser, organiser.email);
  const row = (title: string, of = page) =>
    of.getByRole("main").getByRole("listitem").filter({ hasText: title });
  const submit = row(`Submit attendance for ${sent.title}`);
  const close = row(`Close ${sent.title}`, organiserPage);

  await page.goto("/tasks");
  await expect(submit).toContainText(
    "Added by HQ · Ticks off when you submit attendance",
  );
  await organiserPage.goto("/tasks");
  await expect(close).toContainText("Added by HQ · Ticks off when it's closed");
  for (const r of [submit, close]) {
    await expect(
      r.getByRole("img", { name: "Done automatically" }),
    ).toBeVisible();
    await expect(r.getByRole("checkbox")).toHaveCount(0);
  }
  await expect(submit.getByRole("link")).toHaveAttribute(
    "href",
    `/events/${sent.id}`,
  );
  await expect(close.getByRole("link")).toHaveAttribute(
    "href",
    `/events/${sent.id}/close`,
  );
  await shot(page, testInfo, "hq-tasks-to-do");

  await organiserPage.goto("/");
  await expect(organiserPage.getByRole("main")).toContainText(
    `Close ${sent.title}`,
  );

  const db = getDb();
  const attendance = await submitAttendance(
    db,
    { memberId: attendee.id },
    { id: sent.id, summary: "Sorted cans" },
  );
  expect(attendance.ok, JSON.stringify(attendance)).toBe(true);
  const decision = await saveDecisions(
    db,
    { memberId: closer.id },
    {
      eventId: decided.id,
      decisions: [
        { memberId: attendee.id, decision: "approved", drove: false },
      ],
    },
  );
  expect(decision.ok, JSON.stringify(decision)).toBe(true);
  const closed = await closeEvent(
    db,
    { memberId: closer.id },
    { eventId: sent.id },
  );
  expect(closed.ok, JSON.stringify(closed)).toBe(true);

  const { timeZone } = await getChapterSettings(db);
  const today = formatChapterTime(new Date(), timeZone, "EEE, MMM d");
  await page.goto("/tasks");
  await click(page.getByRole("tab", { name: /^Done/ }));
  await expect(submit).toContainText(
    `Done ${today}, when you submitted attendance`,
  );
  await expect(row(`Submit attendance for ${decided.title}`)).toContainText(
    new RegExp(`Done ${today}, when .*${closer.lastName} decided it`),
  );
  await shot(page, testInfo, "hq-tasks-submit-done");
  // Who closed it is named too.
  await organiserPage.goto("/tasks");
  await click(organiserPage.getByRole("tab", { name: /^Done/ }));
  await expect(close).toContainText(`Done ${today}`);
  await expect(close).toContainText(closer.lastName);
  await shot(organiserPage, testInfo, "hq-tasks-close-done");
});

test('Confirm on an ended event a member who checked in keeps "Checked in" with no "Submit attendance", and one who did not still gets it', async ({
  browser,
}, testInfo) => {
  // Not the organiser, whose ended event offers "Close event" first.
  const organiser = await officer(`Org${tag()}`);
  const absent = await officer(`Absent${tag()}`);
  const missed = await pastEvent(organiser.id, { memberId: absent.id });
  const absentPage = await sessionFor(browser, absent.email);
  await absentPage.goto(`/events/${missed.id}`);
  await expect(control(absentPage, "Submit attendance").first()).toBeVisible();

  const member = await officer(`Came${tag()}`);
  const event = await pastEvent(organiser.id, {
    memberId: member.id,
    checkedIn: true,
  });
  const page = await sessionFor(browser, member.email);
  await page.goto(`/events/${event.id}`);
  await expect(
    page.getByRole("main").getByText("Checked in").first(),
  ).toBeVisible();
  await expect(control(page, "Submit attendance")).toHaveCount(0);
  await shot(page, testInfo, "checked-in-no-submit");
});
