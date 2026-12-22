import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  chapterSettings,
  eventCars,
  eventChairCredits,
  eventChairs,
  eventCredits,
} from "../../server/db/schema.ts";
import { changeChapterSettings } from "../../server/actions/chapter-settings.ts";
import { saveDecisions } from "../../server/actions/closing.ts";
import { keepEventsSettings } from "./chapter-settings-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";
import {
  endedEvent,
  eventCredit,
  officer,
  personRow,
  sessionFor,
  tag,
} from "./closing-helpers";
import { makeMember } from "./roster-helpers";

// Closing, the chapter settings it reads: the Events settings page's "Closing needs a
// second approval", the screens while a close waits for approval, and the "Chair" and
// "Drove" lines under names. They change chapter-wide settings, so they run one at a
// time after the other specs and put every setting back.

needsDatabase();

/** Turns the second approval on or off without the form. */
async function needApproval(on: boolean) {
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const r = await changeChapterSettings(
    getDb(),
    { memberId: admin.id },
    { closeNeedsApproval: on },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

let restoreSettings: (() => Promise<void>) | undefined;
test.beforeEach(async () => {
  restoreSettings = await keepEventsSettings();
});
test.afterEach(async () => {
  await restoreSettings?.();
});

test("Confirm turning on the second approval asks first, then saves it", async ({
  browser,
}, testInfo) => {
  const admin = await officer(`Settings${tag()}`, "change-chapter-settings");
  const page = await sessionFor(browser, admin.email);
  await page.goto("/settings/chapter/events");
  const box = page.getByRole("checkbox", {
    name: "Closing needs a second approval",
  });
  await expect(box).not.toBeChecked();
  await click(box);
  await click(page.getByRole("button", { name: "Save changes" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Make closing need a second approval?");
  await shot(page, testInfo, "turn-on-approval");
  await click(dialog.getByRole("button", { name: "Turn on approval" }));
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(box).toBeChecked();
});

test("Confirm with the second approval on, the closer's close waits and another officer's approval gives the credit", async ({
  browser,
}, testInfo) => {
  await needApproval(true);
  const organiser = await officer(`Org${tag()}`);
  const closer = await officer(`Closer${tag()}`, "close-events");
  const ev = await endedEvent(organiser.id);
  await saveDecisions(
    getDb(),
    { memberId: closer.id },
    {
      eventId: ev.id,
      decisions: [
        { memberId: ev.approve.id, decision: "approved", drove: false },
        { memberId: ev.reject.id, decision: "rejected", drove: false },
      ],
    },
  );

  const closerPage = await sessionFor(browser, closer.email);
  await closerPage.goto(`/events/${ev.id}/close`);
  await click(closerPage.getByRole("button", { name: "Close event" }).first());
  const confirm = closerPage.getByRole("dialog");
  await expect(confirm).toContainText(
    "Members get their hours and credit once someone else approves it",
  );
  await click(confirm.getByRole("button", { name: "Close event" }));
  await expect(
    closerPage.getByText("Waiting for approval").first(),
  ).toBeVisible();
  await expect(closerPage.getByRole("button", { name: "Approve" })).toHaveCount(
    0,
  );
  expect(await eventCredit(ev.id)).toEqual([]);

  const approverPage = await sessionFor(browser, organiser.email);
  await approverPage.goto(`/events/${ev.id}/close`);
  await expect(approverPage.getByText(/closed this event/)).toBeVisible();
  await shot(approverPage, testInfo, "waiting-for-approval");
  await click(
    approverPage.getByRole("button", { name: "Approve", exact: true }),
  );
  const approve = approverPage.getByRole("dialog");
  await expect(approve).toContainText("Approve this close?");
  await click(approve.getByRole("button", { name: "Approve", exact: true }));
  await expect(
    approverPage.getByText("Approved. Members have their credit."),
  ).toBeVisible();
  await expect.poll(async () => (await eventCredit(ev.id)).length).toBe(2);
  expect(
    (await eventCredit(ev.id)).every((c) => c.memberId === ev.approve.id),
  ).toBe(true);
});

test("Confirm the closing list shows Chair · +1h and Drove · +1h under names", async ({
  browser,
}, testInfo) => {
  await getDb()
    .insert(chapterSettings)
    .values({ name: "chairCredit", value: "true" })
    .onConflictDoUpdate({
      target: chapterSettings.name,
      set: { value: "true" },
    });
  const organiser = await officer(`Org${tag()}`);
  const ev = await endedEvent(organiser.id);
  const chair = await makeMember({
    firstName: "Chair",
    lastName: `Closing${ev.t}`,
  });
  const db = getDb();
  await db.insert(eventChairs).values({ eventId: ev.id, memberId: chair.id });
  await db.insert(eventChairCredits).values({
    eventId: ev.id,
    memberId: chair.id,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db.insert(eventCredits).values({
    eventId: ev.id,
    kind: "driving",
    position: 0,
    requirementId: ev.service.id,
    amount: 60,
  });
  await db
    .insert(eventCars)
    .values({ eventId: ev.id, driverId: ev.approve.id, seats: 3 });

  const page = await sessionFor(browser, organiser.email);
  await page.goto(`/events/${ev.id}/close`);
  await expect(personRow(page, `Chair Closing${ev.t}`).first()).toContainText(
    "Chair · +1h",
  );
  await expect(personRow(page, ev.approve.name).first()).toContainText(
    "Drove · +1h",
  );
  await expect(personRow(page, ev.reject.name).first()).not.toContainText(
    "Drove",
  );
  await shot(page, testInfo, "chair-and-driver-lines");
});
