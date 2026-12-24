import type { Database } from "../db/index.ts";
import { pause as wait } from "../clock.ts";
import {
  FAILURES,
  type FailureOf,
  neverAnswer,
  type ServiceName,
} from "./failures.ts";
import {
  createChapterCalendars,
  PUBLIC_ICAL_URL,
} from "./chapter-calendars.ts";
import { createGmail, GMAIL_URL } from "./gmail.ts";
import {
  createGoogleSignIn,
  projectOf,
  SIGN_IN_URLS,
} from "./google-sign-in.ts";
import { CALENDAR_URL, createMembersCalendars } from "./members-calendars.ts";
import { createPush, isPushAddress } from "./push.ts";
import { createQStash } from "./qstash.ts";
import { createStore } from "./store.ts";

// One mock for each outside service, answering HQ's own calls from inside HQ.
// To add one: a file beside gmail.ts that answers a Request, its failures in
// failures.ts with its name, its example answers in answers/, and its addresses
// below. What it keeps goes in the store.

type Env = Record<string, string | undefined>;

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
    throw new Error(
      `There's no mock for ${new URL(url).host} yet, and this server never calls a real service.`,
    );
  }

  /** In place of the global one, for every call to an outside service. */
  const mockFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    // Whatever the mock is doing, the caller stops waiting when it said it would.
    return Promise.race([answer(request), neverAnswer(request)]);
  };

  return {
    fetch: mockFetch,
    googleSignIn,
    gmail,
    membersCalendars,
    chapterCalendars,
    qstash,
    push,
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
