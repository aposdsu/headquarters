import { createPublicKey, randomBytes, verify } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { now } from "../clock.ts";
import gitHubError from "./answers/github/error.json";
import installation from "./answers/github/installation.json";
import issueFiled from "./answers/github/issue-filed.json";
import installationToken from "./answers/github/token.json";
import { json, loseAnswer, neverAnswer } from "./failures.ts";
import { keepIn, kept, type Store } from "./store.ts";

// The mock GitHub: the App's token, the installation's token, and the issues a
// report is filed as. It keeps the issues, so a test can read them.

type Env = Record<string, string | undefined>;

export const GITHUB_URL = "https://api.github.com/";

const KIND = "github";
const ISSUE = "github-issue";
const TOKEN = "github-token";
const HOUR_MS = 60 * 60 * 1000;
const APP_TOKEN_MOST_S = 600;
const VERSION = "2022-11-28";

/** What a call to GitHub can meet, whichever request it is. */
const REFUSALS = {
  "access-ended": [401, "Bad credentials"],
  "permission-missing": [403, "Resource not accessible by integration"],
  "limit-used": [403, "API rate limit exceeded"],
  "too-many": [
    429,
    "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
  ],
  "not-found": [404, "Not Found"],
  "issues-off": [410, "Issues are disabled for this repo"],
  rejected: [422, "Validation Failed"],
  "bad-request": [400, "Problems parsing JSON"],
  down: [503, "Service unavailable"],
} as const;
const CALL_FAILURES = [
  ...(Object.keys(REFUSALS) as (keyof typeof REFUSALS)[]),
  "slow",
  "answer-lost",
] as const;
/** What can happen only when an issue is filed. */
const FILING_FAILURES = [
  "label-dropped",
  "filed-answer-lost",
  "dropped-and-lost",
] as const;

export type FiledIssue = {
  number: number;
  title: string;
  body: string;
  labels: string[];
  html_url: string;
};

const refuse = (status: number, message: string, headers?: HeadersInit) =>
  Response.json(
    { ...gitHubError, message, status: String(status) },
    { status, headers },
  );

export function createGitHub(store: Store, env: Env) {
  const repository = () => env.GITHUB_APP_REPOSITORY ?? "";

  /** Whether this is the App's own token: its signature, its issuer and its times. */
  function isAppToken(token: string): boolean {
    const [head, claims, signature] = token.split(".");
    if (!head || !claims || !signature || !env.GITHUB_APP_PRIVATE_KEY)
      return false;
    try {
      const part = (s: string) => JSON.parse(Buffer.from(s, "base64url") + "");
      const { alg } = part(head);
      const { iss, iat, exp } = part(claims);
      const seconds = now().getTime() / 1000;
      return (
        alg === "RS256" &&
        String(iss) === env.GITHUB_APP_ID &&
        iat <= seconds &&
        exp > seconds &&
        exp - seconds <= APP_TOKEN_MOST_S &&
        verify(
          "RSA-SHA256",
          Buffer.from(`${head}.${claims}`),
          createPublicKey(env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n")),
          Buffer.from(signature, "base64url"),
        )
      );
    } catch {
      return false;
    }
  }

  async function installationTokenIsGood(token: string | undefined) {
    if (!token) return false;
    const db = await store.tables();
    const [found] = await db
      .select({ at: kept.at })
      .from(kept)
      .where(and(eq(kept.kind, TOKEN), eq(kept.id, token)));
    return !!found && now().getTime() - found.at.getTime() < HOUR_MS;
  }

  async function issues(): Promise<FiledIssue[]> {
    const db = await store.tables();
    const rows = await db
      .select({ data: kept.data })
      .from(kept)
      .where(eq(kept.kind, ISSUE))
      .orderBy(asc(kept.at), asc(kept.id));
    return rows.map((row) => row.data as FiledIssue);
  }

  async function answer(request: Request): Promise<Response> {
    const failure = await store.takeFailure(KIND, CALL_FAILURES);
    if (failure === "slow") return neverAnswer(request);
    if (failure && failure !== "answer-lost") {
      const [status, message] = REFUSALS[failure];
      return refuse(
        status,
        message,
        failure === "limit-used"
          ? {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": String(
                Math.floor((now().getTime() + HOUR_MS) / 1000),
              ),
            }
          : failure === "too-many"
            ? { "retry-after": "60" }
            : undefined,
      );
    }
    const response = await respond(request);
    return failure === "answer-lost" ? loseAnswer() : response;
  }

  async function respond(request: Request): Promise<Response> {
    const version = request.headers.get("x-github-api-version");
    if (version && version !== VERSION)
      return refuse(400, `${version} is not a supported version`);
    const { pathname, searchParams: query } = new URL(request.url);
    const { method } = request;
    const bearer = /^(?:Bearer|token) (.+)$/i.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    const repo = `/repos/${repository()}`;

    if (method === "GET" && pathname === `${repo}/installation`) {
      if (!bearer || !isAppToken(bearer))
        return refuse(401, "A JSON web token could not be decoded");
      return json(200, installation);
    }
    if (
      method === "POST" &&
      pathname === `/app/installations/${installation.id}/access_tokens`
    ) {
      if (!bearer || !isAppToken(bearer))
        return refuse(401, "A JSON web token could not be decoded");
      const token = `ghs_made-up-${randomBytes(12).toString("hex")}`;
      const at = now();
      await store.keep(TOKEN, token, at, {}, 1);
      return json(201, {
        ...installationToken,
        token,
        expires_at: new Date(at.getTime() + HOUR_MS).toISOString(),
      });
    }
    if (pathname === `${repo}/issues`) {
      if (!(await installationTokenIsGood(bearer)))
        return refuse(401, "Bad credentials");
      return method === "GET" ? list(query) : file(request);
    }
    if (pathname.startsWith("/repos/")) return refuse(404, "Not Found");
    throw new Error(
      `The mock GitHub doesn't know ${method} ${pathname}. Teach it what GitHub's documentation says.`,
    );
  }

  async function list(query: URLSearchParams): Promise<Response> {
    const label = query.get("labels");
    const size = Math.min(Number(query.get("per_page") ?? 30), 100);
    const from = (Number(query.get("page") ?? 1) - 1) * size;
    const all = (await issues())
      .filter((i) => !label || i.labels.includes(label))
      .reverse()
      .slice(from, from + size);
    return json(
      200,
      all.map(({ number, title, body, labels, html_url }) => ({
        ...issueFiled,
        number,
        html_url,
        title,
        body,
        labels: labels.map((name) => ({ name })),
      })),
    );
  }

  async function file(request: Request): Promise<Response> {
    const failure = await store.takeFailure(KIND, FILING_FAILURES);
    let sent: { title?: unknown; body?: unknown; labels?: unknown };
    try {
      sent = (await request.json()) as typeof sent;
    } catch {
      return refuse(400, "Problems parsing JSON");
    }
    if (typeof sent.title !== "string" || sent.title.trim() === "")
      return refuse(422, "Validation Failed");
    const labels = Array.isArray(sent.labels) ? sent.labels.map(String) : [];
    const saved = await store.alone(async (tx) => {
      const number =
        (await tx.select().from(kept).where(eq(kept.kind, ISSUE))).length + 1;
      const issue: FiledIssue = {
        number,
        title: sent.title as string,
        body: typeof sent.body === "string" ? sent.body : "",
        labels:
          failure === "label-dropped" || failure === "dropped-and-lost"
            ? []
            : labels,
        html_url: `https://github.com/${repository()}/issues/${number}`,
      };
      await keepIn(tx, ISSUE, String(number).padStart(8, "0"), now(), issue);
      return issue;
    });
    if (failure === "filed-answer-lost" || failure === "dropped-and-lost")
      return loseAnswer();
    return json(201, {
      ...issueFiled,
      number: saved.number,
      html_url: saved.html_url,
      title: saved.title,
      body: saved.body,
      labels: saved.labels.map((name) => ({ name })),
    });
  }

  return {
    answer,
    has: (url: string) => url.startsWith(GITHUB_URL),
    /** Every issue filed, oldest first. */
    issues,
  };
}
