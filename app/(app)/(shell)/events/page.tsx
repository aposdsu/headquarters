import { Plus } from "lucide-react";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { buttonClass } from "@/components/ui/button";
import { isCalendarDate } from "@/lib/calendar-steps";
import { saysPhone } from "@/lib/device";
import { wallInstant } from "@/lib/event-reminder";
import {
  FILTERS_COOKIE,
  SHOW_COOKIE,
  SUMMARY_COOKIE,
} from "@/lib/events-cookies";
import { SkeletonRows } from "@/components/ui/skeleton";
import { getPreference, preferenceFrom } from "@/server/preferences";
import { getCalendarView } from "@/server/actions/calendar-view";
import {
  daysBetween,
  entriesFor,
  periodFor,
  viewEntries,
  type ViewName,
} from "@/server/calendar-period";
import { loadCalendarView, type Show } from "@/server/calendar-view";
import { loadCreditEvents } from "@/server/credit-events";
import { deliverSoon } from "@/server/jobs/outbox";
import { queueStaleReads } from "@/server/subscribed-calendars";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday, formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { calendars } from "@/server/db/schema";
import { listEventDrafts } from "@/server/event-drafts";
import { logError } from "@/server/log";
import { isOn } from "@/server/features/check";
import { refreshBusyTimes } from "@/server/google/busy-times";
import { can, editsACalendar } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import type { Requirement } from "@/server/requirements";
import { Page } from "../../_shell/page-frame";
import { capFigure } from "../requirements/figures";
import { DraftsDrawer, type DraftRow } from "./drafts-drawer";
import { draftSummary } from "./draft-form";
import { EventsCalendar } from "./events-calendar";
import {
  FiltersToggle,
  SummaryProvider,
  SummaryToggle,
} from "./summary-toggle";

// The Events page: every chapter event the member can see, as a list or, with
// `month-calendar` on, on a calendar (Day, Week and Month), with their own
// Google events beside them, read from Google as they look. The view, the
// period and Show are in the address; the view and Show are remembered. With a
// requirement they owe in the address, it's the list of the events the member
// can still sign up for that give its credit, and nothing is remembered.
export const instant = false;

type Params = { view?: string; date?: string; show?: string; credit?: string };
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
  const sidebars = access
    ? await getPreference(getDb(), access, "events-sidebars")
    : preferenceFrom("events-sidebars", undefined);
  const canCreate =
    !!access &&
    (editsACalendar(access) || can(access, "suggest-events")) &&
    (await isOn(getDb(), "events", access));
  const drafts = canCreate ? await draftRows(access.memberId) : undefined;
  // Desktop's column of sign-ups and free time comes with the calendar views;
  // its Hide button is one of the page header's buttons.
  const column = !!access && (await isOn(getDb(), "month-calendar", access));
  // Without calendar reading the column has no free time box.
  const reading =
    !!access && column && (await isOn(getDb(), "calendar-reading", access));
  // Without month views there is only the list; with them, an address that
  // names no view waits for the browser to open the member's last one.
  const params = column ? await searchParams : null;
  // Whether they owe the requirement in one isn't known yet, so it could show
  // either.
  const asked = !params
    ? "list"
    : params.credit
      ? "credit"
      : VIEWS.find((v) => v === params.view);
  return (
    <SummaryProvider
      hidden={jar.get(SUMMARY_COOKIE)?.value === "hidden"}
      filtersHidden={
        jar.has(FILTERS_COOKIE)
          ? jar.get(FILTERS_COOKIE)?.value === "hidden"
          : sidebars.filtersHidden
      }
      widths={{
        summary: sidebars.summaryWidth,
        filters: sidebars.filtersWidth,
      }}
    >
      <Page
        title="Events"
        width="full"
        actions={
          (column || canCreate) && (
            <>
              {column && <FiltersToggle />}
              {column && <SummaryToggle reading={reading} />}
              {drafts !== undefined && <DraftsDrawer rows={drafts} />}
              {canCreate && (
                <Link
                  href="/events/new"
                  aria-label="New event"
                  className={buttonClass(
                    "primary",
                    "control",
                    "max-md:size-9 max-md:px-0",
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
              "Changing the view or date, filtering and showing earlier days need JavaScript. Turn it on in your browser."
            ) : (
              <>
                {asked
                  ? "Changing the view or date and filtering need JavaScript. Turn it on in your browser, or"
                  : "The calendar needs JavaScript. Turn it on in your browser, or"}{" "}
                <Link href="/events?view=list" className="text-link underline">
                  {asked === "credit"
                    ? "see all events in a list"
                    : "see events in a list"}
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

/** The member's drafts as the drawer lists them; null when they couldn't be read. */
async function draftRows(memberId: string): Promise<DraftRow[] | null> {
  try {
    const { timeZone } = await getChapterSettings(getDb());
    const found = await listEventDrafts(getDb(), memberId);
    const all = await getDb().select().from(calendars);
    const named = new Map(all.map((c) => [c.id, c]));
    return found.map((d) => {
      const { title, date, time, calendar, mainRequirement } = draftSummary(
        d.form,
      );
      const on =
        calendar === "main"
          ? all.find(
              (c) => c.requirementId && c.requirementId === mainRequirement,
            )
          : calendar
            ? named.get(calendar)
            : undefined;
      return {
        id: d.id,
        title,
        calendar: on ? { name: on.name, color: on.color } : null,
        when: date ? dateLine(date, time, timeZone) : null,
        savedAt: d.updatedAt.toISOString(),
      };
    });
  } catch (error) {
    logError("Couldn't read a member's event drafts", error);
    return null;
  }
}

/** "Thu, Mar 18 · 2:00 PM": a draft's date, with its time when it has one. */
function dateLine(date: string, time: number | null, timeZone: string) {
  const at = wallInstant(date, time ?? 0, timeZone);
  const day = formatChapterTime(at, timeZone, "EEE, MMM d");
  return time === null
    ? day
    : `${day} · ${formatChapterTime(at, timeZone, "h:mm a")}`;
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

/** "May 14", for a day written "2027-05-14". */
const shortDay = (day: string) =>
  formatChapterTime(new Date(`${day}T00:00:00Z`), "UTC", "MMM d");

/** How an officer could add its credit, where no event gives it; null when they can't. */
function handCreditLine(r: Requirement): string | null {
  // A percentage counts events attended, never credit.
  if (r.blockHandCredit || r.kind === "percentage") return null;
  const upTo =
    r.cap === null ? "" : `, up to ${capFigure(r.kind, r.cap)} this term`;
  return `An officer can also add credit for ${r.name.toLocaleLowerCase()} outside the chapter${upTo}.`;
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

  // One requirement's events. A requirement they don't owe, or any while its
  // switch or Events is off, shows Events as they left it. Shown here, not by
  // a redirect: the page has begun to show, so it would load twice.
  const credit =
    typeof params.credit === "string" &&
    chapter &&
    (await isOn(db, "requirements", access))
      ? await loadCreditEvents(db, access, params.credit)
      : null;

  // Without a view in the address the browser picks the member's last one
  // for its kind of screen.
  const asked = VIEWS.find((v) => v === params.view);
  const view: ViewName = months && !credit ? (asked ?? "list") : "list";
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
  const show: Show = credit || (wanted === "fits" && !reading) ? "all" : wanted;
  const date =
    credit || !isCalendarDate(params.date ?? "") ? today : params.date!;
  const period = credit
    ? {
        title: `${credit.firstDay === today ? "Today" : shortDay(credit.firstDay)} to ${shortDay(credit.lastDay)}`,
        days: daysBetween(credit.firstDay, credit.lastDay),
      }
    : periodFor(view, date, timeZone);
  // Only a phone swipes to the days on either side, so only it gets them early.
  const around = saysPhone((await headers()).get("user-agent") ?? "");
  const data = await loadCalendarView(db, access.memberId, {
    ...(credit
      ? { from: credit.from, to: credit.to }
      : entriesFor(view, date, timeZone, around)),
    show,
    only: credit?.eventIds,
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
      chooseView={months && !asked && !credit ? remembered : null}
      credit={
        credit && {
          name: credit.requirement.name,
          byHand: handCreditLine(credit.requirement),
        }
      }
      months={months}
      reading={reading}
      date={date}
      around={around}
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
        forSome: !c.forEveryone,
      }))}
      google={data.google}
      googleCalendars={data.googleCalendars}
      fitsFirst={chapter ? (data.fitsFirst?.name ?? null) : null}
      counts={data.counts}
    />
  );
}
