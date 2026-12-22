import { Plus } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { buttonClass } from "@/components/ui/button";
import { isCalendarDate } from "@/lib/calendar-steps";
import { SHOW_COOKIE, SUMMARY_COOKIE } from "@/lib/events-cookies";
import { SkeletonRows } from "@/components/ui/skeleton";
import { getCalendarView } from "@/server/actions/calendar-view";
import {
  periodFor,
  viewEntries,
  type ViewName,
} from "@/server/calendar-period";
import { loadCalendarView, type Show } from "@/server/calendar-view";
import { deliverSoon } from "@/server/jobs/outbox";
import { queueStaleReads } from "@/server/subscribed-calendars";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { refreshBusyTimes } from "@/server/google/busy-times";
import { can, editsACalendar } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { EventsCalendar } from "./events-calendar";
import { SummaryProvider, SummaryToggle } from "./summary-toggle";

// The Events page: every chapter event the member can see, as a list or, with
// `month-calendar` on, on a calendar (Day, Week and Month), with their own
// Google events beside them, read from Google as they look. The view, the
// period and Show are in the address; the view and Show are remembered.
export const instant = false;

type Params = { view?: string; date?: string; show?: string };
type Props = { searchParams: Promise<Params> };

const VIEWS: readonly ViewName[] = ["list", "day", "week", "month"];
const SHOWS: Record<string, Show> = {
  all: "all",
  "signed-up": "signed-up",
  fits: "fits",
};

export default async function EventsPage({ searchParams }: Props) {
  await connection();
  const [access, jar] = await Promise.all([getRequestAccess(), cookies()]);
  const canCreate =
    !!access &&
    (editsACalendar(access) || can(access, "suggest-events")) &&
    (await isOn(getDb(), "events", access));
  // Desktop's column of sign-ups and free time comes with the calendar views;
  // its Hide button is one of the page header's buttons.
  const column = !!access && (await isOn(getDb(), "month-calendar", access));
  // Without calendar reading the column has no free time box.
  const reading =
    !!access && column && (await isOn(getDb(), "calendar-reading", access));
  // Without month views there is only the list; with them, an address that
  // names no view waits for the browser to open the member's last one.
  const params = column ? await searchParams : null;
  const asked = params ? VIEWS.find((v) => v === params.view) : "list";
  return (
    <SummaryProvider hidden={jar.get(SUMMARY_COOKIE)?.value === "hidden"}>
      <Page
        title="Events"
        width="full"
        actions={
          (column || canCreate) && (
            <>
              {column && <SummaryToggle reading={reading} />}
              {canCreate && (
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
              )}
            </>
          )
        }
      >
        {/* Outside the Suspense: what streams in needs a script to appear. */}
        <noscript>
          <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
            {asked === "list" ? (
              "Changing the view or date, filtering and showing earlier days need JavaScript. Turn it on in your browser to use them."
            ) : (
              <>
                {asked
                  ? "Changing the view or date and filtering need JavaScript. Turn it on in your browser to use them, or"
                  : "The calendar needs JavaScript. Turn it on in your browser, or"}{" "}
                <Link href="/events?view=list" className="text-link underline">
                  see events in a list
                </Link>
                .
              </>
            )}
          </p>
        </noscript>
        <Suspense fallback={<ListSkeleton />}>
          <EventsBody searchParams={searchParams} />
        </Suspense>
      </Page>
    </SummaryProvider>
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
  const [{ timeZone }, access, params, jar] = await Promise.all([
    getChapterSettings(db),
    getRequestAccess(),
    searchParams,
    cookies(),
  ]);
  if (!access) return null;
  const today = chapterToday(timeZone);
  const months = await isOn(db, "month-calendar", access);
  const reading = await isOn(db, "calendar-reading", access);
  // Chapter events' pages exist only while `events` is on; without it the
  // page lists only the member's own Google events.
  const chapter = await isOn(db, "events", access);

  // Without a view in the address the browser picks the member's last one
  // for its kind of screen.
  const asked = VIEWS.find((v) => v === params.view);
  const view: ViewName = months ? (asked ?? "list") : "list";
  const remembered = months
    ? {
        phone: await getCalendarView(db, access.memberId, "phone"),
        large: await getCalendarView(db, access.memberId, "large"),
      }
    : null;
  const wanted: Show =
    SHOWS[params.show ?? ""] ??
    SHOWS[jar.get(SHOW_COOKIE)?.value ?? ""] ??
    "all";
  // Fits your free time reads the member's Google Calendar.
  const show: Show = wanted === "fits" && !reading ? "all" : wanted;
  const date = isCalendarDate(params.date ?? "") ? params.date! : today;
  const period = periodFor(view, date, timeZone);
  const data = await loadCalendarView(db, access.memberId, {
    from: period.from,
    to: period.to,
    show,
  });

  // Opening Events is using HQ: keep the busy times behind the free-time heat
  // map up to date.
  if (reading) after(() => refreshBusyTimes(db, access.memberId));
  // Subscribed calendars show HQ's copy at once; an old one is read again in
  // the background.
  const theirs = data.calendars.filter((c) => c.subscribed && !c.hidden);
  if (theirs.length) {
    after(async () => {
      const queued = await queueStaleReads(
        db,
        theirs.map((c) => c.id),
      );
      if (queued) await deliverSoon();
    });
  }

  const sharingOn = await isOn(db, "calendar-sharing", access);
  const canShare = can(access, "share-calendars");
  const colorable = (requirementId: boolean) =>
    months &&
    can(access, requirementId ? "set-requirements" : "manage-calendars");
  const requirementCalendars = new Set(
    data.calendars.filter((c) => c.isRequirement).map((c) => c.id),
  );
  return (
    <EventsCalendar
      view={view}
      chooseView={months && !asked ? remembered : null}
      months={months}
      reading={reading}
      date={date}
      today={today}
      now={formatChapterTime(now(), timeZone, "yyyy-MM-dd'T'HH:mm")}
      show={show}
      period={{ title: period.title, days: period.days }}
      entries={viewEntries(
        chapter
          ? data.entries
          : data.entries.filter((e) => e.kind !== "chapter"),
        timeZone,
      )}
      lists={{
        signedUp: chapter ? viewEntries(data.lists.signedUp, timeZone) : [],
        fits:
          chapter && data.lists.fits
            ? viewEntries(data.lists.fits, timeZone)
            : null,
      }}
      askFirstHint={data.askFirstHint}
      calendars={data.calendars.map((c) => ({
        id: c.id,
        name: c.name,
        color: c.color,
        hidden: c.hidden,
        canColor: colorable(requirementCalendars.has(c.id)),
        // One for some people has no public address, so its share screen has
        // something only for people who can share it.
        sharing:
          sharingOn && !c.subscribed && (c.forEveryone || canShare)
            ? { canShare }
            : null,
        subscribed: c.subscribed,
      }))}
      google={data.google}
      googleCalendars={data.googleCalendars}
      fitsFirst={chapter ? (data.fitsFirst?.name ?? null) : null}
      counts={data.counts}
    />
  );
}
