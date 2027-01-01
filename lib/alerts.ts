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

/** An alert's fixed levels, and who it goes to. */
export type Alert = {
  /** Percent of the limit. */
  first: number;
  second: number | null;
  /** Database hours only: also when the month is on pace to run out. */
  pace: boolean;
};

/** Every alert is always on at these levels; only who gets them is chosen. */
export const ALERT_LEVELS: Record<Meter, Alert> = {
  "database-hours": { first: 50, second: 80, pace: true },
  emails: { first: 80, second: null, pace: false },
  jobs: { first: 80, second: null, pace: false },
  storage: { first: 80, second: null, pace: false },
  messages: { first: 60, second: 80, pace: false },
};

/**
 * "System admins only", "System admins and 2 more": who gets the alerts, the
 * one choice there. The advisor's address and each chosen person count.
 */
export function recipientsSummary(chosen: number, advisor: boolean): string {
  const more = chosen + (advisor ? 1 : 0);
  return more === 0 ? "System admins only" : `System admins and ${more} more`;
}
