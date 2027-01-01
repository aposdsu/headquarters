import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { test, expect as baseExpect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendars,
  credits,
  eventCheckIns,
  eventCredits,
  eventGuests,
  events,
  eventSignUps,
  eventWaitlist,
  members,
  notifications,
  requirementTerms,
} from "../../server/db/schema.ts";
import {
  createRequirement,
  deleteRequirement,
} from "../../server/actions/requirements.ts";
import {
  createCalendar,
  deleteCalendar,
} from "../../server/actions/calendars.ts";
import {
  cancelEvent,
  createEvent,
  deleteEvent,
} from "../../server/actions/events.ts";
import { getEvent } from "../../server/events.ts";
import { processOutbox } from "../../server/jobs/outbox.ts";
import { handlers } from "../../server/jobs/handlers.ts";
import { eventCancelledEmail } from "../../server/email/event-cancelled.ts";
import { SEEDED, click, needsDatabase, shot } from "./shell-helpers";
import { makeMember } from "./roster-helpers";

// Cancel before delete. An event with participants is cancelled, with
// a reason, before it can be deleted. A participant is a sign-up, a waiting
// list entry, a guest, a check-in or credit given.
//
// What these tests expect (assumed where the design gives no exact name):
// - the cancel dialog "Cancel this event?" has a textbox labelled "Reason"; its
//   "Cancel event" button is aria-disabled="true" (not disabled) while a
//   required reason is blank, described by "Write why it's cancelled to turn on
//   Cancel event."; the error "Say why it's cancelled." shows after trying;
// - the server actions keep their input: cancelEvent(db, actor, { id,
//   applyTo?, message? }) where message is the reason; deleteEvent(db, actor,
//   { id, applyTo? }); a refusal is { ok: false };
// - a cancelled event's notification says "<title> on <day> is cancelled." with
//   "Reason: <reason>" as its own line, and so does the email.

needsDatabase();
test.use({ serviceWorkers: "block" });
test.describe.configure({ timeout: 120_000 });
// Opening a confirmation asks the server what it would change first.
const expect = baseExpect.configure({ timeout: 30_000 });

const tag = () => randomUUID().slice(0, 6);
const MAIN = (page: Page) => page.getByRole("main");
const CANCEL = "Cancel event…";
const DELETE = "Delete event…";
const REASON_NEEDED = "Write why it's cancelled to turn on Cancel event.";

const db = () => getDb();
const execId = async () =>
  (
    await db()
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, SEEDED.exec))
  )[0]!.id;
const asExec = async () => ({ memberId: await execId() });

type Kind = "sign-up" | "waiting list" | "guest" | "check-in" | "credit";
const KINDS: Kind[] = [
  "sign-up",
  "waiting list",
  "guest",
  "check-in",
  "credit",
];

/** An event of the executive board member, with nobody on it. */
async function makeEvent(over: Record<string, unknown> = {}) {
  const t = tag();
  const requirement = await createRequirement(db(), await asExec(), {
    name: `Service ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const title = `Cancel first ${t}`;
  const made = await createEvent(db(), await asExec(), {
    title,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
    ...over,
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, title, t };
}

/** Puts one kind of person on the event, the way the app would. */
async function putOn(id: string, kind: Kind) {
  const t = tag();
  const m = await makeMember({ lastName: `Person${t}`, signIn: true });
  if (kind === "sign-up")
    await db().insert(eventSignUps).values({ eventId: id, memberId: m.id });
  if (kind === "waiting list")
    await db().insert(eventWaitlist).values({ eventId: id, memberId: m.id });
  if (kind === "guest")
    await db()
      .insert(eventGuests)
      .values({ eventId: id, name: `Guest ${t}`, email: null });
  if (kind === "check-in")
    await db()
      .insert(eventCheckIns)
      .values({ eventId: id, memberId: m.id, method: "hand" });
  if (kind === "credit") {
    const [gives] = await db()
      .select({
        requirementId: eventCredits.requirementId,
        termId: requirementTerms.termId,
      })
      .from(eventCredits)
      .innerJoin(
        requirementTerms,
        eq(requirementTerms.requirementId, eventCredits.requirementId),
      )
      .where(eq(eventCredits.eventId, id));
    await db()
      .insert(credits)
      .values({
        ...gives!,
        memberId: m.id,
        eventId: id,
        amount: 60,
        source: "event",
      });
  }
  return m;
}

async function makeEventWith(kind: Kind = "sign-up") {
  const ev = await makeEvent();
  const person = await putOn(ev.id, kind);
  return { ...ev, person };
}

/** Three Tuesdays in March 2030: the 5th, 12th and 19th. */
async function makeSeries() {
  const ev = await makeEvent({
    starts: "2030-03-05T18:00",
    ends: "2030-03-05T20:00",
    repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
  });
  const rows = await db()
    .select()
    .from(events)
    .where(eq(events.title, ev.title));
  const ids = rows
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((r) => r.id);
  return { ...ev, ids };
}

const cancelledAt = async (id: string) =>
  (await getEvent(db(), id))?.cancelled ?? null;
const exists = async (id: string) => (await getEvent(db(), id)) !== null;

const dialogNamed = (page: Page, name: string) =>
  page.getByRole("dialog", { name });
const moreActions = (page: Page) =>
  page.getByRole("button", { name: "More actions" }).filter({ visible: true });
async function openFromPage(page: Page, id: string, item: string) {
  await page.goto(`/events/${id}`);
  const more = moreActions(page).first();
  // On phones the button is disabled and busy while the dialog info loads.
  await expect(more).toBeEnabled({ timeout: 60_000 });
  await expect(more).not.toHaveAttribute("aria-busy", "true", {
    timeout: 60_000,
  });
  await click(more);
  await click(page.getByRole("menuitem", { name: item }));
}
const toast = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).filter({ visible: true }).first();
const cancelButton = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Cancel event", exact: true });
const deleteButton = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Delete event", exact: true });

test.describe("Cancel before delete", () => {
  // ---- a reason for cancelling, on screen ---------------------------------

  test("Confirm cancelling an event with participants asks for a Reason, keeps Cancel event dimmed with an explanation until one is written, and spaces alone don't count", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith();
    await openFromPage(page, ev.id, CANCEL);

    const dialog = dialogNamed(page, "Cancel this event?");
    const reason = dialog.getByLabel("Reason");
    await expect(reason).toBeVisible();
    await expect(dialog.getByLabel("Message")).toHaveCount(0);
    await expect(dialog.getByText("Required", { exact: true })).toBeVisible();
    const button = cancelButton(dialog);
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toHaveAccessibleDescription(REASON_NEEDED);
    await expect(dialog.getByText(REASON_NEEDED)).toBeVisible();
    await shot(page, testInfo, "cancel-reason-required");

    // Pressing it does nothing.
    await button.click({ force: true });
    await expect(dialog).toBeVisible();
    expect(await cancelledAt(ev.id)).toBeNull();

    await reason.fill("     ");
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await button.click({ force: true });
    await expect(dialog).toBeVisible();
    expect(await cancelledAt(ev.id)).toBeNull();

    await reason.fill("The venue is closed.");
    await expect(button).not.toHaveAttribute("aria-disabled", "true");
    await expect(dialog.getByText(REASON_NEEDED)).toHaveCount(0);
    await shot(page, testInfo, "cancel-reason-written");
    await click(button);
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();
    expect((await cancelledAt(ev.id))?.message).toBe("The venue is closed.");
  });

  test("Confirm the Reason box is optional, and Cancel event works with it empty, when nobody is on the event", async ({
    context,
    page,
  }) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEvent();
    await openFromPage(page, ev.id, CANCEL);

    const dialog = dialogNamed(page, "Cancel this event?");
    await expect(dialog).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByLabel("Reason")).toBeVisible();
    await expect(dialog.getByText("Optional", { exact: true })).toBeVisible();
    await expect(dialog.getByText(REASON_NEEDED)).toHaveCount(0);
    await expect(cancelButton(dialog)).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await click(cancelButton(dialog));
    await expect(
      page.getByText("Cancelled", { exact: true }).first(),
    ).toBeVisible();
    expect(await cancelledAt(ev.id)).not.toBeNull();
  });

  test("Confirm the reason is shown on the event page as the cancelled flash's second line, to the person who cancelled and to someone who was signed up", async ({
    browser,
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith();
    const reason = `The field is flooded ${ev.t}`;
    await openFromPage(page, ev.id, CANCEL);
    const dialog = dialogNamed(page, "Cancel this event?");
    await dialog.getByLabel("Reason").fill(reason);
    await click(cancelButton(dialog));
    await expect(
      MAIN(page)
        .getByText(new RegExp(`["“]${reason}["”]`))
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await shot(page, testInfo, "cancelled-with-reason");

    const reader = await browser.newContext();
    try {
      await signIn(reader, ev.person.email);
      const readerPage = await reader.newPage();
      await readerPage.goto(`/events/${ev.id}`);
      await expect(
        MAIN(readerPage)
          .getByText(new RegExp(`["“]${reason}["”]`))
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    } finally {
      await reader.close();
    }
  });

  test("Confirm cancelling a repeating event asks for the reason when any chosen date has participants, says which, and not when none has", async ({
    context,
    page,
  }) => {
    await signIn(context, SEEDED.exec);
    const series = await makeSeries();
    await putOn(series.ids[1]!, "sign-up");
    await putOn(series.ids[2]!, "guest");
    await openFromPage(page, series.ids[0]!, CANCEL);

    const dialog = dialogNamed(page, "Cancel this event?");
    // This event alone: nobody is on the 5th.
    await expect(
      dialog.getByRole("radio", { name: /^This event/ }),
    ).toBeChecked();
    await expect(cancelButton(dialog)).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(dialog.getByText("Optional", { exact: true })).toBeVisible();

    await click(dialog.getByRole("radio", { name: /^All events/ }));
    await expect(
      dialog.getByText("Required because 2 of these dates have participants."),
    ).toBeVisible();
    await expect(cancelButton(dialog)).toHaveAttribute("aria-disabled", "true");
    await dialog.getByLabel("Reason").fill("The venue is closed.");
    await expect(cancelButton(dialog)).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await click(cancelButton(dialog));
    await expect(
      toast(page, "Cancelled. Everyone signed up is being told."),
    ).toBeVisible();
    for (const id of series.ids) {
      expect(await cancelledAt(id)).not.toBeNull();
    }
  });

  // ---- a reason for cancelling, on the server -----------------------------

  for (const kind of KINDS) {
    test(`Confirm the server refuses cancelling an event with a ${kind} on it without a reason, spaces alone, or an empty one, and accepts it with one`, async () => {
      const ev = await makeEventWith(kind);
      for (const message of [undefined, "", "   "]) {
        const refused = await cancelEvent(db(), await asExec(), {
          id: ev.id,
          ...(message === undefined ? {} : { message }),
        } as never);
        expect(refused.ok, JSON.stringify(refused)).toBe(false);
        expect(await cancelledAt(ev.id)).toBeNull();
      }
      const done = await cancelEvent(db(), await asExec(), {
        id: ev.id,
        message: "Rain.",
      } as never);
      expect(done.ok, JSON.stringify(done)).toBe(true);
      expect((await cancelledAt(ev.id))?.message).toBe("Rain.");
    });
  }

  test("Confirm the server accepts cancelling an event nobody is on without a reason", async () => {
    const ev = await makeEvent();
    const done = await cancelEvent(db(), await asExec(), {
      id: ev.id,
    } as never);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await cancelledAt(ev.id)).not.toBeNull();
  });

  test("Confirm the server refuses cancelling a series without a reason when any chosen date has participants, cancelling none of them, and accepts it when none has", async () => {
    const series = await makeSeries();
    await putOn(series.ids[2]!, "sign-up");
    const refused = await cancelEvent(db(), await asExec(), {
      id: series.ids[0]!,
      applyTo: "all",
    } as never);
    expect(refused.ok, JSON.stringify(refused)).toBe(false);
    for (const id of series.ids) expect(await cancelledAt(id)).toBeNull();

    // Without that date in reach, no reason is needed.
    const fine = await cancelEvent(db(), await asExec(), {
      id: series.ids[0]!,
    } as never);
    expect(fine.ok, JSON.stringify(fine)).toBe(true);
    expect(await cancelledAt(series.ids[1]!)).toBeNull();
  });

  test("Confirm the reason goes in the email and the notification members get, on its own line under the first sentence, and a blank reason leaves it out", async () => {
    const ev = await makeEventWith();
    const reason = `The venue is closed for repairs ${ev.t}`;
    const done = await cancelEvent(db(), await asExec(), {
      id: ev.id,
      message: reason,
    } as never);
    expect(done.ok, JSON.stringify(done)).toBe(true);

    const sent = (message: string | null) =>
      eventCancelledEmail({
        to: { name: "Pat Person", address: "pat@example.com" },
        dates: [
          {
            id: ev.id,
            title: ev.title,
            startsAt: new Date("2030-03-02T20:00:00Z"),
            allDay: false,
            message,
          } as never,
        ],
        timeZone: "America/Los_Angeles",
        cancelledBy: "Avery Lin",
        message,
      });
    const email = sent(reason);
    expect(email.text.split("\n")).toContain(`Reason: ${reason}`);
    expect(email.html).toContain(reason);
    expect(sent(null).text).not.toContain("Reason:");

    // The notification is made when the job runs; run the queued jobs here.
    for (let i = 0; i < 3; i++) await processOutbox(db(), handlers);
    const told = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, ev.person.id));
    expect(
      JSON.stringify(
        told.filter((n) => n.kind === "event-cancelled").map((n) => n.parts),
      ),
    ).toContain(`Reason: ${reason}`);
  });

  // ---- deleting -----------------------------------------------------------

  for (const kind of KINDS) {
    test(`Confirm Delete event… isn't in More actions or on the edit form of a not-cancelled event with a ${kind} on it, and the server refuses deleting it`, async ({
      context,
      page,
    }, testInfo) => {
      await signIn(context, SEEDED.exec);
      const ev = await makeEventWith(kind);
      await page.goto(`/events/${ev.id}`);
      await click(moreActions(page).first());
      await expect(page.getByRole("menuitem", { name: CANCEL })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: DELETE })).toHaveCount(0);
      await shot(page, testInfo, `no-delete-with-${kind.replace(" ", "-")}`);
      await page.keyboard.press("Escape");

      await page.goto(`/events/${ev.id}/edit`);
      await expect(
        page.getByRole("button", { name: CANCEL, exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: DELETE, exact: true }),
      ).toHaveCount(0);

      const refused = await deleteEvent(db(), await asExec(), { id: ev.id });
      expect(refused.ok, JSON.stringify(refused)).toBe(false);
      expect(await exists(ev.id)).toBe(true);
    });
  }

  test("Confirm a cancelled event with participants can be deleted from More actions with no second notice: the dialog has no notification row and the toast is Deleted.", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEventWith();
    const cancelled = await cancelEvent(db(), await asExec(), {
      id: ev.id,
      message: "Rain.",
    } as never);
    expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);

    await openFromPage(page, ev.id, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(/(get|gets) a notification in the app/),
    ).toHaveCount(0);
    await shot(page, testInfo, "delete-cancelled-event");
    await click(deleteButton(dialog));
    await expect(toast(page, "Deleted.")).toBeVisible();
    await expect(
      page.getByText("Deleted. Everyone signed up was notified."),
    ).toHaveCount(0);
    expect(await exists(ev.id)).toBe(false);
    const told = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, ev.person.id));
    expect(told.filter((n) => n.kind === "event-deleted")).toHaveLength(0);
  });

  test("Confirm the server deletes a cancelled event with participants, and one nobody is on, and tells nobody a second time", async () => {
    const withPeople = await makeEventWith();
    expect(
      (
        await cancelEvent(db(), await asExec(), {
          id: withPeople.id,
          message: "Rain.",
        } as never)
      ).ok,
    ).toBe(true);
    const gone = await deleteEvent(db(), await asExec(), { id: withPeople.id });
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    expect(await exists(withPeople.id)).toBe(false);
    const told = await db()
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, withPeople.person.id));
    expect(told.filter((n) => n.kind === "event-deleted")).toHaveLength(0);

    const empty = await makeEvent();
    const deleted = await deleteEvent(db(), await asExec(), { id: empty.id });
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    expect(await exists(empty.id)).toBe(false);
  });

  test("Confirm an event nobody is on can be deleted straight away from More actions, with Delete event… there", async ({
    context,
    page,
  }) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEvent();
    await openFromPage(page, ev.id, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    await click(deleteButton(dialog));
    await expect(toast(page, "Deleted.")).toBeVisible();
    expect(await exists(ev.id)).toBe(false);

    const second = await makeEvent();
    await page.goto(`/events/${second.id}/edit`);
    await expect(
      page.getByRole("button", { name: DELETE, exact: true }),
    ).toBeVisible();
  });

  test("Confirm someone signing up while the delete dialog is open makes Delete event refuse, say why and offer to cancel instead, deleting nothing", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const ev = await makeEvent();
    await openFromPage(page, ev.id, DELETE);
    const dialog = dialogNamed(page, "Delete this event?");
    await expect(dialog).toBeVisible();

    await putOn(ev.id, "sign-up");
    await click(deleteButton(dialog));
    await expect(
      dialog.getByText(
        "Someone signed up while this was open, so it can't be deleted.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText("Cancel it instead, so they're told why."),
    ).toBeVisible();
    await expect(deleteButton(dialog)).toHaveCount(0);
    await expect(
      // The dialog's corner X is also named "Close"; the text button is the
      // last one in the dialog.
      dialog.getByRole("button", { name: "Close", exact: true }).last(),
    ).toBeVisible();
    await shot(page, testInfo, "delete-refused-someone-signed-up");
    expect(await exists(ev.id)).toBe(true);

    await click(dialog.getByRole("button", { name: CANCEL, exact: true }));
    const cancel = dialogNamed(page, "Cancel this event?");
    await expect(cancel.getByLabel("Reason")).toBeVisible();
    await expect(cancelButton(cancel)).toHaveAttribute("aria-disabled", "true");
  });

  test("Confirm the server refuses a delete sent from a stale page once someone has signed up, and keeps the event", async () => {
    const ev = await makeEvent();
    await putOn(ev.id, "sign-up");
    const result = await deleteEvent(db(), await asExec(), { id: ev.id });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(await exists(ev.id)).toBe(true);
  });

  test("Confirm deleting dates of a repeating event needs every chosen date to be deletable: the dialog names the dates that aren't, disables Delete event, and a cancelled date doesn't block", async ({
    context,
    page,
  }, testInfo) => {
    await signIn(context, SEEDED.exec);
    const series = await makeSeries();
    await putOn(series.ids[1]!, "sign-up");
    await putOn(series.ids[2]!, "guest");
    await openFromPage(page, series.ids[0]!, DELETE);

    const dialog = dialogNamed(page, "Delete this event?");
    await expect(deleteButton(dialog)).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await click(dialog.getByRole("radio", { name: /^All events/ }));
    const why =
      "2 of these dates have participants, so the event can't be deleted: Tue, Mar 12 and Tue, Mar 19. Cancel those dates first, or choose other dates.";
    await expect(dialog.getByText(why)).toBeVisible();
    await expect(deleteButton(dialog)).toBeDisabled();
    await shot(page, testInfo, "delete-series-undeletable-dates");
    expect(await exists(series.ids[0]!)).toBe(true);

    // Cancelling those two dates lets all three go.
    for (const id of [series.ids[1]!, series.ids[2]!]) {
      const done = await cancelEvent(db(), await asExec(), {
        id,
        message: "Rain.",
      } as never);
      expect(done.ok, JSON.stringify(done)).toBe(true);
    }
    await page.reload();
    await click(moreActions(page).first());
    await click(page.getByRole("menuitem", { name: DELETE }));
    const again = dialogNamed(page, "Delete this event?");
    await click(again.getByRole("radio", { name: /^All events/ }));
    await expect(again.getByText(/participants/)).toHaveCount(0);
    await click(deleteButton(again));
    await expect(page).toHaveURL(/\/events(\?.*)?$/);
    for (const id of series.ids) expect(await exists(id)).toBe(false);
  });

  test("Confirm the server deletes none of a series' dates when any chosen date has participants and isn't cancelled", async () => {
    const series = await makeSeries();
    await putOn(series.ids[1]!, "sign-up");
    const refused = await deleteEvent(db(), await asExec(), {
      id: series.ids[0]!,
      applyTo: "all",
    });
    expect(refused.ok, JSON.stringify(refused)).toBe(false);
    for (const id of series.ids) expect(await exists(id)).toBe(true);

    // This event alone, a date nobody is on, is fine.
    const one = await deleteEvent(db(), await asExec(), { id: series.ids[0]! });
    expect(one.ok, JSON.stringify(one)).toBe(true);
    expect(await exists(series.ids[0]!)).toBe(false);
    expect(await exists(series.ids[1]!)).toBe(true);
  });

  test("Confirm deleting a calendar never deletes an event with participants that isn't cancelled", async () => {
    const calendar = await createCalendar(db(), await asExec(), {
      name: `Calendar ${tag()}`,
    });
    if (!calendar.ok) throw new Error(JSON.stringify(calendar));
    const ev = await makeEvent({ calendarId: calendar.data.id });
    const person = await putOn(ev.id, "sign-up");
    expect((await getEvent(db(), ev.id))?.calendarId).toBe(calendar.data.id);

    const deleted = await deleteCalendar(db(), await asExec(), {
      id: calendar.data.id,
    });
    const gone = await db()
      .select({ id: calendars.id })
      .from(calendars)
      .where(eq(calendars.id, calendar.data.id));
    // The calendar goes, but its events are moved off it, never deleted.
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    expect(gone).toHaveLength(0);
    expect((await getEvent(db(), ev.id))?.calendarId).not.toBe(
      calendar.data.id,
    );
    expect(await exists(ev.id)).toBe(true);
    const signUps = await db()
      .select()
      .from(eventSignUps)
      .where(eq(eventSignUps.eventId, ev.id));
    expect(signUps.map((r) => r.memberId)).toEqual([person.id]);
    expect((await getEvent(db(), ev.id))?.cancelled ?? null).toBeNull();
  });

  test("Confirm deleting a requirement an event gives credit for never deletes the event or its participants", async () => {
    const extra = await createRequirement(db(), await asExec(), {
      name: `Extra ${tag()}`,
      kind: "hours",
    });
    if (!extra.ok) throw new Error(JSON.stringify(extra));
    const main = await createRequirement(db(), await asExec(), {
      name: `Main ${tag()}`,
      kind: "hours",
    });
    if (!main.ok) throw new Error(JSON.stringify(main));
    const ev = await makeEvent({
      attendCredit: [
        { requirementId: main.data.id, credit: "1h" },
        { requirementId: extra.data.id, credit: "1h" },
      ],
    });
    const person = await putOn(ev.id, "sign-up");

    // Its main requirement can't go while the event is upcoming.
    const refused = await deleteRequirement(db(), await asExec(), {
      id: main.data.id,
    });
    expect(refused.ok, JSON.stringify(refused)).toBe(false);
    expect(await exists(ev.id)).toBe(true);

    // A requirement it also gives credit for can go; the event stays.
    const done = await deleteRequirement(db(), await asExec(), {
      id: extra.data.id,
    });
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await exists(ev.id)).toBe(true);
    const signUps = await db()
      .select()
      .from(eventSignUps)
      .where(eq(eventSignUps.eventId, ev.id));
    expect(signUps.map((r) => r.memberId)).toEqual([person.id]);
  });
});
