import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import {
  cloudflareIsSetUp,
  domainIsSetUp,
  readAccountChanges,
  readDomain,
} from "../cloudflare.ts";
import {
  FREE_CU_HOURS,
  FREE_TRANSFER_BYTES,
  projectMonth,
  readOperations,
  type Usage,
} from "../database-hours.ts";
import type { Database } from "../db/index.ts";
import { newestBackupAt } from "../backups.ts";
import { emailsSentToday } from "../email/send.ts";
import { countOpenBugReports, readDeployments, readRuns } from "../github.ts";
import { GOOGLE_ACCOUNTS } from "../google/accounts.ts";
import { loadGoogleStatus } from "../google/status.ts";
import { qstashIsSetUp, readDeliveries } from "../jobs/qstash.ts";
import { jobCallsToday } from "../jobs/routes.ts";
import { EMAILS_A_DAY, JOBS_A_DAY, STORAGE_BYTES } from "../meter-alerts.ts";
import { posthogIsSetUp, readPostHogCounts } from "../posthog-counts.ts";
import { allIn } from "../in-turn.ts";
import { getStorageUsed } from "../storage/check.ts";
import { domainOf, repositoryOf, type ServiceSlug } from "./list.ts";
import type { Activity, Answer, Figure, Reading } from "./reading.ts";
import { readStatusPage } from "./status-pages.ts";

// Reading one service for the Services pages: its numbers, what it did lately
// and its status page, in the words the pages show. Every call here only
// reads. Throws when the service doesn't answer.

type Env = Record<string, string | undefined>;

export type ReadDeps = {
  db: Database;
  env: Env;
  now: Date;
  /** Neon's usage, through the readings kept for the System page too. */
  neonUsage: () => Promise<Usage>;
  neonFetch: typeof fetch;
};

const ACTIVITY_COUNT = 5;
const PERCENT_NEAR = 80;

const number = (n: number, digits = 0) =>
  n.toLocaleString("en-US", { maximumFractionDigits: digits });
const gb = (bytes: number) => number(bytes / 1e9, bytes < 1e9 ? 2 : 1);
const percent = (used: number, limit: number) =>
  Math.min(100, Math.max(0, Math.round((used / limit) * 100)));

/** "of" a limit, with its bar, and marked once it's nearly used up. */
function against(
  name: string,
  used: number,
  limit: number,
  value: string,
  note?: string,
): Figure {
  const p = percent(used, limit);
  return {
    name,
    value,
    percent: p,
    ...(note && { note }),
    bad: p >= PERCENT_NEAR,
  };
}

/** Its status page, or nothing when that doesn't answer: the numbers still do. */
async function problemOf(slug: ServiceSlug, env: Env): Promise<boolean> {
  try {
    return (await readStatusPage(slug, { env })) === "problem";
  } catch {
    return false;
  }
}

const answer = (problem: boolean, rest: Omit<Answer, "kind" | "problem">) =>
  ({ kind: "answer", problem, ...rest }) satisfies Answer;

const sentence = (s: string) =>
  s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export async function readNow(
  slug: ServiceSlug,
  deps: ReadDeps,
): Promise<Reading> {
  const { db, env, now } = deps;
  const zone = (await getChapterSettings(db)).timeZone;
  const day = (d: Date) => formatChapterTime(d, zone, "MMM d, yyyy");
  const at = (d: Date) => d.toISOString();

  switch (slug) {
    case "vercel": {
      if (!repositoryOf(env))
        return { kind: "no-key", problem: await problemOf(slug, env) };
      const [problem, deployments] = await allIn(db, [
        () => problemOf(slug, env),
        () => readDeployments(ACTIVITY_COUNT, env),
      ]);
      const live = deployments.find((d) => d.state === "success");
      return answer(problem, {
        usage: null,
        figures: live
          ? [
              {
                name: "Live version",
                value: formatChapterTime(live.at, zone, "MMM d, h:mm a"),
                note: `Commit ${live.sha.slice(0, 7)}`,
              },
            ]
          : [],
        activity: deployments.map((d): Activity => ({
          what:
            d.state === "success"
              ? "New version live"
              : d.state === "pending"
                ? "New version building"
                : "New version didn't build",
          at: at(d.at),
          detail: d.sha.slice(0, 7),
          failed: d.state === "failure",
        })),
      });
    }

    case "neon": {
      const [usage, operations] = await allIn(db, [
        () => deps.neonUsage(),
        () => readOperations(deps.neonFetch, env, ACTIVITY_COUNT),
      ]);
      const pace = projectMonth(
        usage.hours,
        FREE_CU_HOURS,
        usage.periodStart,
        now,
      );
      const runsOut = pace?.runsOutAt ?? null;
      const hours = `${number(usage.hours, 1)} of ${FREE_CU_HOURS} hours`;
      const figures: Figure[] = [
        {
          ...against(
            "Database hours",
            usage.hours,
            FREE_CU_HOURS,
            hours,
            runsOut
              ? `Runs out ${formatChapterTime(runsOut, zone, "MMM d")} at this pace.`
              : undefined,
          ),
          ...(runsOut && { bad: true }),
        },
        against(
          "Data transfer",
          usage.transferBytes,
          FREE_TRANSFER_BYTES,
          `${gb(usage.transferBytes)} of ${gb(FREE_TRANSFER_BYTES)} GB`,
        ),
      ];
      if (usage.storageBytes !== undefined)
        figures.push(
          against(
            "Storage",
            usage.storageBytes,
            1e9,
            `${gb(usage.storageBytes)} of 1 GB`,
          ),
        );
      return answer(false, {
        usage: hours,
        usageBad:
          Boolean(runsOut) ||
          percent(usage.hours, FREE_CU_HOURS) >= PERCENT_NEAR,
        figures,
        activity: operations.map((o) => ({
          what:
            o.action === "start_compute"
              ? "Database woke"
              : o.action === "suspend_compute"
                ? "Database slept"
                : sentence(o.action),
          at: at(o.at),
          ...(o.durationMs !== null &&
            o.action === "start_compute" && {
              detail: `${number(o.durationMs / 1000, 1)} seconds`,
            }),
          failed: o.failed,
        })),
      });
    }

    case "qstash": {
      if (!qstashIsSetUp())
        return { kind: "no-key", problem: await problemOf(slug, env) };
      const [problem, { deliveries, undelivered }, today] = await allIn(db, [
        () => problemOf(slug, env),
        () => readDeliveries(ACTIVITY_COUNT),
        () => jobCallsToday(db),
      ]);
      return answer(problem, {
        usage: `${number(today)} of ${number(JOBS_A_DAY)} messages today`,
        usageBad: percent(today, JOBS_A_DAY) >= PERCENT_NEAR,
        figures: [
          against(
            "Messages today",
            today,
            JOBS_A_DAY,
            `${number(today)} of ${number(JOBS_A_DAY)}`,
            "Starts again at midnight UTC",
          ),
          {
            name: "Undelivered",
            value: number(undelivered),
            note: "Kept for 3 days",
          },
        ],
        activity: deliveries.map((d) => ({
          what: d.failed ? "Not delivered" : "Delivered",
          at: at(d.at),
          detail: new URL(d.url, "https://app.invalid").pathname,
          failed: d.failed,
        })),
      });
    }

    case "domain": {
      const domain = domainOf(env);
      if (!domain || !domainIsSetUp(env))
        return { kind: "no-key", problem: await problemOf(slug, env) };
      const [problem, registration] = await allIn(db, [
        () => problemOf(slug, env),
        () => readDomain(domain, env),
      ]);
      const paid = registration.paidUntil ? day(registration.paidUntil) : null;
      return answer(problem, {
        usage: paid ? `Paid until ${paid}` : null,
        figures: [
          ...(paid ? [{ name: "Paid until", value: paid }] : []),
          ...(registration.autoRenew !== null
            ? [
                {
                  name: "Renews by itself",
                  value: registration.autoRenew ? "On" : "Off",
                },
              ]
            : []),
        ],
        activity: [],
      });
    }

    case "cloudflare": {
      if (!cloudflareIsSetUp(env))
        return { kind: "no-key", problem: await problemOf(slug, env) };
      const since = new Date(now.getTime() - 30 * 86_400_000);
      const [problem, stored, changes] = await allIn(db, [
        () => problemOf(slug, env),
        () => getStorageUsed(db),
        () => readAccountChanges(ACTIVITY_COUNT, since, env),
      ]);
      const files = `${gb(stored)} of ${gb(STORAGE_BYTES)} GB`;
      return answer(problem, {
        usage: `${files} stored`,
        usageBad: percent(stored, STORAGE_BYTES) >= PERCENT_NEAR,
        figures: [
          against(
            "Files stored",
            stored,
            STORAGE_BYTES,
            files,
            "Backups aren't counted",
          ),
        ],
        activity: changes.map((c) => ({
          what: sentence(c.action),
          at: at(c.at),
          ...(c.by && { detail: c.by }),
          failed: c.failed,
        })),
      });
    }

    case "google-workspace": {
      const [problem, sent, accounts] = await allIn(db, [
        () => problemOf(slug, env),
        () => emailsSentToday(db),
        () => loadGoogleStatus(db, env),
      ]);
      return answer(problem, {
        usage: `${number(sent)} of ${number(EMAILS_A_DAY)} emails today`,
        usageBad: percent(sent, EMAILS_A_DAY) >= PERCENT_NEAR,
        figures: [
          against(
            "Emails today",
            sent,
            EMAILS_A_DAY,
            `${number(sent)} of ${number(EMAILS_A_DAY)}`,
            "Counted since midnight",
          ),
          ...Object.values(accounts).map((a) => ({
            name: GOOGLE_ACCOUNTS[a.account].label,
            // Placeholder words for an account that isn't working.
            value:
              a.state === "connected"
                ? "Working"
                : a.state === "never"
                  ? "Not set up"
                  : "Not working",
            ...(a.address && { note: a.address }),
            ...(a.state !== "connected" && { bad: true }),
          })),
        ],
        activity: [],
      });
    }

    case "google-cloud": {
      // Its status page is all there is, so it not answering is the service's.
      const status = await readStatusPage(slug, { env });
      return { kind: "no-numbers", problem: status === "problem" };
    }

    case "google-search-console":
      return { kind: "no-numbers", problem: null };

    case "github": {
      if (!repositoryOf(env))
        return { kind: "no-key", problem: await problemOf(slug, env) };
      const [problem, runs, bugs, backup] = await allIn(db, [
        () => problemOf(slug, env),
        () => readRuns(ACTIVITY_COUNT, env),
        () => countOpenBugReports(env),
        () => newestBackupAt(db),
      ]);
      const reports = `${number(bugs)} open bug report${bugs === 1 ? "" : "s"}`;
      return answer(problem, {
        usage: reports,
        figures: [
          ...(backup
            ? [
                {
                  name: "Last backup",
                  value: formatChapterTime(backup, zone, "MMM d, h:mm a"),
                },
              ]
            : []),
          { name: "Open bug reports", value: number(bugs) },
        ],
        activity: runs.map((r) => ({
          what: r.name,
          at: at(r.at),
          ...(r.minutes !== null && {
            detail: `${r.minutes} minute${r.minutes === 1 ? "" : "s"}`,
          }),
          failed: r.failed,
        })),
      });
    }

    case "posthog": {
      if (!posthogIsSetUp(env)) return { kind: "no-key", problem: false };
      const counts = await readPostHogCounts(now, env);
      const yesterday = counts.peopleADay.at(-1)?.people ?? 0;
      return answer(false, {
        usage: `${number(yesterday)} ${yesterday === 1 ? "person" : "people"} yesterday`,
        figures: [
          { name: "People yesterday", value: number(yesterday) },
          against(
            "Errors this month",
            counts.errorsThisMonth,
            100_000,
            `${number(counts.errorsThisMonth)} of 100,000`,
          ),
        ],
        activity: [],
        peopleADay: counts.peopleADay,
        pages: counts.pages,
      });
    }
  }
}
