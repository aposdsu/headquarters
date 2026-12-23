import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { createErrorClient, type ErrorClient } from "../errors.ts";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";
import { Waiting } from "../jobs/outbox.ts";
import {
  markGoogleConnectionBroken,
  readRefreshToken,
  type GoogleAccount,
} from "./tokens.ts";
import { googleUrl } from "./urls.ts";

// The one way HQ calls Google's APIs as its own accounts:
// fetch with a timeout, retries with growing waits, and a zod check of every
// answer. Calls that retry come from outbox handlers only, so a retry can't
// repeat a side effect; one a page waits for asks once (`retries: 0`). Errors
// carry the status, never Google's body, which can quote an address.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 10_000;
// 1s, 2s, 4s, 8s: about 15 seconds before giving up, well inside a delivery.
const RETRIES = 4;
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

/** Google kept answering that HQ was too fast, or 5xx, after every retry. */
export class GoogleUnavailable extends Error {
  readonly status: number;
  constructor(status: number, retries: number) {
    super(`Google still answered ${status} after ${retries} retries.`);
    this.status = status;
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
  constructor(status: number, reason?: string) {
    super(`Google answered ${status}.`);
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
 * Google refused because a daily limit is used up, such as Gmail's sending
 * limit. Retrying the same day won't help, so it isn't
 * retried here.
 */
export class GoogleDailyLimit extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Google answered ${status}: a daily limit is used up.`);
    this.status = status;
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
 * The account isn't connected, or Google revoked its token. Its outbox rows
 * wait, without counting attempts, until an admin connects it again.
 */
export class GoogleConnectionBroken extends Waiting {
  readonly account: GoogleAccount;
  constructor(account: GoogleAccount) {
    super(`HQ's ${account} Google account needs connecting.`);
    this.account = account;
    this.name = "GoogleConnectionBroken";
  }
}

/**
 * Google refused a call because the account was connected without a permission
 * it needs. Trying again won't change that, so its outbox rows wait, without
 * counting attempts, and the Google connection page asks an admin to connect
 * the account again. The account's other work goes on.
 */
export class GoogleNeedsPermission extends Waiting {
  readonly account: GoogleAccount;
  constructor(account: GoogleAccount) {
    super(`HQ's ${account} Google account needs a permission.`);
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
 * Calls a Google API as one of HQ's accounts, for a call whose answer is in its
 * headers or doesn't matter. Throws when Google refuses.
 */
export async function googleAnswer(
  request: GoogleRequest,
  deps: GoogleDeps = {},
): Promise<Answer> {
  const { db, account, url, method = "GET", headers, body } = request;
  const env = deps.env ?? process.env;
  const errors = deps.errors ?? defaultErrors();

  // A broken account makes no call at all until it's reconnected.
  const connection = await readRefreshToken(db, account, env);
  if (!connection) throw new GoogleConnectionBroken(account);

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
  if (isRevoked(tokenResponse)) {
    await markGoogleConnectionBroken(db, account, connection.stored);
    const error = new GoogleConnectionBroken(account);
    errors.captureException(error, { properties: { account } });
    throw error;
  }
  const { access_token } = checked(tokenResponse, TokenAnswer);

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
  );
  if (
    response.status === 403 &&
    reasonOf(response.json) === "insufficientPermissions"
  ) {
    const error = new GoogleNeedsPermission(account);
    // Reported once, not each time the waiting work is tried.
    if (!(await isWaitingFor(db, error))) {
      errors.captureException(error, { properties: { account } });
    }
    throw error;
  }
  refuseFailed(response);
  return response;
}

/** Whether work is already waiting because of this. */
async function isWaitingFor(db: Database, error: Waiting): Promise<boolean> {
  const [row] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(and(isNull(outbox.doneAt), eq(outbox.lastError, error.message)))
    .limit(1);
  return row !== undefined;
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
): Promise<Answer> {
  const fetchFn = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const retries = deps.retries ?? RETRIES;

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
    if (isDailyLimit(answer)) throw new GoogleDailyLimit(answer.status);
    if (!isTooFast(answer) && answer.status < 500) return answer;
    if (attempt === retries) {
      const error = new GoogleUnavailable(answer.status, retries);
      errors.captureException(error);
      throw error;
    }
    await sleep(FIRST_WAIT_MS * 2 ** attempt);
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

// Gmail's sending limit is a 429 (sometimes 403) whose message ends "(Mail
// sending)" or reads "Daily user sending limit exceeded"; the project's daily
// quota is a 403 with reason dailyLimitExceeded
// (developers.google.com/workspace/gmail/api/guides/handle-errors).
const reasonOf = (json: unknown) =>
  ErrorAnswer.safeParse(json).data?.error.errors?.[0]?.reason;

const ErrorAnswer = z.object({
  error: z.object({
    message: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

function isTooFast({ status, json }: Answer): boolean {
  if (status === 429) return true;
  const reason = reasonOf(json);
  return (
    status === 403 &&
    (reason === "rateLimitExceeded" || reason === "userRateLimitExceeded")
  );
}

function isDailyLimit({ status, json }: Answer): boolean {
  const parsed = ErrorAnswer.safeParse(json);
  if (!parsed.success) return false;
  const { message, errors } = parsed.data.error;
  return (
    ((status === 429 || status === 403) &&
      /\(Mail sending\)|daily user sending (limit|quota) exceeded/i.test(
        message ?? "",
      )) ||
    (status === 403 && errors?.[0]?.reason === "dailyLimitExceeded")
  );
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
