// Puts the messages service online at Cloudflare, or takes it back to the
// version before. The `messages` workflow runs this, one command to a step:
//
//   node scripts/messages-live.ts check           is everything there? changes nothing,
//                                                 and tells the workflow in `ready`
//   node scripts/messages-live.ts deploy dev      the previews' copy
//   node scripts/messages-live.ts deploy live     the live copy
//   node scripts/messages-live.ts back live [version]
//
// It reads its keys from the environment, under the names GitHub keeps them by,
// and prints none of them.

import { spawn } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { STATUS_PATH } from "../lib/messages/contract.ts";
import { callMessages } from "../server/messages/service.ts";
import {
  CONFIG,
  parseConfig,
  type Config,
  type CopySettings,
} from "./check-messages-classes.ts";

const SERVICE = fileURLToPath(new URL("../workers/messages/", import.meta.url));
const SHORTEST_SECRET = 32;
const LOAD_TEST = "messages-load-test";
/** The workflow's step that deploys the live copy, by its name there. */
export const LIVE_STEP = "Deploy the live copy";

export type Env = Record<string, string | undefined>;

export type Copy = {
  /** Its name in wrangler.jsonc; the live copy has none. */
  env: "" | "dev";
  worker: string;
  bucket: string;
  /** What GitHub calls its secret. */
  secretName: string;
  nextName: string;
};

/** Something is missing or went wrong, in words for whoever started the job. */
export class Stop extends Error {}

/** The accounts aren't set up yet, so there's nothing to deploy to. Not a failure. */
export class NotSetUp extends Stop {}

/** Both copies, the previews' first. */
export function copiesIn(config: Config): { dev: Copy; live: Copy } {
  const bucketOf = (settings: CopySettings | undefined) =>
    settings?.r2_buckets?.find(({ binding }) => binding === "FILES")
      ?.bucket_name;
  const live = bucketOf(config);
  const dev = bucketOf(config.env?.dev);
  // Wrangler only warns when a copy isn't in the file, and then uses the live
  // copy's settings for it.
  if (!live || !dev || live === dev) {
    throw new Stop(
      `${CONFIG} has to give the live copy and "dev" a FILES bucket each, and not the same one.`,
    );
  }
  return {
    dev: {
      env: "dev",
      worker: `${config.name}-dev`,
      bucket: dev,
      secretName: "MESSAGES_SECRET_DEV",
      nextName: "MESSAGES_SECRET_DEV_NEXT",
    },
    live: {
      env: "",
      worker: config.name,
      bucket: live,
      secretName: "MESSAGES_SECRET",
      nextName: "MESSAGES_SECRET_NEXT",
    },
  };
}

/** What's wrong with the keys, without looking anything up. */
export function secretProblems(
  env: Env,
  { dev, live }: Record<"dev" | "live", Copy>,
) {
  const problems: string[] = [];
  const missing = [
    "CLOUDFLARE_DEPLOY_TOKEN",
    live.secretName,
    dev.secretName,
  ].filter((name) => !env[name]);
  if (missing.length > 0) {
    problems.push(
      `Missing from the GitHub environment messages-live: ${missing.join(", ")}.`,
    );
  }
  if (!env.R2_ACCOUNT_ID)
    problems.push("Missing from the repository's secrets: R2_ACCOUNT_ID.");
  for (const { secretName, nextName } of [live, dev]) {
    for (const name of [secretName, nextName]) {
      if (env[name] && env[name].length < SHORTEST_SECRET)
        problems.push(`${name} needs at least ${SHORTEST_SECRET} characters.`);
    }
  }
  const own = (copy: Copy) =>
    [env[copy.secretName], env[copy.nextName]].filter(Boolean);
  if (own(live).some((secret) => own(dev).includes(secret))) {
    problems.push(
      "The live copy and the previews' copy have the same secret. Each needs its own, so a preview can never reach members' messages.",
    );
  }
  return problems;
}

// ---- Asking Cloudflare ----

/** `code` is Cloudflare's own number for what went wrong. */
type Reply = { status: number; code: number | undefined; result: unknown };

const NO_WORKER = [10007, 10090];
const NO_BUCKET = 10006;

export async function cloudflare(env: Env, what: string): Promise<Reply> {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.R2_ACCOUNT_ID}/${what}`,
    {
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_DEPLOY_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
    },
  ).catch(() => {
    throw new Stop(
      "Cloudflare didn't answer. If the steps above show a deploy or going back, it may have gone through: see in Cloudflare which version is running. Then try again.",
    );
  });
  const body = (await response.json().catch(() => null)) as {
    result?: unknown;
    errors?: { code: number }[];
  } | null;
  return {
    status: response.status,
    code: body?.errors?.[0]?.code,
    result: body?.result,
  };
}

export const unclear = (status: number) =>
  new Stop(
    `Cloudflare answered ${status} instead of saying what's online. If it's 401 or 403, CLOUDFLARE_DEPLOY_TOKEN has expired, was deleted, or can't edit Workers in this account.`,
  );

/** The version that's online, or null when this copy never was. */
async function onlineVersion(env: Env, { worker }: Copy) {
  const { status, code, result } = await cloudflare(
    env,
    `workers/scripts/${worker}/deployments`,
  );
  if (NO_WORKER.includes(code ?? 0)) return null;
  if (status !== 200) throw unclear(status);
  // The first is the newest, and it's the one that's online.
  const { deployments } = result as {
    deployments: { versions: { version_id: string }[] }[];
  };
  return deployments[0]?.versions[0]?.version_id ?? null;
}

const NO_NAME =
  "The Cloudflare account has no workers.dev name yet. Open Workers & Pages in Cloudflare and pick one.";

/** The account's workers.dev name, or null when it has none. */
async function workersName(env: Env): Promise<string | null> {
  const { status, code, result } = await cloudflare(env, "workers/subdomain");
  if (NO_WORKER.includes(code ?? 0)) return null;
  if (status !== 200) throw unclear(status);
  return (result as { subdomain?: string } | null)?.subdomain || null;
}

export async function addressOf(env: Env, { worker }: Copy): Promise<string> {
  const name = await workersName(env);
  if (!name) throw new Stop(NO_NAME);
  return `https://${worker}.${name}.workers.dev`;
}

/** What GitHub knows about this repository's runs. */
async function askGitHub<T>(env: Env, what: string): Promise<T> {
  const response = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/${what}`,
    {
      headers: { Authorization: `Bearer ${env.GH_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
    },
  ).catch(() => null);
  if (!response?.ok) {
    throw new Stop(
      "GitHub didn't say how earlier runs ended. Nothing was changed. Try again.",
    );
  }
  return (await response.json()) as T;
}

/** Whether the load test has passed on Cloudflare, from GitHub's list of runs. */
async function loadTestPassed(env: Env): Promise<boolean> {
  const { workflow_runs: runs } = await askGitHub<{
    workflow_runs: { display_title: string }[];
  }>(
    env,
    `workflows/${LOAD_TEST}.yml/runs?branch=main&status=success&per_page=100`,
  );
  // The same workflow also has a run that only uses up a day's allowance.
  return runs.some(
    ({ display_title }) => display_title === `${LOAD_TEST} (load)`,
  );
}

/**
 * Whether an earlier run put the live copy online, from GitHub's list of runs.
 * Only for when Cloudflare can't be asked, because the key for that is gone.
 */
async function deployedBefore(env: Env): Promise<boolean> {
  const { workflow_runs: runs } = await askGitHub<{
    workflow_runs: { id: number }[];
  }>(env, "workflows/messages.yml/runs?branch=main&per_page=100");
  for (const { id } of runs) {
    // Every attempt: running a job again replaces what the newest one says.
    const { jobs } = await askGitHub<{
      jobs: { steps?: { name: string; conclusion: string | null }[] }[];
    }>(env, `runs/${id}/jobs?filter=all&per_page=100`);
    if (
      jobs.some(({ steps = [] }) =>
        steps.some(
          ({ name, conclusion }) =>
            name === LIVE_STEP && conclusion === "success",
        ),
      )
    )
      return true;
  }
  return false;
}

/**
 * Stops when something a deploy needs isn't there. Changes nothing. Until the
 * live copy has been online once, that only means the setup isn't finished.
 */
export async function check(
  env: Env,
  copies: Record<"dev" | "live", Copy>,
): Promise<string[]> {
  const problems = secretProblems(env, copies);
  // Without these two, Cloudflare can't be asked what's online.
  if (!env.CLOUDFLARE_DEPLOY_TOKEN || !env.R2_ACCOUNT_ID)
    throw new ((await deployedBefore(env)) ? Stop : NotSetUp)(
      problems.join("\n"),
    );

  const notes: string[] = [];
  const wasOnline = (await onlineVersion(env, copies.live)) !== null;
  if (!(await workersName(env))) problems.push(NO_NAME);
  for (const { bucket } of [copies.dev, copies.live]) {
    const { status, code } = await cloudflare(env, `r2/buckets/${bucket}`);
    if (code === NO_BUCKET) {
      problems.push(
        `The R2 bucket ${bucket} doesn't exist. Make it in Cloudflare, under R2, with public access off.`,
      );
    } else if (status !== 200) {
      notes.push(
        `The deploy key can't look at R2, so this can't tell whether the bucket ${bucket} is there. Cloudflare refuses the deploy if it isn't.`,
      );
    }
  }
  if (!wasOnline && !(await loadTestPassed(env))) {
    problems.push(
      `The live copy has never been online, and the load test hasn't passed on Cloudflare. Run Actions > ${LOAD_TEST} with "load" first.`,
    );
  }
  if (problems.length > 0)
    throw new (wasOnline ? Stop : NotSetUp)(problems.join("\n"));
  return notes;
}

// ---- Changing what's online ----

/** Runs Wrangler for one copy, and says how it ended. */
export type Wrangler = (args: string[]) => Promise<number>;

const wranglerWith =
  (env: Env): Wrangler =>
  (args) =>
    new Promise((resolve, reject) => {
      // Not the other keys: it runs other people's packages.
      const rest = Object.entries(env).filter(
        ([name]) =>
          !/^(MESSAGES_SECRET.*|GH_TOKEN|CLOUDFLARE_DEPLOY_TOKEN)$/.test(name),
      );
      spawn(
        process.execPath,
        ["node_modules/wrangler/bin/wrangler.js", ...args],
        {
          cwd: SERVICE,
          stdio: ["ignore", "inherit", "inherit"],
          env: {
            ...(Object.fromEntries(rest) as NodeJS.ProcessEnv),
            WRANGLER_HIDE_BANNER: "true",
            CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_DEPLOY_TOKEN,
            CLOUDFLARE_ACCOUNT_ID: env.R2_ACCOUNT_ID,
          },
        },
      )
        .once("error", reject)
        .once("exit", (code) => resolve(code ?? 1));
    });

/**
 * Whether the copy answers, and takes a call signed with the secret GitHub has.
 * The call only reads, and it starts the chapter's object, so one that can't
 * start is found here. A new address can take minutes to work.
 */
async function answers(
  env: Env,
  copy: Copy,
  tries = 36,
  pauseMs = 5_000,
): Promise<{ address: string; why: string | null }> {
  const address = await addressOf(env, copy);
  let why = "";
  for (let i = 0; i < tries; i += 1) {
    if (i > 0) await wait(pauseMs);
    try {
      const status = await fetch(address + STATUS_PATH, {
        headers: { "User-Agent": "app-hq" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!status.ok) throw new Error(`It answered with ${status.status}.`);
      await callMessages(
        { address, secrets: { current: env[copy.secretName]! } },
        "versions",
        { body: { chats: [] } },
      );
      return { address, why: null };
    } catch (error) {
      why = (error as Error).message;
    }
  }
  return { address, why };
}

export type Patience = { tries?: number; pauseMs?: number };

export async function deploy(
  env: Env,
  copy: Copy,
  wrangler: Wrangler = wranglerWith(env),
  { tries, pauseMs }: Patience = {},
): Promise<string> {
  const { worker } = copy;
  const secrets: Record<string, string> = {
    MESSAGES_SECRET: env[copy.secretName]!,
  };
  const next = env[copy.nextName];
  if (next) secrets.MESSAGES_SECRET_NEXT = next;

  // A deploy keeps every secret it isn't sent, so one taken out of GitHub has to
  // be deleted. Before the deploy, so that going back doesn't bring it back.
  if (!next && (await onlineVersion(env, copy)) !== null) {
    const { status, result } = await cloudflare(
      env,
      `workers/scripts/${worker}/secrets`,
    );
    if (status !== 200) throw unclear(status);
    if (
      (result as { name: string }[]).some(
        ({ name }) => name === "MESSAGES_SECRET_NEXT",
      ) &&
      (await wrangler([
        "secret",
        "delete",
        "MESSAGES_SECRET_NEXT",
        `--env=${copy.env}`,
      ])) !== 0
    ) {
      throw new Stop(
        `${worker} still has the MESSAGES_SECRET_NEXT that GitHub no longer has, and it couldn't be deleted. Cloudflare's reason is above. The code that's online didn't change.`,
      );
    }
  }

  const before = await onlineVersion(env, copy);
  const folder = mkdtempSync(path.join(env.RUNNER_TEMP ?? tmpdir(), "live-"));
  let code: number;
  try {
    const file = path.join(folder, "secrets.json");
    writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
    code = await wrangler([
      "deploy",
      `--env=${copy.env}`,
      `--secrets-file=${file}`,
      `--message=${env.GITHUB_SHA ?? "by hand"}`,
      // Otherwise its object may run the old code for 5 more minutes, and the
      // check below would pass without trying the new. The live copy waits, so
      // that open connections can stay.
      ...(copy.env === "dev"
        ? ["--durable-objects-code-update-mode=immediate"]
        : []),
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const after = await onlineVersion(env, copy);
  if (code !== 0) {
    throw new Stop(
      after === before
        ? `${worker} wasn't changed. ${before ? "The version from before is still running." : "It has never been online."} Cloudflare's reason is above. If it says a bucket wasn't found, make ${copy.bucket} in R2.`
        : `A new version of ${worker} is online, but the deploy didn't finish. The reason is above.`,
    );
  }
  const { address, why } = await answers(env, copy, tries, pauseMs);
  if (why !== null) {
    throw new Stop(
      `The new version of ${worker} is online at ${address} and doesn't work: ${why}${copy.env === "" ? " Going back is one run of this workflow: Actions > messages > Run workflow, with Use workflow from: main, and go-back." : " The live copy wasn't touched."}`,
    );
  }
  return `${worker} is online at ${address}, version ${after}.`;
}

export async function goBack(
  env: Env,
  copy: Copy,
  version: string | undefined,
  wrangler: Wrangler = wranglerWith(env),
  { tries, pauseMs }: Patience = {},
): Promise<string> {
  const { worker } = copy;
  if (version && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(version))
    throw new Stop(
      "That isn't a version's ID. Copy it from the list of versions.",
    );
  // From the version it went back to, the one before is the bad one.
  if (!version && Number(env.GITHUB_RUN_ATTEMPT) > 1)
    throw new Stop(
      "Nothing was changed. Running a go-back again could bring the bad version back. Look at which version is online, and start a new run if it still has to go back.",
    );
  const before = await onlineVersion(env, copy);
  if (before === null)
    throw new Stop(
      `${worker} has never been online, so there's nothing to go back to.`,
    );
  await wrangler(["versions", "list", `--env=${copy.env}`]);
  const code = await wrangler([
    "rollback",
    ...(version ? [version] : []),
    `--env=${copy.env}`,
    "--message=Went back by hand",
    // The bad version stops now, and not after 5 more minutes.
    "--durable-objects-code-update-mode=immediate",
  ]);
  const after = await onlineVersion(env, copy);
  if (after === before) {
    throw new Stop(
      `${worker} is still on version ${before}. ${code === 0 ? "That's the version you asked for." : "Cloudflare's reason is above. It can't go back to a version from before an object class was added, renamed or deleted: undo the change on main and deploy instead."}`,
    );
  }
  const { address, why } = await answers(env, copy, tries, pauseMs);
  if (why !== null) {
    throw new Stop(
      `${worker} went back from version ${before} to ${after}, and that one doesn't work at ${address}: ${why} A version keeps the secret it was deployed with, so one from before the secret was replaced can't be used. Undo the change on main and deploy instead.`,
    );
  }
  return `${worker} went back from version ${before} to ${after}. Stored messages weren't touched. Another go-back would return to ${before}: to go back further, give a version's ID.`;
}

/** Adds to one of the files GitHub reads after a step, when there is one. */
function tellGitHub(
  file: "GITHUB_OUTPUT" | "GITHUB_STEP_SUMMARY",
  text: string,
) {
  const at = process.env[file];
  if (at) appendFileSync(at, text);
}

/** Says whether there's something to deploy to. Not being set up is no failure. */
async function runCheck(copies: Record<"dev" | "live", Copy>) {
  try {
    for (const note of await check(process.env, copies))
      console.log(`::notice::${note}`);
  } catch (error) {
    if (!(error instanceof NotSetUp)) throw error;
    const missing = error.message.split("\n");
    for (const line of missing)
      console.log(
        `::warning title=Nothing was deployed: messages aren't set up yet::${line}`,
      );
    tellGitHub(
      "GITHUB_STEP_SUMMARY",
      `### Nothing was deployed\n\nThe messages service isn't set up yet. Still missing:\n\n${missing.map((line) => `- ${line}`).join("\n")}\n\nWhen that's done, run this workflow again with **deploy**.\n`,
    );
    tellGitHub("GITHUB_OUTPUT", "ready=false\n");
    return;
  }
  console.log("Everything this can look up is there.");
  tellGitHub("GITHUB_OUTPUT", "ready=true\n");
}

async function main([command, which, version]: string[]) {
  const copies = copiesIn(
    parseConfig(readFileSync(path.join(SERVICE, "wrangler.jsonc"), "utf8")),
  );
  const copy = which === "live" || which === "dev" ? copies[which] : undefined;
  if (command === "check") return runCheck(copies);
  if (!copy || (command !== "deploy" && command !== "back"))
    throw new Stop(
      "Say check, deploy dev, deploy live, back dev or back live.",
    );
  const done =
    command === "deploy"
      ? await deploy(process.env, copy)
      : await goBack(process.env, copy, version || undefined);
  console.log(done);
  tellGitHub("GITHUB_STEP_SUMMARY", `${done}\n\n`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    // One for each line: GitHub ends a message at the first line break.
    for (const line of error.message.split("\n"))
      console.error(`::error::${line}`);
    process.exitCode = 1;
  }
}
