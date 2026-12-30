import { Suspense } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { refreshBusyTimes } from "@/server/google/busy-times";
import {
  getCalendarConnection,
  loadOwnEvents,
} from "@/server/google/member-calendar";
import {
  addableCalendars,
  addingSettings,
  addingSwitchedOn,
  catchUpOffer,
} from "@/server/google/member-copies";
import { getRequestActor } from "@/server/request";
import { GoogleCalendarSettings } from "./settings";

// Settings › You › Google Calendar, behind `calendar-reading`. The "Events
// you sign up for" box and its catch-up offer are there only while the app adds
// events (`calendar-adding`).
export const instant = false;

type Props = {
  /** None when /settings shows this group first, beside the sub-navigation. */
  searchParams?: Promise<{ error?: string; connected?: string }>;
};

// Not found is decided before anything streams; the page then waits for
// Google (up to 5 seconds) behind skeleton rows.
export default async function GoogleCalendarPage({ searchParams }: Props) {
  await requireFeature("calendar-reading");
  return (
    <Suspense
      fallback={
        <div
          aria-busy
          className="overflow-hidden rounded-md border border-border-default"
        >
          <SkeletonRows />
        </div>
      }
    >
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}

async function Settings({ searchParams }: Props) {
  const actor = await getRequestActor();
  if (!actor) return null;
  const db = getDb();
  const [{ error, connected } = {}, connection, { timeZone }] =
    await Promise.all([
      searchParams,
      getCalendarConnection(db, actor.memberId),
      getChapterSettings(db),
    ]);
  // Just connected: read the busy times now, so the free-time heat map has
  // this member from the start.
  if (connection && connected) await refreshBusyTimes(db, actor.memberId);
  const calendars = connection
    ? await loadOwnEvents(db, actor.memberId, null)
    : null;
  const addsEvents = await addingSwitchedOn(db);
  const adding = connection ? await addingSettings(db, actor.memberId) : null;
  const [offer, addable] = adding
    ? await Promise.all([
        adding.on ? catchUpOffer(db, actor.memberId) : null,
        adding.allowed ? addableCalendars(db, actor.memberId) : null,
      ])
    : [null, null];
  return (
    <GoogleCalendarSettings
      connection={
        connection && {
          email: connection.email,
          connectedOn: formatChapterTime(
            connection.connectedAt,
            timeZone,
            "EEE, MMM d",
          ),
        }
      }
      calendars={
        calendars?.status === "ok"
          ? { status: "ok", list: calendars.calendars }
          : calendars && { status: calendars.status }
      }
      addsEvents={addsEvents}
      adding={adding}
      addable={addable ?? []}
      offer={offer}
      cameBack={connected ? "connected" : error ? errorKind(error) : null}
    />
  );
}

/** Better Auth's or Google's reason, as one of the design's flashes. */
function errorKind(error: string) {
  if (error === "access_denied") return "cancelled";
  if (error === "account_already_linked_to_different_user") return "taken";
  return "failed";
}
