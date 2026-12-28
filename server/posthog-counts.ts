import { z } from "zod";
import { MENU } from "./menu.ts";
import { outsideFetch } from "./mocks/outside.ts";

// Counts from PostHog for the Services pages: people a day, the pages opened
// most and the month's errors. Counts only. The queries ask for no person,
// and a page's address is turned into the name of the menu page it's under,
// so an address that holds an id or an email is never shown. The key is a
// personal key with only "Query: Read", which can change nothing.

type Env = Record<string, string | undefined>;

const TIMEOUT_MS = 10_000;

export const PEOPLE_DAYS = 13;
export const PAGE_DAYS = 7;

export const posthogIsSetUp = (env: Env = process.env) =>
  Boolean(env.POSTHOG_READ_KEY && env.POSTHOG_PROJECT_ID);

const testAddress = (env: Env) =>
  env.APP_TEST_PAGES === "1" && env.POSTHOG_TEST_URL
    ? env.POSTHOG_TEST_URL.replace(/\/$/, "")
    : null;

/** Where queries go: the app's own PostHog, not the address events go to. */
function apiUrl(env: Env): string {
  const host = env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
  // Events go to us.i.posthog.com; its API is us.posthog.com.
  return (
    testAddress(env) ??
    host.replace("://us.i.", "://us.").replace("://eu.i.", "://eu.")
  );
}

const Answer = z.object({ results: z.array(z.array(z.unknown())) });

async function query(env: Env, hogql: string): Promise<unknown[][]> {
  const response = await (testAddress(env) ? fetch : outsideFetch)(
    `${apiUrl(env)}/api/projects/${encodeURIComponent(env.POSTHOG_PROJECT_ID ?? "")}/query/`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.POSTHOG_READ_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query: hogql } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`PostHog answered ${response.status}.`);
  return Answer.parse(await response.json()).results;
}

const count = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
};

/** The menu page an address is under, by its name, or null for any other. */
export function pageNameOf(path: string): string | null {
  const under = MENU.flatMap((g) => g.items)
    .filter(
      (i) =>
        !i.external &&
        (i.href === "/"
          ? path === "/"
          : path === i.href || path.startsWith(`${i.href}/`)),
    )
    .sort((a, b) => b.href.length - a.href.length)[0];
  return under?.label ?? null;
}

export type PostHogCounts = {
  /** Oldest first, one for each of the last 13 days, today left out. */
  peopleADay: { day: string; people: number }[];
  /** Most opened first. */
  pages: { name: string; visits: number }[];
  errorsThisMonth: number;
};

/** The last whole days before `today`, as "YYYY-MM-DD" in UTC, oldest first. */
export function lastDays(today: Date, days = PEOPLE_DAYS): string[] {
  const start = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  return Array.from({ length: days }, (_, i) =>
    new Date(start - (days - i) * 86_400_000).toISOString().slice(0, 10),
  );
}

export async function readPostHogCounts(
  today: Date,
  env: Env = process.env,
): Promise<PostHogCounts> {
  // Each query is named in a comment, so its answer can be told apart.
  const [people, paths, errors] = await Promise.all([
    query(
      env,
      `/* people_a_day */ SELECT toString(toDate(timestamp)) AS day, uniq(person_id) FROM events WHERE event = '$pageview' AND timestamp >= toStartOfDay(now()) - INTERVAL ${PEOPLE_DAYS} DAY AND timestamp < toStartOfDay(now()) GROUP BY day ORDER BY day`,
    ),
    query(
      env,
      `/* pages_opened */ SELECT properties.$pathname AS path, count() AS visits FROM events WHERE event = '$pageview' AND timestamp >= now() - INTERVAL ${PAGE_DAYS} DAY GROUP BY path ORDER BY visits DESC LIMIT 500`,
    ),
    query(
      env,
      `/* errors_this_month */ SELECT count() FROM events WHERE event = '$exception' AND timestamp >= toStartOfMonth(now())`,
    ),
  ]);

  const byDay = new Map(people.map(([day, n]) => [String(day), count(n)]));
  const visits = new Map<string, number>();
  for (const [path, n] of paths) {
    const name = typeof path === "string" ? pageNameOf(path) : null;
    if (name) visits.set(name, (visits.get(name) ?? 0) + count(n));
  }
  return {
    peopleADay: lastDays(today).map((day) => ({
      day,
      people: byDay.get(day) ?? 0,
    })),
    pages: [...visits]
      .map(([name, n]) => ({ name, visits: n }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 8),
    errorsThisMonth: count(errors[0]?.[0]),
  };
}
