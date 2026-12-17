import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  hiddenGoogleCalendars,
  memberBusySync,
  memberBusyTimes,
  members,
  signInMethods,
} from "../db/schema.ts";
import { CALENDAR_PROVIDER } from "../google/member-calendar.ts";
import type { Database } from "../db/index.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { defineAction } from "./define.ts";

// A member's own Google Calendar connection. Connecting is Better
// Auth's (server/auth.ts); these are what a member changes afterwards.

/** Shows or hides one of the member's Google calendars in HQ. Changes nothing in Google. */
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
      // Its busy times weren't kept while it was hidden: read again at the next visit.
      await tx
        .update(memberBusySync)
        .set({ syncedAt: new Date(0) })
        .where(eq(memberBusySync.memberId, actor.memberId));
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
      ? "Showed a Google calendar in HQ"
      : "Hid a Google calendar in HQ",
    recordType: "member",
    recordId: memberId,
    recordName: "Google Calendar",
  }),
});

/**
 * Deletes everything HQ kept about a member's Google Calendar and queues
 * revoking HQ's access with Google (server/google/revoke.ts), inside the
 * caller's transaction. With nothing connected it changes nothing.
 */
export async function forgetGoogleCalendar(
  tx: Database,
  member: { id: string; accountId: string | null },
) {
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
          refreshToken: signInMethods.refreshToken,
          accessToken: signInMethods.accessToken,
        })
    : [];
  await tx
    .delete(hiddenGoogleCalendars)
    .where(eq(hiddenGoogleCalendars.memberId, member.id));
  // The busy times for the free-time heat map go with the connection.
  await tx
    .delete(memberBusyTimes)
    .where(eq(memberBusyTimes.memberId, member.id));
  await tx.delete(memberBusySync).where(eq(memberBusySync.memberId, member.id));
  for (const connection of removed) {
    // Revoking either token ends the whole grant. The token stays
    // encrypted, and the handler deletes it once Google has it.
    const token = connection.refreshToken ?? connection.accessToken;
    if (!token) continue;
    await queueSideEffect(tx, {
      key: `google-calendar-revoke:${connection.id}`,
      kind: "google-calendar-revoke",
      payload: { connectionId: connection.id, token },
    });
  }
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
    await forgetGoogleCalendar(tx, {
      id: actor.memberId,
      accountId: member?.accountId ?? null,
    });
    return { memberId: actor.memberId };
  },
  audit: (_input, { memberId }) => ({
    summary: "Disconnected Google Calendar",
    recordType: "member",
    recordId: memberId,
    recordName: "Google Calendar",
  }),
});
