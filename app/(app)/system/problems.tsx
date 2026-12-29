import { CircleCheck } from "lucide-react";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import { nextTryAt, sinceWhen } from "@/server/google/stopped-words";
import type { readFailedJobs, SystemPage } from "@/server/system-page";
import { PUSH_BROWSERS } from "./broken";
import { cloudflareDayStarts, nearestMessageLimit } from "./limits";
import { count } from "./system-box";

// Problems, right under the title: each named by what's wrong, then who it
// affects, since when or by when, and what to do, worst first.

type Env = Record<string, string | undefined>;

/** Where a problem is fixed, when that's in another service. */
type Fix = { name: string; href: string };

type Problem = {
  /** What's wrong: "Database hours run out Mar 24". */
  name: string;
  /** Its box or row on this page; none for a backup, which has neither. */
  href?: string;
  /** Who it affects, since when or by when, and what to do. */
  says: string;
  /** It stops something for members, or can lose data. */
  danger?: boolean;
  fix?: Fix;
  /** How much harm it does now: lower first. */
  harm: number;
};

// The order is how much harm each does now.
const HARM = {
  google: 1,
  jobs: 2,
  database: 3,
  backup: 4,
  push: 5,
  email: 6,
  storage: 7,
  failing: 8,
  messages: 8,
  unreadable: 9,
  posthog: 10,
};

const plural = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`;
/** "37 are waiting, and ", or nothing while none are. */
const waitingAnd = (n: number) =>
  n === 0 ? "" : `${n === 1 ? "1 is" : `${count(n)} are`} waiting, and `;

function links(env: Env) {
  const project = env.NEON_PROJECT_ID;
  const repo = env.GITHUB_APP_REPOSITORY;
  return {
    neon: {
      name: "Open Neon",
      href: project
        ? `https://console.neon.tech/app/projects/${encodeURIComponent(project)}`
        : "https://console.neon.tech",
    },
    vercel: { name: "Open Vercel", href: "https://vercel.com/dashboard" },
    github: repo
      ? {
          name: "Open GitHub",
          href: `https://github.com/${repo}/actions/workflows/backup.yml`,
        }
      : undefined,
    posthog: { name: "Open PostHog", href: "https://us.posthog.com" },
  };
}

const ACCOUNT = {
  sending: "Sending account",
  calendar: "Calendar account",
  files: "Files account",
} as const;

// What a stopped account holds up, for its sentence.
function heldUp(
  account: keyof typeof ACCOUNT,
  since: string | null,
  waiting: number,
) {
  const from = since ? ` since ${since}` : "";
  const after = waiting
    ? ` ${waitingAnd(waiting)}go out by themselves once it's fixed.`
    : "";
  if (account === "sending") {
    return `No email has gone out${from}.${after} The steps are below.`;
  }
  if (account === "calendar") {
    return `No calendar change has gone out${from}.${after} The steps are below.`;
  }
  return since
    ? `Uploads to shared files have been off since ${since}. The steps are below.`
    : "Uploads to shared files are off. The steps are below.";
}

/** Every problem the reading holds, worst first. */
function problemsOf(
  reading: SystemPage,
  failed: Awaited<ReturnType<typeof readFailedJobs>>,
  env: Env,
): Problem[] {
  const { timeZone, database, emails, jobs, storage, google, backups } =
    reading;
  const { push, errors } = reading;
  const nearestMessage =
    reading.messages && nearestMessageLimit(reading.messages);
  const day = (d: Date) => formatChapterTime(d, timeZone, "MMM d");
  const hour = (d: Date) => formatChapterTime(d, timeZone, "h a");
  const fix = links(env);
  const waitingFor = (a: keyof typeof ACCOUNT) =>
    google.read ? google.accounts[a].waiting : 0;
  const stoppedSince = (a: keyof typeof ACCOUNT) => {
    if (!google.read) return null;
    const { stopped, brokenAt } = google.accounts[a];
    const at = stopped?.since ?? brokenAt;
    return at ? sinceWhen(at, timeZone) : null;
  };
  const couldntRead = (name: string, href: string, service: string) => ({
    name,
    href,
    says: `${service} didn't answer. The rest of this page still works.`,
    harm: HARM.unreadable,
  });
  const google_ = (account: keyof typeof ACCOUNT, what: string): Problem => ({
    name: `${ACCOUNT[account]} ${what}`,
    href: `#google-${account}`,
    says: heldUp(account, stoppedSince(account), waitingFor(account)),
    danger: true,
    harm: HARM.google,
  });

  const list = reading.needsLook.map(({ kind }): Problem => {
    switch (kind) {
      case "time-zone-unreadable":
        return {
          name: "Couldn't read the chapter's time zone",
          says: "The app's database didn't answer, so times on this page are in UTC. The rest of this page still works.",
          harm: HARM.unreadable,
        };
      case "compute-runs-out": {
        const reached =
          database.read && database.hours.status === "limit-reached";
        const until = database.read ? day(database.hours.resetsAt) : "the 1st";
        return {
          name: reached
            ? `Database hours used up until ${until}`
            : database.read && database.hours.runsOutAt
              ? `Database hours run out ${day(database.hours.runsOutAt)}`
              : "Database hours run out",
          href: "#database-hours",
          says: reached
            ? `The app is stopped for everyone until ${until}, unless the database moves to the paid plan.`
            : `The app stops for everyone from then until ${until}, unless the database moves to the paid plan.`,
          danger: true,
          fix: fix.neon,
          harm: HARM.database,
        };
      }
      case "transfer-runs-out":
      case "transfer-used-up": {
        const until = database.read ? day(database.hours.resetsAt) : "the 1st";
        const reached = kind === "transfer-used-up";
        return {
          name: reached
            ? `Data transfer used up until ${until}`
            : database.read && database.transfer.runsOutAt
              ? `Data transfer runs out ${day(database.transfer.runsOutAt)}`
              : "Data transfer runs out",
          href: "#data-transfer",
          says: reached
            ? `The app is stopped for everyone until ${until}, unless the database moves to the paid plan.`
            : `The app stops for everyone from then until ${until}, unless the database moves to the paid plan.`,
          danger: true,
          fix: fix.neon,
          harm: HARM.database,
        };
      }
      case "database-unreadable":
        return couldntRead(
          "Couldn't read database hours",
          "#database-hours",
          "Neon",
        );
      case "emails-held": {
        const at =
          emails.read &&
          emails.held &&
          nextTryAt(emails.held.nextTry, timeZone);
        const waiting = waitingFor("sending");
        const project = emails.read && emails.held?.kind === "project";
        return {
          name: at ? `Emails paused until ${at}` : "Emails paused",
          href: "#emails",
          says: project
            ? `The daily limit set for the app in Google Cloud is reached. ${waiting ? `${waitingAnd(waiting)}the app` : "The app"} tries again by itself. You can raise the limit there.`
            : `Gmail isn't taking more for now. ${waiting ? `${waitingAnd(waiting)}the app` : "The app"} tries again by itself. There's nothing to do.`,
          harm: HARM.email,
        };
      }
      case "emails-run-out":
        if (emails.read && emails.status === "limit-reached") {
          return {
            name: "Emails are near Gmail's limit",
            href: "#emails",
            says: "Gmail can stop taking email at any time. Any it refuses wait, and go out later by themselves. Hold any group email until tomorrow.",
            harm: HARM.email,
          };
        }
        return {
          name:
            emails.read && emails.runsOutAt
              ? `Emails run out around ${hour(emails.runsOutAt)}`
              : "Emails run out",
          href: "#emails",
          says: "Emails after that wait, and go out later by themselves. Hold any group email until tomorrow.",
          harm: HARM.email,
        };
      case "emails-unreadable":
        return couldntRead("Couldn't read emails sent", "#emails", "Gmail");
      case "jobs-run-out": {
        const reached = jobs.read && jobs.status === "limit-reached";
        const resets = jobs.read
          ? formatChapterTime(jobs.resetsAt, timeZone, "h:mm a")
          : null;
        return {
          name: reached
            ? `Jobs used up until ${resets}`
            : jobs.read && jobs.runsOutAt
              ? `Jobs run out around ${hour(jobs.runsOutAt)}`
              : "Jobs run out",
          href: "#jobs",
          says: reached
            ? "Reminders and other timed work can run late until then. They go out by themselves once it resets."
            : `Past the limit, reminders and other timed work can run late. They go out by themselves once it resets${resets ? ` at ${resets}` : ""}.`,
          harm: HARM.email,
        };
      }
      case "jobs-not-working": {
        const stopped = jobs.read ? jobs.stopped : undefined;
        return {
          name: "Background jobs not working",
          href: "#background-jobs",
          says: `Reminders have been late${stopped ? ` since ${sinceWhen(stopped.since, timeZone)}` : ""}. ${plural(stopped?.waiting ?? 0, "job is", "jobs are")} waiting. The fix is in the app's settings on Vercel.`,
          danger: true,
          fix: fix.vercel,
          harm: HARM.jobs,
        };
      }
      case "jobs-unreadable":
        return couldntRead("Couldn't read jobs run", "#jobs", "QStash");
      case "storage-near-limit":
      case "storage-over-limit":
        return {
          name: storage.read
            ? `File storage is ${Math.floor((storage.usedBytes / storage.limitBytes) * 100)}% used`
            : "File storage is nearly full",
          href: "#storage",
          says: "Nothing stops at the limit, but each GB past it costs about 2 cents a month. Delete files nobody needs.",
          harm: HARM.storage,
        };
      case "storage-unreadable":
        return couldntRead(
          "Couldn't read file storage",
          "#storage",
          "Cloudflare",
        );
      case "google-not-working":
        return {
          name: "Google accounts not working",
          href: "#google-accounts",
          says: "Google refuses the app's own sign-in details. Email and calendar changes wait, and go out by themselves once it's fixed. Uploads to shared files are off until then. The steps are below.",
          danger: true,
          harm: HARM.google,
        };
      case "sending-disconnected":
        return google_("sending", "disconnected");
      case "calendar-disconnected":
        return google_("calendar", "disconnected");
      case "files-disconnected":
        return google_("files", "disconnected");
      case "sending-not-working":
        return google_("sending", "not working");
      case "calendar-not-working":
        return google_("calendar", "not working");
      case "files-not-working":
        return google_("files", "not working");
      case "sending-not-set-up":
        return google_("sending", "not set up");
      case "calendar-not-set-up":
        return google_("calendar", "not set up");
      case "files-not-set-up":
        return google_("files", "not set up");
      case "sending-cant-send":
        return google_("sending", "needs a permission");
      case "calendar-paused": {
        const waiting = waitingFor("calendar");
        return {
          name: "Calendar changes paused",
          href: "#google-calendar",
          says: `Google's limit for calendar changes is reached. ${waiting ? `${waitingAnd(waiting)}the app` : "The app"} tries again by itself. There's nothing to do.`,
          harm: HARM.email,
        };
      }
      case "google-unreadable":
        return couldntRead(
          "Couldn't read the app's Google accounts",
          "#google-accounts",
          "Google",
        );
      case "backup-overdue":
        return {
          name: "Backup overdue",
          says: `The last one finished ${backups.read && backups.hoursAgo !== null ? `${count(backups.hoursAgo)} hours` : "more than 48 hours"} ago. If the database were lost, everything since then would be too. GitHub runs the backup, and shows why it stopped.`,
          danger: true,
          fix: fix.github,
          harm: HARM.backup,
        };
      case "backups-unreadable":
        return {
          name: "Couldn't read the last backup",
          says: "The app's database didn't answer. The rest of this page still works.",
          harm: HARM.unreadable,
        };
      case "messages-near-limit":
        return {
          name: "Messages is at or near a free limit",
          href: "#messages",
          says:
            nearestMessage?.name === "stored"
              ? "At the limit, messages stop for everyone until space is freed. The rest of the app keeps working."
              : `At the limit, messages stop for everyone until ${cloudflareDayStarts(timeZone)}, when Cloudflare's day starts again. The rest of the app keeps working.`,
          harm: HARM.messages,
        };
      case "messages-unreadable":
        return couldntRead(
          "Couldn't read what Messages used",
          "#messages",
          "Cloudflare",
        );
      case "push-refused": {
        const makers = push.read && !push.keysWrong ? push.refused : [];
        // With the two keys wrong, no maker is named: nobody gets push.
        const who =
          makers.length > 0
            ? `${makers.map((m) => PUSH_BROWSERS[m.maker] ?? m.maker).join(", ")} get no push.`
            : "Nobody gets push.";
        return {
          name: "Push notifications not working",
          href: "#push",
          says: `${who} Email and the bell still work. The steps are below.`,
          danger: true,
          harm: HARM.push,
        };
      }
      case "push-other-key":
        return {
          name: push.read
            ? `Push is off on ${plural(push.otherKey, "device")} since its key changed`
            : "Push is off on some devices since its key changed",
          href: "#push",
          says: "They turned push on with another key, so they get no push. Email and the bell still work. The steps are below.",
          danger: push.read && push.devices === 0,
          harm: HARM.push,
        };
      case "errors-refused":
        return {
          name:
            errors.read && errors.refusedAt
              ? `PostHog dropped an error report on ${day(errors.refusedAt)}`
              : "PostHog dropped an error report",
          says: "Members see no difference. New errors may not be recorded until its month starts again.",
          fix: fix.posthog,
          harm: HARM.posthog,
        };
      case "errors-unreadable":
        return {
          name: "Couldn't read whether PostHog dropped error reports",
          says: "The app's database didn't answer. The rest of this page still works.",
          harm: HARM.unreadable,
        };
    }
  });
  if (!failed) {
    list.push(
      couldntRead(
        "Couldn't read the jobs that keep failing",
        "#failed-jobs",
        "The app's database",
      ),
    );
  } else if (failed.total > 0) {
    list.push({
      name:
        failed.total === 1
          ? "1 job keeps failing"
          : `${count(failed.total)} jobs keep failing`,
      href: "#failed-jobs",
      says: "The app tries each one again every morning. Their last errors are below, in case one needs fixing.",
      harm: HARM.failing,
    });
  }
  // A stable sort, so problems of the same harm keep the reading's order.
  return list.sort((a, b) => a.harm - b.harm);
}

function Named({ problem }: { problem: Problem }) {
  return problem.href ? (
    <a href={problem.href} className="font-semibold text-link underline">
      {problem.name}
    </a>
  ) : (
    <span className="font-semibold">{problem.name}</span>
  );
}

function Says({ problem }: { problem: Problem }) {
  return (
    <>
      {problem.says}
      {problem.fix && (
        <>
          {" "}
          <a
            href={problem.fix.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-link underline"
          >
            {problem.fix.name}
          </a>
        </>
      )}
    </>
  );
}

/** Problems, worst first, or "No problems found". */
export async function Problems({
  reading,
  failedJobs,
  env,
}: {
  reading: Promise<SystemPage>;
  failedJobs: ReturnType<typeof readFailedJobs>;
  env: Env;
}) {
  const [read, failed] = await Promise.all([reading, failedJobs]);
  const problems = problemsOf(read, failed, env);
  if (problems.length === 0) {
    return (
      <div className="flex items-start gap-2">
        <CircleCheck
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-success-fg"
        />
        <div>
          <p className="font-semibold">No problems found</p>
          <p className={cn("text-fg-muted", TYPE.small)}>
            Email, background jobs, backups and storage were checked when you
            opened this page.
          </p>
        </div>
      </div>
    );
  }
  const variant = problems.some((p) => p.danger) ? "danger" : "attention";
  if (problems.length === 1) {
    const [only] = problems;
    return (
      <Flash variant={variant}>
        <div>
          <p>
            <Named problem={only!} />
          </p>
          <p>
            <Says problem={only!} />
          </p>
        </div>
      </Flash>
    );
  }
  return (
    <Flash variant={variant}>
      <div>
        <p className="font-semibold">{`${problems.length} problems`}</p>
        <ul className="mt-1 flex flex-col gap-1">
          {problems.map((p) => (
            <li key={p.name}>
              <Named problem={p} /> <Says problem={p} />
            </li>
          ))}
        </ul>
      </div>
    </Flash>
  );
}
