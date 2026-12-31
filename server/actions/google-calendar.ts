import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  eventSignUps,
  hiddenGoogleCalendars,
  memberBusySync,
  memberCalendarAdding,
  memberEventCopies,
  memberBusyTimes,
  notBusyGoogleCalendars,
  members,
  outbox,
  signInMethods,
} from "../db/schema.ts";
import { CALENDAR_PROVIDER } from "../google/member-calendar.ts";
import {
  addableCalendars,
  addingSettings,
  MEMBER_WAIT_MS,
  queueCatchUp,
  queueMemberCopy,
} from "../google/member-copies.ts";
import { recordAudit } from "../audit-record.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// A member's own Google Calendar connection. Connecting is Better
// Auth's (server/auth.ts); these are what a member changes afterwards.

/**
 * Shows or hides one of the member's Google calendars on Events, from the
 * Filter. It changes only what's shown, never busy times, and nothing in Google.
 */
export const setGoogleCalendarShown = defineAction({
  name: "google-calendar.show",
  input: z.object({
    calendarId: z.string().trim().min(1).max(1024),
    shown: z.boolean(),
  }),
  permission: "any-member",
  feature: "calendar-reading",
  run: async ({ tx, actor, input }) => {
    if (input.shown) {
      await tx
        .delete(hiddenGoogleCalendars)
        .where(
          and(
            eq(hiddenGoogleCalendars.memberId, actor.memberId),
            eq(hiddenGoogleCalendars.calendarId, input.calendarId),
          ),
        );
    } else {
      await tx
        .insert(hiddenGoogleCalendars)
        .values({ memberId: actor.memberId, calendarId: input.calendarId })
        .onConflictDoNothing();
    }
    return { memberId: actor.memberId };
  },
  audit: (input, { memberId }) => ({
    summary: input.shown
      ? "Showed a Google calendar in the app"
      : "Hid a Google calendar in the app",
    recordType: "member",
    recordId: memberId,
    recordName: "Google Calendar",
  }),
});

/**
 * Counts one of the member's Google calendars as busy or not, from Google
 * Calendar settings. It changes nothing in Google and not what's shown.
 */
export const setGoogleCalendarBusy = defineAction({
  name: "google-calendar.set-busy",
  input: z.object({
    calendarId: z.string().trim().min(1).max(1024),
    busy: z.boolean(),
  }),
  permission: "any-member",
  feature: "calendar-reading",
  run: async ({ tx, actor, input }) => {
    if (input.busy) {
      await tx
        .delete(notBusyGoogleCalendars)
        .where(
          and(
            eq(notBusyGoogleCalendars.memberId, actor.memberId),
            eq(notBusyGoogleCalendars.calendarId, input.calendarId),
          ),
        );
    } else {
      await tx
        .insert(notBusyGoogleCalendars)
        .values({ memberId: actor.memberId, calendarId: input.calendarId })
        .onConflictDoNothing();
    }
    // Busy times are kept only for calendars that count: read again at the next visit.
    await tx
      .update(memberBusySync)
      .set({ syncedAt: new Date(0) })
      .where(eq(memberBusySync.memberId, actor.memberId));
    return { memberId: actor.memberId };
  },
  audit: (input, { memberId }) => ({
    summary: input.busy
      ? "Counted a Google calendar as busy"
      : "Stopped counting a Google calendar as busy",
    recordType: "member",
    recordId: memberId,
    recordName: "Google Calendar",
  }),
});

/**
 * Deletes everything HQ kept about a member's Google Calendar and queues
 * revoking HQ's access with Google (server/google/revoke.ts), inside the
 * caller's transaction, and says whether a calendar was connected. With
 * nothing connected it changes nothing.
 *
 * When the Google account may be connected again (`mayReconnect`), the queued
 * work holds its id until it's done, so a new connection is left alone. The id
 * is the account's address, so a deleted account's isn't kept, from an earlier
 * disconnect either: its access is always revoked.
 */
export async function forgetGoogleCalendar(
  tx: Database,
  member: { id: string; accountId: string | null },
  { mayReconnect = false } = {},
): Promise<boolean> {
  const removed = member.accountId
    ? await tx
        .delete(signInMethods)
        .where(
          and(
            eq(signInMethods.userId, member.accountId),
            eq(signInMethods.providerId, CALENDAR_PROVIDER),
          ),
        )
        .returning({
          id: signInMethods.id,
          googleAccountId: signInMethods.accountId,
          refreshToken: signInMethods.refreshToken,
          accessToken: signInMethods.accessToken,
        })
    : [];
  await tx
    .delete(hiddenGoogleCalendars)
    .where(eq(hiddenGoogleCalendars.memberId, member.id));
  await tx
    .delete(notBusyGoogleCalendars)
    .where(eq(notBusyGoogleCalendars.memberId, member.id));
  // The busy times for the free-time heat map go with the connection.
  await tx
    .delete(memberBusyTimes)
    .where(eq(memberBusyTimes.memberId, member.id));
  await tx.delete(memberBusySync).where(eq(memberBusySync.memberId, member.id));
  // What they chose for adding events, and where each copy went: calendar ids
  // are often email addresses. The copies themselves stay in Google.
  await tx
    .delete(memberCalendarAdding)
    .where(eq(memberCalendarAdding.memberId, member.id));
  await tx
    .delete(memberEventCopies)
    .where(eq(memberEventCopies.memberId, member.id));
  for (const connection of removed) {
    // Revoking either token ends the whole grant. The token stays
    // encrypted, and the handler deletes it once Google has it.
    const token = connection.refreshToken ?? connection.accessToken;
    if (!token) continue;
    await queueSideEffect(tx, {
      key: `google-calendar-revoke:${connection.id}`,
      kind: "google-calendar-revoke",
      payload: {
        connectionId: connection.id,
        token,
        ...(mayReconnect && {
          googleAccountId: connection.googleAccountId,
          disconnectedBy: member.id,
        }),
      },
    });
  }
  if (!mayReconnect) {
    await tx
      .update(outbox)
      .set({
        payload: sql`${outbox.payload} - 'googleAccountId' - 'disconnectedBy'`,
      })
      .where(sql`${outbox.payload}->>'disconnectedBy' = ${member.id}`);
  }
  return removed.length > 0;
}

/**
 * A new password set from a reset link disconnects the account's Google
 * Calendar, as the member's own Disconnect does, inside the caller's
 * transaction, and notes it in the audit log as theirs.
 */
export async function endGoogleCalendar(tx: Database, accountId: string) {
  const [member] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, accountId));
  if (!member) return;
  const ended = await forgetGoogleCalendar(
    tx,
    { id: member.id, accountId },
    { mayReconnect: true },
  );
  if (!ended) return;
  await recordAudit(
    tx,
    { memberId: member.id },
    {
      action: "google-calendar.disconnect",
      summary: "Disconnected Google Calendar by setting a new password",
      recordType: "member",
      recordId: member.id,
      recordName: "Google Calendar",
    },
  );
}

/** The member disconnects their own Google Calendar. */
export const disconnectGoogleCalendar = defineAction({
  name: "google-calendar.disconnect",
  input: z.object({}),
  permission: "any-member",
  feature: "calendar-reading",
  run: async ({ tx, actor }) => {
    const [member] = await tx
      .select({ accountId: members.accountId })
      .from(members)
      .where(eq(members.id, actor.memberId));
    await forgetGoogleCalendar(
      tx,
      { id: actor.memberId, accountId: member?.accountId ?? null },
      { mayReconnect: true },
    );
    return { memberId: actor.memberId };
  },
  audit: (_input, { memberId }) => ({
    summary: "Disconnected Google Calendar",
    recordType: "member",
    recordId: memberId,
    recordName: "Google Calendar",
  }),
});

// Adding the events a member signs up for to their own Google Calendar.
// Behind "calendar-adding" and, under it, "google-calendars".

const NOT_ALLOWED =
  "The app needs your permission first. In Google Calendar settings, choose Allow adding events.";
const NOT_YOURS = "Choose one of your own Google calendars.";
const NOT_CHECKED = "Couldn't check your Google calendars. Try again.";

/**
 * The member's adding settings, refusing as not found while adding is
 * switched off or they aren't connected.
 */
async function forAdding(tx: Database, memberId: string) {
  const settings = await addingSettings(tx, memberId);
  if (!settings) throw new NotFound("Your Google Calendar connection");
  return settings;
}

/**
 * Turns adding the events the member signs up for on or off, and picks which
 * of their Google calendars the copies go to (theirs to choose; Google refuses
 * one they can't write to). Copies already added stay where they are.
 */
export const setAddSignedUpEvents = defineAction({
  name: "google-calendar.set-adding",
  input: z.object({
    on: z.boolean(),
    calendarId: z.string().trim().min(1).max(1024).nullable().optional(),
  }),
  permission: "any-member",
  feature: "calendar-adding",
  run: async ({ tx, actor, input }) => {
    const settings = await forAdding(tx, actor.memberId);
    if (input.on && !settings.allowed)
      throw new InvalidInput("on", NOT_ALLOWED);
    if (input.calendarId) {
      const own = await addableCalendars(tx, actor.memberId, {
        timeoutMs: MEMBER_WAIT_MS,
      });
      if (!own) throw new InvalidInput("calendarId", NOT_CHECKED);
      if (!own.some((c) => c.id === input.calendarId)) {
        throw new InvalidInput("calendarId", NOT_YOURS);
      }
    }
    const set = {
      on: input.on,
      ...(input.calendarId === undefined
        ? {}
        : { googleCalendarId: input.calendarId }),
    };
    await tx
      .insert(memberCalendarAdding)
      .values({ memberId: actor.memberId, ...set })
      .onConflictDoUpdate({ target: memberCalendarAdding.memberId, set });
    return { memberId: actor.memberId, on: input.on };
  },
  audit: (_input, { memberId, on }) => ({
    summary: on
      ? "Turned on adding signed-up events to Google Calendar"
      : "Turned off adding signed-up events to Google Calendar",
    recordType: "member",
    recordId: memberId,
    recordName: "Google Calendar",
  }),
});

/** Adds this term's signed-up events that aren't in the member's Google Calendar yet, once each. */
export const addSignedUpEvents = defineAction({
  name: "google-calendar.add-signed-up",
  input: z.object({}),
  permission: "any-member",
  feature: "calendar-adding",
  run: async ({ tx, actor }) => {
    await forAdding(tx, actor.memberId);
    return {
      memberId: actor.memberId,
      added: await queueCatchUp(tx, actor.memberId, {
        timeoutMs: MEMBER_WAIT_MS,
      }),
    };
  },
  audit: (_input, { memberId, added }) =>
    added > 0
      ? {
          summary: "Added signed-up events to Google Calendar",
          recordType: "member",
          recordId: memberId,
          recordName: "Google Calendar",
        }
      : null,
});

/** Adds one event the member is signed up for to their Google Calendar, with adding off. */
export const addEventToGoogleCalendar = defineAction({
  name: "google-calendar.add-event",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: "calendar-adding",
  run: async ({ tx, actor, input }) => {
    const settings = await forAdding(tx, actor.memberId);
    if (!settings.allowed) throw new InvalidInput("", NOT_ALLOWED);
    const [signUp] = await tx
      .select({ cancelledAt: eventSignUps.cancelledAt })
      .from(eventSignUps)
      .where(
        and(
          eq(eventSignUps.eventId, input.id),
          eq(eventSignUps.memberId, actor.memberId),
        ),
      );
    if (!signUp || signUp.cancelledAt) throw new NotFound("Your sign-up");
    await queueMemberCopy(tx, input.id, actor.memberId, { add: true });
    return { id: input.id };
  },
  audit: (_input, { id }) => ({
    summary: "Added an event to Google Calendar",
    recordType: "event",
    recordId: id,
    recordName: "Google Calendar",
  }),
});
