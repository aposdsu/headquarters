import { z } from "zod";
import { outsideFetch } from "../mocks/outside.ts";
import type { ServiceSlug } from "./list.ts";

// Each service's own public status page: whether it reports a problem. They
// need no key. Neon and PostHog publish no feed, so whether they answer the
// app's own calls stands in for it.

type Env = Record<string, string | undefined>;
type Deps = { fetch?: typeof fetch; env?: Env };

const TIMEOUT_MS = 8_000;

/** Statuspage's summary, at /api/v2/status.json. */
const STATUSPAGE: Partial<Record<ServiceSlug, string>> = {
  vercel: "https://www.vercel-status.com",
  qstash: "https://status.upstash.com",
  domain: "https://www.cloudflarestatus.com",
  cloudflare: "https://www.cloudflarestatus.com",
  github: "https://www.githubstatus.com",
};

/** Google's feeds: every incident, with an end once it's over. */
const GOOGLE_FEED: Partial<Record<ServiceSlug, string>> = {
  "google-workspace":
    "https://www.google.com/appsstatus/dashboard/incidents.json",
  "google-cloud": "https://status.cloud.google.com/incidents.json",
};

const Summary = z.object({
  status: z.object({ indicator: z.string() }),
});

// An incident still going has no end yet.
const Incidents = z.array(z.object({ end: z.string().nullish() }));

/** The tests' fake status pages, where a server running test pages has one. */
const testAddress = (env: Env) =>
  env.APP_TEST_PAGES === "1" && env.STATUS_TEST_URL
    ? env.STATUS_TEST_URL.replace(/\/$/, "")
    : null;

export const hasStatusFeed = (slug: ServiceSlug) =>
  slug in STATUSPAGE || slug in GOOGLE_FEED;

/**
 * Whether the service's status page reports a problem now: null for a service
 * with no feed. Throws when the page doesn't answer.
 */
export async function readStatusPage(
  slug: ServiceSlug,
  deps: Deps = {},
): Promise<"working" | "problem" | null> {
  const env = deps.env ?? process.env;
  const test = testAddress(env);
  const fetchImpl = deps.fetch ?? (test ? fetch : outsideFetch);
  const call = async (url: string) => {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok)
      throw new Error(`The status page answered ${response.status}.`);
    return response.json();
  };

  const page = STATUSPAGE[slug];
  if (page) {
    const { status } = Summary.parse(
      await call(`${test ? `${test}/${slug}` : page}/api/v2/status.json`),
    );
    return status.indicator === "none" ? "working" : "problem";
  }
  const feed = GOOGLE_FEED[slug];
  if (feed) {
    const incidents = Incidents.parse(
      await call(test ? `${test}/${slug}/incidents.json` : feed),
    );
    return incidents.some((i) => !i.end) ? "problem" : "working";
  }
  return null;
}
