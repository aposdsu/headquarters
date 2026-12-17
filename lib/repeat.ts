import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { RRule, type Options } from "rrule";
import { z } from "zod";
import { weekdayOfMonth } from "./times.ts";

// How an event repeats: the shape the event form and the server share, the
// dates a rule makes (read with rrule, the way Google Calendar writes rules)
// and the rule in words. Every series ends, so every date can be made up
// front, one event each.

/** The most events one series makes. */
export const MAX_SERIES_EVENTS = 100;

export const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
export type Day = (typeof DAYS)[number];
const DAY_NAMES: Record<Day, string> = {
  SU: "Sunday",
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
};
const WEEKDAYS = [
  RRule.SU,
  RRule.MO,
  RRule.TU,
  RRule.WE,
  RRule.TH,
  RRule.FR,
  RRule.SA,
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Repeat = {
  every: number;
  unit: "day" | "week" | "month";
  /** For weeks: the days it repeats on. Left out, the start's weekday. */
  days?: Day[];
  /** For months: "day 16" or "the third Tuesday", both from the start date. */
  monthly?: "day" | "weekday";
  /** Always one of the two. "on" includes that date. */
  ends: { on: string } | { after: number };
};

export const repeatSchema = z.object({
  every: z.int().min(1).max(99),
  unit: z.enum(["day", "week", "month"]),
  days: z.array(z.enum(DAYS)).min(1).max(7).optional(),
  monthly: z.enum(["day", "weekday"]).optional(),
  ends: z.union(
    [
      z.object({ on: z.string().regex(DATE) }),
      z.object({ after: z.int().min(1).max(MAX_SERIES_EVENTS) }),
    ],
    // Placeholder copy, not yet worded by the designer.
    { error: "Choose when the series ends." },
  ),
}) satisfies z.ZodType<Repeat>;

const DAY_MS = 86_400_000;
/** A date as midnight UTC, so adding days never meets daylight saving. */
const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const ymd = (at: Date) => at.toISOString().slice(0, 10);

/** The weekday of "yyyy-mm-dd" as SU to SA. */
export function dayOf(date: string): Day {
  return DAYS[utc(date).getUTCDay()]!;
}

/** The date this many days after "yyyy-mm-dd". */
export function addDays(date: string, days: number): string {
  return ymd(new Date(utc(date).getTime() + days * DAY_MS));
}

/** Whole days from the first date to the second. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to).getTime() - utc(from).getTime()) / DAY_MS);
}

/** Every date the repeat makes from the start, in order (the start first), up to one past the most a series may have. */
function datesOf(start: string, repeat: Repeat): string[] {
  const first = utc(start);
  const options: Partial<Options> = {
    dtstart: first,
    interval: repeat.every,
    // The week starts on Sunday, as the day buttons and Google do.
    wkst: RRule.SU,
  };
  if (repeat.unit === "day") {
    options.freq = RRule.DAILY;
  } else if (repeat.unit === "week") {
    options.freq = RRule.WEEKLY;
    options.byweekday = (repeat.days ?? [dayOf(start)]).map(
      (d) => WEEKDAYS[DAYS.indexOf(d)]!,
    );
  } else {
    options.freq = RRule.MONTHLY;
    if (repeat.monthly === "weekday") {
      const { nth } = weekdayOfMonth(start);
      const n =
        nth === "last"
          ? -1
          : ["first", "second", "third", "fourth"].indexOf(nth) + 1;
      options.byweekday = [WEEKDAYS[first.getUTCDay()]!.nth(n)];
    } else {
      options.bymonthday = first.getUTCDate();
    }
  }
  if ("after" in repeat.ends) options.count = repeat.ends.after;
  else options.until = new Date(utc(repeat.ends.on).getTime() + DAY_MS - 1000);
  return new RRule(options as Options)
    .all((_, i) => i <= MAX_SERIES_EVENTS)
    .map(ymd);
}

export type Plan =
  { ok: true; dates: string[] } | { ok: false; message: string };

/**
 * The dates of a series that starts on this date, or what is wrong with it.
 * The messages are the ones the event form shows under "Ends".
 */
export function planSeries(start: string, repeat: Repeat): Plan {
  if ("on" in repeat.ends && repeat.ends.on <= start) {
    return { ok: false, message: "Choose an end date after the event's date." };
  }
  if (
    repeat.unit === "week" &&
    repeat.days &&
    !repeat.days.includes(dayOf(start))
  ) {
    // Placeholder copy, not yet worded by the designer.
    return {
      ok: false,
      message: `Start on one of the days it repeats on: ${DAY_NAMES[dayOf(start)]} isn't one.`,
    };
  }
  const dates = datesOf(start, repeat);
  if (dates.length < 2) {
    return { ok: false, message: "A series needs at least 2 events." };
  }
  if (dates.length > MAX_SERIES_EVENTS) {
    // Placeholder copy, not yet worded by the designer.
    return {
      ok: false,
      message: `A series can have at most ${MAX_SERIES_EVENTS} events.`,
    };
  }
  return { ok: true, dates };
}

const list = (items: string[]) =>
  items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * The repeat in words, from the start date: "Every Tuesday", "Every 2 weeks
 * on Tuesday and Thursday", "Every month on the third Tuesday".
 */
export function repeatWords(repeat: Repeat, start: string): string {
  const every = repeat.every;
  const plural = (unit: string) => (every === 1 ? unit : `${every} ${unit}s`);
  if (repeat.unit === "day")
    return every === 1 ? "Every day" : `Every ${plural("day")}`;
  if (repeat.unit === "week") {
    const days = list(
      DAYS.filter((d) => (repeat.days ?? [dayOf(start)]).includes(d)).map(
        (d) => DAY_NAMES[d],
      ),
    );
    const single = (repeat.days ?? [dayOf(start)]).length === 1;
    if (every === 1 && single) return `Every ${days}`;
    return `Every ${every === 1 ? "week" : plural("week")} on ${days}`;
  }
  const { day, nth } = weekdayOfMonth(start);
  const on =
    repeat.monthly === "weekday"
      ? `the ${nth} ${day}`
      : `day ${utc(start).getUTCDate()}`;
  return `Every ${every === 1 ? "month" : plural("month")} on ${on}`;
}

/** Words for how many days or weeks the unit select shows: "day", "weeks". */
export function unitWords(unit: Repeat["unit"], every: number): string {
  return every === 1 ? unit : `${unit}s`;
}

/** The date of an instant in a time zone, "yyyy-mm-dd". */
function localDate(at: Date, timeZone: string): string {
  return format(new TZDate(at, timeZone), "yyyy-MM-dd");
}

/**
 * Reads a Google Calendar recurrence line ("RRULE:FREQ=WEEKLY;BYDAY=TU;
 * UNTIL=20270507T065959Z") into a repeat the event form can show, or null when
 * HQ can't take it: unreadable, no end, or a repeat the form has no choice
 * for (yearly, hourly, two weekdays of a month, ...). Then the form's own
 * choices are offered. Google writes an end as a UTC instant, read in the
 * chapter's time zone.
 */
export function readRepeatRule(rule: string, timeZone: string): Repeat | null {
  try {
    const lines = rule
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^RRULE:/i.test(l));
    if (lines.length !== 1) return null;
    const body = lines[0]!.replace(/^RRULE:/i, "");
    const parts = new Map(
      body.split(";").map((p) => {
        const [k, ...v] = p.split("=");
        return [k!.toUpperCase(), v.join("=")] as const;
      }),
    );
    // Anything the form can't say (BYSETPOS, BYMONTH, a second kind of end).
    const known = new Set([
      "FREQ",
      "INTERVAL",
      "COUNT",
      "UNTIL",
      "BYDAY",
      "BYMONTHDAY",
      "WKST",
    ]);
    if ([...parts.keys()].some((k) => !known.has(k))) return null;
    if (parts.has("COUNT") === parts.has("UNTIL")) return null;

    const parsed = RRule.parseString(body);
    const every = parsed.interval ?? 1;
    if (!Number.isInteger(every) || every < 1 || every > 99) return null;

    let ends: Repeat["ends"];
    if (parts.has("COUNT")) {
      const after = parsed.count;
      if (!after || after < 2 || after > MAX_SERIES_EVENTS) return null;
      ends = { after };
    } else {
      const until = /^(\d{4})(\d{2})(\d{2})(?:T(\d{6})(Z?))?$/.exec(
        parts.get("UNTIL")!,
      );
      if (!until) return null;
      const date = `${until[1]}-${until[2]}-${until[3]}`;
      // A date-only end is that date; a UTC instant is the chapter's date then.
      ends = {
        on:
          until[4] && until[5] && parsed.until
            ? localDate(parsed.until, timeZone)
            : date,
      };
    }

    const byday = parsed.byweekday;
    const names = (Array.isArray(byday) ? byday : byday ? [byday] : []).map(
      (d) => (typeof d === "object" && "weekday" in d ? d : null),
    );
    if (names.includes(null)) return null;
    const weekdays = names as { weekday: number; n?: number }[];

    if (parsed.freq === RRule.DAILY) {
      if (weekdays.length || parts.has("BYMONTHDAY")) return null;
      return { every, unit: "day", ends };
    }
    if (parsed.freq === RRule.WEEKLY) {
      if (parts.has("BYMONTHDAY") || weekdays.some((d) => d.n)) return null;
      // rrule counts Monday as 0; the form counts Sunday as 0.
      const days = [
        ...new Set(weekdays.map((d) => DAYS[(d.weekday + 1) % 7]!)),
      ];
      return { every, unit: "week", ...(days.length && { days }), ends };
    }
    if (parsed.freq === RRule.MONTHLY) {
      if (weekdays.length === 1 && weekdays[0]!.n && !parts.has("BYMONTHDAY")) {
        return { every, unit: "month", monthly: "weekday", ends };
      }
      const dayOfMonth = parsed.bymonthday;
      if (
        weekdays.length === 0 &&
        (dayOfMonth === undefined ||
          (typeof dayOfMonth === "number" && dayOfMonth > 0))
      ) {
        return { every, unit: "month", monthly: "day", ends };
      }
    }
    return null;
  } catch {
    return null;
  }
}
