// Puts a version that passed on the dev site onto `main`, which is what members
// get. Changes land on `staging`, which Vercel builds as the dev site. The `dev
// site` workflow runs these after each landing, one command to a step:
//
//   node scripts/dev-site.ts wait      until the dev site runs this commit, for nobody without the secret
//   node scripts/dev-site.ts move      `main` forward to it
//   node scripts/dev-site.ts go-live   wait for the live site to run it, asking Vercel for a build if none started
//   node scripts/dev-site.ts report    tell people in an issue, or close it
//
// Until changes land on `staging`, the `staging` workflow keeps that branch
// level with `main`, so the dev site can be used and its check practised:
//
//   node scripts/dev-site.ts level     `staging` forward to what landed on main
//   node scripts/dev-site.ts show      wait for the dev site to run it, asking Vercel for a build if none started
//
// It imports only what Node has, so no installed package runs beside the
// permission to write. It reads its keys from the environment and prints none
// of them.

import { appendFileSync, readFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";

export type Env = Record<string, string | undefined>;
type Waiting = { tries?: number; pauseMs?: number };
type Publishing = Waiting & { startTries?: number; pushTries?: number };

/** Something is missing or went wrong, in words for whoever reads the run. */
export class Stop extends Error {}

// A build takes about 4 minutes, and Vercel builds one at a time for the whole
// account, so this one may have to wait for a few others first.
const LONG: Required<Waiting> = { tries: 120, pauseMs: 15_000 };
// Vercel says it has started a build within a few seconds. A build of a push,
// behind one other, is done well inside a quarter of an hour.
const START_TRIES = 12;
const PUSH_TRIES = 60;
// GitHub's clock and the runner's can differ a little.
const CLOCK_MS = 30_000;
const ASK_MS = 20_000;
const RETRY_MS = 2_000;
const COMMIT = /^[0-9a-f]{40}$/;

type Version = { site: string; commit: string; url?: string };

function need(env: Env, name: string, how: string): string {
  const value = env[name];
  if (!value) throw new Stop(`${name} isn't set. ${how}`);
  return value;
}

const thisCommit = (env: Env) =>
  need(env, "GITHUB_SHA", "GitHub sets it in a workflow.");

/** GitHub's answer, or null when it has no such thing. */
async function github<T>(
  env: Env,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T | null> {
  const ask = () =>
    fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/${path}`, {
      method: init.method,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
      },
      signal: AbortSignal.timeout(ASK_MS),
    }).catch(() => null);
  let response = await ask();
  // Reading again is always safe, and one lost answer shouldn't hold a version
  // back after waiting for its build.
  for (
    let i = 0;
    i < 2 && !init.method && !(response && response.status < 500);
    i++
  ) {
    await pause(RETRY_MS);
    response = await ask();
  }
  if (!response)
    throw new Stop("GitHub didn't answer. Run the failed jobs again.");
  if (response.status === 404) return null;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Stop(
      `GitHub answered ${response.status}: ${body?.message ?? "no reason given"}`,
    );
  }
  // An answer with no content is still a yes: only "no such thing" is null.
  return (body ?? {}) as T;
}

async function compare(env: Env, base: string, head: string) {
  const answer = await github<{
    status: string;
    files?: { filename: string }[];
  }>(env, `compare/${base}...${head}?per_page=1`);
  return { status: answer?.status ?? "diverged", files: answer?.files ?? [] };
}

/** Where `head` stands beside `base`: ahead, behind, identical or diverged. */
const standing = async (env: Env, base: string, head: string) =>
  (await compare(env, base, head)).status;

async function headOf(env: Env, branch: string): Promise<string | null> {
  const ref = await github<{ object: { sha: string } }>(
    env,
    `git/ref/heads/${branch}`,
  );
  return ref?.object.sha ?? null;
}

const devSiteIn = (env: Env) =>
  need(env, "DEV_SITE_URL", "The workflow sets it.");

const bypassIn = (env: Env) =>
  need(
    env,
    "VERCEL_BYPASS_SECRET",
    "Add it to the GitHub environment `dev`, so this can open the dev site.",
  );

/** What a site says it runs, or null when it doesn't say. */
async function versionOf(
  address: string,
  bypass?: string,
): Promise<Version | null> {
  let response: Response;
  try {
    response = await fetch(`${address}/api/version`, {
      headers: bypass ? { "x-vercel-protection-bypass": bypass } : {},
      // Followed, Vercel's sign-in page would look like an answer.
      redirect: "manual",
      signal: AbortSignal.timeout(ASK_MS),
    });
  } catch {
    return null;
  }
  if (
    response.status === 401 ||
    (response.status >= 300 && response.status < 400)
  )
    throw new Stop(
      "The dev site asked this workflow to sign in, so the secret VERCEL_BYPASS_SECRET isn't the one Vercel has. Copy it again from Vercel: Settings › Deployment Protection › Protection Bypass for Automation.",
    );
  const answer = await response.json().catch(() => null);
  return response.ok && COMMIT.test(answer?.commit ?? "") ? answer : null;
}

/** The build's own address, only if it's one of this project's. */
function buildAddress(devSite: string, url: string | undefined): string {
  const [start, end] = new URL(devSite).host.split("git-staging");
  const host = url && URL.canParse(url) ? new URL(url).host : "";
  const middle = host.slice(start.length, host.length - (end ?? "").length);
  if (
    !end ||
    url !== `https://${host}` ||
    host !== `${start}${middle}${end}` ||
    !/^[a-z0-9]+$/.test(middle)
  )
    throw new Stop(
      "The dev site gave an address that isn't one of this project's builds, so nothing was sent there.",
    );
  return url;
}

export type DevSite =
  | { state: "dev"; url: string }
  /** A newer commit took this one's place, and has a run of its own. */
  | { state: "replaced" };

/** Waits until the address of `staging` runs this commit. */
export async function waitForDevSite(
  env: Env,
  { tries = LONG.tries, pauseMs = LONG.pauseMs }: Waiting = {},
): Promise<DevSite> {
  const sha = thisCommit(env);
  const devSite = devSiteIn(env);
  const bypass = bypassIn(env);
  let seen = "";
  for (let i = 0; i < tries; i++) {
    if (i > 0) await pause(pauseMs);
    const version = await versionOf(devSite, bypass);
    if (version?.commit === sha) {
      if (version.site === "dev")
        return { state: "dev", url: buildAddress(devSite, version.url) };
      throw new Stop(
        `The build of staging says it's "${version.site}", not the dev site, so it may be on the wrong database. In Vercel, check that the production branch is main, and that the project gets the system environment variables.`,
      );
    }
    if (version && version.commit !== seen) {
      seen = version.commit;
      if ((await standing(env, sha, seen)) === "ahead")
        return { state: "replaced" };
    }
    const status = await github<{
      statuses: { context: string; state: string }[];
    }>(env, `commits/${sha}/status`);
    const build = status?.statuses.find((s) => s.context === "Vercel")?.state;
    if (build === "failure" || build === "error") {
      // Vercel skips a build that a newer commit has overtaken.
      if ((await headOf(env, "staging")) !== sha) return { state: "replaced" };
      throw new Stop(
        "Vercel couldn't build this commit. The reason is in the build's log, linked from the commit's Vercel check. The live site and its database haven't changed. If it was a passing problem, redeploy this build in Vercel and wait until it's ready, then run the failed jobs again: until then Vercel still says it failed.",
      );
    }
  }
  throw new Stop(
    "The dev site never ran this commit. See whether Vercel built it: under Deployments, or its status page.",
  );
}

/**
 * Makes sure the dev site asks everyone without the secret to sign in at
 * Vercel, at the address of `main` and at the build's own: anyone who opens it
 * can use its made-up people and its mocks.
 */
export async function checkClosed(
  addresses: string[],
  { tries = 3, pauseMs = RETRY_MS }: Waiting = {},
): Promise<void> {
  for (const address of addresses) {
    let status = 0;
    // No answer, or a passing failure, doesn't say whether it's closed.
    for (let i = 0; i < tries && (status === 0 || status >= 500); i++) {
      if (i > 0) await pause(pauseMs);
      status = await fetch(`${address}/api/version`, {
        redirect: "manual",
        signal: AbortSignal.timeout(ASK_MS),
      }).then(
        (response) => response.status,
        () => 0,
      );
    }
    if (status === 401 || (status >= 300 && status < 400)) continue;
    throw new Stop(
      status === 0 || status >= 500
        ? "The dev site didn't say whether it's closed to the public. Run the failed jobs again."
        : "The dev site answers without the secret, so anyone can open it. In Vercel, under Settings › Deployment Protection, turn on Vercel Authentication with Standard Protection. Then run the failed jobs again.",
    );
  }
}

/** Moves a branch to this commit, from a commit that this one comes after. */
async function forward(env: Env, branch: string, sha: string) {
  // Without force GitHub itself refuses any move that isn't forward, should
  // the branch have moved since it was read.
  await github(env, `git/refs/heads/${branch}`, {
    method: "PATCH",
    body: { sha, force: false },
  });
}

// What the messages service is made of. `messages.yml` starts for the same
// folders on a push, but a move made by a workflow starts no other workflow.
const SERVICE = /^(workers\/messages|lib\/messages|lib\/links)\//;
// GitHub lists no more files than this for a comparison.
const LISTED = 300;

async function deployMessages(env: Env) {
  const by =
    "main is at this commit, but the messages service's deploy didn't start. Start it by hand: Actions › messages › Run workflow, with Use workflow from set to main, and deploy. Then run the failed jobs again.";
  const answer = await github(
    env,
    "actions/workflows/messages.yml/dispatches",
    {
      method: "POST",
      body: { ref: "main", inputs: { do: "deploy" } },
    },
  ).catch((error) => {
    throw new Stop(`${by} ${(error as Error).message}`);
  });
  if (answer === null) throw new Stop(by);
}

/** Moves `main` to this commit, which members then get. Only ever forward. */
export async function moveMain(env: Env): Promise<"moved" | "already"> {
  const sha = thisCommit(env);
  if (!["ahead", "identical"].includes(await standing(env, sha, "staging")))
    throw new Stop("This commit isn't on staging, so it can't go to main.");
  const main = await headOf(env, "main");
  if (!main) throw new Stop("There's no branch called main.");
  const { status, files } = await compare(env, main, sha);
  // Run again with main already here, the try before may have stopped between
  // the move and the deploy, and what it moved from is no longer known.
  // Deploying a version again changes nothing.
  if (status === "identical" && Number(env.GITHUB_RUN_ATTEMPT) > 1)
    await deployMessages(env);
  if (status === "identical" || status === "behind") return "already";
  if (status !== "ahead")
    throw new Stop(
      "main has commits that staging doesn't, so it can't move forward. Something was merged or pushed to main directly. Merge main into staging with a pull request, and the next version that passes moves it.",
    );
  await forward(env, "main", sha);
  if (files.length >= LISTED || files.some((f) => SERVICE.test(f.filename)))
    await deployMessages(env);
  return "moved";
}

const isAtLeast = async (env: Env, commit: string, sha: string) =>
  commit === sha || (await standing(env, sha, commit)) === "ahead";

/** Looks at a site up to `tries` times, until it runs the commit or a later one. */
async function reaches(
  env: Env,
  look: () => Promise<Version | null>,
  { tries, pauseMs }: Required<Waiting>,
): Promise<boolean> {
  const sha = thisCommit(env);
  let seen = "";
  for (let i = 0; i < tries; i++) {
    if (i > 0) await pause(pauseMs);
    const now = await look();
    if (!now || now.commit === seen) continue;
    seen = now.commit;
    if (await isAtLeast(env, seen, sha)) return true;
  }
  return false;
}

/**
 * Asks Vercel for a build. The address is the key, so nothing thrown here may
 * carry it.
 */
async function callHook(hook: string) {
  const status = await fetch(hook, {
    method: "POST",
    signal: AbortSignal.timeout(ASK_MS),
  }).then(
    (response) => response.status,
    () => 0,
  );
  if (status < 200 || status > 299)
    throw new Stop(
      `Vercel didn't take the deploy hook (${status || "no answer"}). Run the failed jobs again.`,
    );
}

const hookIn = (env: Env) =>
  need(
    env,
    "DEPLOY_HOOK_URL",
    "Make a deploy hook for the branch main in Vercel, and add it to the GitHub environment `dev`.",
  );

/** Whether Vercel has said it's building this commit since `main` moved. */
async function buildStarted(
  env: Env,
  { tries, pauseMs }: Required<Waiting>,
): Promise<boolean> {
  if (!env.MOVED_AT) return false;
  const since = Date.parse(env.MOVED_AT) - CLOCK_MS;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await pause(pauseMs);
    const statuses = await github<{ context: string; created_at: string }[]>(
      env,
      `commits/${thisCommit(env)}/statuses?per_page=100`,
    );
    if (
      statuses?.some(
        (s) => s.context === "Vercel" && Date.parse(s.created_at) >= since,
      )
    )
      return true;
  }
  return false;
}

/**
 * Waits until members get this commit. Vercel builds a push to `main` by
 * itself, so it's asked for a build only when it starts none, or the one it
 * started never arrives: once is what a version should be built.
 */
export async function goLive(
  env: Env,
  {
    tries = LONG.tries,
    pauseMs = LONG.pauseMs,
    startTries = START_TRIES,
    pushTries = PUSH_TRIES,
  }: Publishing = {},
): Promise<void> {
  const sha = thisCommit(env);
  const site = need(
    env,
    "LIVE_SITE_URL",
    "It's production_url in agency.json.",
  );
  const hook = hookIn(env);
  const before = await versionOf(site);
  if (before && (await isAtLeast(env, before.commit, sha))) return;
  const look = () => versionOf(site);

  if (
    (await buildStarted(env, { tries: startTries, pauseMs })) &&
    (await reaches(env, look, { tries: pushTries, pauseMs }))
  )
    return;
  await callHook(hook);
  if (await reaches(env, look, { tries, pauseMs })) return;
  throw new Stop(
    "The live site still runs an earlier version. In Vercel, under Deployments, see whether the build of main failed, or whether someone put an earlier version back.",
  );
}

/** Moves `staging` up to what landed on `main`, when there is such a branch. */
export async function levelStaging(
  env: Env,
): Promise<"absent" | "already" | "moved"> {
  const sha = thisCommit(env);
  const staging = await headOf(env, "staging");
  if (!staging) return "absent";
  const place = await standing(env, staging, sha);
  if (place === "identical" || place === "behind") return "already";
  if (place !== "ahead")
    throw new Stop(
      "staging has commits that main doesn't, so it can't be kept level with main. Someone pushed or merged to it. Delete the branch staging and make it again from main.",
    );
  await forward(env, "staging", sha);
  return "moved";
}

/**
 * Waits until the dev site runs what `staging` was moved to. Vercel may not
 * build a commit again that it has just built for `main`, so it's asked to when
 * the dev site doesn't get there by itself.
 */
export async function showStaging(
  env: Env,
  {
    tries = LONG.tries,
    pauseMs = LONG.pauseMs,
    pushTries = PUSH_TRIES,
  }: Publishing = {},
): Promise<"built" | "hooked"> {
  const devSite = devSiteIn(env);
  const bypass = bypassIn(env);
  const look = () => versionOf(devSite, bypass);
  if (await reaches(env, look, { tries: pushTries, pauseMs })) return "built";
  await callHook(
    need(
      env,
      "STAGING_HOOK_URL",
      "The dev site doesn't run this commit. Make a deploy hook for the branch staging in Vercel, and add it to the GitHub environment `dev`.",
    ),
  );
  if (await reaches(env, look, { tries, pauseMs })) return "hooked";
  throw new Stop(
    "The dev site never ran this commit. In Vercel, under Deployments, see whether the build of staging failed.",
  );
}

const TITLE = "A version didn't reach the live site";

/**
 * Keeps one open issue of this title: opens it, or adds to it while it's open.
 * With `close`, adds to it and closes it, and does nothing when there is none.
 */
export async function keepIssue(
  env: Env,
  title: string,
  body: string,
  { close = false } = {},
): Promise<void> {
  const open =
    (await github<{ number: number; title: string }[]>(
      env,
      `issues?state=open&creator=${encodeURIComponent("github-actions[bot]")}&per_page=100`,
    )) ?? [];
  const issue = open.find((one) => one.title === title);
  if (!issue) {
    if (!close)
      await github(env, "issues", { method: "POST", body: { title, body } });
    return;
  }
  await github(env, `issues/${issue.number}/comments`, {
    method: "POST",
    body: { body },
  });
  if (close)
    await github(env, `issues/${issue.number}`, {
      method: "PATCH",
      body: { state: "closed" },
    });
}

/**
 * Says in one issue that a version didn't go live, adds to it while it's open,
 * and closes it once a later version does. The run's log has the reason.
 */
export async function report(env: Env): Promise<void> {
  const sha = thisCommit(env);
  if (env.WENT_LIVE === "true")
    return keepIssue(env, TITLE, `${sha} passed on the dev site and is live.`, {
      close: true,
    });
  const body = `${sha} ${
    env.PASSED === "true"
      ? "passed on the dev site, but the live site doesn't run it yet. Its database may already have been changed."
      : "didn't pass on the dev site, so the live site and its database stay as they were."
  } [See why](${env.RUN_URL}).\n\nIf it was a passing problem, run the failed jobs again. When it was Vercel's build that failed, redeploy it there first and wait until it's ready. Otherwise land a fix: the next version that passes goes live and closes this.`;
  await keepIssue(env, TITLE, body);
}

function output(values: Record<string, string>) {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, lines.join(""));
}

const COMMANDS: Record<string, (env: Env) => Promise<string>> = {
  async wait(env) {
    const site = await waitForDevSite(env);
    output(site);
    if (site.state === "replaced")
      return "A newer commit took this one's place. Its own run decides.";
    await checkClosed([env.DEV_SITE_URL!, site.url]);
    return "The dev site runs this commit, and is closed to the public.";
  },
  async move(env) {
    // Taken before the move, and to the second, as GitHub gives its own times.
    const at = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
    if ((await moveMain(env)) === "already")
      return "main is already at this commit or a later one.";
    output({ moved_at: at });
    return "main is at this commit.";
  },
  async "go-live"(env) {
    const { environments } = JSON.parse(readFileSync("agency.json", "utf8"));
    await goLive({ LIVE_SITE_URL: environments.production_url, ...env });
    return "The live site runs this commit, or a later one.";
  },
  async report(env) {
    await report(env);
    return "Reported.";
  },
  async level(env) {
    const result = await levelStaging(env);
    output({ result });
    return {
      absent: "There's no branch called staging, so there's nothing to do.",
      already: "staging already has this commit.",
      moved: "staging is at this commit.",
    }[result];
  },
  async show(env) {
    return (await showStaging(env)) === "built"
      ? "Vercel built staging by itself, and the dev site runs this commit."
      : "Vercel started no build of staging by itself. Its deploy hook did, and the dev site runs this commit.";
  },
};

if (import.meta.main) {
  const command = COMMANDS[process.argv[2] ?? ""];
  if (!command) {
    console.error(
      "Usage: dev-site.ts wait | move | go-live | report | level | show",
    );
    process.exit(1);
  }
  try {
    console.log(await command(process.env));
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.log(`::error title=The dev site::${error.message}`);
    process.exit(1);
  }
}
