import { z } from "zod";
import { now } from "../clock.ts";
import { createErrorClient, type ErrorClient } from "../errors.ts";
import { believedWait, retryAfterTime } from "../retry-after.ts";
import type { Database } from "../db/index.ts";
import {
  deliverSoon,
  Waiting,
  WAS_REFUSED,
  wasRefusedBefore,
} from "../jobs/outbox.ts";
import {
  askLater,
  clearStopped,
  isLimit,
  letOthersAsk,
  mayAsk,
  noteStopped,
  stopsEverything,
  stopsOf,
  type Service,
  type StopReason,
} from "../stopped.ts";
import { commandFor, GOOGLE_ACCOUNTS, type GoogleAccount } from "./accounts.ts";
import {
  markGoogleConnectionBroken,
  noteAnswered,
  noteGoogleRefused,
  readRefreshToken,
} from "./tokens.ts";
import { googleUrl, refuseRealGoogle } from "./urls.ts";
import { outsideFetch } from "../mocks/outside.ts";

// The one way HQ calls Google's APIs as its own accounts:
// fetch with a timeout, retries with growing waits, and a zod check of every
// answer. Calls that retry come from outbox handlers only, so a retry can't
// repeat a side effect; one a page waits for asks once (`retries: 0`). Errors
// carry the status, never Google's body, which can quote an address.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 10_000;
// 1s, 2s, 4s, 8s: about 15 seconds before giving up. Where Google gives a time
// it can be longer, but never past the longest a call waits in all.
const RETRIES = 4;
/** A time to wait that Google gives is waited out here up to this long. */
const LONGEST_SHORT_WAIT_MS = 20_000;
const LONGEST_WAITED_MS = 30_000;
const FIRST_WAIT_MS = 1_000;

type Env = Record<string, string | undefined>;

export type GoogleDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  errors?: ErrorClient;
  env?: Env;
  timeoutMs?: number;
  /** How often a "too fast" or 5xx is tried again; none while a page is waiting. */
  retries?: number;
};

// Fields are set by hand: the scripts that load this file run on plain Node,
// which can't read `constructor(readonly status: number)`.

/** What Google's refusal says about the next try. */
type Refusal = {
  /** When it said to ask again, if it did. */
  retryAt: Date | null;
  /** What it answered, without anyone's address. */
  answer: string;
};
const NOTHING_SAID: Refusal = { retryAt: null, answer: "" };

/** Google kept answering that HQ was too fast, or 5xx, after every retry. */
export class GoogleUnavailable extends Error implements Refusal {
  readonly status: number;
  readonly retryAt: Date | null;
  readonly answer: string;
  constructor(status: number, retries: number, said = NOTHING_SAID) {
    super(`Google still answered ${status} after ${retries} retries.`);
    this.status = status;
    this.retryAt = said.retryAt;
    this.answer = said.answer;
    this.name = "GoogleUnavailable";
  }
}

/** Google didn't answer within the timeout. */
export class GoogleTimeout extends Error {
  constructor(timeoutMs: number) {
    super(`Google didn't answer within ${timeoutMs} ms.`);
    this.name = "GoogleTimeout";
  }
}

/** Google answered with an error HQ doesn't retry, such as 400 or 404. */
export class GoogleRequestFailed extends Error {
  readonly status: number;
  /** Google's machine-readable reason, such as "rateLimitExceeded". */
  readonly reason?: string;
  constructor(
    status: number,
    reason?: string,
    message = `Google answered ${status}.`,
  ) {
    super(message);
    this.status = status;
    this.reason = reason;
    this.name = "GoogleRequestFailed";
  }
}

// A 403 for one of these is about HQ's sign-in or a limit, not the request.
const NOT_THE_REQUEST = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "insufficientPermissions",
  "accessNotConfigured",
  "authError",
]);

/** Google won't do what was asked, and asking again soon won't change that. */
export function refusedForGood(error: unknown): error is GoogleRequestFailed {
  return (
    error instanceof GoogleRequestFailed &&
    error.status >= 400 &&
    error.status < 500 &&
    ![401, 408, 429].includes(error.status) &&
    !(error.status === 403 && NOT_THE_REQUEST.has(error.reason ?? ""))
  );
}

/**
 * Which limit Google says is used up: how much the account may send, how many
 * calls the whole Google Cloud project may make, or how fast the account may
 * go when that lasts longer than a few seconds.
 */
export type GoogleLimit = "sending" | "project" | "speed";

/**
 * Google refused because a daily limit is used up, such as Gmail's sending
 * limit. That can last several hours, so it isn't retried here.
 */
export class GoogleDailyLimit extends Error implements Refusal {
  readonly onlyWaits = true;
  readonly status: number;
  readonly kind: GoogleLimit;
  readonly retryAt: Date | null;
  readonly answer: string;
  constructor(
    status: number,
    kind: GoogleLimit = "sending",
    said = NOTHING_SAID,
  ) {
    super(`Google answered ${status}: a daily limit is used up.`);
    this.status = status;
    this.kind = kind;
    this.retryAt = said.retryAt;
    this.answer = said.answer;
    this.name = "GoogleDailyLimit";
  }
}

/** Google's answer didn't match what HQ expects, so it isn't passed on. */
export class GoogleBadResponse extends Error {
  constructor(issues: z.ZodError["issues"]) {
    // Paths only: the values could be personal data.
    const where = issues.map((issue) => issue.path.join(".") || "(root)");
    super(`Google's answer didn't match its schema at ${where.join(", ")}.`);
    this.name = "GoogleBadResponse";
  }
}

/**
 * The account isn't set up, or Google ended its access. Its outbox rows wait,
 * without counting attempts, until it's given new access.
 */
export class GoogleConnectionBroken extends Waiting {
  readonly account: GoogleAccount;
  constructor(account: GoogleAccount) {
    super(`The app's ${account} Google account needs connecting.`);
    this.account = account;
    this.name = "GoogleConnectionBroken";
  }
}

/**
 * Google refuses everything HQ asks as the account, whatever it is, until
 * someone changes something outside HQ (stopped.ts). Connecting it again
 * wouldn't help, but to the work it's the same: it waits.
 */
export class GoogleStopped extends GoogleConnectionBroken {
  readonly reason: StopReason;
  constructor(account: GoogleAccount, reason: StopReason) {
    super(account);
    this.reason = reason;
    this.message = `Google doesn't let the app use its ${account} account for now.`;
    this.name = "GoogleStopped";
  }
}

/** For error tracking, which emails whoever looks after HQ: what to run. */
const needsNewAccess = (account: GoogleAccount, why: string, cause: Error) =>
  new Error(
    `Google ${why} the app's ${account} account. Run \`${commandFor(account)}\` on a computer with the app's code, save what it gives as ${GOOGLE_ACCOUNTS[account].setting} in the hosting's settings, then redeploy. What was waiting then goes out.`,
    { cause },
  );

/** Google takes no more changes to calendars for now, and doesn't say how long. */
export class GoogleCalendarLimit extends GoogleRequestFailed {
  readonly onlyWaits = true;
  static readonly SAYS = "Google's limit for calendar changes is reached.";
  constructor(status: number, reason?: string) {
    super(status, reason, GoogleCalendarLimit.SAYS);
    this.name = "GoogleCalendarLimit";
  }
}

/**
 * Google refused a call because the account's access lacks a permission it
 * needs. Trying again won't change that, so its outbox rows wait, without
 * counting attempts, and the System page says how to give it new access. The
 * account's other work goes on.
 */
export class GoogleNeedsPermission extends Waiting {
  readonly account: GoogleAccount;
  constructor(account: GoogleAccount) {
    super(`The app's ${account} Google account needs a permission.`);
    this.account = account;
    this.name = "GoogleNeedsPermission";
  }
}

type GoogleRequest = {
  db: Database;
  account: GoogleAccount;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Asks even while the account is known to be stopped. */
  evenIfStopped?: boolean;
  /** The small read that asks a stopped account again at its time (ask-again.ts). */
  isAskingAgain?: boolean;
  /**
   * For a call that isn't safe to repeat: a 5xx can come after Google did it,
   * so only being told to slow down is tried again.
   */
  once?: boolean;
};

/**
 * Calls a Google API as one of HQ's accounts and returns its answer checked
 * against `schema`.
 */
export async function googleRequest<T>(
  { schema, ...request }: GoogleRequest & { schema: z.ZodType<T> },
  deps: GoogleDeps = {},
): Promise<T> {
  return checked(await googleAnswer(request, deps), schema);
}

/**
 * `fetch` for a call to Google that a server running test pages can't make to
 * the real one: the injected `fetch` when a test gives one, otherwise
 * `outsideFetch` behind `refuseRealGoogle`.
 */
export function guardedFetch(
  deps: { fetch?: typeof fetch; env?: Env } = {},
): typeof fetch {
  if (deps.fetch) return deps.fetch;
  return (input, init) => {
    refuseRealGoogle(
      input instanceof Request ? input.url : String(input),
      deps.env,
    );
    return outsideFetch(input, init);
  };
}

export type GoogleFetchRequest = {
  url: string;
  method?: string;
  /** A member's or a one-off access token, sent as a Bearer header. */
  token?: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  /** Ends the wait instead of the timeout, for calls that share one deadline. */
  signal?: AbortSignal;
  /** "manual" stops at a redirect, so a secret isn't sent on. */
  redirect?: RequestRedirect;
  /** Leaves the body unread, for a call whose answer is its status. */
  ignoreBody?: boolean;
};

export type GoogleFetched = {
  status: number;
  ok: boolean;
  headers: Headers;
  /** The body as JSON, or undefined when it wasn't. */
  json: unknown;
  /** Google's reason for a refusal, when it gave one. */
  reason: string | undefined;
};

/**
 * One call to Google that isn't made as one of HQ's own accounts (a member's
 * token, a sign-in code, a one-off test): the same address, test guard,
 * timeout and reading of Google's refusal as `googleRequest`, without its
 * retries or stopped accounts. What the status means is up to the caller.
 */
export async function googleFetch(
  request: GoogleFetchRequest,
  deps: GoogleDeps = {},
): Promise<GoogleFetched> {
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const headers = {
    ...(request.token ? { Authorization: `Bearer ${request.token}` } : {}),
    ...request.headers,
  };
  try {
    const response = await guardedFetch(deps)(
      googleUrl(request.url, deps.env),
      {
        method: request.method,
        headers,
        body: request.body,
        redirect: request.redirect,
        signal: request.signal ?? AbortSignal.timeout(timeoutMs),
      },
    );
    let json: unknown;
    if (request.ignoreBody) await response.body?.cancel();
    else json = parseJson(await response.text());
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      json,
      reason: reasonOf(json),
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new GoogleTimeout(timeoutMs);
    }
    throw error;
  }
}

/**
 * Calls a Google API as one of HQ's accounts, for a call whose answer is in its
 * headers or doesn't matter. Throws when Google refuses.
 */
export async function googleAnswer(
  request: GoogleRequest,
  deps: GoogleDeps = {},
): Promise<Answer> {
  const { db, account } = request;
  const env = deps.env ?? process.env;
  const errors = deps.errors ?? defaultErrors();

  // An account whose access ended makes no call at all until it has new access.
  const connection = await readRefreshToken(db, account, env);
  if (!connection) throw new GoogleConnectionBroken(account);

  const stops = await stopsOf(db, ["client", account]);
  const turn = { isRead: request.isAskingAgain ?? false };
  const refusedBefore = wasRefusedBefore();
  // The stopped services that this call is the one to ask again.
  const asking = new Set<Service>();
  for (const { service, reason } of stops) {
    if (!stopsEverything(reason) || request.evenIfStopped) continue;
    if (service === account && connection.isNew) continue;
    // Put back since, so nobody has refused it yet.
    if (reason === "missing" && missingSettings(env).length === 0) continue;
    // Work that was refused itself says nothing about the rest, so it leaves
    // the turn to them and waits until the service works.
    if (!refusedBefore && (await mayAsk(db, service, turn))) {
      asking.add(service);
      continue;
    }
    // A read's turn was a booked one, so another has to be booked. Work gives
    // it to the next piece.
    for (const other of asking) {
      await (turn.isRead ? askLater(db, other) : letOthersAsk(db, other));
    }
    throw new GoogleStopped(account, reason);
  }
  const stop: Asking["stop"] = async (service, reason, error, failure) => {
    const asked = asking.delete(service);
    const { isNew, isBack } = await noteStopped(db, service, reason, {
      asked,
      aboutWork: failure !== undefined,
      refusedBefore,
    });
    // Reported once, however much work is refused.
    if (isNew) {
      errors.captureException(error, {
        properties: { account, stopped: `${service}: ${reason}` },
      });
    }
    // The account has just worked, so this change may be what's refused: that's
    // a failed try of its own, and it's left to the daily sweep after a few.
    if (isBack && failure) return failure;
    // It was the next to try, so the others go before it next time.
    if (asked && failure) error.message += ` ${WAS_REFUSED}`;
    return error;
  };
  const clear: Asking["clear"] = async (service, by, isOver) => {
    const over = stops
      .filter((s) => s.service === service && isOver(s.reason))
      .map((s) => s.reason);
    if (over.length === 0) return;
    asking.delete(service);
    // Everything that waited goes, not only this.
    if (await clearStopped(db, service, { reasons: over, by })) {
      await deliverSoon();
    }
  };
  let hadServerError = false;
  const onServerError = () => void (hadServerError = true);
  try {
    return await ask(request, deps, {
      connection,
      env,
      errors,
      stop,
      clear,
      onServerError,
    });
  } catch (error) {
    if (hadServerError && error instanceof Error) maybeDone.add(error);
    throw error;
  } finally {
    // Google didn't say either way, such as while it's down.
    for (const service of asking) await askLater(db, service);
  }
}

type Asking = {
  connection: { refreshToken: string; stored: string; isNew: boolean };
  env: Env;
  errors: ErrorClient;
  /**
   * Notes the refusal and answers what to throw: `error`, or `failure` when
   * only this change seems to be refused.
   */
  stop: (
    service: Service,
    reason: StopReason,
    error: Error,
    failure?: Error,
  ) => Promise<Error>;
  clear: (
    service: Service,
    by: "read" | "change",
    isOver: (reason: StopReason) => boolean,
  ) => Promise<void>;
  onServerError: () => void;
};

const maybeDone = new WeakSet<Error>();

/**
 * Whether Google may have done what was asked, though its last answer was a
 * refusal: an earlier try in the same call ended in a 5xx, which can come after
 * the work is done.
 */
export const mayBeDone = (error: unknown) =>
  error instanceof Error && maybeDone.has(error);

async function ask(
  request: GoogleRequest,
  deps: GoogleDeps,
  { connection, env, errors, stop, clear, onServerError }: Asking,
): Promise<Answer> {
  const { db, account, url, method = "GET", headers, body, once } = request;
  if (missingSettings(env).length > 0) {
    throw await stop(
      "client",
      "missing",
      new GoogleStopped(account, "missing"),
    );
  }

  // ponytail: a new access token for every request; cache it until it
  // expires if token calls ever show up in Google's quota.
  const tokenResponse = await call(
    googleUrl(TOKEN_URL, env),
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: connection.refreshToken,
        client_id: env.GOOGLE_INTERNAL_CLIENT_ID ?? "",
        client_secret: env.GOOGLE_INTERNAL_CLIENT_SECRET ?? "",
      }).toString(),
    },
    deps,
    errors,
  );
  /** Before anything else is noted about the account, which this can clear. */
  const answered = async () => {
    if (connection.isNew) await noteAnswered(db, account, connection.stored);
  };
  if (isRevoked(tokenResponse)) {
    await answered();
    await markGoogleConnectionBroken(db, account, connection.stored);
    const error = new GoogleConnectionBroken(account);
    errors.captureException(
      needsNewAccess(account, "ended its access to", error),
      { properties: { account } },
    );
    throw error;
  }
  const client = clientRefused(tokenResponse);
  if (client) {
    throw await stop("client", client, new GoogleStopped(account, client));
  }
  if (refusedByWorkspace(tokenResponse)) {
    await answered();
    throw await stop(
      account,
      "not-allowed",
      new GoogleStopped(account, "not-allowed"),
    );
  }
  const { access_token } = checked(tokenResponse, TokenAnswer);
  await clear("client", "change", () => true);

  const response = await call(
    url,
    {
      method,
      headers: {
        ...headers,
        Authorization: `Bearer ${access_token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    deps,
    errors,
    { once, onServerError },
  );
  await answered();
  const change = changeOf(request);
  // The token was made a moment ago, so a 401 is never about its age.
  const why =
    response.status === 401
      ? "sign-in"
      : !refusedByWorkspace(response)
        ? null
        : account === "sending"
          ? "gmail-off"
          : "not-allowed";
  if (why) {
    throw await stop(
      account,
      why,
      new GoogleStopped(account, why),
      change
        ? new GoogleRequestFailed(
            response.status,
            reasonOf(response.json),
            `Google answered ${response.status}. ${WAS_REFUSED}`,
          )
        : undefined,
    );
  }
  // The small read is the same each time and asks only for the account's own,
  // so refusing it is about the account, such as when the API is turned off.
  if (
    request.isAskingAgain &&
    [400, 403].includes(response.status) &&
    !lacksPermission(response)
  ) {
    refuseFailed(response);
  }
  // Any other answer is about what was asked, so the account can be used.
  await clear(account, change ? "change" : "read", stopsEverything);
  if (lacksPermission(response)) {
    const error = new GoogleNeedsPermission(account);
    // Reported once, however much work needs it.
    if (await noteGoogleRefused(db, account, connection.stored)) {
      errors.captureException(
        needsNewAccess(account, "refused a permission to", error),
        { properties: { account } },
      );
    }
    // The account can still read its mailbox, but no email goes out.
    if (account === "sending" && change) {
      await noteStopped(db, account, "permission");
    }
    throw error;
  }
  const full = change && usedUp(response, account, change);
  if (full) {
    const { status } = response;
    const reason = reasonOf(response.json);
    throw await stop(
      account,
      full,
      isLimit(full)
        ? new GoogleCalendarLimit(status, reason)
        : new GoogleRequestFailed(status, reason),
    );
  }
  refuseFailed(response);
  if (change) {
    await clear(
      account,
      "change",
      (reason) =>
        reason === "limit" ||
        reason === "permission" ||
        reason === `limit-${change}` ||
        // An event that emails its guests is a change to an event as well.
        (reason === "limit-events" && change === "invitations") ||
        (change === "upload" &&
          (reason === "storage-full" || reason === "drive-full")),
    );
  }
  return response;
}

/** Which of HQ's own sign-in details at Google aren't set. */
export const missingSettings = (env: Env = process.env) =>
  (
    ["GOOGLE_INTERNAL_CLIENT_ID", "GOOGLE_INTERNAL_CLIENT_SECRET"] as const
  ).filter((name) => !env[name]);

/**
 * What a call changes, as far as Google's limits tell changes apart, or null
 * for one that only reads: those go on while a limit on changes lasts.
 */
type Change =
  "events" | "invitations" | "sharing" | "calendars" | "upload" | "other";
function changeOf({ method = "GET", url, body }: GoogleRequest): Change | null {
  if (method === "GET") return null;
  const { pathname, searchParams } = new URL(url);
  if (pathname.includes("/upload/")) return "upload";
  if (/\/acl(\/|$)/.test(pathname)) return "sharing";
  if (pathname.includes("/events")) {
    return searchParams.get("sendUpdates") === "all" && hasGuests(body)
      ? "invitations"
      : "events";
  }
  // Only making one: its name and the like are another kind of change.
  return pathname.endsWith("/calendars") ? "calendars" : "other";
}

const hasGuests = (body: unknown) =>
  (z.object({ attendees: z.array(z.unknown()) }).safeParse(body).data?.attendees
    .length ?? 0) > 0;

/** What the sign-in address answers when HQ's own details are no good. */
const errorOf = (json: unknown) =>
  z.object({ error: z.string() }).safeParse(json).data?.error;

/**
 * Whether Google refused HQ's own sign-in details. The standard names
 * invalid_client; deleted_client is Google's own, on its page for the sign-in
 * screen, and believed to be answered here too.
 */
function clientRefused({ status, json }: Answer): StopReason | null {
  if (status < 400 || status >= 500) return null;
  const error = errorOf(json);
  if (error === "deleted_client") return "deleted";
  return error === "invalid_client" ? "refused" : null;
}

/** Whether whoever manages the chapter's Google Workspace doesn't allow it. */
const refusedByWorkspace = ({ status, json }: Answer) =>
  (status === 403 && reasonOf(json) === "domainPolicy") ||
  (status >= 400 && status < 500 && errorOf(json) === "admin_policy_enforced");

/** Whether something is used up that asking again soon won't change. */
function usedUp(
  { status, json }: Answer,
  account: GoogleAccount,
  change: Change,
): StopReason | null {
  if (status !== 403) return null;
  const reason = reasonOf(json);
  if (account === "calendar" && reason === "quotaExceeded") {
    return change === "upload" || change === "other"
      ? "limit-events"
      : `limit-${change}`;
  }
  if (account !== "files") return null;
  if (reason === "storageQuotaExceeded") return "storage-full";
  return reason === "teamDriveFileLimitExceeded" ? "drive-full" : null;
}

/**
 * Whether Google refused for want of a permission. It has more than one way to
 * say so: the reason seen from Calendar and Drive, and the one in Google's
 * shared list of errors.
 */
function lacksPermission({ status, json }: Answer): boolean {
  if (status !== 403) return false;
  return (
    reasonOf(json) === "insufficientPermissions" ||
    detailsOf(json).some((d) => d.reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT")
  );
}

const TokenAnswer = z.object({ access_token: z.string().min(1) });

type Answer = { status: number; headers: Headers; json: unknown };

/**
 * One call, retried with growing waits while Google answers 5xx or that HQ is
 * calling too fast (429, or a 403 whose reason says so). The
 * timeout covers reading the answer too, so a stalled body is a timeout.
 */
async function call(
  url: string,
  init: RequestInit,
  deps: GoogleDeps,
  errors: ErrorClient,
  {
    once = false,
    onServerError,
  }: { once?: boolean; onServerError?: () => void } = {},
): Promise<Answer> {
  if (!deps.fetch) refuseRealGoogle(url, deps.env);
  const fetchFn = deps.fetch ?? outsideFetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const retries = deps.retries ?? RETRIES;

  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    let answer: Answer;
    try {
      const response = await fetchFn(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      answer = {
        status: response.status,
        headers: response.headers,
        json: parseJson(text),
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new GoogleTimeout(timeoutMs);
      }
      throw error;
    }
    if (answer.status >= 500) onServerError?.();
    const limit = dailyLimit(answer);
    const tooFast = isTooFast(answer);
    if (!limit && !tooFast && answer.status < 500) return answer;
    const said = refusalOf(answer);
    // Asking before the time Google gave is refused again.
    const asked =
      said.retryAt === null ? 0 : said.retryAt.getTime() - now().getTime();
    const isShort = asked > 0 && asked <= LONGEST_SHORT_WAIT_MS;
    const wait = Math.max(FIRST_WAIT_MS * 2 ** attempt, isShort ? asked : 0);
    const isLast = attempt === retries || waited + wait > LONGEST_WAITED_MS;
    if (limit && (!isShort || isLast)) {
      throw new GoogleDailyLimit(answer.status, limit, said);
    }
    if (
      isLast ||
      (once && !limit && !tooFast) ||
      (tooFast && asked > LONGEST_SHORT_WAIT_MS)
    ) {
      const error = new GoogleUnavailable(answer.status, attempt, said);
      errors.captureException(error);
      throw error;
    }
    waited += wait;
    await sleep(wait);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // not JSON: the schema check refuses it
  }
}

function isRevoked({ status, json }: Answer): boolean {
  return (
    status === 400 &&
    typeof json === "object" &&
    json !== null &&
    "error" in json &&
    json.error === "invalid_grant"
  );
}

// The account's sending limit is a 429 whose message ends "(Mail sending)"
// (seen as a 403 too, and as "Daily user sending limit exceeded"), and the
// project's own daily cap a 403 with the reason dailyLimitExceeded
// (developers.google.com/workspace/gmail/api/guides/handle-errors).
const reasonOf = (json: unknown) =>
  ErrorAnswer.safeParse(json).data?.error.errors?.[0]?.reason;

const ErrorAnswer = z.object({
  error: z.object({
    message: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

// The newer shape, which Google's services share.
const DetailedAnswer = z.object({
  error: z.object({
    details: z.array(
      z.object({
        reason: z.string().optional().catch(undefined),
        retryDelay: z.string().optional().catch(undefined),
      }),
    ),
  }),
});
const detailsOf = (json: unknown) =>
  DetailedAnswer.safeParse(json).data?.error.details ?? [];

/**
 * When Google says to ask again. Its page says these answers carry a time but
 * not where, so each place its services are known to put one is read: the
 * standard header, the message, and the details.
 */
function retryTime({ headers, json }: Answer): Date | null {
  const header = headers.get("retry-after") ?? "";
  const message = ErrorAnswer.safeParse(json).data?.error.message ?? "";
  const delay = detailsOf(json).find((d) => d.retryDelay)?.retryDelay ?? "";
  return believedWait([
    retryAfterTime(header),
    Date.parse(
      /retry after (\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d))/i.exec(
        message,
      )?.[1] ?? "",
    ),
    now().getTime() +
      Number(/^(\d+(?:\.\d+)?)s$/.exec(delay)?.[1] ?? NaN) * 1000,
  ]);
}

const ADDRESS = /[^\s"'<>:,;]+@[^\s"'<>:,;]+/g;

const refusalOf = (answer: Answer): Refusal => ({
  retryAt: retryTime(answer),
  answer: JSON.stringify({
    retryAfter: answer.headers.get("retry-after"),
    body: answer.json,
  })
    .replace(ADDRESS, "[address]")
    .slice(0, 2000),
});

function isTooFast({ status, json }: Answer): boolean {
  if (status === 429) return true;
  const reason = reasonOf(json);
  return (
    status === 403 &&
    (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded")
  );
}

function dailyLimit({ status, json }: Answer): GoogleLimit | null {
  if (status !== 429 && status !== 403) return null;
  const message = ErrorAnswer.safeParse(json).data?.error.message ?? "";
  if (
    /\(Mail sending\)|daily user sending (limit|quota) exceeded/i.test(message)
  ) {
    return "sending";
  }
  return status === 403 && reasonOf(json) === "dailyLimitExceeded"
    ? "project"
    : null;
}

function refuseFailed({ status, json }: Answer) {
  if (status < 200 || status > 299)
    throw new GoogleRequestFailed(status, reasonOf(json));
}

function checked<T>(answer: Answer, schema: z.ZodType<T>): T {
  refuseFailed(answer);
  const parsed = schema.safeParse(answer.json);
  if (!parsed.success) throw new GoogleBadResponse(parsed.error.issues);
  return parsed.data;
}

let sharedErrors: ErrorClient | undefined;
function defaultErrors(): ErrorClient {
  return (sharedErrors ??= createErrorClient(process.env));
}
