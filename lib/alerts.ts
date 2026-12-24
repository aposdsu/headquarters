// The usage alerts the system admin can turn on, one per meter. Shared by the
// settings pages and the daily sweep.

export const METERS = [
  "database-hours",
  "emails",
  "jobs",
  "storage",
  "messages",
] as const;
export type Meter = (typeof METERS)[number];

export const METER_LABELS: Record<Meter, string> = {
  "database-hours": "Database hours",
  emails: "Emails sent today",
  jobs: "Jobs run today",
  storage: "Files stored",
  messages: "Messages",
};

export type Alert = {
  on: boolean;
  /** Percent of the limit. */
  first: number;
  second: number | null;
  /** Database hours only: also when the month is on pace to run out. */
  pace: boolean;
  /** The system admin. */
  me: boolean;
  advisor: boolean;
  memberIds: string[];
};

const OFF: Alert = {
  on: false,
  first: 80,
  second: null,
  pace: false,
  me: true,
  advisor: false,
  memberIds: [],
};

export const ALERT_DEFAULTS: Record<Meter, Alert> = {
  "database-hours": {
    on: true,
    first: 50,
    second: 80,
    pace: true,
    me: true,
    advisor: true,
    memberIds: [],
  },
  emails: OFF,
  jobs: OFF,
  storage: OFF,
  messages: { ...OFF, on: true, first: 60, second: 80, advisor: true },
};

/** "Database hours on; 3 off", "2 on; 2 off", "All 4 on" or "All off", of the meters shown. */
export function alertsSummary(
  alerts: Record<Meter, Alert>,
  shown: readonly Meter[],
): string {
  const on = shown.filter((m) => alerts[m].on);
  if (on.length === 0) return "All off";
  const off = shown.length - on.length;
  if (off === 0) return `All ${on.length} on`;
  const names = on.length === 1 ? METER_LABELS[on[0]] : on.length;
  return `${names} on; ${off} off`;
}

/**
 * "At 50% and 80% · System admin, Advisor", or "Off". Past two people the rest
 * are counted: "System admin, Advisor and 3 more".
 */
export function alertSummary(alert: Alert, memberNames: string[]): string {
  if (!alert.on) return "Off";
  const levels = [alert.first, alert.second]
    .filter((level) => level !== null)
    .map((level) => `${level}%`)
    .join(" and ");
  const who = [
    alert.me && "System admin",
    alert.advisor && "Advisor",
    ...memberNames,
  ].filter(Boolean);
  const named = who.slice(0, 2).join(", ");
  const more = who.length > 2 ? ` and ${who.length - 2} more` : "";
  return `At ${levels} · ${named}${more}`;
}
