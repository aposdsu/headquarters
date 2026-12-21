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
 * The person a request is about, the calendar's access list in Google, and the
 * kind of any newer request about them. An older request can run after a newer
 * one, when it failed first, and mustn't undo it or email the person again.
 * Null when the calendar is gone, and its shares with it.
 */
async function requested(db: Database, payload: unknown) {
  const { calendarId, email, number } = SharePayload.parse(payload);
  const [calendar] = await db
    .select({ googleId: calendars.googleCalendarId })
    .from(calendars)
    .where(eq(calendars.id, calendarId));
  if (!calendar?.googleId) return null;
  return {
    email,
    newerKind: async () => {
      const newest = await newestRequest(db, calendarId, email);
      return newest && newest.number > number ? newest.kind : null;
    },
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
  const remove = async (db: Database, acl: string, email: string) => {
    try {
      await send(db, `${acl}/${encodeURIComponent(`user:${email}`)}`, "DELETE");
    } catch (error) {
      // Google doesn't share it with them any more.
      const gone =
        error instanceof GoogleRequestFailed &&
        (error.status === 404 || error.status === 410);
      if (!gone) throw error;
    }
  };
  return {
    [CALENDAR_SHARE_KIND]: async ({ payload, step, db }) => {
      const share = await requested(db, payload);
      if (!share) return;
      let newer = await share.newerKind();
      if (!newer) {
        await step("share", async () => {
          await send(db, `${share.acl}?sendNotifications=true`, "POST", {
            role: "reader",
            scope: { type: "user", value: share.email },
          });
        });
        newer = await share.newerKind();
      }
      // Stopping may have run while Google was still being asked to share,
      // found nothing to remove, and finished.
      if (newer === CALENDAR_UNSHARE_KIND) {
        await step("unshare", () => remove(db, share.acl, share.email));
      }
    },
    [CALENDAR_UNSHARE_KIND]: async ({ payload, step, db }) => {
      const share = await requested(db, payload);
      if (!share || (await share.newerKind())) return;
      await step("unshare", () => remove(db, share.acl, share.email));
    },
  };
}
