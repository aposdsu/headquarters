import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { Plus } from "lucide-react";
import Link from "next/link";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { buttonClass } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { refreshBusyTimes } from "@/server/google/busy-times";
import {
  loadOwnEvents,
  type GoogleEvent,
} from "@/server/google/member-calendar";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { EventsList, type Day, type GoogleState } from "./events-list";

// The Events page. For now it is the List view only, before the month
// calendar is built: chapter events aren't listed yet, and with
// `calendar-reading` on, a connected member's own Google events show here,
// read from Google as they look.
export const instant = false;

type Props = { searchParams: Promise<{ date?: string }> };

// The header shows at once; the list waits for Google (up to 5 seconds).
export default async function EventsPage({ searchParams }: Props) {
  await connection();
  const access = await getRequestAccess();
  const canCreate =
    !!access &&
    can(access, "create-events") &&
    (await isOn(getDb(), "events", access));
  return (
    <Page
      title="Events"
      width="list"
      actions={
        canCreate && (
          <Link
            href="/events/new"
            aria-label="New event"
            className={buttonClass(
              "primary",
              "control",
              "max-md:size-10 max-md:px-0",
            )}
          >
            <Plus aria-hidden />
            <span className="max-md:sr-only">New event</span>
          </Link>
        )
      }
    >
      <Suspense fallback={<ListSkeleton />}>
        <EventsBody searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

/** Loading state: 3 skeleton rows in two day boxes. */
function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      {[[60, 45], [70]].map((widths, i) => (
        <section
          key={i}
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <SkeletonRows widths={widths} />
        </section>
      ))}
    </div>
  );
}

async function EventsBody({ searchParams }: Props) {
  await connection();
  const db = getDb();
  const [{ timeZone }, access, { date }] = await Promise.all([
    getChapterSettings(db),
    getRequestAccess(),
    searchParams,
  ]);
  const today = chapterToday(timeZone);
  const [year, month] = monthOf(date ?? "") ?? monthOf(today)!;
  const from = new TZDate(year, month, 1, timeZone);
  const to = new TZDate(year, month + 1, 1, timeZone);

  const reading = access ? await isOn(db, "calendar-reading", access) : false;
  const own =
    reading && access
      ? await loadOwnEvents(db, access.memberId, { from, to })
      : null;

  // Opening Events is using HQ: keep the busy times behind the free-time heat
  // map up to date.
  if (reading && access) after(() => refreshBusyTimes(db, access.memberId));

  let google: GoogleState = null;
  let days: Day[] = [];
  if (own) {
    google =
      own.status === "ok"
        ? { status: "ok", calendars: own.calendars }
        : { status: own.status };
    if (own.status === "ok") {
      days = byDay(own.events, timeZone, format(from, "yyyy-MM"));
    }
  }

  const key = (d: Date) => formatChapterTime(d, timeZone, "yyyy-MM");
  return (
    <EventsList
      period={formatChapterTime(from, timeZone, "MMMM yyyy")}
      monthName={formatChapterTime(from, timeZone, "MMMM")}
      previous={`/events?date=${key(new TZDate(year, month - 1, 1, timeZone))}`}
      next={`/events?date=${key(to)}`}
      isCurrentMonth={today.startsWith(format(from, "yyyy-MM"))}
      today={today}
      days={days}
      google={google}
    />
  );
}

/** The year and zero-based month of "2027-03" or "2027-03-18", or null. */
function monthOf(value: string): [number, number] | null {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  const month = Number(match?.[2]) - 1;
  if (!match || month < 0 || month > 11) return null;
  return [Number(match[1]), month];
}

/**
 * The month's Google events, one box per day. An event over several days
 * shows on each, with "Day 2 of 3" in place of its time after the first.
 */
function byDay(events: GoogleEvent[], timeZone: string, month: string): Day[] {
  const days = new Map<string, Day>();
  for (const [index, event] of events.entries()) {
    // An all-day event's dates are midnight UTC (member-calendar.ts).
    const dayOf = (at: Date) =>
      event.allDay
        ? at.toISOString().slice(0, 10)
        : formatChapterTime(at, timeZone, "yyyy-MM-dd");
    const first = dayOf(event.start);
    const last = dayOf(new Date(event.end.getTime() - 1));
    const covered: string[] = [];
    for (let d = first; d <= last; d = nextDay(d)) covered.push(d);
    covered.forEach((day, n) => {
      if (!day.startsWith(month)) return;
      const box = days.get(day) ?? { date: day, rows: [] };
      box.rows.push({
        key: `${index}:${n}`,
        time:
          n > 0
            ? `Day ${n + 1} of ${covered.length}`
            : event.allDay
              ? "All day"
              : formatChapterTime(event.start, timeZone, "h:mm a"),
        title: event.title,
        calendarName: event.calendarName,
      });
      days.set(day, box);
    });
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function nextDay(date: string): string {
  const next = new Date(`${date}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000;
  return new Date(next).toISOString().slice(0, 10);
}
