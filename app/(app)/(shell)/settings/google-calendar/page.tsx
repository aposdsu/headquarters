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
import { getRequestActor } from "@/server/request";
import { GoogleCalendarSettings } from "./settings";

// Settings › You › Google Calendar (DESIGN.md › Google Calendar settings),
// behind `calendar-reading`. Milestone 1 has no "Events you sign up for" box:
// adding events waits for `calendar-adding` (#117).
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
  // this member from the start (#114).
  if (connection && connected) await refreshBusyTimes(db, actor.memberId);
  const calendars = connection
    ? await loadOwnEvents(db, actor.memberId, null)
    : null;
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
