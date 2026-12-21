import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  CALENDAR_SHARE_KIND,
  CALENDAR_UNSHARE_KIND,
  newestRequest,
  SharePayload,
} from "../calendar-sharing.ts";
import type { Database } from "../db/index.ts";
import { calendars } from "../db/schema.ts";
import type { Handlers } from "../jobs/outbox.ts";
import {
  GoogleRequestFailed,
  googleRequest,
  type GoogleDeps,
} from "./client.ts";
import { googleUrl } from "./urls.ts";

// Shares a chapter calendar in Google with a person by email, or stops, as
// HQ's calendar account. Google emails them a link when it's shared.

/**
 * The person a request is about and the calendar's access list in Google.
 * Null when there's nothing to do: the calendar is gone, and its shares with
 * it, or a newer request says the opposite. An older request that failed can
 * run after a newer one, and mustn't undo it.
 */
async function requested(db: Database, payload: unknown, kind: string) {
  const { calendarId, email } = SharePayload.parse(payload);
  const [calendar] = await db
    .select({ googleId: calendars.googleCalendarId })
    .from(calendars)
    .where(eq(calendars.id, calendarId));
  if (!calendar?.googleId) return null;
  const newest = await newestRequest(db, calendarId, email);
  if (newest && newest.kind !== kind) return null;
  return {
    email,
    acl: `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.googleId)}/acl`,
  };
}

/** The handlers for the kinds server/calendar-sharing.ts queues. */
export function calendarShareHandlers(deps: GoogleDeps = {}): Handlers {
  const send = (db: Database, url: string, method: string, body?: unknown) =>
    googleRequest(
      {
        db,
        account: "calendar",
        url: googleUrl(url, deps.env),
        method,
        body,
        schema: z.unknown(),
      },
      deps,
    );
  return {
    [CALENDAR_SHARE_KIND]: async ({ payload, step, db }) => {
      const share = await requested(db, payload, CALENDAR_SHARE_KIND);
      if (!share) return;
      await step("share", async () => {
        await send(db, `${share.acl}?sendNotifications=true`, "POST", {
          role: "reader",
          scope: { type: "user", value: share.email },
        });
      });
    },
    [CALENDAR_UNSHARE_KIND]: async ({ payload, step, db }) => {
      const share = await requested(db, payload, CALENDAR_UNSHARE_KIND);
      if (!share) return;
      await step("unshare", async () => {
        const rule = encodeURIComponent(`user:${share.email}`);
        try {
          await send(db, `${share.acl}/${rule}`, "DELETE");
        } catch (error) {
          // Already stopped in Google itself.
          const gone =
            error instanceof GoogleRequestFailed &&
            (error.status === 404 || error.status === 410);
          if (!gone) throw error;
        }
      });
    },
  };
}
