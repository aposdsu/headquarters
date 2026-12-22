import { waitUntil } from "@vercel/functions";
import type { Instrumentation } from "next";
import { PostHog, type BeforeSendFn } from "posthog-node";
import { z } from "zod";
import { isLive, type PostHogEnv } from "../lib/posthog.ts";
import { now } from "./clock.ts";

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
 * gone (waitUntil), so a short request doesn't drop it.
 */
export function createErrorClient(env: PostHogEnv): ErrorClient {
  const key = env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!isLive(env) || !key) return { captureException() {} };
  return new PostHog(key, {
    host: env.NEXT_PUBLIC_POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
    waitUntil,
    beforeSend: withoutQueryValues,
  });
}

/**
 * Drops the values from a failed database query's message. Drizzle writes
 * them after "params:" (a member's email or name, for example); the query
 * itself only has placeholders, so it stays.
 */
export const withoutQueryValues: BeforeSendFn = (event) => {
  const exceptions = event.properties?.$exception_list;
  if (Array.isArray(exceptions)) {
    for (const exception of exceptions) {
      if (typeof exception?.value === "string") {
        exception.value = exception.value.split("\nparams:")[0];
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

/** Next.js's error hook for pages, form actions and route handlers. */
export function createOnRequestError({
  client,
  env,
}: {
  client: ErrorClient;
  env: PostHogEnv;
}): Instrumentation.onRequestError {
  return async (error, request, context) => {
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
