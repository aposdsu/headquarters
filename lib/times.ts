// Times of day on the event form, as minutes after midnight. The Time picker
// reads what's typed ("2", "2pm", "2:30 PM", "14:30", "230p") and lists
// quarter-hours; the Repeat select words its choices from the start date.

/** Minutes after midnight for a typed time, or null when it can't be read. */
export function parseTime(typed: string): number | null {
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?\s*(m\.?)?$/i.exec(
    typed.trim().replace(/\s+/g, " "),
  );
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase();
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  } else {
    if (hour > 23) return null;
    // A bare 1 to 6 is the afternoon, when events happen.
    if (hour >= 1 && hour <= 6) hour += 12;
  }
  return hour * 60 + minute;
}

/** "2:00 PM" */
export function formatTime(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/** A length after an end time: "15 mins", "1 hr", "1.5 hrs". */
export function lengthWords(minutes: number): string {
  if (minutes < 60) return `${minutes} mins`;
  const hours = Math.round((minutes / 60) * 100) / 100;
  return hours === 1 ? "1 hr" : `${hours} hrs`;
}

const ORDINALS = ["first", "second", "third", "fourth", "last"] as const;

/**
 * A date's weekday and its place in the month: "Tuesday" and "third". The
 * fifth of a weekday is always that month's last, and so is a fourth with no
 * fifth after it.
 */
export function weekdayOfMonth(date: string): {
  day: string;
  nth: (typeof ORDINALS)[number];
} {
  const [y, m, d] = date.split("-").map(Number);
  const day = new Date(y!, m! - 1, d!).toLocaleDateString("en-US", {
    weekday: "long",
  });
  const daysInMonth = new Date(y!, m!, 0).getDate();
  const nth =
    d! + 7 > daysInMonth ? "last" : ORDINALS[Math.floor((d! - 1) / 7)]!;
  return { day, nth };
}

/** The Repeat select's choices, worded from the start date ("yyyy-mm-dd"). */
export function repeatChoices(date: string): string[] {
  const { day, nth } = weekdayOfMonth(date);
  return [
    "Does not repeat",
    "Every day",
    `Every week on ${day}`,
    `Every month on the ${nth} ${day}`,
    "Custom…",
  ];
}
