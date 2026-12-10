import { z } from "zod";
import { createErrorClient, type ErrorClient } from "../errors.ts";
import type { Database } from "../db/index.ts";
import { WaitingForReconnect } from "../jobs/outbox.ts";
import {
  markGoogleConnectionBroken,
  readRefreshToken,
  type GoogleAccount,
} from "./tokens.ts";

// The one way HQ calls Google's APIs as its own accounts (docs/adr/0006):
// fetch with a timeout, retries with growing waits, and a zod check of every
// answer. Called from outbox handlers only, never from a request
// (docs/adr/0005). Errors carry the status, never Google's body, which can
// quote an address.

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
};

/** Google kept answering 429 or 5xx after every retry. */
export class GoogleUnavailable extends Error {
  constructor(readonly status: number) {
    super(`Google still answered ${status} after ${RETRIES} retries.`);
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
  constructor(readonly status: number) {
    super(`Google answered ${status}.`);
    this.name = "GoogleRequestFailed";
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
export class GoogleConnectionBroken extends WaitingForReconnect {
  constructor(readonly account: GoogleAccount) {
    super(`HQ's ${account} Google account needs connecting.`);
    this.name = "GoogleConnectionBroken";
  }
}

/**
 * Calls a Google API as one of HQ's accounts and returns its answer checked
 * against `schema`.
 */
export async function googleRequest<T>(
  request: {
    db: Database;
    account: GoogleAccount;
    url: string;
    method?: string;
    body?: unknown;
    schema: z.ZodType<T>;
  },
  deps: GoogleDeps = {},
): Promise<T> {
  const { db, account, url, method = "GET", body, schema } = request;
  const env = deps.env ?? process.env;
  const errors = deps.errors ?? defaultErrors();

  // A broken account makes no call at all until it's reconnected.
  const refreshToken = await readRefreshToken(db, account, env);
  if (!refreshToken) throw new GoogleConnectionBroken(account);

  // ponytail: a new access token for every request; cache it until it
  // expires if token calls ever show up in Google's quota.
  const tokenResponse = await call(
    TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: env.GOOGLE_INTERNAL_CLIENT_ID ?? "",
        client_secret: env.GOOGLE_INTERNAL_CLIENT_SECRET ?? "",
      }).toString(),
    },
    deps,
    errors,
  );
  if (await isRevoked(tokenResponse)) {
    await markGoogleConnectionBroken(db, account);
    const error = new GoogleConnectionBroken(account);
    errors.captureException(error, { properties: { account } });
    throw error;
  }
  const { access_token } = await checked(tokenResponse, TokenAnswer);

  const response = await call(
    url,
    {
      method,
      headers: {
        Authorization: `Bearer ${access_token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    deps,
    errors,
  );
  return checked(response, schema);
}

const TokenAnswer = z.object({ access_token: z.string().min(1) });

/** One call, retried with growing waits while Google answers 429 or 5xx. */
async function call(
  url: string,
  init: RequestInit,
  deps: GoogleDeps,
  errors: ErrorClient,
): Promise<Response> {
  const fetchFn = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;

  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetchFn(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new GoogleTimeout(timeoutMs);
      }
      throw error;
    }
    if (response.status !== 429 && response.status < 500) return response;
    if (attempt === RETRIES) {
      const error = new GoogleUnavailable(response.status);
      errors.captureException(error);
      throw error;
    }
    await sleep(FIRST_WAIT_MS * 2 ** attempt);
  }
}

async function isRevoked(response: Response): Promise<boolean> {
  if (response.status !== 400) return false;
  const answer: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  return (
    typeof answer === "object" &&
    answer !== null &&
    "error" in answer &&
    answer.error === "invalid_grant"
  );
}

async function checked<T>(
  response: Response,
  schema: z.ZodType<T>,
): Promise<T> {
  if (!response.ok) throw new GoogleRequestFailed(response.status);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new GoogleBadResponse(parsed.error.issues);
  return parsed.data;
}

let sharedErrors: ErrorClient | undefined;
function defaultErrors(): ErrorClient {
  return (sharedErrors ??= createErrorClient(process.env));
}
