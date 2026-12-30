import { waitUntil } from "@vercel/functions";
import type { Instrumentation } from "next";
import {
  CaptureError,
  PostHog,
  type BeforeSendFn,
  type PostHogOptions,
} from "posthog-node";
import { z } from "zod";
import { isLive, type PostHogEnv } from "../lib/posthog.ts";
import { now } from "./clock.ts";
import { logError, withoutValues } from "./log.ts";
import type { RecordedError } from "./logs/errors.ts";

// Server errors go to PostHog from the live site only. What's
// sent is the error itself and where in HQ it happened, never the request:
// no body, form values, headers, cookies, query string or who was signed in,
// and no values a failed database query was given. The one thing read from the
// request is PostHog's own random id for the visit, which links the error to
// the visit's recording.

/** The part of posthog-node's client HQ uses. */
export type ErrorClient = {
  captureException(
    error: unknown,
    options?: { properties?: Record<string, string> },
  ): void;
};

/**
 * posthog-node's client on the live site, or one that sends nothing. Each
 * error is sent at once, and Vercel keeps the function running until it's
 * gone (waitUntil), so a short request doesn't drop it. One PostHog throws
 * away for being over the month's amount is noted, for the System page.
 */
export function createErrorClient(
  env: PostHogEnv,
  deps: {
    fetch?: PostHogOptions["fetch"];
    noteRefused?: () => Promise<void>;
  } = {},
): ErrorClient {
  const key = env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!isLive(env) || !key) return { captureException() {} };
  const client = new PostHog(key, {
    host: env.NEXT_PUBLIC_POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
    waitUntil,
    beforeSend: withoutQueryValues,
    ...(deps.fetch && { fetch: deps.fetch }),
  });
  client.on("error", (error: unknown) => {
    logError("An error report didn't reach PostHog", error);
    if (isOverQuota(error)) waitUntil((deps.noteRefused ?? noteRefused)());
  });
  return client;
}

/**
 * Whether PostHog threw events away for being over the plan's amount: it
 * answers 402 when that's all of them, and otherwise names the amount beside
 * each one it dropped.
 */
function isOverQuota(error: unknown): boolean {
  if (!(error instanceof CaptureError)) return false;
  return (
    error.drops.some((drop) => drop.details?.endsWith("_over_quota")) ||
    (error.cause instanceof Error && /\bHTTP 402\b/.test(error.cause.message))
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;

/**
 * Notes, through `write`, that PostHog threw an error away: once a day, since a
 * fault can repeat many times a minute. A note that fails is only logged, and
 * an error a minute or more later tries again: the database may be what's
 * failing, and each try can hold one of the server's few connections until it
 * times out.
 */
export function refusalNoter(write: () => Promise<void>): () => Promise<void> {
  let notBefore = 0;
  return async () => {
    if (now().getTime() < notBefore) return;
    // While this one is on its way too.
    notBefore = Infinity;
    try {
      await write();
      notBefore = now().getTime() + DAY_MS;
    } catch (error) {
      notBefore = now().getTime() + RETRY_MS;
      logError("Couldn't note that PostHog threw an error away", error);
    }
  };
}

// One for the whole server, however many clients it makes.
const noteRefused = refusalNoter(async () => {
  // Loaded only when it's needed, and never where Next.js has no Node.js:
  // instrumentation.ts is built for there too.
  if (process.env.NEXT_RUNTIME !== "edge") {
    const [{ getDb }, { noteErrorsRefused }] = await Promise.all([
      import("./db/index.ts"),
      import("./error-quota.ts"),
    ]);
    await noteErrorsRefused(getDb());
  }
});

/**
 * Drops the values from a failed database query's message, as the server's
 * log does; the query itself only has placeholders, so it stays.
 */
export const withoutQueryValues: BeforeSendFn = (event) => {
  const exceptions = event.properties?.$exception_list;
  if (Array.isArray(exceptions)) {
    for (const exception of exceptions) {
      if (typeof exception?.value === "string") {
        exception.value = withoutValues(exception.value);
      }
    }
  }
  return event;
};

/** After this long without activity PostHog starts a new visit. */
const VISIT_ENDS_MS = 30 * 60 * 1000;

// What posthog-js keeps in its cookie: when the visit was last active, its id
// and when it started.
const PostHogCookie = z.object({
  $sesid: z.tuple([z.number(), z.uuid(), z.number()]),
});

/** PostHog's id for the visit a request belongs to, from its own cookie. */
function visitId(
  cookies: string | string[] | undefined,
  key: string | undefined,
): string | undefined {
  const name = `ph_${key}_posthog=`;
  const cookie = [cookies ?? []]
    .flat()
    .flatMap((header) => header.split(";"))
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(name));
  if (!cookie) return undefined;
  try {
    const value = decodeURIComponent(cookie.slice(name.length));
    const [activeAt, id] = PostHogCookie.parse(JSON.parse(value)).$sesid;
    return now().getTime() - activeAt > VISIT_ENDS_MS ? undefined : id;
  } catch {
    // The browser can send anything here; the error matters more than its link.
    return undefined;
  }
}

/** Keeps a copy of an error in HQ's own database. Never throws: an error that can't be kept is only logged. */
async function keepCopy(copy: RecordedError): Promise<void> {
  // Loaded only when needed, and never where Next.js has no Node.js.
  if (process.env.NEXT_RUNTIME === "edge") return;
  try {
    const [{ getDb }, { recordError }] = await Promise.all([
      import("./db/index.ts"),
      import("./logs/errors.ts"),
    ]);
    await recordError(getDb(), copy);
  } catch (error) {
    logError("Couldn't keep a copy of an error", error);
  }
}

/** Next.js's error hook for pages, form actions and route handlers. */
export function createOnRequestError({
  client,
  env,
  keep = keepCopy,
}: {
  client: ErrorClient;
  env: PostHogEnv;
  keep?: (copy: RecordedError) => Promise<void>;
}): Instrumentation.onRequestError {
  return async (error, request, context) => {
    // The copy kept in HQ, wherever the error happened.
    waitUntil(
      keep({
        message: error instanceof Error ? error.message : String(error),
        location: context.routePath,
        appVersion: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
        page: context.routePath,
      }),
    );
    if (!isLive(env)) return;
    const visit = visitId(request.headers.cookie, env.NEXT_PUBLIC_POSTHOG_KEY);
    client.captureException(error, {
      properties: {
        // The route's file pattern (/members/[id]/edit), not the address,
        // which holds ids and the query string.
        route: context.routePath,
        routeType: context.routeType,
        method: request.method,
        ...(visit && { $session_id: visit }),
      },
    });
  };
}

/** Reports failures no code caught: rejected promises and thrown timers. */
export function watchBackgroundFailures(
  client: ErrorClient,
  emitter: Pick<NodeJS.EventEmitter, "on"> = process,
): void {
  for (const source of ["unhandledRejection", "uncaughtException"]) {
    // Next.js keeps its own listeners for both, which log the error and keep
    // the server running; adding these doesn't change that.
    emitter.on(source, (error: unknown) =>
      client.captureException(error, { properties: { source } }),
    );
  }
}
