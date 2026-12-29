// What the system admin's Logs page shows: its tabs, each with its own
// columns, and the words for each status. Pure, so the page and the CSV file
// say the same things.

export const LOG_TABS = [
  { value: "all", label: "All" },
  { value: "changes", label: "Changes" },
  { value: "errors", label: "Errors" },
  { value: "sign-ins", label: "Sign-ins" },
  { value: "emails", label: "Emails" },
  { value: "jobs", label: "Jobs" },
] as const;

export type LogTab = (typeof LOG_TABS)[number]["value"];

export const isLogTab = (v: string | undefined): v is LogTab =>
  LOG_TABS.some((t) => t.value === v);

export type LogKind = "change" | "error" | "sign-in" | "email" | "job";

/** The statuses that need someone's eye: Open, Failed and Locked out are red, Waiting is attention. */
export type ProblemStatus = "open" | "failed" | "locked-out" | "waiting";

export const STATUS_WORDS: Record<ProblemStatus, string> = {
  open: "Open",
  failed: "Failed",
  "locked-out": "Locked out",
  waiting: "Waiting",
};

/** The Status filter's choices after "Any status". */
export const STATUS_CHOICES = [
  { value: "problems", label: "Problems" },
  ...(Object.keys(STATUS_WORDS) as ProblemStatus[]).map((value) => ({
    value,
    label: STATUS_WORDS[value],
  })),
] as const;

/** One entry of any kind, as the page shows it. */
export type LogRow = {
  /** Kind and id, so one entry has one address across tabs. */
  key: string;
  kind: LogKind;
  time: string;
  timeFull: string;
  day: string;
  /** The status needing a look, or null for what went well. */
  problem: ProblemStatus | null;
  /** What went well, in plain words ("Sent", "Fixed"); blank for a problem and for a change. */
  statusText: string;
  person: string;
  action: string;
  record: string;
  detail: string;
  // Errors
  times: number;
  location: string;
  error: string;
  firstSeen: string;
  // Sign-ins
  device: string;
  // Emails and jobs
  recipients: number;
  tries: number;
};

export type LogColumn = {
  id: string;
  label: string;
  sorts?: boolean;
  tabular?: boolean;
  muted?: boolean;
  text: (row: LogRow) => string;
};

export const KIND_WORDS: Record<LogKind, string> = {
  change: "Change",
  error: "Error",
  "sign-in": "Sign-in",
  email: "Email",
  job: "Job",
};

const status: LogColumn = {
  id: "status",
  label: "Status",
  text: (r) => (r.problem ? STATUS_WORDS[r.problem] : r.statusText),
};
const time: LogColumn = {
  id: "time",
  label: "Time",
  sorts: true,
  tabular: true,
  text: (r) => r.time,
};
const person: LogColumn = {
  id: "person",
  label: "Person",
  text: (r) => r.person,
};
const action: LogColumn = {
  id: "action",
  label: "Action",
  text: (r) => r.action,
};
const record: LogColumn = {
  id: "record",
  label: "Record",
  text: (r) => r.record,
};
const detail: LogColumn = {
  id: "detail",
  label: "Detail",
  muted: true,
  text: (r) => r.detail,
};

export const LOG_COLUMNS: Record<LogTab, readonly LogColumn[]> = {
  all: [
    time,
    status,
    { id: "kind", label: "Kind", text: (r) => KIND_WORDS[r.kind] },
    person,
    action,
    record,
    detail,
  ],
  changes: [time, person, action, record, detail],
  errors: [
    { ...time, id: "time", label: "Last seen" },
    status,
    {
      id: "times",
      label: "Times",
      tabular: true,
      text: (r) => r.times.toLocaleString("en-US"),
    },
    { id: "location", label: "Location", text: (r) => r.location },
    { id: "error", label: "Error", text: (r) => r.error },
    {
      id: "first",
      label: "First seen",
      tabular: true,
      text: (r) => r.firstSeen,
    },
  ],
  "sign-ins": [
    time,
    status,
    person,
    action,
    { id: "device", label: "Device", text: (r) => r.device },
  ],
  emails: [
    time,
    status,
    { id: "email", label: "Email", text: (r) => r.record },
    {
      id: "recipients",
      label: "Recipients",
      tabular: true,
      text: (r) => String(r.recipients),
    },
    detail,
  ],
  jobs: [
    time,
    status,
    { id: "job", label: "Job", text: (r) => r.record },
    {
      id: "tries",
      label: "Tries",
      tabular: true,
      text: (r) => String(r.tries),
    },
    detail,
  ],
};

export const EMPTY_WORDS: Record<LogTab, string> = {
  all: "Nothing matches",
  changes: "No changes match",
  errors: "No errors match",
  "sign-ins": "No sign-ins match",
  emails: "No emails match",
  jobs: "No jobs match",
};

// Placeholder copy: each tab's own line under the title, for the designer.
export const TAB_LINES: Record<LogTab, string> = {
  all: "Everything the app records, together.",
  changes: "Every change, and each new version.",
  errors: "What went wrong, the same error counted as one.",
  "sign-ins":
    "System admins' sign-ins, wrong passwords and codes, and lockouts.",
  emails: "Each email the app sent or couldn't.",
  jobs: "Reminders, calendar updates and backups.",
};
