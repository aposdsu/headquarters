import { sign } from "node:crypto";
import { now } from "./clock.ts";
import { outsideFetch } from "./mocks/outside.ts";

// The chapter's GitHub App, used to file bug reports. A token is made for each
// report with the app's private key and lasts an hour; nothing is stored.

type Env = Record<string, string | undefined>;

/** The fake GitHub a server running test pages points at, if it has one. */
const testAddress = (env: Env) =>
  env.APP_TEST_PAGES === "1" && env.GITHUB_TEST_URL
    ? env.GITHUB_TEST_URL.replace(/\/$/, "")
    : null;

const apiUrl = (env: Env) => testAddress(env) ?? "https://api.github.com";

/** Where reports are filed, as "owner/name". */
function repository(env: Env): string {
  if (!env.GITHUB_APP_REPOSITORY) {
    throw new Error("Set GITHUB_APP_REPOSITORY to file bug reports.");
  }
  return env.GITHUB_APP_REPOSITORY;
}

/** The short-lived token that proves HQ holds the app's private key. */
function appToken(env: Env): string {
  const { GITHUB_APP_ID: id, GITHUB_APP_PRIVATE_KEY: key } = env;
  if (!id || !key) {
    throw new Error(
      "Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY to file bug reports.",
    );
  }
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = Math.floor(now().getTime() / 1000);
  // Back-dated a minute for clock drift; GitHub allows at most ten minutes.
  const claims = { iat: seconds - 60, exp: seconds + 540, iss: id };
  const head = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}`;
  // A key pasted into one line keeps its line breaks as "\n".
  const pem = key.replace(/\\n/g, "\n");
  return `${head}.${sign("RSA-SHA256", Buffer.from(head), pem).toString("base64url")}`;
}

/**
 * Files an issue labelled `bug`, or answers the one already filed with this
 * key: GitHub can file an issue and its answer still be lost, and then the
 * member sends the report again. The key goes in the issue as a comment that
 * doesn't show on the page. Throws when GitHub can't take it.
 */
export async function fileBugIssue(
  { key, title, body }: { key: string; title: string; body: string },
  env: Env = process.env,
): Promise<{ number: number; url: string }> {
  // One limit for all four calls: a member is waiting, and so is a database
  // transaction.
  const signal = AbortSignal.timeout(10_000);
  const call = async <T>(path: string, token: string, body?: object) => {
    const response = await (testAddress(env) ? fetch : outsideFetch)(
      `${apiUrl(env)}${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "user-agent": "headquarters",
          "x-github-api-version": "2022-11-28",
        },
        body: body && JSON.stringify(body),
        signal,
      },
    );
    if (!response.ok) {
      throw new Error(`GitHub answered ${response.status} to ${path}.`);
    }
    return (await response.json()) as T;
  };

  const jwt = appToken(env);
  const repo = repository(env);
  const installation = await call<{ id: number }>(
    `/repos/${repo}/installation`,
    jwt,
  );
  const { token } = await call<{ token: string }>(
    `/app/installations/${installation.id}/access_tokens`,
    jwt,
    {},
  );
  type Issue = { number: number; html_url: string; body: string | null };
  const mark = `<!-- report ${key} -->`;
  // Newest first. A report is sent again within minutes, so a page is plenty.
  // Not only those labelled `bug`: GitHub drops a label the app may not set, and
  // doesn't say so.
  const recent = await call<Issue[]>(
    `/repos/${repo}/issues?state=all&per_page=100`,
    token,
  );
  const issue =
    // The oldest is the report, whatever a later issue holds.
    recent.findLast((i) => i.body?.trimEnd().endsWith(mark)) ??
    (await call<Issue>(`/repos/${repo}/issues`, token, {
      title,
      body: `${body}\n\n${mark}`,
      labels: ["bug"],
    }));
  return { number: issue.number, url: issue.html_url };
}
