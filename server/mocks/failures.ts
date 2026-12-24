/**
 * What each mock can be told to answer in place of its normal answer, and what
 * the page calls it. A service lists only the ones that can happen to it.
 */
export const FAILURES = {
  gmail: {
    refused: "Refused",
    "permission-missing": "Permission missing",
    "access-ended": "Access ended",
    "too-many": "Too many requests",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "sending-limit": "Sending limit reached",
    "project-limit": "Project limit reached",
    "gmail-off": "Gmail turned off",
    "sign-in-refused": "Sign-in refused",
    "wrong-secret": "Wrong client secret",
  },
  qstash: {
    refused: "Refused",
    "access-ended": "Access ended",
    "too-many": "Too many requests",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    twice: "Delivered twice",
    "out-of-order": "Delivered out of order",
    "bad-signature": "Signed with the wrong key",
  },
} as const satisfies Record<string, Record<string, string>>;

export type ServiceName = keyof typeof FAILURES;

/**
 * What each mock calls itself when it's asked something it doesn't know: "The
 * mock Gmail doesn't know …". The check on a live build looks for those words of
 * every mock here, to see that none is in it.
 */
export const MOCK_NAMES: Record<ServiceName, string> = {
  gmail: "Gmail",
  qstash: "QStash",
};
export type FailureOf<S extends ServiceName> = keyof (typeof FAILURES)[S] &
  string;

export const isServiceName = (name: string): name is ServiceName =>
  Object.hasOwn(FAILURES, name);

/** A call that never gets an answer: it ends when the caller gives up. */
export const neverAnswer = (request: Request): Promise<never> =>
  new Promise((_, reject) => {
    const { signal } = request;
    const giveUp = () => reject(signal.reason);
    if (signal.aborted) giveUp();
    signal.addEventListener("abort", giveUp, { once: true });
  });

/** What `fetch` throws when the connection breaks before the answer comes. */
export function loseAnswer(): never {
  throw new TypeError("fetch failed");
}

export const json = (status: number, body: unknown) =>
  Response.json(body, { status });
