import { TZDate } from "@date-fns/tz";
import type { ChapterEntry, Entry } from "./calendar-view.ts";
import { formatChapterTime } from "./chapter-time.ts";
import {
  loadedDays,
  monthDays,
  monthFrom,
  shiftDays as shift,
  stepsFrom,
  sundayOf,
} from "../lib/calendar-steps.ts";

// The period each Events view shows, and its entries as the page draws them:
// wall-clock times in the chapter's time zone, so the browser never has to
// know it.

export type ViewName = "list" | "day" | "week" | "month";

export type Period = {
  /** The first moment shown, and the moment after the last. */
  from: Date;
  to: Date;
  /** The heading: "March 2030", "Mar 10 – 16, 2030", "Tue, Mar 12". */
  title: string;
  /** Where Previous and Next go, as the address's date. */
  previous: string;
  next: string;
  /** Every day drawn, "2030-03-12": the month grid's six weeks, a week, or a day. */
  days: string[];
};

// Days are dates, "2030-03-12", worked out in UTC so the machine's own time
// zone never shifts them.
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const format = (d: Date, pattern: string) =>
  formatChapterTime(d, "UTC", pattern);

/** The moment the day starts in the chapter's time zone. */
function midnight(d: string, timeZone: string) {
  const [y, m, dd] = d.split("-").map(Number);
  return new TZDate(y!, m! - 1, dd!, timeZone);
}

/** The period of `view` that holds `date`. */
export function periodFor(
  view: ViewName,
  date: string,
  timeZone: string,
): Period {
  const at = (d: string) => midnight(d, timeZone);
  const first = `${date.slice(0, 7)}-01`;
  const nextMonth = monthFrom(date, 1);
  const steps = stepsFrom(view, date);
  const month = format(day(first), "MMMM yyyy");
  if (view === "day") {
    return {
      from: at(date),
      to: at(shift(date, 1)),
      title: format(day(date), "EEE, MMM d"),
      ...steps,
      days: [date],
    };
  }
  if (view === "week") {
    const sunday = sundayOf(date);
    const saturday = shift(sunday, 6);
    const sameMonth = sunday.slice(0, 7) === saturday.slice(0, 7);
    return {
      from: at(sunday),
      to: at(shift(sunday, 7)),
      title: sameMonth
        ? `${format(day(sunday), "MMM d")} – ${format(day(saturday), "d, yyyy")}`
        : `${format(day(sunday), "MMM d")} – ${format(day(saturday), "MMM d, yyyy")}`,
      ...steps,
      days: Array.from({ length: 7 }, (_, i) => shift(sunday, i)),
    };
  }
  if (view === "month") {
    const shown = monthDays(date);
    return {
      from: at(shown[0]!),
      to: at(shift(shown[shown.length - 1]!, 1)),
      title: month,
      ...steps,
      days: shown,
    };
  }
  const days: string[] = [];
  for (let d = first; d < nextMonth; d = shift(d, 1)) days.push(d);
  return {
    from: at(first),
    to: at(nextMonth),
    title: month,
    ...steps,
    days,
  };
}

/**
 * The moments whose entries `view` needs. With `around`, Day and Month have the
 * ones on either side too, for a phone to swipe to.
 */
export function entriesFor(
  view: ViewName,
  date: string,
  timeZone: string,
  around: boolean,
): { from: Date; to: Date } {
  if (!around || (view !== "day" && view !== "month"))
    return periodFor(view, date, timeZone);
  const { first, last } = loadedDays(view, date);
  return {
    from: midnight(first, timeZone),
    to: midnight(shift(last, 1), timeZone),
  };
}

/** One list of the days from `first` to `last`, whatever months they're in. */
export function daysBetween(first: string, last: string): string[] {
  const days: string[] = [];
  for (let d = first; d <= last; d = shift(d, 1)) days.push(d);
  return days;
}

/** An entry as the page draws it. */
export type ViewEntry = {
  key: string;
  kind: "chapter" | "google" | "subscribed";
  eventId: string | null;
  title: string;
  allDay: boolean;
  /** Wall-clock start and end in the chapter's time zone, "2030-03-12T14:00". */
  start: string;
  end: string;
  /** "2 PM", "2:30 PM"; "" for all day. */
  short: string;
  /** "2:00 PM" or "All day". */
  time: string;
  /** "Tue, Mar 12, 2:00–4:00 PM". */
  when: string;
  color: string | null;
  calendarName: string | null;
  place: string | null;
  signedUp: boolean;
  /**
   * Their place in line, or when the spot held for them runs out: "10:00 AM
   * Thu", and `acceptBy` with its date, "10:00 AM Thu, Mar 18".
   */
  waiting:
    | { kind: "waiting"; place: number }
    | { kind: "held"; until: string; acceptBy: string }
    | null;
  /** They're waiting, but may not sign up now, so the list passes them over. */
  passedOver: boolean;
  cancelled: boolean;
  suggestion: ChapterEntry["suggestion"];
  suggestedByMe: boolean;
  attendance: ChapterEntry["attendance"];
  inGoogleCalendar: boolean;
  clash: boolean;
  /** The title of the Google event it clashes with. */
  clashWith: string | null;
  spotsTaken: number;
  attendanceLimit: number | null;
  action: ChapterEntry["action"];
  waitingCount: number;
  window: ChapterEntry["window"];
  /** When sign-ups open, while they haven't: "Mon, Mar 22" and "9:00 AM". */
  opens: { day: string; time: string } | null;
  /** A subscribed event's description (sanitised HTML) and Google page. */
  description: string | null;
  link: string | null;
};

function hourLabel(d: Date, timeZone: string) {
  return formatChapterTime(d, timeZone, "mm") === "00"
    ? formatChapterTime(d, timeZone, "h a")
    : formatChapterTime(d, timeZone, "h:mm a");
}

/** The entries in the chapter's wall-clock time. */
export function viewEntries(entries: Entry[], timeZone: string): ViewEntry[] {
  const seen = new Map<string, number>();
  /** The same event keeps its key whatever else is loaded with it. */
  const googleKey = (e: Entry) => {
    const same = `google:${e.starts.toISOString()}:${e.ends.toISOString()}:${e.calendarName}:${e.title}`;
    const nth = seen.get(same) ?? 0;
    seen.set(same, nth + 1);
    return `${same}:${nth}`;
  };
  return entries.map((e) => {
    // A Google all-day event's dates are midnight UTC; a chapter one's are
    // the chapter's midnights.
    const wall = (d: Date) =>
      e.kind === "google" && e.allDay
        ? `${iso(d)}T00:00`
        : formatChapterTime(d, timeZone, "yyyy-MM-dd'T'HH:mm");
    const sameDay =
      formatChapterTime(e.starts, timeZone, "yyyy-MM-dd") ===
      formatChapterTime(e.ends, timeZone, "yyyy-MM-dd");
    const date = formatChapterTime(e.starts, timeZone, "EEE, MMM d");
    const when = e.allDay
      ? date
      : sameDay
        ? `${date}, ${formatChapterTime(e.starts, timeZone, "h:mm")}–${formatChapterTime(e.ends, timeZone, "h:mm a")}`
        : `${date}, ${formatChapterTime(e.starts, timeZone, "h:mm a")} – ${formatChapterTime(e.ends, timeZone, "EEE, MMM d, h:mm a")}`;
    const chapter = e.kind === "chapter" ? e : null;
    const theirs = e.kind === "subscribed" ? e : null;
    return {
      key:
        chapter?.eventId ??
        (theirs ? `subscribed:${theirs.copyId}` : googleKey(e)),
      kind: e.kind,
      eventId: chapter?.eventId ?? null,
      title: e.title,
      allDay: e.allDay,
      start: wall(e.starts),
      end: wall(e.ends),
      short: e.allDay ? "" : hourLabel(e.starts, timeZone),
      time: e.allDay
        ? "All day"
        : formatChapterTime(e.starts, timeZone, "h:mm a"),
      when,
      color: chapter?.color ?? theirs?.color ?? null,
      calendarName: e.calendarName,
      place: chapter?.place ?? theirs?.place ?? null,
      signedUp: chapter?.signedUp ?? false,
      waiting:
        chapter?.waiting?.kind === "held"
          ? {
              kind: "held",
              until: formatChapterTime(
                chapter.waiting.until,
                timeZone,
                "h:mm a EEE",
              ),
              acceptBy: formatChapterTime(
                chapter.waiting.until,
                timeZone,
                "h:mm a EEE, MMM d",
              ),
            }
          : (chapter?.waiting ?? null),
      passedOver: chapter?.passedOver ?? false,
      cancelled: !!chapter?.cancelledAt,
      suggestion: chapter?.suggestion ?? null,
      suggestedByMe: chapter?.suggestedByMe ?? false,
      attendance: chapter?.attendance ?? null,
      inGoogleCalendar: chapter?.inGoogleCalendar ?? false,
      clash: chapter?.clash ?? false,
      clashWith: chapter?.clashWith?.title ?? null,
      spotsTaken: chapter?.spotsTaken ?? 0,
      attendanceLimit: chapter?.attendanceLimit ?? null,
      action: chapter?.action ?? null,
      waitingCount: chapter?.waitingCount ?? 0,
      window: chapter?.window ?? "locked",
      opens: chapter?.opensAt
        ? {
            day: formatChapterTime(chapter.opensAt, timeZone, "EEE, MMM d"),
            time: formatChapterTime(chapter.opensAt, timeZone, "h:mm a"),
          }
        : null,
      description: theirs?.description ?? null,
      link: theirs?.link ?? null,
    };
  });
}
