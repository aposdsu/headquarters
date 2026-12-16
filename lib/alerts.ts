// The usage alerts the system admin can turn on, one per meter. Shared by the
// settings pages and the daily sweep.

export const METERS = ["database-hours", "emails", "jobs", "storage"] as const;
export type Meter = (typeof METERS)[number];

export const METER_LABELS: Record<Meter, string> = {
  "database-hours": "Database hours",
  emails: "Emails sent today",
  jobs: "Jobs run today",
  storage: "Files stored",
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
};

// The summary lines' wording beyond the designed examples is placeholder copy,
// not yet worded by the designer.

/** "Database hours on; 3 off". */
export function alertsSummary(alerts: Record<Meter, Alert>): string {
  const on = METERS.filter((m) => alerts[m].on);
  if (on.length === 0) return "All off";
  const names = `${on.map((m) => METER_LABELS[m]).join(", ")} on`;
  const off = METERS.length - on.length;
  return off ? `${names}; ${off} off` : names;
}

/** "At 50% and 80% · System admin, Advisor", or "Off". */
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
  ]
    .filter(Boolean)
    .join(", ");
  return `At ${levels} · ${who}`;
}
