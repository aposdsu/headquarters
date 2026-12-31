import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Meter, MeterUnreadable, type MeterProps } from "@/components/meter";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { nextTryAt } from "@/server/google/stopped-words";
import {
  isAsked,
  MESSAGE_LIMITS,
  type MessageLimit,
} from "@/server/messages/usage";
import { gigabytes, messageFigures } from "@/server/meter-alerts";
import { storageFigures, type SystemPage } from "@/server/system-page";
import { ReadAgain } from "./read-again";

// The Limits box: one meter for every limit the app runs up against, the one
// that stops it next first. Vendors' names stay out of it, since the question
// is which limit is closest, not whose it is.

/** One row of the box, and how close it is to its limit. */
type Limit = {
  id: string;
  /** On pace to run out, used up or paused: these come first. */
  first: boolean;
  /** How much is used, 0 to 1 and more. */
  share: number;
  row: ReactNode;
};

const count = (n: number) => n.toLocaleString("en-US");

// What each number is and what happens at its limit, under the meter's name.
const SAYS = {
  databaseHours:
    "How long the database has been awake this month. It wakes whenever someone uses the app. At 100 hours the app stops for everyone until the 1st.",
  dataTransfer:
    "What the database has sent out this month. At 5 GB the app stops for everyone until the 1st.",
  emails:
    "Reminders, announcements and every other email the app sends. Past the limit, emails wait and go out later.",
  jobs: "What the app does by itself, such as sending reminders. Past the limit, some of it can run late.",
  storage:
    "Photos and uploads. Backups aren't counted. Past 10 GB, each extra GB costs about 2 cents a month.",
  messages: (until: string) =>
    `Private chats between members. At the limit, messages stop for everyone until ${until}.`,
};

type MessagesReading = NonNullable<SystemPage["messages"]>;

/** The Messages limit nearest running out: the first to run out stops messages. */
export function nearestMessageLimit(reading: MessagesReading) {
  if (!reading.read) return undefined;
  return reading.limits
    .filter((l) => isAsked(l.name) && l.used !== null)
    .sort((a, b) => b.used! / b.limit - a.used! / a.limit)[0];
}

/** Until when messages stop at that limit: storage never resets by itself. */
function messagesStopUntil(name: MessageLimit | undefined, timeZone: string) {
  return name === "stored" ? "space is freed" : cloudflareDayStarts(timeZone);
}

/** When Cloudflare's day starts again, midnight UTC, in the chapter's time. */
export function cloudflareDayStarts(timeZone: string) {
  const today = now();
  const midnight = new Date(
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + 1,
    ),
  );
  return formatChapterTime(midnight, timeZone, "h:mm a");
}
const percent = (s: { usedBytes: number; limitBytes: number }) =>
  Math.floor((s.usedBytes / s.limitBytes) * 100);

/** A meter with its address, for Problems' links to scroll to. */
function At({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} className="border-t border-border-muted first:border-t-0">
      {children}
    </div>
  );
}

/** A number that couldn't be read: last, since it says nothing of how close it is. */
function unreadable(
  id: string,
  name: string,
  service: string,
  action: ReactNode = <ReadAgain label="Try again" />,
): Limit {
  return {
    id,
    first: false,
    share: -1,
    row: (
      <At id={id}>
        <MeterUnreadable name={name} service={service} action={action} />
      </At>
    ),
  };
}

function limit(
  id: string,
  props: MeterProps,
  first = Boolean(props.runsOutEarly || props.limitReached || props.paused),
): Limit {
  return {
    id,
    first,
    share: props.used / props.limit,
    row: (
      <At id={id}>
        <Meter {...props} />
      </At>
    ),
  };
}

type Daily = {
  used: number;
  limit: number;
  status: "within-limit" | "runs-out-early" | "limit-reached";
  runsOutAt: Date | null;
};

/** A limit that starts again each day: its note says when, or when it runs out. */
function daily(
  id: string,
  name: string,
  reading: Daily,
  {
    description,
    note,
    back,
    timeZone,
  }: { description: string; note: string; back: string; timeZone: string },
): Limit {
  const { used, limit: most, status, runsOutAt } = reading;
  const figures = `${count(used)} of ${count(most)}`;
  const reached = status === "limit-reached";
  return limit(id, {
    name,
    description,
    figures,
    spoken: figures,
    used,
    limit: most,
    runsOutEarly: status === "runs-out-early",
    limitReached: reached,
    note: reached
      ? back
      : runsOutAt
        ? `Runs out around ${formatChapterTime(runsOutAt, timeZone, "h a")} at this pace`
        : note,
  });
}

function database(reading: SystemPage["database"], timeZone: string): Limit[] {
  if (!reading.read) {
    return [
      unreadable("database-hours", "Database hours", "Neon"),
      unreadable("data-transfer", "Data transfer", "Neon"),
    ];
  }
  const day = (d: Date) => formatChapterTime(d, timeZone, "MMM d");
  const { hours, transfer } = reading;
  const used = Math.round(hours.used * 10) / 10;
  const hoursReached = hours.status === "limit-reached";
  const hoursRunOut =
    hours.status === "runs-out-early" ? hours.runsOutAt : null;
  const sent = `${gigabytes(transfer.usedBytes)} of ${gigabytes(transfer.limitBytes)} GB`;
  const sentReached = transfer.status === "limit-reached";
  const sentRunOut =
    transfer.status === "runs-out-early" ? transfer.runsOutAt : null;
  // Both start again on the same day, Neon's month.
  const resets = (reached: boolean) =>
    `${reached ? "Back" : "Resets"} ${day(hours.resetsAt)}`;
  return [
    limit("database-hours", {
      name: "Database hours",
      description: SAYS.databaseHours,
      figures: `${used} of ${hours.limit} hours`,
      spoken: `${used} of ${hours.limit}`,
      used: hours.used,
      limit: hours.limit,
      runsOutEarly: hoursRunOut !== null,
      limitReached: hoursReached,
      // The notice at the top of the page says when they run out.
      note: hoursRunOut ? "" : resets(hoursReached),
      extra:
        hoursRunOut && hours.paidCost !== null
          ? `The paid plan would cost about $${hours.paidCost.toFixed(2)} for the rest of ${formatChapterTime(hoursRunOut, timeZone, "MMMM")}.`
          : undefined,
    }),
    limit("data-transfer", {
      name: "Data transfer",
      description: SAYS.dataTransfer,
      figures: sent,
      spoken: sent,
      used: transfer.usedBytes,
      limit: transfer.limitBytes,
      runsOutEarly: sentRunOut !== null,
      limitReached: sentReached,
      note: sentRunOut
        ? `Runs out ${day(sentRunOut)} at this pace`
        : resets(sentReached),
    }),
  ];
}

function emails(reading: SystemPage["emails"], timeZone: string): Limit {
  if (!reading.read) {
    return unreadable("emails", "Emails sent today", "Gmail");
  }
  const figures = `${count(reading.used)} of ${count(reading.limit)}`;
  const meter = {
    name: "Emails sent today",
    description: SAYS.emails,
    figures,
    spoken: figures,
    used: reading.used,
    limit: reading.limit,
  };
  // Only Gmail's answer stops email, never the app's own count, since Gmail
  // counts any 24 hours and others can send from the account too.
  if (reading.held) {
    const at = nextTryAt(reading.held.nextTry, timeZone);
    return limit("emails", {
      ...meter,
      paused: true,
      note: at ? `The app tries again at ${at}` : "The app is trying again now",
      extra:
        reading.held.kind === "project"
          ? "The daily limit set for the app in Google Cloud is reached. You can raise it there."
          : "Gmail isn't taking more email from the app for now. That can last several hours.",
    });
  }
  if (reading.status === "limit-reached") {
    return limit(
      "emails",
      { ...meter, nearLimit: true, note: "Gmail can stop at any time" },
      true,
    );
  }
  return daily("emails", "Emails sent today", reading, {
    description: SAYS.emails,
    note: "Counted since midnight",
    back: "Back at midnight",
    timeZone,
  });
}

function jobs(reading: SystemPage["jobs"], timeZone: string): Limit {
  if (!reading.read) {
    return unreadable("jobs", "Jobs run today", "QStash");
  }
  const resets = formatChapterTime(reading.resetsAt, timeZone, "h:mm a");
  return daily("jobs", "Jobs run today", reading, {
    description: SAYS.jobs,
    note: `Resets at ${resets}`,
    back: `Back at ${resets}`,
    timeZone,
  });
}

function storage(
  reading: SystemPage["storage"],
  unrecorded: number | null,
): Limit {
  if (!reading.read) {
    return unreadable("storage", "Files stored", "Cloudflare");
  }
  const full = reading.status !== "within-limit";
  const figures = storageFigures(reading.usedBytes);
  const leftover =
    unrecorded === 1
      ? "1 leftover file"
      : `${count(unrecorded ?? 0)} leftover files`;
  return limit(
    "storage",
    {
      name: "Files stored",
      description: SAYS.storage,
      figures,
      spoken: figures,
      used: reading.usedBytes,
      limit: reading.limitBytes,
      nearLimit: reading.status === "near-limit",
      overLimit: reading.status === "over-limit",
      // It doesn't run out by date, so from 80% it says how full it is.
      note: full ? `${percent(reading)}% used` : "No monthly reset",
      // What more costs is in the description, so it isn't said twice.
      extra: (
        <span className="flex flex-wrap gap-x-3">
          <Link href="/system/files" className="text-link underline">
            Stored files
          </Link>
          {!!unrecorded && (
            <Link
              href="/system/files?status=no-record"
              className="text-link underline"
            >
              {leftover}
            </Link>
          )}
        </span>
      ),
    },
    false,
  );
}

/** Messages' nearest limit, while it's on for anyone. */
function messages(
  reading: SystemPage["messages"],
  timeZone: string,
): Limit | null {
  if (!reading) return null;
  const id = "messages";
  const muted = (children: ReactNode): Limit => ({
    id,
    first: false,
    share: -1,
    row: (
      <At id={id}>
        <div className="px-4 py-4">
          <p className={TYPE.itemTitle}>Messages</p>
          <div className={cn("mt-2 text-fg-muted", TYPE.small)}>{children}</div>
        </div>
      </At>
    ),
  });
  if (!reading.read) {
    if (reading.why === "not-set-up") {
      return muted(
        <>
          <p>The app can&apos;t read Cloudflare&apos;s numbers yet.</p>
          <p>
            It needs{" "}
            <span className="font-mono wrap-anywhere">
              CLOUDFLARE_ANALYTICS_TOKEN
            </span>{" "}
            in the app&apos;s settings on Vercel, then a redeploy. Messages
            works without it.
          </p>
        </>,
      );
    }
    if (reading.why === "not-yet") {
      return muted("The first numbers come with the next morning's check.");
    }
    return unreadable(
      id,
      "Messages",
      "Cloudflare",
      <p className={cn("text-fg-muted", TYPE.small)}>
        The app asks again tomorrow morning.
      </p>,
    );
  }
  const nearest = nearestMessageLimit(reading);
  if (!nearest) return null;
  const figures = messageFigures(nearest.name, nearest.used!);
  return limit(
    id,
    {
      name: "Messages",
      description: SAYS.messages(messagesStopUntil(nearest.name, timeZone)),
      figures,
      spoken: `${MESSAGE_LIMITS[nearest.name].label}: ${figures}`,
      used: nearest.used!,
      limit: nearest.limit,
      nearLimit: nearest.status === "near-limit",
      limitReached: nearest.status === "limit-reached",
      note:
        nearest.name === "stored"
          ? "No daily reset"
          : `Counted for ${formatChapterTime(new Date(reading.day), "UTC", "MMM d")}`,
    },
    nearest.status !== "within-limit",
  );
}

/** Every limit, closest first: on pace to run out or paused, then by share used. */
export function Limits({ reading }: { reading: SystemPage }) {
  const { timeZone } = reading;
  const rows = [
    ...database(reading.database, timeZone),
    emails(reading.emails, timeZone),
    jobs(reading.jobs, timeZone),
    storage(reading.storage, reading.unrecordedFiles),
    messages(reading.messages, timeZone),
  ]
    .filter((l): l is Limit => l !== null)
    .sort((a, b) => Number(b.first) - Number(a.first) || b.share - a.share);
  return (
    <div>
      {rows.map((l) => (
        <Fragment key={l.id}>{l.row}</Fragment>
      ))}
    </div>
  );
}
