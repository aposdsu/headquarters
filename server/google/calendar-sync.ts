import { z } from "zod";
import {
  CALENDAR_DELETE_KIND,
  CALENDAR_KIND,
  CALENDAR_NAME_KIND,
  CALENDAR_SHARING_KIND,
  EVENT_KIND,
  GUEST_KIND,
  PRIVATE_CALENDAR_KIND,
} from "../calendars.ts";
import type { Database } from "../db/index.ts";
import { type Handlers } from "../jobs/outbox.ts";
import {
  Anything,
  type Deps,
  GUEST_LISTS_KIND,
  eventUrl,
  googleEventId,
  isGone,
  request,
} from "./calendar-sync/google-api.ts";
import { copyOf } from "./calendar-sync/event-copies.ts";
import { syncEvent } from "./calendar-sync/sync.ts";
import {
  createCalendar,
  createPrivateCalendar,
  deleteCalendar,
  renameCalendar,
  shareCalendar,
} from "./calendar-sync/calendars.ts";

const EventPayload = z.object({
  eventId: z.uuid(),
  guestId: z.uuid().optional(),
});

const GuestListsPayload = z.object({ eventIds: z.array(z.uuid()) });

/** Changes only this, so whatever else changed still reaches the guests from its own row. */
async function hideGuestList(db: Database, deps: Deps, eventId: string) {
  const on = await copyOf(db, eventId);
  if (!on) return;
  try {
    await request(
      db,
      deps,
      eventUrl(on, googleEventId(eventId), "?sendUpdates=none"),
      Anything,
      { method: "PATCH", body: { guestsCanSeeOtherGuests: false } },
    );
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

/** The handlers for the kinds server/calendars.ts queues. */
export function googleCalendarHandlers(deps: Deps = {}): Handlers {
  return {
    [CALENDAR_KIND]: createCalendar(deps),
    [PRIVATE_CALENDAR_KIND]: createPrivateCalendar(deps),
    [CALENDAR_NAME_KIND]: renameCalendar(deps),
    [CALENDAR_SHARING_KIND]: shareCalendar(deps),
    [CALENDAR_DELETE_KIND]: deleteCalendar(deps),
    [EVENT_KIND]: async ({ payload, step, db }) => {
      const { eventId } = EventPayload.parse(payload);
      await syncEvent(db, deps, step, eventId);
    },
    // A guest was added, removed or answered for: the same write.
    [GUEST_KIND]: async ({ payload, step, db }) => {
      const { eventId, guestId } = EventPayload.parse(payload);
      await syncEvent(db, deps, step, eventId, "guests:", {
        answeredGuestId: guestId,
      });
    },
    // The day's share of events to hide guests from each other on.
    [GUEST_LISTS_KIND]: async ({ payload, step, db }) => {
      const { eventIds } = GuestListsPayload.parse(payload);
      for (const eventId of eventIds) {
        await step(`event:${eventId}`, () => hideGuestList(db, deps, eventId));
      }
    },
  };
}

// The daily check.
