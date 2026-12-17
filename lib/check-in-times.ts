// When check-in opens and closes. The organiser picks each from a short
// list relative to the event's times, so moving the event moves check-in with
// it. Check-in always stays open at least 30 minutes, and closes during the
// event. Shared by the event form and the actions that save it.

const MINUTE = 60_000;
/** The shortest time check-in may stay open. */
export const SHORTEST_CHECK_IN_MS = 30 * MINUTE;

export const CHECK_IN_OPENS = ["30-before-start", "at-start"] as const;
export type CheckInOpens = (typeof CHECK_IN_OPENS)[number];

/** In time order for an event long enough to offer them all. */
export const CHECK_IN_CLOSES = [
  "at-start",
  "10-after-start",
  "20-after-start",
  "30-after-start",
  "1h-after-start",
  "halfway",
  "1h-before-end",
  "30-before-end",
  "10-before-end",
  "at-end",
] as const;
export type CheckInCloses = (typeof CHECK_IN_CLOSES)[number];

export const DEFAULT_CHECK_IN_OPENS: CheckInOpens = "30-before-start";
export const DEFAULT_CHECK_IN_CLOSES: CheckInCloses = "halfway";

export const OPENS_LABELS: Record<CheckInOpens, string> = {
  "30-before-start": "30 minutes before the start",
  "at-start": "At the start",
};

export const CLOSES_LABELS: Record<CheckInCloses, string> = {
  "at-start": "At the start",
  "10-after-start": "10 minutes after the start",
  "20-after-start": "20 minutes after the start",
  "30-after-start": "30 minutes after the start",
  "1h-after-start": "1 hour after the start",
  halfway: "Halfway through",
  "1h-before-end": "1 hour before the end",
  "30-before-end": "30 minutes before the end",
  "10-before-end": "10 minutes before the end",
  "at-end": "At the end",
};

export const TOO_SHORT =
  "Check-in has to stay open for at least 30 minutes. Choose a later time.";
export const OUTSIDE_EVENT = "Choose a time during the event.";
// Placeholder copy, not yet worded by the designer.
export const BEFORE_HALFWAY = "Choose a time after halfway through.";

type Times = { starts: Date; ends: Date };

export function checkInOpensAt(event: Times, opens: CheckInOpens): Date {
  const start = event.starts.getTime();
  return new Date(opens === "at-start" ? start : start - 30 * MINUTE);
}

export function checkInClosesAt(event: Times, closes: CheckInCloses): Date {
  const start = event.starts.getTime();
  const end = event.ends.getTime();
  const at: Record<CheckInCloses, number> = {
    "at-start": start,
    "10-after-start": start + 10 * MINUTE,
    "20-after-start": start + 20 * MINUTE,
    "30-after-start": start + 30 * MINUTE,
    "1h-after-start": start + 60 * MINUTE,
    halfway: start + Math.round((end - start) / 2),
    "1h-before-end": end - 60 * MINUTE,
    "30-before-end": end - 30 * MINUTE,
    "10-before-end": end - 10 * MINUTE,
    "at-end": end,
  };
  return new Date(at[closes]);
}

function halfwayAt(event: Times): number {
  return checkInClosesAt(event, "halfway").getTime();
}

const BEFORE_END: readonly CheckInCloses[] = [
  "1h-before-end",
  "30-before-end",
  "10-before-end",
];

/** The opening choices this event offers: "At the start" needs an event of 30 minutes or more. */
export function opensChoices(event: Times): CheckInOpens[] {
  const long = event.ends.getTime() - event.starts.getTime();
  return long >= SHORTEST_CHECK_IN_MS
    ? [...CHECK_IN_OPENS]
    : ["30-before-start"];
}

/**
 * The closing choices offered with this opening, in time order: inside the
 * event, at least 30 minutes after check-in opens, "before the end" ones
 * only when later than halfway, and one choice per time.
 */
export function closesChoices(
  event: Times,
  opens: CheckInOpens,
): CheckInCloses[] {
  const opensAt = checkInOpensAt(event, opens).getTime();
  const halfway = halfwayAt(event);
  const seen = new Set<number>();
  const choices = CHECK_IN_CLOSES.map((value) => ({
    value,
    at: checkInClosesAt(event, value).getTime(),
  }))
    .filter(
      ({ value, at }) =>
        at >= event.starts.getTime() &&
        at <= event.ends.getTime() &&
        at - opensAt >= SHORTEST_CHECK_IN_MS &&
        (!BEFORE_END.includes(value) || at > halfway),
    )
    // Halfway, the choice to start, wins a tie with another choice.
    .sort(
      (a, b) =>
        a.at - b.at ||
        Number(b.value === "halfway") - Number(a.value === "halfway"),
    );
  return choices.flatMap(({ value, at }) => {
    if (seen.has(at)) return [];
    seen.add(at);
    return [value];
  });
}

/** Halfway through, or the first choice that keeps check-in open 30 minutes when halfway is too soon. */
export function defaultCloses(
  event: Times,
  opens: CheckInOpens,
): CheckInCloses {
  const choices = closesChoices(event, opens);
  if (choices.includes("halfway")) return "halfway";
  const halfway = halfwayAt(event);
  return (
    choices.find((c) => checkInClosesAt(event, c).getTime() >= halfway) ??
    choices[0] ??
    "at-end"
  );
}

/**
 * What's wrong with this pair for the event, or null when it's fine. The
 * error belongs under "Check-in closes" (or "Check-in opens" when the event
 * no longer offers that opening).
 */
export function checkInProblem(
  event: Times,
  opens: CheckInOpens,
  closes: CheckInCloses,
): { field: "checkInOpens" | "checkInCloses"; message: string } | null {
  if (!opensChoices(event).includes(opens)) {
    return { field: "checkInOpens", message: TOO_SHORT };
  }
  if (closesChoices(event, opens).includes(closes)) return null;
  const at = checkInClosesAt(event, closes).getTime();
  if (at < event.starts.getTime() || at > event.ends.getTime()) {
    return { field: "checkInCloses", message: OUTSIDE_EVENT };
  }
  if (at - checkInOpensAt(event, opens).getTime() < SHORTEST_CHECK_IN_MS) {
    return { field: "checkInCloses", message: TOO_SHORT };
  }
  // "Before the end" counts only later than halfway. A choice landing on the
  // same time as an offered one is that time, so it's fine.
  if (BEFORE_END.includes(closes) && at <= halfwayAt(event)) {
    return { field: "checkInCloses", message: BEFORE_HALFWAY };
  }
  return null;
}

export type CheckInWindow =
  | { state: "not-open"; opensAt: Date; closesAt: Date }
  | { state: "open"; opensAt: Date; closesAt: Date }
  | { state: "closed"; opensAt: Date; closesAt: Date };

/** Whether members can check themselves in at this moment. */
export function checkInWindow(
  event: Times & { checkInOpens: CheckInOpens; checkInCloses: CheckInCloses },
  at: Date,
): CheckInWindow {
  const opensAt = checkInOpensAt(event, event.checkInOpens);
  const closesAt = checkInClosesAt(event, event.checkInCloses);
  const state =
    at < opensAt ? "not-open" : at >= closesAt ? "closed" : "open";
  return { state, opensAt, closesAt };
}
