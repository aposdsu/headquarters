"use server";

import { refresh } from "next/cache";
import type { Action } from "@/server/actions/define";
import {
  createCalendar,
  deleteCalendar,
  describeCalendarAudienceChange,
  describeCalendarDelete,
  findSubscribedCalendar,
  readCalendarNow,
  setCalendarEditors,
  subscribeCalendar,
  unsubscribeCalendar,
  updateCalendar,
} from "@/server/actions/calendars";
import {
  addCalendarSuggesters,
  describeSuggestingOff,
  removeCalendarSuggesters,
  setSuggestingEvents,
} from "@/server/actions/calendar-suggesters";
import { eq, or } from "drizzle-orm";
import { googleCalendarId } from "@/lib/google-calendar-id";
import { getDb } from "@/server/db";
import { calendars } from "@/server/db/schema";
import { getRequestActor } from "@/server/request";

// Calendars' Server Actions: each calls its action for whoever is signed in
// (the actions hold every rule).

async function run<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  // Refused over who can see it, an account type or a group on the form may be
  // gone, so the form gets the ones there are now.
  const gone =
    !result.ok &&
    result.error === "invalid-input" &&
    !!result.fieldErrors.audience;
  if (result.ok || gone) refresh();
  return result;
}

export const addCalendar = async (input: unknown) => run(createCalendar, input);
export const changeCalendar = async (input: unknown) =>
  run(updateCalendar, input);
export const removeCalendar = async (input: unknown) =>
  run(deleteCalendar, input);
export const changeEditors = async (input: unknown) =>
  run(setCalendarEditors, input);
export const askAudienceChange = async (input: unknown) =>
  describeCalendarAudienceChange(getDb(), await getRequestActor(), input);
export const askDelete = async (input: unknown) =>
  describeCalendarDelete(getDb(), await getRequestActor(), input);
export async function findCalendar(input: { idOrLink: string }) {
  const db = getDb();
  const result = await findSubscribedCalendar(
    db,
    await getRequestActor(),
    input,
  );
  // "Already in HQ" comes with a way to open the one HQ has.
  let openId: string | null = null;
  const googleId = googleCalendarId(input.idOrLink);
  if (
    !result.ok &&
    result.error === "invalid-input" &&
    result.fieldErrors.idOrLink?.[0]?.endsWith("is already added.") &&
    googleId
  ) {
    const [taken] = await db
      .select({ id: calendars.id })
      .from(calendars)
      .where(
        or(
          eq(calendars.subscribedGoogleId, googleId),
          eq(calendars.googleCalendarId, googleId),
        ),
      );
    openId = taken?.id ?? null;
  }
  return { ...result, openId };
}
export const subscribe = async (input: unknown) =>
  run(subscribeCalendar, input);
export const unsubscribe = async (input: unknown) =>
  run(unsubscribeCalendar, input);

/**
 * Asks for a read and waits a few seconds for it, so the page can say whether
 * it happened. `done` is false when Google hasn't been read yet.
 */
export async function updateNow(input: { calendarId: string }) {
  const db = getDb();
  const read = async () => {
    const [row] = await db
      .select({ readAt: calendars.readAt, failed: calendars.readFailedAt })
      .from(calendars)
      .where(eq(calendars.id, input.calendarId));
    return row;
  };
  const actor = await getRequestActor();
  const before = await read();
  const result = await readCalendarNow(db, actor, input);
  if (!result.ok) return result;
  let after = before;
  for (let tries = 0; tries < 16; tries++) {
    await new Promise((done) => setTimeout(done, 500));
    after = await read();
    if (after?.readAt?.getTime() !== before?.readAt?.getTime()) break;
    if (after?.failed?.getTime() !== before?.failed?.getTime()) break;
  }
  refresh();
  const done = after?.readAt?.getTime() !== before?.readAt?.getTime();
  return {
    ok: true as const,
    done,
    /** Google was asked and still won't let HQ read it. */
    unreadable: !done && after?.failed?.getTime() !== before?.failed?.getTime(),
  };
}

export const changeSuggesting = async (input: unknown) =>
  run(setSuggestingEvents, input);
export const askSuggestingOff = async () =>
  describeSuggestingOff(getDb(), await getRequestActor(), {});
export const addSuggesters = async (input: unknown) =>
  run(addCalendarSuggesters, input);
export const removeSuggesters = async (input: unknown) =>
  run(removeCalendarSuggesters, input);
