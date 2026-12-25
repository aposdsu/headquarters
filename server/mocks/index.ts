import type { Database } from "../db/index.ts";
import { pause as wait } from "../clock.ts";
import {
  FAILURES,
  ConnectionLost,
  type FailureOf,
  neverAnswer,
  type ServiceName,
} from "./failures.ts";
import { outsideAddress } from "./browser.ts";
import {
  createChapterCalendars,
  PUBLIC_ICAL_URL,
} from "./chapter-calendars.ts";
import { createDrive } from "./drive.ts";
import { createGitHub } from "./github.ts";
import { createGmail, GMAIL_URL } from "./gmail.ts";
import {
  createGoogleSignIn,
  projectOf,
  SIGN_IN_URLS,
} from "./google-sign-in.ts";
import { CALENDAR_URL, createMembersCalendars } from "./members-calendars.ts";
import { createNeon } from "./neon.ts";
import { createOwnAccounts } from "./own-accounts.ts";
import { createPostHog } from "./posthog.ts";
import { createPush, isPushAddress } from "./push.ts";
import { createQStash } from "./qstash.ts";
import { createR2 } from "./r2.ts";
import { createStore } from "./store.ts";

// One mock for each outside service, answering HQ's own calls from inside HQ.
// To add one: a file beside gmail.ts that answers a Request, its failures in
// failures.ts with its name, its example answers in answers/, and its addresses
// below. What it keeps goes in the store.

type Env = Record<string, string | undefined>;

/** What a service is told about a browser's call. */
const SENT_ON = [
  "origin",
  "range",
  "content-type",
  "content-length",
  "content-range",
];
const BODILESS = ["GET", "HEAD"];
/** No server waits as long as a browser does. */
const LONGEST_BROWSER_WAIT_MS = 30_000;

/**
 * No server can break a browser's connection on purpose, so this sends it to an
 * address the page's content security policy stops, which looks the same to it.
 */
const brokenConnection = () =>
  new Response(null, {
    status: 307,
    headers: { location: "https://connection-lost.invalid/" },
  });

export type Mocks = ReturnType<typeof createMocks>;

export function createMocks({
  db,
  env = process.env,
  callHQ,
  pause = wait,
}: {
  db: () => Database;
  env?: Env;
  /** Hands HQ a call from outside, such as QStash's. */
  callHQ: (request: Request) => Promise<Response>;
  pause?: (ms: number) => Promise<void>;
}) {
  const store = createStore(db);
  const googleSignIn = createGoogleSignIn(store, env);
  const gmail = createGmail(store, env, googleSignIn);
  const membersCalendars = createMembersCalendars(store, googleSignIn);
  const chapterCalendars = createChapterCalendars(store, googleSignIn);
  const qstash = createQStash(store, env, callHQ, pause);

  const push = createPush(store, env);
  const r2 = createR2(store, env);
  const drive = createDrive(store, env, googleSignIn);
  const github = createGitHub(store, env);
  const neon = createNeon(store, env);
  const posthog = createPostHog(store);

  function answer(request: Request): Promise<Response> {
    const { url } = request;
    if (SIGN_IN_URLS.includes(url)) return googleSignIn.answer(request);
    if (url.startsWith(GMAIL_URL)) return gmail.answer(request);
    // The chapter's own calendars have the same address and another project.
    if (url.startsWith(CALENDAR_URL))
      return projectOf(request) === "members"
        ? membersCalendars.answer(request)
        : chapterCalendars.answer(request);
    if (url.startsWith(PUBLIC_ICAL_URL))
      return chapterCalendars.publicFile(request);
    if (env.QSTASH_URL && url.startsWith(`${env.QSTASH_URL}/`))
      return qstash.answer(request);
    if (isPushAddress(url)) return push.answer(request);
    if (r2.has(url)) return r2.answer(request);
    if (drive.has(url)) return drive.answer(request);
    if (github.has(url)) return github.answer(request);
    if (neon.has(url)) return neon.answer(request);
    if (posthog.has(url)) return posthog.answer(request);
    throw new Error(
      `There's no mock for ${new URL(url).host} yet, and this server never calls a real service.`,
    );
  }

  /** In place of the global one, for every call to an outside service. */
  const mockFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    // Wait on the caller's own signal, not the copy the Request made of it: the
    // copy follows the caller's through a weak link, so once nothing else holds
    // the Request the abort never reaches it and the wait never ends.
    const callers =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    // Whatever the mock is doing, the caller stops waiting when it said it would.
    return Promise.race([
      answer(request),
      neverAnswer(request, callers ?? request.signal),
    ]);
  };

  /**
   * A call a page made straight to a service, sent to HQ in its place. What a
   * browser would keep from the page, such as an answer that doesn't name its
   * address, breaks the connection here too.
   */
  async function fromBrowser(request: Request): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    const url = outsideAddress(pathname + search);
    if (!url || !(r2.has(url) || drive.isUploadAddress(url)))
      return new Response("Not found", { status: 404 });
    const { method, headers } = request;
    const origin = headers.get("origin");
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(LONGEST_BROWSER_WAIT_MS),
    ]);
    try {
      const response = await mockFetch(url, {
        method,
        // Never the cookies, which a service at its own address doesn't get.
        headers: SENT_ON.flatMap((name): [string, string][] => {
          const value = headers.get(name);
          return value === null ? [] : [[name, value]];
        }),
        body: BODILESS.includes(method) ? null : await request.arrayBuffer(),
        signal,
      });
      return origin &&
        response.headers.get("access-control-allow-origin") !== origin
        ? brokenConnection()
        : response;
    } catch (error) {
      if (signal.aborted || error instanceof ConnectionLost)
        return brokenConnection();
      throw error;
    }
  }

  return {
    fetch: mockFetch,
    fromBrowser,
    googleSignIn,
    ownAccounts: createOwnAccounts(store, env, googleSignIn),
    gmail,
    membersCalendars,
    chapterCalendars,
    qstash,
    push,
    r2,
    drive,
    github,
    neon,
    posthog,
    settled: qstash.settled,

    /** Sets what a service answers: a failure for the next `times` calls or until changed, or null. */
    async setFailure<S extends ServiceName>(
      service: S,
      failure: FailureOf<S> | null,
      { times }: { times?: number } = {},
    ): Promise<void> {
      if (failure !== null && !Object.hasOwn(FAILURES[service], failure))
        throw new Error(`"${failure}" can't happen to ${service}.`);
      await store.setFailure(service, failure, times ?? null);
    },

    failure: store.failure,
  };
}
