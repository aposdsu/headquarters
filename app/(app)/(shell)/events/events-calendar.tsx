"use client";

import {
  CalendarCheck,
  CalendarX,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ExternalLink,
  Lock,
  Palette,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog, Popover } from "radix-ui";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { InfoButton } from "@/components/ui/info-button";
import { Button, buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Tooltip } from "@/components/ui/tooltip";
import { RICH_TEXT } from "@/components/rich-text-style";
import { fillHeight } from "@/lib/calendar-height";
import {
  loadedDays,
  monthDays,
  monthFrom,
  shiftDays,
  stepsFrom,
  sundayOf,
} from "@/lib/calendar-steps";
import { spotsOf } from "@/lib/counted-words";
import { SHOW_COOKIE, setCookie } from "@/lib/events-cookies";
import { ordinal } from "@/lib/leaderboard";
import { mayCorrectAddress, onRestored } from "@/lib/navigation";
import { deepestIndent, leastWidth, placeOverlaps } from "@/lib/time-grid";
import { useMedia } from "@/lib/use-media";
import { COLOR_NAMES, SWATCH_ORDER } from "@/lib/requirement-colors";
import { TABLET_UP } from "@/lib/use-media";
import { useReturnFocus } from "@/components/ui/return-focus";
import { cn, failedText, saved, within15s } from "@/lib/utils";
import { PASSED_OVER, ROOM_NOW } from "@/lib/waiting-words";
import type { ActionResult } from "@/server/actions/define";
import type { ViewEntry, ViewName } from "@/server/calendar-period";
import type { Show } from "@/server/calendar-view";
import type { GoogleCalendar } from "@/server/google/member-calendar";
import {
  acceptHeldSpot,
  cancelSignUp,
  leaveWaitingList,
  setColor,
  setHidden,
  showGoogleCalendar,
  signUp,
} from "./actions";
import { foldBanner } from "../../_shell/banner-fold";
import { JoinDialog } from "./join-dialog";
import { Rail, useSwipe, type Step, type Swiped } from "./calendar-swipe";
import { ShareCalendar } from "./share-calendar";
import { ResizeEdge, useColumns } from "./summary-toggle";

// The Events page's calendar: the toolbar (one header row on phones), the
// Filter panel (a popover, or the View and filter sheet on phones), and the
// List, Day, Week and Month views, with desktop's column of Your sign-ups and
// Fits your free time beside them.

const SMALL =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";
const ITEM_TITLE =
  "text-[0.9375rem] leading-5 font-semibold md:leading-5.5 lg:text-sm lg:leading-5";
const SECTION_TITLE = "text-base leading-6 font-semibold";
const GROUP_HEADING =
  "px-2 pt-2 pb-1 text-xs leading-4.5 font-semibold text-fg-muted";
const COUNTER =
  "inline-flex h-5 min-w-5.5 items-center justify-center rounded-full bg-counter-bg px-[7px] text-xs leading-4.5 font-medium tabular-nums";
const CHIP =
  "inline-flex min-h-7 items-center gap-1 rounded-full border border-border-default bg-canvas-subtle px-3 text-xs leading-4.5 hover:bg-control-hover";
const SETTINGS = "/settings/google-calendar";
// 48px at normal text size; it grows with the text, so an hour always fits its
// label and a block its words.
const HOUR_REM = 3;

const VIEW_LABELS: Record<ViewName, string> = {
  list: "List",
  day: "Day",
  week: "Week",
  month: "Month",
};
const SHOW_LABELS: Record<Show, string> = {
  all: "All events",
  "signed-up": "Your sign-ups",
  fits: "Fits your free time",
};

export type CalendarRow = {
  id: string;
  name: string;
  color: string;
  hidden: boolean;
  canColor: boolean;
  /** Its share screen opens for them (`calendar-sharing`). */
  sharing: { canShare: boolean } | null;
  /** A calendar from outside HQ, which HQ only reads. */
  subscribed: boolean;
  /** Only some members can see it. */
  forSome: boolean;
};

type Props = {
  view: ViewName;
  /** The views to pick from when the address has none: the member's last, by kind of screen. */
  chooseView: { phone: ViewName; large: ViewName } | null;
  /**
   * Set when the list is one requirement's events, the ones the member can
   * still sign up for: its name, and how else to get its credit.
   */
  credit: { name: string; byHand: string | null } | null;
  /** Day, Week and Month exist (`month-calendar`). */
  months: boolean;
  /** The member's own Google Calendar can show (`calendar-reading`). */
  reading: boolean;
  date: string;
  today: string;
  /** The chapter's wall-clock time now, "2030-03-12T14:05". */
  now: string;
  show: Show;
  period: { title: string; days: string[] };
  /** The period's. For Day and Month with `around`, also those on either side of it. */
  entries: ViewEntry[];
  around?: boolean;
  lists: { signedUp: ViewEntry[]; fits: ViewEntry[] | null };
  /** The requirement the suggestions lead with, when there is one. */
  fitsFirst: string | null;
  /** What "Ask me first" means, while members joining a waiting list may choose it. */
  askFirstHint: string | null;
  calendars: CalendarRow[];
  google: "ok" | "not-connected" | "failed" | "access-ended";
  googleCalendars: GoogleCalendar[];
  counts: { signedUp: number; fits: number | null };
};

/** Connected, but Google failed or its access ended: nothing can be checked. */
const cantRead = (google: Props["google"]) =>
  google === "failed" || google === "access-ended";
const CANT_TELL =
  "The app can't tell what fits until it can read your Google Calendar.";

const whyLine = (requirement: string) =>
  `${requirement} events first, because you're behind.`;

const href = (view: ViewName, date: string, show: Show) =>
  `/events?view=${view}&date=${date}${show === "all" ? "" : `&show=${show}`}`;

/** Phones are under 768px, the design's tablet breakpoint. */
function useIsPhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(TABLET_UP);
    const update = () => setPhone(!query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

/**
 * Sizes an element to the height left on screen under it, inside the page's
 * bottom padding (the tab bar's room on phones) and above the room the Messages
 * bar takes on desktop, so the page itself never scrolls and the views scroll
 * inside. Where large text leaves the view too little, `fillHeight` says how
 * tall it stays, and the page scrolls to the rest.
 */
function useFillHeight(
  on: boolean,
  view: RefObject<HTMLElement | null>,
  phone: boolean,
) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!on) {
      element.style.height = "";
      return;
    }
    const fit = () => {
      const main = element.closest("main");
      const bottom = main
        ? (parseFloat(getComputedStyle(main).paddingBottom) || 0) +
          (main.querySelector<HTMLElement>("[data-messages-bar-room]")
            ?.offsetHeight ?? 0)
        : 0;
      const { top } = element.getBoundingClientRect();
      const root = getComputedStyle(document.documentElement);
      element.style.height = `${fillHeight({
        left: window.innerHeight - (top + window.scrollY) - bottom,
        aboveView: view.current
          ? view.current.getBoundingClientRect().top - top
          : 0,
        rem: parseFloat(root.fontSize) || 16,
        phone,
      })}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    // What's above it can change height too, as a banner does when it goes.
    const above = new ResizeObserver(fit);
    for (const part of element.closest("main")?.children ?? [])
      above.observe(part);
    // The toolbar too, when its buttons take another line.
    if (view.current) above.observe(view.current);
    return () => {
      window.removeEventListener("resize", fit);
      above.disconnect();
    };
  }, [on, view, phone]);
  return ref;
}

const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

const monthName = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  });

const monthTitle = (date: string) => `${monthName(date)} ${date.slice(0, 4)}`;

const minutes = (wall: string) =>
  Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));

/** The days an entry covers, "2030-03-12"; an all-day end, or one at midnight, isn't one of them. */
function daysOf(entry: ViewEntry): string[] {
  const first = entry.start.slice(0, 10);
  const end = entry.end.slice(0, 10);
  const last =
    entry.end.slice(11) === "00:00" && end > first
      ? new Date(new Date(`${end}T00:00:00Z`).getTime() - 86_400_000)
          .toISOString()
          .slice(0, 10)
      : end;
  const days: string[] = [];
  for (let d = first; d <= last;) {
    days.push(d);
    d = new Date(new Date(`${d}T00:00:00Z`).getTime() + 86_400_000)
      .toISOString()
      .slice(0, 10);
  }
  return days;
}

/** The order a day's entries show in: signed up first, then the chapter's, then the member's own. */
const rank = (e: ViewEntry) => (e.kind === "google" ? 2 : hasSpot(e) ? 0 : 1);

/** No spot left, counting ones held for members on its waiting list. */
const isFull = (e: ViewEntry) =>
  e.action === "join" ||
  (e.attendanceLimit !== null && e.spotsTaken >= e.attendanceLimit);

/** Signed up, or a spot held for them: both are drawn as theirs. */
const hasSpot = (e: ViewEntry) => e.signedUp || e.waiting?.kind === "held";

/** Words only screen readers get, around an entry's visible text. */
const Spoken = ({ children }: { children: ReactNode }) => (
  <span className="sr-only">{children}</span>
);

/** What an entry's name says before and after its title, where marks stand in for words. */
function spokenBefore(e: ViewEntry) {
  if (e.kind === "subscribed") {
    return <Spoken>{`${e.calendarName}, subscribed calendar: `}</Spoken>;
  }
  const words = [
    e.cancelled ? "Cancelled: " : "",
    e.inGoogleCalendar ? "In Google Calendar: " : "",
  ].join("");
  return words ? <Spoken>{words}</Spoken> : null;
}

/** How a cancelled event's title reads wherever it's on the calendar. */
const STRUCK = "text-fg-muted line-through";
function spokenAfter(e: ViewEntry) {
  const words = [
    e.signedUp ? ", signed up" : "",
    e.waiting?.kind === "held" ? ", spot held for you" : "",
    e.waiting?.kind === "waiting" ? ", on the waiting list" : "",
    e.suggestion === "waiting" ? ", waiting for approval" : "",
    e.suggestion === "declined" ? ", declined" : "",
    e.clash ? ". Clashes with your calendar" : "",
  ].join("");
  return words ? <Spoken>{words}</Spoken> : null;
}

export function EventsCalendar(props: Props) {
  const {
    view,
    chooseView,
    credit,
    months,
    reading,
    date,
    today,
    now,
    show,
    period,
    entries,
    around = false,
    lists,
    fitsFirst,
    askFirstHint,
    calendars,
    google,
    googleCalendars,
    counts,
  } = props;
  const router = useRouter();
  const phone = useIsPhone();
  const columns = useColumns();
  const { fit, setRoom, setFiltersOn } = columns;
  const [open, setOpen] = useState<{
    id: string;
    anchor: HTMLElement;
    /** Back from joining its waiting list, so focus goes to its button. */
    back?: boolean;
  } | null>(null);
  // The full event whose waiting list they're joining from its popover.
  const [joining, setJoining] = useState<{
    entry: ViewEntry;
    from: NonNullable<typeof open>;
  } | null>(null);

  // The address has no view: open the one the member used last here.
  useEffect(() => {
    if (!chooseView) return;
    const correct = () => {
      const mobile = !window.matchMedia(TABLET_UP).matches;
      const want = mobile ? chooseView.phone : chooseView.large;
      const to = href(want === "week" && mobile ? "day" : want, date, show);
      if (mayCorrectAddress(to)) router.replace(to);
    };
    correct();
    return onRestored(correct);
  }, [chooseView, date, show, router]);

  // The picked view, Show and period count at once, while the page for them
  // loads. The page can't arrive until any calendar change still saving has
  // saved and refreshed (React holds every transition until a pending async
  // one ends), so without this a Show chosen straight after unticking a
  // calendar would look ignored for as long as that save takes. Previous and
  // Next step from the period just picked, so two quick clicks move two.
  const [, startPicking] = useTransition();
  const [shownView, setShownView] = useOptimistic(view);
  const [shownShow, setShownShow] = useOptimistic(show);
  const [shownDate, setShownDate] = useOptimistic(date);
  const saveView = async (value: { screen: string; view: ViewName }) => {
    try {
      const response = await fetch("/api/events/view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
        keepalive: true,
        signal: AbortSignal.timeout(15_000),
      });
      const result = (await response.json()) as { ok: boolean };
      if (!result.ok) throw new Error("refused");
    } catch (error) {
      toast.error(failedText(error, "Couldn't save the view."));
    }
  };
  const pick = (next: ViewName) => {
    // The address changes at once too: the page for it can be held up, and a
    // reload in the meantime would otherwise draw the view before this one.
    window.history.pushState(null, "", href(next, shownDate, shownShow));
    startPicking(() => {
      setShownView(next);
      // At once and kept alive, so a reload right after still finds it saved.
      void saveView({ screen: phone ? "phone" : "large", view: next });
      router.push(href(next, shownDate, shownShow));
    });
  };
  const choose = (next: Show) =>
    startPicking(() => {
      setShownShow(next);
      setCookie(SHOW_COOKIE, next);
      router.push(href(shownView, shownDate, next));
    });
  const [returns, setReturns] = useState(0);
  const go = (to: string) => {
    if (to === date) setReturns((n) => n + 1);
    startPicking(() => {
      setShownDate(to);
      router.push(href(shownView, to, shownShow));
    });
  };
  const steps = stepsFrom(shownView, shownDate);

  // A phone's Day and Month draw the date just picked at once, from entries
  // that are already here, while the ones around it load.
  const swipes = phone && (view === "day" || view === "month");
  const at = swipes ? shownDate : date;
  const days = !swipes ? period.days : view === "day" ? [at] : monthDays(at);
  const title = !swipes
    ? period.title
    : view === "day"
      ? dayLabel(at)
      : monthTitle(at);
  // Days too far from the last load to know what's on them, after quick swipes
  // or a jump. They show as loading, never as empty.
  const loaded =
    swipes && around
      ? loadedDays(view, date)
      : { first: period.days[0]!, last: period.days.at(-1)! };
  const isLoading = (d: string) =>
    swipes && (d < loaded.first || d > loaded.last);
  const stepped = (what: Swiped, step: Step) =>
    what === "month"
      ? monthFrom(at, step)
      : shiftDays(at, step * (what === "week" ? 7 : 1));
  const { area, swiping } = useSwipe({
    on: swipes && !chooseView,
    onStep: (what, step) => go(stepped(what, step)),
    onSwiped: () => foldBanner(true),
  });
  // On the next page the banner is back.
  useEffect(() => () => foldBanner(false), []);
  // Where the hours are, which stays from day to day.
  const hours = useRef<number | null>(null);
  useEffect(
    () => () => {
      hours.current = null;
    },
    [view],
  );

  const [, startSaving] = useTransition();
  const [shownCalendars, setShownCalendars] = useOptimistic(
    calendars,
    (list, change: { id: string; hidden: boolean }) =>
      list.map((c) =>
        c.id === change.id ? { ...c, hidden: change.hidden } : c,
      ),
  );
  const [shownGoogle, setShownGoogle] = useOptimistic(
    googleCalendars,
    (list, change: { id: string; shown: boolean }) =>
      list.map((c) => (c.id === change.id ? { ...c, shown: change.shown } : c)),
  );
  const hideCalendar = (id: string, hidden: boolean) =>
    startSaving(async () => {
      setShownCalendars({ id, hidden });
      if (!(await saved(setHidden({ calendarId: id, hidden }))))
        toast.error("Couldn't save. Try again.");
      router.refresh();
    });
  const showGoogle = (id: string, shown: boolean) =>
    startSaving(async () => {
      setShownGoogle({ id, shown });
      if (!(await saved(showGoogleCalendar({ calendarId: id, shown }))))
        toast.error("Couldn't save. Try again.");
      router.refresh();
    });
  const showAll = () =>
    startSaving(async () => {
      const hidden = shownCalendars.filter((c) => c.hidden);
      for (const c of hidden) setShownCalendars({ id: c.id, hidden: false });
      const results = await Promise.all(
        hidden.map((c) =>
          saved(setHidden({ calendarId: c.id, hidden: false })),
        ),
      );
      if (results.includes(false)) toast.error("Couldn't save. Try again.");
      router.refresh();
    });
  const clearAll = () => {
    if (shownShow !== "all") choose("all");
    showAll();
  };

  const hiddenCount = shownCalendars.filter((c) => c.hidden).length;
  const hiddenGoogle = shownGoogle.filter((c) => !c.shown).length;
  const filters = (shownShow === "all" ? 0 : 1) + hiddenCount + hiddenGoogle;
  const views: ViewName[] = !months
    ? ["list"]
    : phone
      ? ["list", "day", "month"]
      : ["list", "day", "week", "month"];
  const chapterCount = entries.filter(
    (e) =>
      e.kind !== "google" &&
      (view === "list" || daysOf(e).some((d) => days.includes(d))),
  ).length;
  // Filter holds the calendar's choices and the member's Google calendars;
  // with neither switched on there's nothing to filter.
  const filterable = months || reading;

  const panel = (sheet: boolean, pinned = false) => (
    <FilterBody
      sheet={sheet}
      pinned={pinned}
      views={sheet ? views : []}
      view={shownView}
      onView={pick}
      show={shownShow}
      onShow={choose}
      counts={counts}
      reading={reading}
      calendars={months ? shownCalendars : []}
      onHide={hideCalendar}
      google={google}
      googleCalendars={shownGoogle}
      onGoogle={showGoogle}
      active={filters > 0}
      onClear={clearAll}
    />
  );

  const opened =
    open &&
    [...entries, ...lists.signedUp, ...(lists.fits ?? [])].find(
      (e) => e.key === open.id,
    );
  const fill = !phone || view !== "list";
  const bodyRef = useFillHeight(fill && !chooseView, area, phone);
  const column = months && !phone && fit.summary !== null;
  const filtersColumn = filterable && !phone && fit.filters !== null;

  // The row's width decides how wide the columns may be; what's filtered, what
  // the button that brings the filters back counts.
  useEffect(() => {
    const row = bodyRef.current;
    if (!row) return;
    const measure = () => setRoom(row.clientWidth);
    measure();
    const watched = new ResizeObserver(measure);
    watched.observe(row);
    return () => watched.disconnect();
  }, [bodyRef, chooseView, setRoom]);
  useEffect(() => setFiltersOn(filters), [filters, setFiltersOn]);

  const strip = (chosen: string) => (
    <WeekStrip
      date={chosen}
      entries={entries}
      isLoading={isLoading}
      today={today}
      onDay={go}
    />
  );
  const grid = (chosen: string, drawn: string[]) => (
    <TimeGrid
      entries={entries}
      isLoading={isLoading}
      days={drawn}
      date={chosen}
      returns={returns}
      hoursRef={swipes ? hours : undefined}
      onScrolled={() => swipes && foldBanner(true)}
      today={today}
      now={now}
      phone={phone}
      week={view === "week"}
      onOpen={(id, anchor) => setOpen({ id, anchor })}
      onDay={(d) => router.push(href("day", d, shownShow))}
    />
  );

  const summaryProps = {
    lists,
    counts,
    why: fitsFirst && whyLine(fitsFirst),
    show: shownShow,
    reading,
    cantTell: cantRead(google),
    onShow: choose,
  };

  // Until the browser has opened the member's last view, nothing to read.
  if (chooseView) return <div aria-busy className="min-h-40 noscript:hidden" />;

  // The toolbar and the view are one region; desktop's column sits beside
  // them, level with the toolbar.
  return (
    <div ref={bodyRef} className="flex min-h-0 gap-6">
      {filtersColumn && (
        <div
          className="relative hidden min-h-0 shrink-0 lg:flex"
          style={{ width: fit.filters! }}
        >
          <aside aria-label="Filters" className="flex min-h-0 w-full flex-col">
            {panel(false, true)}
          </aside>
          <ResizeEdge side="filters" label="Resize filters sidebar" />
        </div>
      )}
      <div
        role="region"
        aria-label="Calendar"
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-2"
      >
        {credit && (
          <>
            {/* From today to the end of the term, so there's nothing to page
                through and no view to pick. */}
            <h2 className={cn(SECTION_TITLE, "flex min-h-11 items-center")}>
              {period.title}
            </h2>
            <div>
              {/* A link, so it works before scripts have loaded. With no view
                  or Show in the address, Events opens as they left it. */}
              <Link
                href="/events"
                aria-label={`Remove filter: gives credit for ${credit.name}`}
                className={cn(CHIP, "font-normal")}
              >
                <span>
                  Gives credit for{" "}
                  <span className="font-semibold">{credit.name}</span>
                </span>
                <X aria-hidden className="size-3.5 shrink-0" />
              </Link>
            </div>
          </>
        )}
        {!credit && (
          /* Phones: one header row. With enlarged text the period takes a line of
             its own, and the buttons share the one under it. */
          <div className="@container md:hidden">
            <div className="flex min-h-11 items-center gap-1 @max-[17.75rem]:flex-wrap @max-xs:[&>[data-icon]]:w-[min(2.5rem,44px)]">
              <IconNav label="Previous" onClick={() => go(steps.previous)}>
                <ChevronLeft aria-hidden />
              </IconNav>
              <h2
                className={cn(
                  SECTION_TITLE,
                  "min-w-0 flex-1 truncate @max-[17.75rem]:order-first @max-[17.75rem]:basis-full @max-[17.75rem]:whitespace-normal",
                )}
              >
                {title}
              </h2>
              <IconNav label="Next" onClick={() => go(steps.next)}>
                <ChevronRight aria-hidden />
              </IconNav>
              <Button size="small" onClick={() => go(today)}>
                Today
              </Button>
              {filterable && (
                <FilterSheet count={filters}>{panel(true)}</FilterSheet>
              )}
            </div>
          </div>
        )}

        {/* Tablet and desktop: the toolbar, one row. Where it can't hold
            everything, the view switch and Filter take a second. */}
        {!credit && (
          <div className="hidden flex-wrap items-center gap-2 md:flex">
            <Button className="lg:h-8" onClick={() => go(today)}>
              Today
            </Button>
            <IconNav label="Previous" onClick={() => go(steps.previous)}>
              <ChevronLeft aria-hidden />
            </IconNav>
            <IconNav label="Next" onClick={() => go(steps.next)}>
              <ChevronRight aria-hidden />
            </IconNav>
            <h2
              className={cn(SECTION_TITLE, "shrink-0 grow whitespace-nowrap")}
            >
              <ToolbarTitle period={period} />
            </h2>
            <div className="flex max-w-full flex-wrap gap-2">
              {months && (
                <ViewSwitch views={views} view={shownView} onChange={pick} />
              )}
              {filterable && (
                <FilterPopover
                  count={filters}
                  className={columns.room.filters ? "lg:hidden" : undefined}
                >
                  {panel(false)}
                </FilterPopover>
              )}
            </div>
          </div>
        )}

        {!credit && shownShow !== "all" && (
          <div>
            <button
              type="button"
              aria-label={`Remove filter: ${SHOW_LABELS[shownShow]}`}
              onClick={() => choose("all")}
              className={cn(CHIP, "font-semibold")}
            >
              {SHOW_LABELS[shownShow]}
              <X aria-hidden className="size-3.5" />
            </button>
          </div>
        )}
        {!credit && hiddenCount > 0 && (
          <p className={cn(SMALL, "text-fg-muted")}>
            <span>
              Showing {shownCalendars.length - hiddenCount} of{" "}
              {shownCalendars.length} calendars.
            </span>{" "}
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                showAll();
              }}
              className="text-link underline"
            >
              Show all
            </a>
          </p>
        )}
        <GoogleFlash google={google} />

        <div
          ref={area}
          className={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            fill && view === "list" && "overflow-y-auto",
          )}
        >
          {view === "list" ? (
            <ListView
              credit={credit}
              onOpen={(id, anchor) => setOpen({ id, anchor })}
              entries={entries}
              days={period.days}
              date={date}
              today={today}
              show={show}
              hiddenCount={hiddenCount}
              onShowAll={showAll}
              // One requirement's events change nothing the member chose, so
              // leaving them opens Events as they left it.
              onShowAllEvents={() =>
                credit ? router.push("/events") : choose("all")
              }
              fitsOrder={
                show === "fits" && lists.fits
                  ? new Map<string | null, number>(
                      lists.fits.map((e, i) => [e.eventId, i]),
                    )
                  : null
              }
              why={fitsFirst && whyLine(fitsFirst)}
              invite={show === "fits" && google === "not-connected"}
              cantTell={show === "fits" && cantRead(google)}
            />
          ) : view === "month" ? (
            <MonthView
              entries={entries}
              isLoading={isLoading}
              date={at}
              swiping={swiping === "month"}
              today={today}
              phone={phone}
              onScrolled={() => swipes && foldBanner(true)}
              onOpen={(id, anchor) => setOpen({ id, anchor })}
              onDay={(d) => router.push(href("day", d, shownShow))}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col max-md:-mx-4">
              {swipes && (
                <div data-swipe="week">
                  <Rail
                    steps={
                      swiping === "week"
                        ? [-1, 1]
                        : swiping === "day"
                          ? ([-1, 1] as const).filter(
                              (s) =>
                                sundayOf(shiftDays(at, s)) !== sundayOf(at),
                            )
                          : []
                    }
                    beside={(step) => strip(stepped(swiping!, step))}
                  >
                    {strip(at)}
                  </Rail>
                </div>
              )}
              <div
                data-swipe={swipes ? "day" : undefined}
                className="flex min-h-0 flex-1 flex-col"
              >
                <Rail
                  className="flex min-h-0 flex-1 flex-col"
                  steps={swiping ? [-1, 1] : []}
                  beside={(step) => {
                    const day = stepped(swiping!, step);
                    return grid(day, [day]);
                  }}
                >
                  {grid(at, days)}
                </Rail>
              </div>
            </div>
          )}
          {view !== "list" &&
            chapterCount === 0 &&
            show === "fits" &&
            cantRead(google) && (
              <p className={cn(SMALL, "pt-2 text-fg-muted")}>{CANT_TELL}</p>
            )}
          {view !== "list" &&
            chapterCount === 0 &&
            show === "fits" &&
            google === "not-connected" && (
              <p className={cn(SMALL, "pt-2 text-fg-muted")}>
                See events that fit your free time.{" "}
                <Link href={SETTINGS} className="text-link underline">
                  Connect Google Calendar
                </Link>
              </p>
            )}
        </div>
      </div>
      {column && (
        <div
          className="relative hidden min-h-0 shrink-0 lg:flex"
          style={{ width: fit.summary! }}
        >
          <SummaryColumn {...summaryProps} />
          <ResizeEdge
            side="summary"
            label="Resize sign-ups and free time sidebar"
          />
        </div>
      )}
      {months && !phone && columns.summaryOpen && !columns.room.summary && (
        <Popover.Root
          open
          onOpenChange={(open) => columns.setSummaryOpen(open)}
        >
          <Popover.Anchor virtualRef={columns.summaryButton} />
          <Popover.Portal>
            <Popover.Content
              align="end"
              sideOffset={4}
              className="z-50 max-h-[var(--radix-popover-content-available-height)] w-[360px] overflow-y-auto rounded-lg border border-border-default bg-canvas p-2 shadow-overlay dark:bg-canvas-subtle"
            >
              <SummaryColumn {...summaryProps} popover />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}

      {opened && open && opened.kind === "subscribed" && (
        <SubscribedPopover
          entry={opened}
          anchor={open.anchor}
          phone={phone}
          onClose={() => setOpen(null)}
        />
      )}

      {opened && open && !phone && opened.kind === "chapter" && (
        <EventPopover
          entry={opened}
          anchor={open.anchor}
          back={open.back}
          onClose={() => setOpen(null)}
          onJoin={() => {
            // The dialog takes the popover's place, and closing it brings the
            // popover back.
            open.anchor.focus();
            setOpen(null);
            setJoining({ entry: opened, from: open });
          }}
        />
      )}
      {joining && (
        <JoinDialog
          id={joining.entry.eventId!}
          place={joining.entry.waitingCount + 1}
          askFirstHint={askFirstHint}
          onClose={() => {
            setJoining(null);
            setOpen({ ...joining.from, back: true });
          }}
        />
      )}
    </div>
  );
}

function IconNav({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-icon
      onClick={onClick}
      className={buttonClass("invisible", "icon", "lg:size-8")}
    >
      {children}
    </button>
  );
}

/**
 * The period in the toolbar. A week, "Sep 27 – Oct 3, 2026", is too long for
 * tablets, where its year is only read aloud.
 */
function ToolbarTitle({
  period: { title, days },
}: {
  period: { title: string; days: string[] };
}) {
  if (days.length !== 7) return title;
  const year = title.lastIndexOf(", ");
  return (
    <>
      {title.slice(0, year)}
      <span className="md:max-lg:sr-only">{title.slice(year)}</span>
    </>
  );
}

/** The segmented control: List, Day, Week, Month. */
function ViewSwitch({
  views,
  view,
  onChange,
}: {
  views: ViewName[];
  view: ViewName;
  onChange: (view: ViewName) => void;
}) {
  const move = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    onChange(views[(at + step + views.length) % views.length]!);
  };
  return (
    <div
      role="radiogroup"
      aria-label="View"
      className="flex max-w-full flex-wrap items-center rounded-md border border-border-default bg-canvas-subtle p-0.5"
    >
      {views.map((v, i) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === view}
          tabIndex={v === view ? 0 : -1}
          onClick={() => onChange(v)}
          onKeyDown={(e) => move(e, i)}
          className={cn(
            // Fills the row's 40px, 32px on desktop, inside the border and
            // padding.
            "h-[calc(2.5rem-6px)] rounded-[5px] px-2 text-sm leading-5 font-medium lg:h-[calc(2rem-6px)] lg:px-3",
            v === view
              ? "border border-border-default bg-canvas"
              : "text-fg-muted hover:text-fg-default",
          )}
        >
          {VIEW_LABELS[v]}
        </button>
      ))}
    </div>
  );
}

function FilterPopover({
  count,
  className,
  children,
}: {
  count: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        className={buttonClass("default", "control", cn("lg:h-8", className))}
      >
        <SlidersHorizontal aria-hidden />
        Filter
        {count > 0 && <span className="tabular-nums"> {count}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Filter"
          align="end"
          sideOffset={4}
          // A calendar's share sheet lives in this panel. When "You're signed out"
          // opens over it and takes focus, closing the panel would lose the sheet.
          onFocusOutside={(e) => {
            if ((e.target as Element).closest("[role=dialog]")) {
              e.preventDefault();
            }
          }}
          className="z-50 max-h-[var(--radix-popover-content-available-height)] w-[360px] overflow-y-auto rounded-lg border border-border-default bg-canvas p-2 shadow-overlay dark:bg-canvas-subtle"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FilterSheet({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        data-icon
        aria-label={count ? `View and filter, ${count} on` : "View and filter"}
        className={buttonClass("invisible", "icon", "relative")}
      >
        <SlidersHorizontal aria-hidden />
        {count > 0 && (
          <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-emphasis px-1 text-xs leading-4 font-semibold text-white ring-2 ring-canvas">
            {count}
          </span>
        )}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[min(90vh,calc(100dvh-var(--toast-room,0px)))] flex-col overflow-y-auto rounded-t-lg border-t border-border-default bg-canvas pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-overlay"
        >
          <span
            aria-hidden
            className="mx-auto h-1 w-8 shrink-0 rounded-full bg-border-default"
          />
          <div className="flex items-center justify-between p-4 pt-2">
            <Dialog.Title className={SECTION_TITLE}>
              View and filter
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className={buttonClass("invisible", "icon")}
            >
              <X aria-hidden />
            </Dialog.Close>
          </div>
          <div className="px-2">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Rows of a menu of radio items, moved through with the arrow keys. */
function RadioMenu({
  label,
  items,
  onPick,
}: {
  label: string;
  items: {
    key: string;
    label: string;
    checked: boolean;
    counter?: ReactNode;
  }[];
  onPick: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ??
        []),
    ];
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + step + all.length) % all.length]?.focus();
  };
  return (
    <div role="menu" aria-label={label} ref={ref} onKeyDown={move}>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitemradio"
          aria-checked={item.checked}
          onClick={() => onPick(item.key)}
          className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-control-hover lg:min-h-8"
        >
          <Check
            aria-hidden
            className={cn("size-4 shrink-0", !item.checked && "invisible")}
          />
          <span className="flex-1">{item.label}</span>
          {item.counter}
        </button>
      ))}
    </div>
  );
}

function FilterBody({
  pinned = false,
  sheet,
  views,
  view,
  onView,
  show,
  onShow,
  counts,
  reading,
  calendars,
  onHide,
  google,
  googleCalendars,
  onGoogle,
  active,
  onClear,
}: {
  /** Only the list scrolls; Clear all stays at the foot below it. */
  pinned?: boolean;
  active: boolean;
  onClear: () => void;
  sheet: boolean;
  views: ViewName[];
  view: ViewName;
  onView: (view: ViewName) => void;
  show: Show;
  onShow: (show: Show) => void;
  counts: Props["counts"];
  reading: boolean;
  calendars: CalendarRow[];
  onHide: (id: string, hidden: boolean) => void;
  google: Props["google"];
  googleCalendars: GoogleCalendar[];
  onGoogle: (id: string, shown: boolean) => void;
}) {
  const shows: Show[] = reading
    ? ["all", "signed-up", "fits"]
    : ["all", "signed-up"];
  return (
    <div
      className={cn("flex flex-col", pinned ? "min-h-0 flex-1" : "min-h-full")}
    >
      <div className={pinned ? "min-h-0 flex-1 overflow-y-auto" : "contents"}>
        {sheet && views.length > 1 && (
          <>
            <h3 className={GROUP_HEADING}>View</h3>
            <Dialog.Close asChild>
              <div>
                <RadioMenu
                  label="View"
                  items={views.map((v) => ({
                    key: v,
                    label: VIEW_LABELS[v],
                    checked: v === view,
                  }))}
                  onPick={(v) => onView(v as ViewName)}
                />
              </div>
            </Dialog.Close>
          </>
        )}
        <h3 className={GROUP_HEADING}>Show</h3>
        <RadioMenu
          label="Show"
          items={shows.map((s) => ({
            key: s,
            label: SHOW_LABELS[s],
            checked: s === show,
            counter:
              s === "signed-up" ? (
                <span className={COUNTER}>{counts.signedUp}</span>
              ) : s === "fits" && counts.fits !== null ? (
                <span className={COUNTER}>{counts.fits}</span>
              ) : null,
          }))}
          onPick={(s) => onShow(s as Show)}
        />
        {(
          [
            ["Calendars in the app", calendars.filter((c) => !c.subscribed)],
            ["Subscribed calendars", calendars.filter((c) => c.subscribed)],
          ] as const
        ).map(
          ([heading, rows]) =>
            rows.length > 0 && (
              <Fragment key={heading}>
                <h3 className={GROUP_HEADING}>{heading}</h3>
                {rows.map((c) => (
                  <div
                    key={c.id}
                    className="flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-control-hover lg:min-h-8"
                  >
                    <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 lg:min-h-8">
                      <input
                        type="checkbox"
                        checked={!c.hidden}
                        aria-label={
                          c.forSome
                            ? `${c.name}, only some members can see it`
                            : undefined
                        }
                        onChange={(e) => onHide(c.id, !e.target.checked)}
                        className="size-4 accent-accent-emphasis"
                      />
                      <span
                        aria-hidden
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: `var(--cal-${c.color})` }}
                      />
                      <span>{c.name}</span>
                      {c.forSome && <ForSomeLock name={c.name} />}
                    </label>
                    {c.sharing && (
                      <ShareCalendar
                        icon
                        calendar={c}
                        canShare={c.sharing.canShare}
                      />
                    )}
                    {c.canColor && <ColorMenu calendar={c} sheet={sheet} />}
                  </div>
                ))}
              </Fragment>
            ),
        )}
        {reading && (
          <>
            <h3 className={GROUP_HEADING}>Your Google calendars</h3>
            {google === "ok" ? (
              <>
                {googleCalendars.map((c) => (
                  <label
                    key={c.id}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-control-hover lg:min-h-8"
                  >
                    <input
                      type="checkbox"
                      checked={c.shown}
                      onChange={(e) => onGoogle(c.id, e.target.checked)}
                      className="size-4 accent-accent-emphasis"
                    />
                    {c.name}
                  </label>
                ))}
                <p className={cn(SMALL, "px-2 pt-2 text-fg-muted")}>
                  Hidden calendars don&apos;t count toward your free time.
                </p>
                <Link
                  href={SETTINGS}
                  className={cn(SMALL, "px-2 pt-2 text-link")}
                >
                  Google Calendar settings
                </Link>
              </>
            ) : google === "not-connected" ? (
              <div className="flex flex-col items-start gap-2 px-2 pt-1">
                <p className={cn(SMALL, "text-fg-muted")}>
                  See your own events next to the chapter&apos;s.
                </p>
                <Link href={SETTINGS} className={buttonClass("default")}>
                  Connect Google Calendar
                </Link>
              </div>
            ) : (
              <Link
                href={SETTINGS}
                className={cn(SMALL, "px-2 pt-1 text-link")}
              >
                Google Calendar settings
              </Link>
            )}
          </>
        )}
      </div>
      <div className="mt-2 border-t border-border-muted px-2 pt-2 pb-2">
        <button
          type="button"
          disabled={!active}
          onClick={onClear}
          className={cn(SMALL, active ? "text-link" : "text-fg-muted")}
        >
          Clear all
        </button>
      </div>
    </div>
  );
}

/** The lock after the name of a calendar only some members can see. */
function ForSomeLock({ name }: { name: string }) {
  return (
    <Tooltip label={`Only some members can see ${name}`}>
      <span className="-ml-1 inline-flex text-fg-muted">
        <Lock aria-hidden className="size-4" />
      </span>
    </Tooltip>
  );
}

/** The palette button and its eight swatches, saved at once for everyone. */
function ColorMenu({
  calendar,
  sheet,
}: {
  calendar: CalendarRow;
  sheet: boolean;
}) {
  const router = useRouter();
  const [current, setCurrent] = useOptimistic(calendar.color);
  const [, start] = useTransition();
  const pick = (color: string) =>
    start(async () => {
      setCurrent(color);
      if (await saved(setColor({ calendarId: calendar.id, color })))
        toast.success("Saved.");
      else toast.error("Couldn't save. Try again.");
      router.refresh();
    });
  const label = `Color for ${calendar.name}`;
  const swatches = (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("grid grid-cols-4 gap-2", sheet && "mx-auto gap-3")}
    >
      {SWATCH_ORDER.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={color === current}
          aria-label={COLOR_NAMES[color]}
          onClick={() => pick(color)}
          className={cn(
            "flex items-center justify-center rounded-full",
            sheet ? "size-8" : "size-6",
            color === current &&
              "ring-2 ring-fg-default ring-offset-2 ring-offset-canvas",
          )}
          style={{ backgroundColor: `var(--cal-${color})` }}
        >
          {color === current && (
            <Check aria-hidden className="size-3 text-white" />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={label}
        className={buttonClass(
          "invisible",
          "icon",
          "size-8 md:size-8 lg:size-8",
        )}
      >
        <Palette aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={label}
          sideOffset={4}
          className="z-50 rounded-lg border border-border-default bg-canvas p-3 shadow-overlay dark:bg-canvas-subtle"
        >
          <p className="pb-2 text-xs leading-4.5 font-semibold">
            {calendar.name}
          </p>
          {swatches}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function GoogleFlash({ google }: { google: Props["google"] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  if (google === "failed")
    return (
      <Flash
        variant="attention"
        action={
          <Button
            size="small"
            busy={busy}
            onClick={() => start(() => router.refresh())}
          >
            {busy ? "Trying again…" : "Try again"}
          </Button>
        }
      >
        Couldn&apos;t load your Google Calendar. Chapter events are still here.
      </Flash>
    );
  if (google === "access-ended")
    return (
      <Flash
        variant="attention"
        action={
          <Link href={SETTINGS} className="text-link underline">
            Reconnect
          </Link>
        }
      >
        Reconnect Google Calendar to see your own events.
      </Flash>
    );
  return null;
}

// ---- marks and labels -------------------------------------------------------

function Dot({ entry, size = "size-2" }: { entry: ViewEntry; size?: string }) {
  return entry.kind === "google" ? (
    <span
      aria-hidden
      className={cn(size, "shrink-0 rounded-full border border-fg-muted")}
    />
  ) : (
    <span
      aria-hidden
      className={cn(size, "shrink-0 rounded-full")}
      style={{ backgroundColor: `var(--cal-${entry.color})` }}
    />
  );
}

function Label({
  tone,
  children,
}: {
  tone: "accent" | "danger" | "attention" | "done" | "default";
  children: ReactNode;
}) {
  const tones = {
    accent: "border-accent-emphasis text-link",
    done: "border-done-fg text-done-fg",
    danger: "border-danger-fg text-danger-fg",
    attention: "border-attention-fg text-attention-fg",
    default: "border-border-default text-fg-muted",
  };
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full border px-2 text-xs leading-4.5 font-medium",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

const ATTENDANCE = {
  attended: { tone: "done", words: "Attended" },
  excused: { tone: "default", words: "Excused" },
  "didnt-attend": { tone: "default", words: "Didn't attend" },
} as const;

/** Where a suggested event stands; only its suggester and officers see it. */
function SuggestionLabel({ entry }: { entry: ViewEntry }) {
  if (entry.suggestion === "declined")
    return <Label tone="danger">Declined</Label>;
  return (
    <>
      <Label tone="attention">Waiting for approval</Label>
      {/* Above the row's link, so pressing it doesn't open the event. */}
      <span className="relative z-10 -my-0.5 inline-flex">
        <InfoButton term="Waiting for approval">
          {entry.suggestedByMe
            ? "Waiting for approval. Only you and officers can see it."
            : "It isn't on the calendar yet. Only officers and whoever suggested it can see it."}
        </InfoButton>
      </span>
    </>
  );
}

const CancelledLabel = () => <Label tone="danger">Cancelled</Label>;

const WaitingLabel = ({ held }: { held: boolean }) => (
  <Label tone="attention">{held ? "Spot held" : "Waiting list"}</Label>
);

function Labels({ entry, full = false }: { entry: ViewEntry; full?: boolean }) {
  const attendance = entry.attendance && ATTENDANCE[entry.attendance];
  const labels = [
    entry.suggestion && <SuggestionLabel key="w" entry={entry} />,
    entry.cancelled && <CancelledLabel key="c" />,
    // Once the event is closed, what happened takes "Signed up"'s place.
    attendance ? (
      <Label key="a" tone={attendance.tone}>
        {attendance.words}
      </Label>
    ) : (
      entry.signedUp && (
        <Label key="s" tone="accent">
          Signed up
        </Label>
      )
    ),
    full && (
      <Label key="f" tone="default">
        Full
      </Label>
    ),
    entry.waiting && (
      <WaitingLabel key="l" held={entry.waiting.kind === "held"} />
    ),
    entry.clash && (
      <Label key="x" tone="attention">
        Clash
      </Label>
    ),
  ].filter(Boolean);
  return labels.length ? (
    <span className="mt-1 flex flex-wrap gap-1">{labels}</span>
  ) : null;
}

function InGoogle({ size = "size-4" }: { size?: string }) {
  return (
    <>
      <CalendarCheck
        aria-hidden
        className={cn(size, "shrink-0 text-fg-muted")}
      />
      <span className="sr-only">In Google Calendar</span>
    </>
  );
}

// ---- List ---------------------------------------------------------------------

function ListView({
  credit,
  entries,
  days,
  date,
  today,
  show,
  hiddenCount,
  onShowAll,
  onShowAllEvents,
  fitsOrder,
  why,
  invite,
  cantTell,
  onOpen,
}: {
  credit: Props["credit"];
  onOpen: (id: string, anchor: HTMLElement) => void;
  entries: ViewEntry[];
  days: string[];
  date: string;
  today: string;
  show: Show;
  hiddenCount: number;
  onShowAll: () => void;
  onShowAllEvents: () => void;
  /** Where each suggestion stands in the order the member needs them, while Fits your free time is chosen. */
  fitsOrder: Map<string | null, number> | null;
  /** Why the suggestions are in that order. */
  why: string | null;
  /** Not connected: the empty state invites them to connect. */
  invite: boolean;
  /** Their Google Calendar can't be read: the flash above says what to do. */
  cantTell: boolean;
}) {
  const [earlier, setEarlier] = useState(false);
  const current = date.slice(0, 7) === today.slice(0, 7);
  const from = current && !earlier ? today : days[0]!;
  const byDay = new Map<
    string,
    { entry: ViewEntry; n: number; of: number }[]
  >();
  for (const entry of entries) {
    const covered = daysOf(entry);
    covered.forEach((d, n) => {
      if (d < from || !days.includes(d)) return;
      byDay.set(d, [...(byDay.get(d) ?? []), { entry, n, of: covered.length }]);
    });
  }
  const shown = [...byDay.keys()].sort();
  // Fits your free time is one list in the order the member needs the events,
  // each row led by its date, not grouped by day.
  const ranked = fitsOrder
    ? entries
        .filter((e) => e.kind === "chapter")
        .sort((a, b) => fitsOrder.get(a.eventId)! - fitsOrder.get(b.eventId)!)
    : null;
  const month = monthName(days[0]!);
  return (
    <div className="flex flex-col gap-4">
      {!ranked && current && !earlier && today > days[0]! && (
        <Button
          variant="invisible"
          className="self-start"
          onClick={() => setEarlier(true)}
        >
          Show earlier days
        </Button>
      )}
      {(ranked ? ranked.length === 0 : shown.length === 0) ? (
        <section className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <h3 className={SECTION_TITLE}>
            {credit
              ? `No open events give ${credit.name} credit.`
              : invite
                ? "See events that fit your free time."
                : cantTell
                  ? CANT_TELL
                  : show === "signed-up"
                    ? `No sign-ups in ${month}.`
                    : show === "fits"
                      ? `No events fit your free time in ${month}.`
                      : hiddenCount > 0
                        ? "No events in the calendars you're showing."
                        : `No events in ${month}.`}
          </h3>
          {credit?.byHand && <p className="text-fg-muted">{credit.byHand}</p>}
          {invite ? (
            <Link
              href={SETTINGS}
              className={cn(buttonClass("default"), "mt-2")}
            >
              Connect Google Calendar
            </Link>
          ) : cantTell ? null : credit || show !== "all" ? (
            <Button className="mt-2" onClick={onShowAllEvents}>
              Show all events
            </Button>
          ) : (
            hiddenCount > 0 && (
              <Button className="mt-2" onClick={onShowAll}>
                Show all calendars
              </Button>
            )
          )}
        </section>
      ) : ranked ? (
        <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
          {why && (
            <p
              className={cn(
                SMALL,
                "border-b border-border-muted px-4 py-3 text-fg-muted",
              )}
            >
              {why}
            </p>
          )}
          <ul>
            {ranked.map((entry) => (
              <ListRow
                key={entry.key}
                entry={entry}
                time={`${dayLabel(entry.start.slice(0, 10))} · ${entry.time}`}
                dated
                onOpen={onOpen}
              />
            ))}
          </ul>
        </section>
      ) : (
        shown.map((d) => (
          <section
            key={d}
            className="overflow-hidden rounded-md border border-border-default bg-canvas"
          >
            <h3
              className={cn(
                SECTION_TITLE,
                "flex items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3",
              )}
            >
              {d === today ? `Today · ${dayLabel(d)}` : dayLabel(d)}
              <span className={COUNTER}>{byDay.get(d)!.length}</span>
            </h3>
            <ul>
              {byDay.get(d)!.map(({ entry, n, of }) => (
                <ListRow
                  key={`${entry.key}:${n}`}
                  entry={entry}
                  time={n > 0 ? `Day ${n + 1} of ${of}` : entry.time}
                  full={credit !== null && isFull(entry)}
                  own={show === "signed-up"}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/** Until when a spot held for them can be accepted. */
function AcceptBy({ entry }: { entry: ViewEntry }) {
  if (entry.waiting?.kind !== "held") return null;
  return (
    <span className={cn(SMALL, "block font-semibold text-attention-fg")}>
      Accept by {entry.waiting.acceptBy}
    </span>
  );
}

function ListRow({
  entry,
  time,
  dated = false,
  full = false,
  own = false,
  onOpen,
}: {
  onOpen: (id: string, anchor: HTMLElement) => void;
  entry: ViewEntry;
  time: string;
  /** The time is led by its date, so it takes the line under the title on every screen. */
  dated?: boolean;
  /** Says it's full: among events to sign up for, that means its waiting list. */
  full?: boolean;
  /** It's in Your sign-ups, where a held spot says until when. */
  own?: boolean;
}) {
  const where =
    entry.kind === "google"
      ? `Your Google Calendar · ${entry.calendarName}`
      : [entry.place, entry.calendarName && `${entry.calendarName} calendar`]
          .filter(Boolean)
          .join(" · ");
  const body = (
    <>
      {entry.kind === "subscribed" && spokenBefore(entry)}
      {!dated && (
        <span
          className={cn(
            SMALL,
            "flex w-18 shrink-0 items-start gap-1 whitespace-nowrap text-fg-muted tabular-nums max-md:hidden",
          )}
        >
          {entry.inGoogleCalendar && <InGoogle />}
          {time}
        </span>
      )}
      <span className="mt-1.5 flex">
        <Dot entry={entry} />
      </span>
      <span className="min-w-0 flex-1 break-words">
        <span
          className={cn(
            ITEM_TITLE,
            "block",
            entry.kind === "google" && "text-fg-muted",
          )}
        >
          {/* A suggested event's row holds a button, so the title is the link
              and covers the row. */}
          {entry.suggestion ? (
            <Link
              href={`/events/${entry.eventId}`}
              className="after:absolute after:inset-0"
            >
              {entry.title}
            </Link>
          ) : (
            entry.title
          )}
        </span>
        {/* Text in one run, so a long place wraps under the time. */}
        <span className={cn(SMALL, "block text-fg-muted")}>
          <span className={cn(!dated && "md:hidden")}>
            {entry.inGoogleCalendar && (
              <InGoogle size="mr-1 inline size-3.5 align-[-2px]" />
            )}
            {time}
            {where && " · "}
          </span>
          {where}
        </span>
        {own && <AcceptBy entry={entry} />}
        {/* So nobody opens it looking for a button. */}
        {entry.opens && !entry.waiting && (
          <span className={cn(SMALL, "block text-fg-muted")}>
            Sign-ups open {entry.opens.day}
          </span>
        )}
        <Labels entry={entry} full={full} />
      </span>
      {entry.kind === "chapter" && (
        <ChevronRight
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-fg-muted"
        />
      )}
    </>
  );
  return (
    <li className="border-b border-border-muted last:border-b-0">
      {entry.suggestion ? (
        <div className="relative flex gap-2 px-4 py-3 hover:bg-control-hover">
          {body}
        </div>
      ) : entry.kind === "chapter" ? (
        <Link
          href={`/events/${entry.eventId}`}
          className="flex gap-2 px-4 py-3 focus-inside hover:bg-control-hover"
        >
          {body}
        </Link>
      ) : entry.kind === "subscribed" ? (
        <button
          type="button"
          onClick={(e) => onOpen(entry.key, e.currentTarget)}
          className="flex w-full gap-2 px-4 py-3 text-left focus-inside hover:bg-control-hover"
        >
          {body}
        </button>
      ) : (
        <div className="flex gap-2 px-4 py-3">{body}</div>
      )}
    </li>
  );
}

// ---- Month --------------------------------------------------------------------

/** A week in rem, at its shortest: on phones, the day's number and one line. */
const PHONE_WEEK = 2.75;
const LEAST_WEEK = 6;

/** The slow pulse of something that's still loading. */
const LOADING =
  "animate-pulse bg-canvas-subtle motion-reduce:animate-none dark:bg-control-hover";

function MonthView({
  entries,
  isLoading,
  date,
  swiping,
  today,
  phone,
  onScrolled,
  onOpen,
  onDay,
}: {
  entries: ViewEntry[];
  isLoading: (day: string) => boolean;
  /** A day in the month it shows. */
  date: string;
  swiping: boolean;
  today: string;
  phone: boolean;
  /** The member scrolled the weeks. */
  onScrolled: () => void;
  onOpen: (id: string, anchor: HTMLElement) => void;
  onDay: (date: string) => void;
}) {
  const onDayOf = new Map<string, ViewEntry[]>();
  for (const e of entries)
    for (const d of daysOf(e)) onDayOf.set(d, [...(onDayOf.get(d) ?? []), e]);
  for (const list of onDayOf.values())
    list.sort((a, b) => rank(a) - rank(b) || a.start.localeCompare(b.start));
  const box = useRef<HTMLDivElement>(null);
  const { width, height, measured } = useSize(box, { width: 0, height: 560 });
  const rem = useRem();
  // A day under 4rem wide has no room for a time and a title, so it's drawn as
  // on a phone.
  const small = phone || (measured && width / 7 < 4 * rem);
  const least = phone ? PHONE_WEEK : LEAST_WEEK;
  const grid = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  const [across, setAcross] = useState(0);
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => {
      setScrolls(el.scrollHeight > el.clientHeight + 1);
      setAcross(el.clientWidth);
    };
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, [small, least, rem, date, entries]);
  // A month opens at its first week, or far enough down to show today's.
  const month = date.slice(0, 7);
  const shownWeek = today.startsWith(month)
    ? Math.floor(monthDays(date).indexOf(today) / 7)
    : 0;
  // Where it was last put, to tell the member's own scrolling from that.
  const put = useRef(0);
  const opened = useRef("");
  // Not a layout effect: the calendar's height is set in its parent's, which
  // runs after this component's, and until then there's nothing to scroll.
  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    // A sidebar giving way changes the width and so the weeks' heights: the
    // month is put again, unless the member has scrolled it since.
    const again = opened.current === month;
    opened.current = month;
    if (again && Math.abs(el.scrollTop - put.current) > 1) return;
    el.scrollTop = 0;
    const week = el.children[shownWeek];
    if (week) {
      const { top, bottom } = week.getBoundingClientRect();
      const view = el.getBoundingClientRect();
      // A week taller than the box starts at its top, where its dates are.
      el.scrollTop = Math.max(
        0,
        Math.min(bottom - view.bottom, top - view.top),
      );
    }
    put.current = el.scrollTop;
    // `least` too: a phone's weeks get shorter once it's known to be one.
  }, [month, shownWeek, small, least, across]);
  return (
    <div
      role="grid"
      aria-label="Month"
      className="flex min-h-0 flex-1 flex-col overflow-hidden border-border-default max-md:-mx-4 md:rounded-md md:border"
    >
      <div role="row" className="grid grid-cols-7 bg-canvas-subtle">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div
            key={d}
            role="columnheader"
            className="@container flex h-6 items-center justify-center text-xs leading-4.5 font-semibold text-fg-muted md:h-9"
          >
            {/* The first letter when the day has under 2px on each side. */}
            <span className="@max-[calc(1.55rem+4px)]:sr-only">{d}</span>
            <span aria-hidden className="hidden @max-[calc(1.55rem+4px)]:block">
              {d[0]}
            </span>
          </div>
        ))}
      </div>
      <div
        ref={box}
        // While the weeks scroll, a finger scrolls them and never changes the month.
        data-swipe={phone && !scrolls ? "month" : undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Rail
          upDown
          className="flex min-h-0 flex-1 flex-col"
          steps={swiping ? [-1, 1] : []}
          beside={(step) => weeksOf(monthFrom(date, step))}
        >
          {weeksOf(date, true)}
        </Rail>
      </div>
    </div>
  );

  /** One month's weeks; `main` for the month it shows, not one beside it. */
  function weeksOf(date: string, main = false) {
    const month = date.slice(0, 7);
    const days = monthDays(date);
    const weeks: string[][] = [];
    for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
    // How many lines a small day has room for: its week, less the week's line,
    // the day's padding and its number. Each is 0.875rem and the 1px above it.
    const week = Math.max(height / weeks.length, least * rem);
    const top = (0.25 + (phone ? 1.375 : 1.5)) * rem;
    const room = Math.max(1, Math.floor((week - 1 - top) / (0.875 * rem + 1)));
    return (
      // The weeks share the height. When they don't fit, this scrolls.
      <div
        ref={main ? grid : undefined}
        role="rowgroup"
        // Focusable while it scrolls, so it scrolls with the keyboard.
        tabIndex={main && scrolls ? 0 : undefined}
        onScroll={(e) => {
          const el = e.currentTarget;
          // When the weeks get shorter, the browser itself moves back to the end.
          const at = Math.min(put.current, el.scrollHeight - el.clientHeight);
          if (main && Math.abs(el.scrollTop - at) > 1) onScrolled();
        }}
        className="grid min-h-0 flex-1 overflow-y-auto bg-canvas focus-inside md:auto-rows-[minmax(min-content,1fr)]"
        style={small ? { gridAutoRows: `minmax(${least}rem, 1fr)` } : undefined}
      >
        {weeks.map((week) => (
          <div
            key={week[0]}
            role="row"
            className={cn(
              "grid grid-cols-7 border-t border-border-muted max-md:grid-rows-[minmax(0,1fr)] md:min-h-24",
              small && "grid-rows-[minmax(0,1fr)]",
            )}
          >
            {week.map((d) => {
              const list = onDayOf.get(d) ?? [];
              const inMonth = d.startsWith(month);
              const number = (
                <span
                  className={cn(
                    "flex items-center justify-center text-xs leading-4.5 font-semibold",
                    d === today
                      ? "size-5.5 rounded-full bg-accent-emphasis text-white md:size-6"
                      : "h-5.5",
                    !inMonth && d !== today && "text-fg-muted",
                  )}
                >
                  {Number(d.slice(8))}
                </span>
              );
              const titles =
                list.length > room ? list.slice(0, room - 1) : list;
              const loading = isLoading(d);
              const name = loading
                ? dayLabel(d)
                : `${dayLabel(d)}, ${list.length} ${list.length === 1 ? "event" : "events"}`;
              return small ? (
                <div
                  key={d}
                  role="gridcell"
                  aria-busy={loading || undefined}
                  className="min-w-0 border-l border-border-muted first:border-l-0"
                >
                  <button
                    type="button"
                    onClick={() => onDay(d)}
                    className="flex h-full w-full flex-col items-center gap-px overflow-hidden px-px py-0.5 focus-inside"
                  >
                    <Spoken>{`${name}, open in Day view`}</Spoken>
                    <span aria-hidden className="contents">
                      {number}
                      {loading && (
                        <span
                          className={cn("h-3 w-3/4 rounded-full", LOADING)}
                        />
                      )}
                      {titles.map((e) => (
                        <span
                          key={e.key}
                          className={cn(
                            "w-full shrink-0 truncate border-l-2 pl-0.5 text-left text-[0.625rem] leading-3.5",
                            e.kind === "google"
                              ? "border-fg-muted bg-canvas-subtle font-normal text-fg-muted"
                              : e.suggestion
                                ? "border-dashed font-normal"
                                : "font-semibold",
                            e.cancelled && STRUCK,
                          )}
                          style={
                            e.kind !== "google"
                              ? {
                                  borderColor: `var(--cal-${e.color})`,
                                  backgroundColor: e.suggestion
                                    ? "var(--color-canvas)"
                                    : hasSpot(e)
                                      ? `var(--cal-${e.color}-muted)`
                                      : `color-mix(in srgb, var(--cal-${e.color}) 12%, transparent)`,
                                }
                              : undefined
                          }
                        >
                          {e.title}
                        </span>
                      ))}
                      {titles.length < list.length && (
                        <span className="shrink-0 text-[0.625rem] leading-3.5 text-fg-muted">
                          +{list.length - titles.length}
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              ) : (
                <div
                  key={d}
                  role="gridcell"
                  className="flex min-w-0 flex-col gap-0.5 border-l border-border-muted p-1 first:border-l-0"
                >
                  <Spoken>{`${name}: `}</Spoken>
                  <span aria-hidden className="px-1">
                    {number}
                  </span>
                  {list.slice(0, 3).map((e) => (
                    <MonthLine key={e.key} entry={e} onOpen={onOpen} />
                  ))}
                  {list.length > 3 && (
                    <MoreLines
                      day={d}
                      entries={list}
                      count={list.length - 3}
                      onOpen={onOpen}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  }
}

function MonthLine({
  entry,
  phone = false,
  onOpen,
}: {
  entry: ViewEntry;
  phone?: boolean;
  onOpen: (id: string, anchor: HTMLElement) => void;
}) {
  const inside = (
    <>
      {spokenBefore(entry)}
      {entry.clash && (
        <CalendarX aria-hidden className="size-3 shrink-0 text-attention-fg" />
      )}
      {entry.kind !== "google" && <Dot entry={entry} />}
      {entry.short && (
        <span className="shrink-0 text-fg-muted tabular-nums">
          {entry.short}
        </span>
      )}
      <span
        className={cn(
          "truncate",
          hasSpot(entry) && "font-semibold",
          entry.cancelled && STRUCK,
        )}
      >
        {entry.title}
      </span>
      {spokenAfter(entry)}
    </>
  );
  // 24px, the smallest target the accessibility rules allow for a pointer.
  const line =
    "flex h-6 w-full min-w-0 items-center gap-1 rounded-md px-1 text-left text-xs leading-4.5";
  if (entry.kind === "google")
    return <span className={cn(line, "text-fg-muted")}>{inside}</span>;
  const box = cn(
    line,
    "hover:bg-control-hover",
    entry.suggestion && "border border-dashed bg-canvas",
  );
  const style = hasSpot(entry)
    ? { backgroundColor: `var(--cal-${entry.color}-muted)` }
    : entry.suggestion
      ? { borderColor: `var(--cal-${entry.color})` }
      : undefined;
  // A phone opens the event's page: it has no popover.
  return phone && entry.kind === "chapter" ? (
    <Link href={`/events/${entry.eventId}`} className={box} style={style}>
      {inside}
    </Link>
  ) : (
    <button
      type="button"
      onClick={(e) => onOpen(entry.key, e.currentTarget)}
      className={box}
      style={style}
    >
      {inside}
    </button>
  );
}

function MoreLines({
  day,
  entries,
  count,
  onOpen,
}: {
  day: string;
  entries: ViewEntry[];
  count: number;
  onOpen: (id: string, anchor: HTMLElement) => void;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        className={cn(
          SMALL,
          // 24px tall, the smallest target the accessibility rules allow.
          "flex h-6 items-center self-start rounded-md px-1 text-link hover:underline",
        )}
      >
        {count} more
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={dayLabel(day)}
          sideOffset={4}
          className="z-50 flex w-64 flex-col gap-0.5 rounded-lg border border-border-default bg-canvas p-3 shadow-overlay dark:bg-canvas-subtle"
        >
          <p className={cn(SECTION_TITLE, "pb-1")}>{dayLabel(day)}</p>
          {entries.map((e) => (
            <MonthLine key={e.key} entry={e} onOpen={onOpen} />
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ---- Day and Week --------------------------------------------------------------

/** How far a later event is drawn in from the one it's on top of. */
const INDENT_PX = 24;
const TABLET_INDENT_PX = 12;
const TABLET = "(min-width: 48rem) and (max-width: 63.9375rem)";
/** The minutes that the smallest target allowed, 24px, covers. */
const SHORTEST = 30;
/** Each event's least width: a target in Week; a few letters and a finger in Day. */
const LEAST_WEEK_PX = 24;
const LEAST_DAY_REM = 2.25;
/** A day's least width in Week. Its name fits, over its number in larger text. */
const LEAST_COLUMN_PX = 64;

/** One day's timed entries, each where it goes when others overlap it. */
function layOut(list: ViewEntry[], width: number, indent: number) {
  return placeOverlaps(
    list.map((entry) => {
      const start = minutes(entry.start);
      // These entries are all on one day, so a later date is its midnight.
      const end =
        entry.end.slice(0, 10) > entry.start.slice(0, 10)
          ? 24 * 60
          : minutes(entry.end);
      // As long as it's drawn, so a short one never sits under the next.
      return { entry, start, end: Math.max(end, start + SHORTEST) };
    }),
    deepestIndent(width, indent),
  );
}

/** An element's size inside its borders as it changes; a guess until it's measured. */
function useSize(
  ref: RefObject<HTMLElement | null>,
  guess: { width: number; height: number },
) {
  const [size, setSize] = useState({ ...guess, measured: false });
  // Before it's painted, so nothing is seen at the size that was guessed.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () =>
      setSize({
        width: el.clientWidth,
        height: el.clientHeight,
        measured: true,
      });
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [ref]);
  return size;
}

/** The page's text size, 16 at the normal one, as it changes. */
function useRem() {
  const [rem, setRem] = useState(16);
  // Before it's painted, so nothing is seen at the size that was guessed.
  useLayoutEffect(() => {
    const probe = document.createElement("span");
    probe.ariaHidden = "true";
    probe.style.cssText =
      "position:fixed;top:0;left:0;width:1rem;height:0;visibility:hidden;pointer-events:none";
    document.body.append(probe);
    const measure = () => setRem(probe.getBoundingClientRect().width || 16);
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(probe);
    return () => {
      sizes.disconnect();
      probe.remove();
    };
  }, []);
  return rem;
}

/** The narrowest of columns that share `room` equally, each at least its own width. */
function narrowest(least: number[], room: number) {
  const rest = least.toSorted((a, b) => b - a);
  while (rest.length > 1 && rest[0]! > room / rest.length)
    room -= rest.shift()!;
  return room / rest.length;
}

const hour = (h: number) =>
  h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`;

function TimeGrid({
  entries,
  isLoading,
  days,
  date,
  returns,
  today,
  now,
  phone,
  week,
  hoursRef,
  onScrolled,
  onOpen,
  onDay,
}: {
  entries: ViewEntry[];
  isLoading: (day: string) => boolean;
  days: string[];
  /** The chosen day, one of `days`. */
  date: string;
  /** Goes up when the day already showing is chosen again, as Today does. */
  returns: number;
  today: string;
  /** The chapter's wall-clock time now, "2030-03-12T14:05". */
  now: string;
  phone: boolean;
  week: boolean;
  /** Where the hours were scrolled to, when that's kept from day to day. */
  hoursRef?: RefObject<number | null>;
  /** The member scrolled it. */
  onScrolled: () => void;
  onOpen: (id: string, anchor: HTMLElement) => void;
  onDay: (date: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef<HTMLDivElement>(null);
  const chosen = useRef<HTMLDivElement>(null);
  const rem = useRem();
  const hourPx = HOUR_REM * rem;
  // As wide as "12 PM" and its space to the grid: 36px and 52px at normal text
  // size.
  const gutter = phone
    ? Math.max(36, 2 * rem + 4)
    : Math.max(52, 2.375 * rem + 8);
  // Before it's measured, about what it gets on a desktop screen.
  const { width, measured } = useSize(scroller, { width: 700, height: 0 });
  const { height: pinnedHeight } = useSize(pinned, { width: 0, height: 33 });
  const indent = useMedia(TABLET, false) ? TABLET_INDENT_PX : INDENT_PX;
  const timed = entries.filter((e) => !e.allDay && daysOf(e).length === 1);
  const allDay = entries.filter((e) => e.allDay || daysOf(e).length > 1);
  const earliest = Math.min(
    7 * 60,
    ...timed
      .filter((e) => days.includes(e.start.slice(0, 10)))
      .map((e) => minutes(e.start)),
  );
  // Which events indent follows an equal share of the width, so a day that
  // gets wider doesn't change its own layout.
  const share = (width - gutter) / days.length - 1;
  const layouts = days.map((d) =>
    layOut(
      timed.filter((e) => e.start.startsWith(d)),
      share,
      indent,
    ),
  );
  const leastEvent = week ? LEAST_WEEK_PX : LEAST_DAY_REM * rem;
  const least = layouts.map((placed) =>
    Math.max(
      week ? LEAST_COLUMN_PX : 0,
      leastWidth(placed, indent, leastEvent),
    ),
  );
  // The days share the width equally until one needs more than its share.
  const columns = {
    gridTemplateColumns: `${gutter}px ${least.map((px) => `minmax(${px}px, 1fr)`).join(" ")}`,
  };
  const needed = gutter + least.reduce((a, b) => a + b, 0);
  const wide = needed > width;
  // The day goes over its number, then is its first letter, for all of them at
  // once, when the narrowest has no room for more.
  const nameRoom = narrowest(least, Math.max(width, needed) - gutter) / rem;
  const [more, setMore] = useState(true);
  const shown = days.join();
  // Where it was last put, to tell the member's own scrolling from that.
  const put = useRef({ top: 0, left: 0 });
  const open = useEffectEvent(() => {
    const el = scroller.current;
    const day = chosen.current;
    if (!el || !day) return;
    el.scrollTop = hoursRef?.current ?? (earliest / 60) * hourPx - 12;
    // Beside the hours, unless the chosen day is in view without scrolling.
    const inView = day.offsetLeft + day.offsetWidth <= el.clientWidth;
    el.scrollLeft = inView ? 0 : day.offsetLeft - gutter;
    put.current = { top: el.scrollTop, left: el.scrollLeft };
  });
  // Only as it opens or the date is chosen, so a refresh that changes what's on
  // these days leaves the member where they were. Before it's painted, so a new
  // day never shows at the last one's place.
  useLayoutEffect(() => open(), [shown, date, returns, measured, hourPx]);
  // The chapter's time when the page was drawn.
  const nowMinutes = now.startsWith(today) ? minutes(now) : null;
  const besideHours = wide
    ? "sticky left-0 z-10 bg-canvas shadow-[1px_0_0_var(--color-border-default)]"
    : "";
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border-border-default max-md:rounded-none md:border">
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* Focusable, so the hours scroll by keyboard when no event is in them. */}
        <div
          ref={scroller}
          tabIndex={0}
          role="group"
          aria-label="Hours"
          data-scrolls-first
          onScroll={(e) => {
            const el = e.currentTarget;
            const { top, left } = put.current;
            if (
              Math.abs(el.scrollTop - top) > 1 ||
              Math.abs(el.scrollLeft - left) > 1
            ) {
              if (hoursRef) hoursRef.current = el.scrollTop;
              onScrolled();
            }
            setMore(el.scrollLeft < el.scrollWidth - el.clientWidth - 1);
          }}
          // A focused event stops clear of the hours and the day headers.
          style={{
            scrollPadding: `${pinnedHeight + 8}px 12px 8px ${gutter + 8}px`,
          }}
          className="min-h-0 flex-1 overflow-x-auto overflow-y-auto overscroll-x-contain"
        >
          <div style={{ minWidth: needed }}>
            <div ref={pinned} className="sticky top-0 z-20 bg-canvas">
              {!(phone && !week) && (
                <div
                  className="grid border-b border-border-default"
                  style={columns}
                >
                  <span aria-hidden className={besideHours} />
                  {days.map((d) => {
                    const label = (
                      // In view while any of its day is.
                      <span
                        className={cn(
                          "sticky right-2 flex items-center",
                          nameRoom < 2.75 ? "flex-col" : "gap-1",
                        )}
                        style={{ left: gutter + 8 }}
                      >
                        <span className={cn(nameRoom < 1.75 && "sr-only")}>
                          {dayLabel(d).split(",")[0]}
                        </span>{" "}
                        {nameRoom < 1.75 && (
                          <span aria-hidden>{dayLabel(d).charAt(0)}</span>
                        )}
                        <span
                          className={cn(
                            "font-semibold",
                            d === today &&
                              "inline-flex aspect-square w-6 max-w-full items-center justify-center rounded-full bg-accent-emphasis text-white",
                          )}
                        >
                          {Number(d.slice(8))}
                        </span>
                      </span>
                    );
                    return week ? (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onDay(d)}
                        className="flex min-h-8 min-w-0 items-center justify-center gap-1 text-xs leading-4.5 focus-inside hover:bg-control-hover"
                      >
                        {label}
                        <Spoken>, open in Day view</Spoken>
                      </button>
                    ) : (
                      <span
                        key={d}
                        className="flex min-h-8 min-w-0 items-center justify-center gap-1 text-xs leading-4.5"
                      >
                        {label}
                      </span>
                    );
                  })}
                </div>
              )}
              {allDay.some((e) => daysOf(e).some((d) => days.includes(d))) && (
                <div
                  className="grid border-b border-border-default"
                  style={columns}
                >
                  <span aria-hidden className={besideHours} />
                  {days.map((d) => (
                    <div
                      key={d}
                      className="flex min-w-0 flex-col gap-0.5 px-0.5 py-1"
                    >
                      {allDay
                        .filter((e) => daysOf(e).includes(d))
                        .map((e) => (
                          <MonthLine
                            key={e.key}
                            entry={e}
                            phone={phone}
                            onOpen={onOpen}
                          />
                        ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div
              className="relative grid"
              style={{ ...columns, height: 24 * hourPx }}
            >
              <div className={cn("relative", besideHours)}>
                {Array.from({ length: 24 }, (_, h) => (
                  <span
                    key={h}
                    className="absolute right-[4px] -translate-y-1/2 text-[0.6875rem] leading-3.5 whitespace-nowrap text-fg-muted md:right-[8px] md:text-xs md:leading-4.5"
                    style={{ top: h * hourPx }}
                  >
                    {h > 0 ? hour(h) : ""}
                  </span>
                ))}
              </div>
              {days.map((d, i) => (
                <div
                  key={d}
                  ref={d === date ? chosen : undefined}
                  aria-busy={isLoading(d) || undefined}
                  className="relative isolate min-w-0 border-l border-border-muted"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <span
                      key={h}
                      aria-hidden
                      className="absolute inset-x-0 border-t border-border-muted"
                      style={{ top: h * hourPx }}
                    />
                  ))}
                  {isLoading(d) && (
                    // In view wherever the hours are scrolled to.
                    <div
                      aria-hidden
                      className="sticky flex flex-col gap-12 px-0.5"
                      style={{ top: pinnedHeight + hourPx }}
                    >
                      <span className={cn("h-12 rounded-md", LOADING)} />
                      <span className={cn("h-24 rounded-md", LOADING)} />
                    </div>
                  )}
                  {layouts[i]!.map(
                    ({ item, level, column, columns, coveredAt }) => {
                      const px = (from: number, to: number) =>
                        ((to - from) / 60) * hourPx;
                      const height = px(item.start, item.end);
                      // 2px in from the day's edges, and 2px apart.
                      const from = 2 + level * indent;
                      const share = `(100% - ${from + 2 + 2 * (columns - 1)}px) / ${columns}`;
                      return (
                        <Block
                          key={item.entry.key}
                          entry={item.entry}
                          day={!week}
                          phone={phone}
                          onOpen={onOpen}
                          onTop={level > 0}
                          room={
                            (coveredAt === null
                              ? height
                              : Math.min(height, px(item.start, coveredAt))) /
                            rem
                          }
                          style={{
                            top: px(0, item.start),
                            height,
                            left: `calc(${from + 2 * column}px + ${column} * ${share})`,
                            // Dividing can round to just under it.
                            width: `max(${leastEvent}px, ${share})`,
                          }}
                        />
                      );
                    },
                  )}
                  {d === today && nowMinutes !== null && (
                    <span
                      aria-hidden
                      className="absolute inset-x-0 h-0.5 bg-accent-emphasis"
                      style={{ top: (nowMinutes / 60) * hourPx }}
                    >
                      <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-accent-emphasis" />
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
        {wide && more && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 z-30 w-3 bg-linear-to-l from-(--scroll-fade) to-transparent"
          />
        )}
      </div>
    </div>
  );
}

/**
 * A block narrower than 28px shows no words, though screen readers still read
 * them. Its padding and borders take 14 of those. Both grow with the text.
 */
const NO_ROOM = "@max-[0.875rem]:sr-only";
/** In Day, one narrower than 64px has only its title, on as many lines as fit. */
const TITLE_ONLY = "@max-[3.125rem]:sr-only";

function Block({
  entry,
  day,
  phone,
  onOpen,
  onTop,
  room,
  style,
}: {
  entry: ViewEntry;
  day: boolean;
  phone: boolean;
  onOpen: (id: string, anchor: HTMLElement) => void;
  /** Drawn over an earlier event, with a line around it to tell them apart. */
  onTop: boolean;
  /** The height its words have, in rem, before a later event covers it. */
  room: number;
  style: React.CSSProperties;
}) {
  const tall = room >= 2.5;
  const detail = day
    ? [entry.when.split(", ").slice(1).join(", ") || entry.time, entry.place]
        .filter(Boolean)
        .join(" · ")
    : entry.short;
  const lines = Math.max(
    1,
    Math.floor((room - 0.25) / (phone ? 0.9375 : 1.125)),
  );
  const inside = (
    <>
      {spokenBefore(entry)}
      <span
        className={cn(
          "flex items-center gap-0.5 text-xs leading-3.75 md:leading-4.5",
          NO_ROOM,
          day && "@max-[3.125rem]:items-start",
          entry.kind !== "google" && !entry.suggestion && "font-semibold",
        )}
      >
        {entry.signedUp && (
          <CircleCheck
            aria-hidden
            className="size-3 shrink-0 text-success-fg"
          />
        )}
        <span
          className={cn(
            "truncate",
            day &&
              "@max-[3.125rem]:line-clamp-(--lines) @max-[3.125rem]:whitespace-normal",
          )}
          style={{ "--lines": lines } as React.CSSProperties}
        >
          <span className={cn(entry.cancelled && STRUCK)}>{entry.title}</span>
          {/* With no room for a line of its own, the time shares the title's. */}
          {!tall && entry.short && (
            <span
              className={cn("font-normal text-fg-muted", day && TITLE_ONLY)}
            >
              , {entry.short}
            </span>
          )}
        </span>
      </span>
      {tall && detail && (
        <span
          className={cn(
            "flex items-center gap-0.5 text-[0.6875rem] leading-3.5 text-fg-muted md:text-xs md:leading-4.5",
            day ? TITLE_ONLY : NO_ROOM,
          )}
        >
          {entry.inGoogleCalendar && (
            <CalendarCheck aria-hidden className="size-3 shrink-0" />
          )}
          <span className="truncate">{detail}</span>
        </span>
      )}
      {spokenAfter(entry)}
    </>
  );
  const box = cn(
    // The one with keyboard focus comes to the front, so its ring is whole.
    "@container absolute flex flex-col overflow-hidden rounded-md border border-l-[3px] py-0.5 pr-1 pl-1.5 text-left focus-visible:z-10",
    onTop && "shadow-[0_0_0_1px_var(--color-canvas)]",
    entry.kind === "google"
      ? "border-border-field bg-canvas-subtle text-fg-muted"
      : "hover:bg-control-hover",
    entry.suggestion && "border-dashed",
  );
  const colors =
    entry.kind !== "google"
      ? {
          borderColor: `var(--cal-${entry.color})`,
          backgroundColor: hasSpot(entry)
            ? `var(--cal-${entry.color}-muted)`
            : "var(--color-canvas)",
        }
      : {};
  if (entry.kind === "google")
    return (
      <div className={box} style={style}>
        {inside}
      </div>
    );
  return phone && entry.kind === "chapter" ? (
    <Link
      href={`/events/${entry.eventId}`}
      className={box}
      style={{ ...style, ...colors }}
    >
      {inside}
    </Link>
  ) : (
    <button
      type="button"
      onClick={(e) => onOpen(entry.key, e.currentTarget)}
      className={box}
      style={{ ...style, ...colors }}
    >
      {inside}
    </button>
  );
}

/** Day's week strip on phones: the chosen day's week, Sunday to Saturday. */
function WeekStrip({
  date,
  entries,
  isLoading,
  today,
  onDay,
}: {
  date: string;
  entries: ViewEntry[];
  isLoading: (day: string) => boolean;
  today: string;
  onDay: (date: string) => void;
}) {
  const at = new Date(`${date}T00:00:00Z`);
  const sunday = new Date(at.getTime() - at.getUTCDay() * 86_400_000);
  const week = Array.from({ length: 7 }, (_, i) =>
    new Date(sunday.getTime() + i * 86_400_000).toISOString().slice(0, 10),
  );
  const busy = new Set(entries.flatMap(daysOf));
  return (
    <div className="grid grid-cols-7 border-b border-border-muted bg-canvas py-1">
      {week.map((d) => {
        const chosen = d === date;
        return (
          <button
            key={d}
            type="button"
            aria-pressed={chosen}
            onClick={() => onDay(d)}
            className="flex flex-col items-center gap-0.5"
          >
            <Spoken>{`${dayLabel(d)}${busy.has(d) || isLoading(d) ? "" : ", no events"}`}</Spoken>
            <span
              aria-hidden
              className="text-[0.6875rem] leading-3.5 text-fg-muted"
            >
              {dayLabel(d).charAt(0)}
            </span>
            <span
              aria-hidden
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-xs leading-4.5 font-semibold",
                chosen && d === today && "bg-accent-emphasis text-white",
                chosen && d !== today && "bg-fg-default text-canvas",
                !chosen && d === today && "text-link",
              )}
            >
              {Number(d.slice(8))}
            </span>
            <span
              aria-hidden
              className={cn(
                "size-1 rounded-full",
                busy.has(d) ? "bg-fg-muted" : "invisible",
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

// ---- Desktop's column ------------------------------------------------------------

function SummaryColumn({
  lists,
  counts,
  why,
  show,
  reading,
  cantTell,
  onShow,
  popover = false,
}: {
  popover?: boolean;
  lists: Props["lists"];
  counts: Props["counts"];
  why: string | null;
  show: Show;
  reading: boolean;
  cantTell: boolean;
  onShow: (show: Show) => void;
}) {
  return (
    <aside
      aria-label="Your sign-ups and free time"
      className={cn(
        "flex min-h-0 flex-col gap-4 overflow-y-auto",
        !popover && "w-full",
      )}
    >
      <SummaryBox
        title="Your sign-ups"
        count={counts.signedUp}
        rows={lists.signedUp}
        empty="No upcoming sign-ups."
        chosen={show === "signed-up"}
        onShow={() => onShow(show === "signed-up" ? "all" : "signed-up")}
      />
      {reading && (
        <SummaryBox
          title="Fits your free time"
          count={counts.fits}
          rows={cantTell ? [] : lists.fits}
          why={why}
          empty={
            cantTell ? CANT_TELL : "No upcoming events fit your free time."
          }
          chosen={show === "fits"}
          onShow={() => onShow(show === "fits" ? "all" : "fits")}
        />
      )}
    </aside>
  );
}

function SummaryBox({
  title,
  count,
  rows,
  why,
  empty,
  chosen,
  onShow,
}: {
  title: string;
  count: number | null;
  rows: ViewEntry[] | null;
  /** Why the rows are in their order, pinned under the header. */
  why?: string | null;
  empty: string;
  chosen: boolean;
  onShow: () => void;
}) {
  return (
    <section
      className={cn(
        "flex flex-col overflow-hidden rounded-md border border-border-default bg-canvas",
        // Its rows scroll inside it, with room for two of them at least. Where
        // the boxes don't fit like that, the column scrolls.
        rows && rows.length > 0
          ? cn("flex-1", why ? "min-h-76" : "min-h-60")
          : "shrink-0",
      )}
    >
      <h3
        className={cn(
          SECTION_TITLE,
          "flex shrink-0 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3",
        )}
      >
        {title}
        {count !== null && <span className={COUNTER}>{count}</span>}
      </h3>
      {rows === null ? (
        <div className="flex flex-col items-start gap-2 px-4 py-3">
          <p className={cn(SMALL, "text-fg-muted")}>
            See events that fit your free time.
          </p>
          <Link
            href={SETTINGS}
            className={buttonClass(
              "default",
              "control",
              // Grows onto more lines when enlarged text is wider than the box.
              "max-w-full shrink py-1 text-center whitespace-normal lg:h-auto lg:min-h-8",
            )}
          >
            Connect Google Calendar
          </Link>
        </div>
      ) : rows.length === 0 ? (
        <p className={cn(SMALL, "px-4 py-3 text-fg-muted")}>{empty}</p>
      ) : (
        <>
          {why && (
            <p
              className={cn(
                SMALL,
                "shrink-0 border-b border-border-muted px-4 py-3 text-fg-muted",
              )}
            >
              {why}
            </p>
          )}
          {/* Focusable, so it scrolls with the keyboard. A region on the list
              itself would take away its list role. */}
          <div
            tabIndex={0}
            role="region"
            aria-label={`${title}, ${rows.length}`}
            className="min-h-0 flex-1 overflow-y-auto focus-inside"
          >
            <ul>
              {rows.map((e) => (
                <li
                  key={e.key}
                  className="border-b border-border-muted last:border-b-0"
                >
                  <Link
                    href={`/events/${e.eventId}`}
                    className="flex gap-2 px-4 py-3 focus-inside hover:bg-control-hover"
                  >
                    <span className="mt-1.5 flex">
                      <Dot entry={e} />
                    </span>
                    <span className="min-w-0">
                      <span className={cn(SMALL, "block text-fg-muted")}>
                        {e.when.split(", ").slice(0, 2).join(" · ")}
                      </span>
                      <AcceptBy entry={e} />
                      <span className={cn(ITEM_TITLE, "block")}>{e.title}</span>
                      {e.cancelled && (
                        <span className="mt-1 flex">
                          <CancelledLabel />
                        </span>
                      )}
                      {e.waiting && (
                        <span className="mt-1 flex">
                          <WaitingLabel held={e.waiting.kind === "held"} />
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      <div className="shrink-0 border-t border-border-muted px-4 py-3">
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            onShow();
          }}
          className={cn(SMALL, "text-link")}
        >
          {chosen ? "Show all events" : "Show on calendar"}
        </a>
      </div>
    </section>
  );
}

// ---- The event popover -------------------------------------------------------------

/**
 * A subscribed calendar's event: what Google says about it, and nothing to do
 * with it in HQ. A popover, or a sheet on phones.
 */
function SubscribedPopover({
  entry,
  anchor,
  phone,
  onClose,
}: {
  entry: ViewEntry;
  anchor: HTMLElement;
  phone: boolean;
  onClose: () => void;
}) {
  const { noteOpener, onCloseAutoFocus } = useReturnFocus();
  const body = (
    <>
      <div className={cn(SMALL, "mt-2 flex flex-col text-fg-muted")}>
        <span>{entry.when}</span>
        {entry.place && <span>{entry.place}</span>}
        <span>{entry.calendarName} calendar · Subscribed</span>
      </div>
      {entry.description && (
        <div
          className={cn(
            SMALL,
            RICH_TEXT,
            "mt-3 break-words",
            !phone && "line-clamp-4",
          )}
          // Sanitised when it was read (lib/rich-text.ts).
          dangerouslySetInnerHTML={{ __html: entry.description }}
        />
      )}
      <p className={cn(SMALL, "mt-3 text-fg-muted")}>
        Sign-ups for this event aren&apos;t in the app.
      </p>
      {entry.link && (
        <div className="mt-4 flex justify-end">
          <a
            href={entry.link}
            target="_blank"
            rel="noreferrer"
            className={buttonClass("default")}
          >
            <ExternalLink aria-hidden />
            Open in Google Calendar
          </a>
        </div>
      )}
    </>
  );
  const dot = (
    <span className="mt-2 flex">
      <Dot entry={entry} size="size-2.5" />
    </span>
  );
  const close = buttonClass("invisible", "icon", "size-8 md:size-8 lg:size-8");
  if (phone) {
    return (
      <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={onCloseAutoFocus}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[min(90vh,calc(100dvh-var(--toast-room,0px)))] flex-col overflow-y-auto rounded-t-lg border-t border-border-default bg-canvas p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-overlay"
          >
            {noteOpener}
            <div className="flex items-start gap-2">
              {dot}
              <Dialog.Title className={cn(SECTION_TITLE, "min-w-0 flex-1")}>
                {entry.title}
              </Dialog.Title>
              <Dialog.Close aria-label="Close" className={close}>
                <X aria-hidden />
              </Dialog.Close>
            </div>
            {body}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }
  return (
    <Popover.Root open onOpenChange={(open) => !open && onClose()}>
      <Popover.Anchor virtualRef={{ current: anchor }} />
      <Popover.Portal>
        <Popover.Content
          aria-label={entry.title}
          sideOffset={4}
          collisionPadding={16}
          className="z-50 flex w-80 flex-col rounded-lg border border-border-default bg-canvas p-4 shadow-overlay dark:bg-canvas-subtle"
        >
          <div className="flex items-start gap-2">
            {dot}
            <p className={cn(SECTION_TITLE, "min-w-0 flex-1")}>{entry.title}</p>
            <Popover.Close aria-label="Close" className={close}>
              <X aria-hidden />
            </Popover.Close>
          </div>
          {body}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The popover's button for each thing the member can do at once, as on the
 * event page. Joining a waiting list asks first, in its own dialog.
 */
const ACTIONS: Record<
  "sign-up" | "cancel" | "accept" | "leave",
  {
    words: string;
    run: (eventId: string) => Promise<ActionResult<unknown>>;
    done?: string;
    failed: string;
  }
> = {
  "sign-up": {
    words: "Sign up",
    run: (id: string) => signUp({ id }),
    failed: "Couldn't sign you up. Try again.",
  },
  cancel: {
    words: "Cancel sign-up",
    run: (id: string) => cancelSignUp({ id }),
    failed: "Couldn't cancel your sign-up. Try again.",
  },
  accept: {
    words: "Accept spot",
    run: (id: string) => acceptHeldSpot({ eventId: id }),
    done: "You're signed up.",
    failed: "Couldn't accept the spot. Check your connection and try again.",
  },
  leave: {
    words: "Leave waiting list",
    run: (id: string) => leaveWaitingList({ eventId: id }),
    failed:
      "Couldn't take you off the waiting list. Check your connection and try again.",
  },
};

const nothingFocused = () =>
  !document.activeElement || document.activeElement === document.body;

function EventPopover({
  entry,
  anchor,
  back = false,
  onClose,
  onJoin,
}: {
  entry: ViewEntry;
  anchor: HTMLElement;
  /** Opens with focus on its button, back from the waiting list's dialog. */
  back?: boolean;
  onClose: () => void;
  onJoin: () => void;
}) {
  const [busy, start] = useTransition();
  const router = useRouter();
  const action =
    entry.action && entry.action !== "join" ? ACTIONS[entry.action] : null;
  const content = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLAnchorElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Focus lost outside would let the next Tab close the popover.
  const pressed = useRef(back);
  useEffect(() => {
    if (!pressed.current || busy) return;
    if (nothingFocused() || document.activeElement === content.current) {
      (button.current ?? title.current)?.focus({ preventScroll: true });
    }
  });
  const act = () => {
    if (!action) return;
    // The button can't keep focus while it's busy, and may be replaced.
    pressed.current = true;
    content.current?.focus({ preventScroll: true });
    start(async () => {
      let result: ActionResult<unknown> | null = null;
      try {
        result = await within15s(action.run(entry.eventId!));
      } catch {
        // A dropped or slow request: trying again is safe.
      }
      if (!result?.ok) {
        const refused = result?.error === "invalid-input" ? result : null;
        toast.error(refused?.fieldErrors[""]?.[0] ?? action.failed);
        // Something changed since the page loaded: show where they stand now.
        if (refused) router.refresh();
      } else if (action.done) toast.success(action.done);
    });
  };
  const opens =
    entry.opens && `Sign-ups open ${entry.opens.day}, ${entry.opens.time}.`;
  const status = entry.suggestion
    ? entry.suggestion === "waiting"
      ? "Waiting for approval."
      : "Declined."
    : entry.cancelled
      ? "Cancelled."
      : entry.signedUp
        ? "You're signed up."
        : entry.waiting?.kind === "held"
          ? `A spot is held for you until ${entry.waiting.until}.`
          : entry.passedOver
            ? PASSED_OVER
            : entry.waiting
              ? [
                  `You're ${ordinal(entry.waiting.place)} on the waiting list.`,
                  entry.action === "sign-up" ? ROOM_NOW : opens,
                ]
                  .filter(Boolean)
                  .join(" ")
              : entry.action === "join" && entry.waitingCount > 0
                ? `Full. ${entry.waitingCount} ${entry.waitingCount === 1 ? "person is" : "people are"} waiting.`
                : opens
                  ? opens
                  : entry.window === "locked"
                    ? "Sign-ups are locked."
                    : entry.attendanceLimit !== null
                      ? `${spotsOf(entry.spotsTaken, entry.attendanceLimit)} taken.`
                      : `${entry.spotsTaken} signed up.`;
  return (
    <Popover.Root open onOpenChange={(open) => !open && onClose()}>
      <Popover.Anchor virtualRef={{ current: anchor }} />
      <Popover.Portal>
        <Popover.Content
          ref={content}
          aria-label={entry.title}
          onOpenAutoFocus={(e) => {
            if (!back) return;
            e.preventDefault();
            (button.current ?? title.current)?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            // Opened without a trigger, so back to the event on the calendar.
            e.preventDefault();
            if (nothingFocused()) anchor.focus({ preventScroll: true });
          }}
          sideOffset={4}
          collisionPadding={16}
          className="z-50 flex w-80 flex-col rounded-lg border border-border-default bg-canvas p-4 shadow-overlay dark:bg-canvas-subtle"
        >
          <div className="flex items-start gap-2">
            <span className="mt-2 flex">
              <Dot entry={entry} size="size-2.5" />
            </span>
            <Link
              ref={title}
              href={`/events/${entry.eventId}`}
              className={cn(SECTION_TITLE, "min-w-0 flex-1 hover:underline")}
            >
              {entry.title}
            </Link>
            <Popover.Close
              aria-label="Close"
              className={buttonClass(
                "invisible",
                "icon",
                "size-8 md:size-8 lg:size-8",
              )}
            >
              <X aria-hidden />
            </Popover.Close>
          </div>
          <div className={cn(SMALL, "mt-2 flex flex-col text-fg-muted")}>
            <span>{entry.when}</span>
            {entry.place && <span>{entry.place}</span>}
            {entry.calendarName && <span>{entry.calendarName} calendar</span>}
          </div>
          <p className={cn(SMALL, "mt-3")}>{status}</p>
          {entry.clash && (
            <p className={cn(SMALL, "text-attention-fg")}>
              {entry.clashWith
                ? `Clashes with ${entry.clashWith}.`
                : "Clashes with your calendar."}
            </p>
          )}
          {entry.inGoogleCalendar && (
            <p className={cn(SMALL, "flex items-center gap-1 text-fg-muted")}>
              <CalendarCheck aria-hidden className="size-4" />
              In your Google Calendar.
            </p>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Link
              href={`/events/${entry.eventId}`}
              className={buttonClass("default")}
            >
              Open event
            </Link>
            {/* One button whatever it does next, so it keeps focus. */}
            {entry.action && (
              <Button ref={button} busy={busy} onClick={action ? act : onJoin}>
                {action ? action.words : "Join waiting list"}
              </Button>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
