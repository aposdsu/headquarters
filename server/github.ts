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

// Reading the repository for the Services pages: what went live, the runs and
// the open bug reports. Read only. The repository is public, so these need no
// key, but GitHub allows an address only 60 an hour without one, and the
// app's server shares its address with others, so the app's own token is used
// where it's set: 5,000 an hour.

// The reads need only these, and the token is narrowed to them, so it can't
// write even though the App can.
const READ_ONLY = {
  contents: "read",
  statuses: "read",
  actions: "read",
  issues: "read",
};

let readToken: { token: string; until: number } | null = null;

async function tokenForReading(env: Env): Promise<string | null> {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) return null;
  if (readToken && readToken.until > now().getTime()) return readToken.token;
  const jwt = appToken(env);
  const installation = await gitHubCall<{ id: number }>(
    env,
    `/repos/${repository(env)}/installation`,
    jwt,
  );
  const { token, expires_at } = await gitHubCall<{
    token: string;
    expires_at: string;
  }>(env, `/app/installations/${installation.id}/access_tokens`, jwt, {
    permissions: READ_ONLY,
  });
  // Made again five minutes before GitHub stops taking it.
  readToken = {
    token,
    until: new Date(expires_at).getTime() - 5 * 60_000,
  };
  return token;
}

async function gitHubCall<T>(
  env: Env,
  path: string,
  token: string | null,
  body?: object,
): Promise<T> {
  const response = await (testAddress(env) ? fetch : outsideFetch)(
    `${apiUrl(env)}${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        accept: "application/vnd.github+json",
        ...(token && { authorization: `Bearer ${token}` }),
        "user-agent": "headquarters",
        "x-github-api-version": "2022-11-28",
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} to ${path}.`);
  }
  return (await response.json()) as T;
}

export type Deployment = {
  sha: string;
  at: Date;
  state: "success" | "failure" | "pending";
};

/**
 * The newest commits on the main branch and how Vercel's build of each went,
 * from the result Vercel posts on each commit. A commit Vercel didn't build is
 * left out.
 */
export async function readDeployments(
  count: number,
  env: Env = process.env,
): Promise<Deployment[]> {
  const repo = repository(env);
  const token = await tokenForReading(env);
  const commits = await gitHubCall<
    { sha: string; commit: { committer: { date: string } | null } }[]
  >(env, `/repos/${repo}/commits?sha=main&per_page=${count}`, token);
  const builds = await Promise.all(
    commits.map(async (c) => {
      const { statuses } = await gitHubCall<{
        statuses: { context: string; state: string; created_at?: string }[];
      }>(env, `/repos/${repo}/commits/${c.sha}/status`, token);
      const vercel = statuses.find((s) => s.context === "Vercel");
      if (!vercel) return null;
      const state =
        vercel.state === "success"
          ? "success"
          : vercel.state === "pending"
            ? "pending"
            : "failure";
      return {
        sha: c.sha,
        at: new Date(vercel.created_at ?? c.commit.committer?.date ?? 0),
        state,
      } satisfies Deployment;
    }),
  );
  return builds.filter((b) => b !== null);
}

export type Run = {
  name: string;
  at: Date;
  minutes: number | null;
  failed: boolean;
};

/** The repository's newest workflow runs that have finished. */
export async function readRuns(
  count: number,
  env: Env = process.env,
): Promise<Run[]> {
  const token = await tokenForReading(env);
  const { workflow_runs } = await gitHubCall<{
    workflow_runs: {
      name: string | null;
      status: string | null;
      conclusion: string | null;
      run_started_at?: string | null;
      created_at: string;
      updated_at: string;
    }[];
  }>(
    env,
    `/repos/${repository(env)}/actions/runs?status=completed&per_page=${count}`,
    token,
  );
  return workflow_runs.map((r) => {
    const started = new Date(r.run_started_at ?? r.created_at);
    const ended = new Date(r.updated_at);
    return {
      name: r.name ?? "Run",
      at: started,
      minutes: Math.max(
        0,
        Math.round((ended.getTime() - started.getTime()) / 60_000),
      ),
      failed: r.conclusion === "failure" || r.conclusion === "timed_out",
    };
  });
}

/** How many bug reports are open, up to 100. */
export async function countOpenBugReports(
  env: Env = process.env,
): Promise<number> {
  const token = await tokenForReading(env);
  const issues = await gitHubCall<{ pull_request?: unknown }[]>(
    env,
    `/repos/${repository(env)}/issues?labels=bug&state=open&per_page=100`,
    token,
  );
  return issues.filter((i) => !i.pull_request).length;
}
