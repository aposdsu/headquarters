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
  "google-sign-in": {
    "code-refused": "Code refused",
    "access-ended": "Access ended",
    "wrong-secret": "Wrong client secret",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "ends-late": "Access given back ends a minute later",
    "address-not-verified": "Address not verified",
    "verified-as-text": "Verified, as text",
    "verified-missing": "Doesn't say whether it's verified",
    // The person is stopped on Google's own page and never comes back.
    "in-app-browser": "Stopped: opened inside another app",
    "return-address": "Stopped: return address not listed",
    "outside-organization": "Stopped: not in the organization",
    "admin-blocked": "Stopped: blocked by their Workspace admin",
    "client-unknown": "Stopped: client unknown",
    "client-deleted": "Stopped: client deleted",
  },
  "members-calendars": {
    refused: "Refused",
    "permission-missing": "Permission missing",
    "access-ended": "Access ended",
    "sign-in-refused": "Sign-in refused",
    "too-many": "Too many requests",
    "use-limit": "Use limit reached",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "one-forbidden": "One calendar can't be read",
    "one-gone": "One calendar isn't found",
    "one-slow": "One calendar is too slow",
    "calendar-deleted": "The person deleted their second calendar",
    "more-calendars": "Calendars on two pages",
    "empty-page": "Empty page with more after it",
  },
  "chapter-calendars": {
    refused: "Refused",
    "permission-missing": "Permission missing",
    "access-ended": "Access ended",
    "wrong-secret": "Wrong client secret",
    "sign-in-refused": "Sign-in refused",
    "too-many": "Too many requests",
    "calendar-too-many": "Too many writes to one calendar",
    "use-limit": "Use limit reached",
    "invitations-limit": "Invitation limit reached",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "make-answer-lost": "Answer lost when a calendar is made",
    "done-then-down": "Service down, after making the change",
    "calendar-hidden": "HQ's calendars can't be seen",
    "calendar-deleted": "HQ's calendars were deleted",
    "changed-since": "Event changed since HQ read it",
    "not-the-organizer": "Not the event's organizer",
    "id-clash-missed": "A taken event ID isn't noticed",
    "answers-reset": "A change resets guests' answers",
    "moves-work": "Moving an event is allowed",
    "empty-page": "Empty page with more after it",
    "sync-expired": "Place in the list too old",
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
  push: {
    "ran-out": "Subscription ran out",
    gone: "Subscription ended",
    refused: "Refused",
    "token-refused": "HQ's signed token refused",
    "other-key": "Subscribed with another key",
    "too-large": "Message too large",
    "too-many": "Too many pushes",
    down: "Service down",
    unavailable: "Unavailable, with a time to wait",
    slow: "Too slow",
    "answer-lost": "Answer lost",
  },
  r2: {
    "key-refused": "HQ's key refused",
    "not-allowed": "HQ's key may not do this",
    "signature-refused": "Signature refused",
    "link-expired": "Link expired",
    "bucket-missing": "Bucket not found",
    "cut-off": "Upload cut off",
    "arrives-late": "Upload cut off, and the file turns up a minute later",
    "address-not-listed": "HQ's address not listed for browsers",
    "list-in-pages": "List on several pages",
    "too-many": "Too many requests",
    down: "Service down",
    unavailable: "Unavailable",
    slow: "Too slow",
    "answer-lost": "Answer lost",
  },
  drive: {
    refused: "Refused",
    "permission-missing": "Permission missing",
    "access-ended": "Access ended",
    "sign-in-refused": "Sign-in refused",
    "not-given": "File never given to HQ",
    "may-not-change": "HQ may not change the file",
    "drive-full": "Drive full",
    "shared-drive-full": "Shared drive full",
    "sharing-too-fast": "Too much sharing",
    "apps-off": "Drive apps turned off by the Workspace admin",
    "drive-off": "Drive turned off in HQ's Google project",
    "too-many": "Too many requests",
    "not-found": "Not found",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "upload-stops": "Upload stops partway",
    "upload-answer-lost": "Upload arrived, answer lost",
    "upload-ended": "Upload ran out",
  },
  github: {
    "access-ended": "Access ended",
    "permission-missing": "Permission missing",
    "limit-used": "Hour's requests used up",
    "too-many": "Too many requests",
    "not-found": "Not found",
    "issues-off": "Issues turned off",
    rejected: "Report rejected",
    "bad-request": "Bad request",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "label-dropped": "Issue filed without its label",
    "filed-answer-lost": "Issue filed, answer lost",
    "dropped-and-lost": "Issue filed without its label, answer lost",
  },
  neon: {
    "key-refused": "HQ's key refused",
    "not-found": "Project not found",
    "too-many": "Too many requests",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
    "broken-answer": "Answer in another shape",
    "hours-nearly-used": "Hours nearly used up",
    "transfer-nearly-used": "Data sent out nearly used up",
  },
  posthog: {
    "over-the-amount": "Over the plan's amount",
    "nothing-left": "Nothing left to keep",
    refused: "Request refused",
    down: "Service down",
    slow: "Too slow",
    "answer-lost": "Answer lost",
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
  "google-sign-in": "Google sign-in",
  "members-calendars": "member calendar",
  "chapter-calendars": "chapter calendar",
  qstash: "QStash",
  push: "push",
  r2: "R2",
  drive: "Drive",
  github: "GitHub",
  neon: "Neon",
  posthog: "PostHog",
};
export type FailureOf<S extends ServiceName> = keyof (typeof FAILURES)[S] &
  string;

export const isServiceName = (name: string): name is ServiceName =>
  Object.hasOwn(FAILURES, name);

/** A call that never gets an answer: it ends when the caller gives up. */
export const neverAnswer = (
  request: Request,
  signal: AbortSignal = request.signal,
): Promise<never> =>
  new Promise((_, reject) => {
    const giveUp = () => reject(signal.reason);
    if (signal.aborted) giveUp();
    signal.addEventListener("abort", giveUp, { once: true });
  });

/** What `fetch` throws when the connection breaks before the answer comes. */
export function loseAnswer(): never {
  throw new ConnectionLost("fetch failed");
}
export class ConnectionLost extends TypeError {}

export const json = (status: number, body: unknown) =>
  Response.json(body, { status });
