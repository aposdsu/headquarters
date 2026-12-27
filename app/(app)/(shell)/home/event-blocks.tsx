import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { cache, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { spotsOf } from "@/lib/counted-words";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import {
  homeEvents,
  type HomeEvent,
  type HomeEventList,
} from "@/server/home-events";
import { getRequestAccess } from "@/server/request";
import { reportBlockError } from "@/server/home-block-errors";
import { Box, MutedRow } from "../groups/parts";
import { TryAgain } from "../requirements/try-again";

// Home's two event blocks, My upcoming events and Events you can sign up for.
// Each shows the next few events and a "See all" row to the Events page when
// there are more. They share one read of the events per request.

const loadEvents = cache(async () => {
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const [{ timeZone }, events] = await Promise.all([
    getChapterSettings(db),
    homeEvents(db, access),
  ]);
  return { timeZone, ...events };
});

export function UpcomingEventsBox() {
  return (
    <EventsBox
      title="My upcoming events"
      failed="Couldn't load your upcoming events."
      pick={(events) => events.signedUp}
      empty={
        <MutedRow>
          <span className="flex flex-1 flex-wrap items-center justify-between gap-2">
            You&rsquo;re not signed up for anything.
            <Link href="/events" className={buttonClass("default")}>
              Browse events
            </Link>
          </span>
        </MutedRow>
      }
    />
  );
}

export function EventsToSignUpBox() {
  return (
    <EventsBox
      title="Events you can sign up for"
      failed="Couldn't load events you can sign up for."
      pick={(events) => events.open}
      empty={<MutedRow>No events open for sign-up.</MutedRow>}
      withSpots
    />
  );
}

async function EventsBox({
  title,
  failed,
  pick,
  empty,
  withSpots = false,
}: {
  title: string;
  /** The flash when the events can't be read. */
  failed: string;
  pick: (events: {
    signedUp: HomeEventList;
    open: HomeEventList;
  }) => HomeEventList;
  empty: ReactNode;
  withSpots?: boolean;
}) {
  let loaded: Awaited<ReturnType<typeof loadEvents>>;
  try {
    loaded = await loadEvents();
  } catch (error) {
    reportBlockError(error);
    // Only this box failed: the rest of Home still works.
    return (
      <Box title={title}>
        <li className="p-4">
          <Flash variant="danger" action={<TryAgain />}>
            {failed}
          </Flash>
        </li>
      </Box>
    );
  }
  if (!loaded) return null;
  const { rows, more } = pick(loaded);
  return (
    <Box title={title}>
      {rows.length === 0
        ? empty
        : rows.map((event) => (
            <EventRow
              key={event.id}
              event={event}
              timeZone={loaded.timeZone}
              withSpots={withSpots}
            />
          ))}
      {more && (
        <li className="border-t border-border-muted">
          <Link
            href="/events"
            className={cn(
              "flex items-center justify-between px-4 py-2.5 text-link focus-inside hover:bg-control-hover",
              TYPE.body,
            )}
          >
            See all
            <ChevronRight aria-hidden className="size-4 text-fg-muted" />
          </Link>
        </li>
      )}
    </Box>
  );
}

/** One event in a block: when and where, what it gives, and its spots or sign-up. */
export function EventRow({
  event,
  timeZone,
  withSpots,
}: {
  event: HomeEvent;
  timeZone: string;
  withSpots: boolean;
}) {
  const day = formatChapterTime(event.starts, timeZone, "EEE, MMM d");
  const when = event.allDay
    ? `${day} · All day`
    : `${day} · ${formatChapterTime(event.starts, timeZone, "h:mm a")}`;
  const spots =
    withSpots && event.attendanceLimit !== null
      ? spotsOf(event.spotsTaken, event.attendanceLimit)
      : null;
  const credit = [event.credit, spots].filter(Boolean).join(" · ");
  return (
    <li className="border-border-muted not-first:border-t">
      {/* Not prefetched: every Home visit would load each of these event pages, each a database read. */}
      <Link
        href={`/events/${event.id}`}
        prefetch={false}
        className="flex items-start gap-2 px-4 py-3 focus-inside hover:bg-control-hover"
      >
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className={cn("block", TYPE.itemTitle)}>{event.title}</span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {[when, event.place].filter(Boolean).join(" · ")}
          </span>
          {event.heldUntil && (
            <span
              className={cn(
                "block font-semibold text-attention-fg",
                TYPE.small,
              )}
            >
              Accept it by{" "}
              {formatChapterTime(
                event.heldUntil,
                timeZone,
                "h:mm a EEE, MMM d",
              )}
            </span>
          )}
          {credit && (
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {credit}
            </span>
          )}
          {event.standing && (
            <span className="mt-1 flex">
              {event.standing === "signed-up" ? (
                <StatusLabel variant="accent">Signed up</StatusLabel>
              ) : (
                <StatusLabel variant="attention">
                  {event.standing === "held" ? "Spot held" : "Waiting list"}
                </StatusLabel>
              )}
            </span>
          )}
        </span>
        <ChevronRight
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-fg-muted"
        />
      </Link>
    </li>
  );
}
