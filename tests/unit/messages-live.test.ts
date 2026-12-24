import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkCall } from "../../lib/messages/sign.ts";
import { CONFIG, parseConfig } from "../../scripts/check-messages-classes.ts";
import {
  check,
  copiesIn,
  deploy,
  goBack,
  LIVE_STEP,
  NotSetUp,
  Stop,
  type Wrangler,
} from "../../scripts/messages-live.ts";

const LIVE = "app-messages";
const DEV = "app-messages-dev";
const secret = (letter: string) => letter.repeat(40);
const ENV = {
  CLOUDFLARE_DEPLOY_TOKEN: "made-up-token",
  R2_ACCOUNT_ID: "made-up-account",
  MESSAGES_SECRET: secret("l"),
  MESSAGES_SECRET_DEV: secret("d"),
  GITHUB_REPOSITORY: "made-up/repository",
  GITHUB_SHA: "abc123",
};
const V1 = "00000000-0000-4000-8000-000000000001";
const copies = copiesIn(parseConfig(readFileSync(CONFIG, "utf8")));
const quick = { tries: 2, pauseMs: 0 };

type Version = { id: string; secrets: Record<string, string>; works: boolean };

/** Cloudflare, GitHub and the deployed service, as far as the script asks them. */
let account: {
  keyWorks: boolean;
  subdomain: string | null;
  buckets: string[] | "can't look";
  loadTests: string[];
  /** How the step that deploys the live copy ended in earlier runs, the newest first. */
  liveSteps: string[];
  /** What was online, the newest first. */
  online: Record<string, Version[]>;
};
let calls: string[][];
let secretFiles: string[];

const json = (body: unknown, status = 200) => Response.json(body, { status });
const refused = (status: number, code: number) =>
  json({ success: false, errors: [{ code }], result: null }, status);

async function answer(input: string | URL | Request, init: RequestInit = {}) {
  const url = new URL(String(input));
  if (url.host === "api.github.com") {
    const [, run] = url.pathname.match(/\/runs\/(\d+)\/jobs$/) ?? [];
    if (run) {
      const conclusion = account.liveSteps[Number(run)];
      return json({ jobs: [{ steps: [{ name: LIVE_STEP, conclusion }] }] });
    }
    if (url.pathname.endsWith("/messages.yml/runs"))
      return json({
        workflow_runs: account.liveSteps.map((_, id) => ({ id })),
      });
    return json({
      workflow_runs: account.loadTests.map((display_title) => ({
        display_title,
      })),
    });
  }
  if (url.host === "api.cloudflare.com") {
    if (!account.keyWorks) return refused(403, 10000);
    const what = url.pathname.split("/made-up-account/")[1];
    const [, bucket] = what.match(/^r2\/buckets\/(.+)$/) ?? [];
    if (bucket) {
      if (account.buckets === "can't look") return refused(403, 10000);
      return account.buckets.includes(bucket)
        ? json({ result: { name: bucket } })
        : refused(404, 10006);
    }
    if (what === "workers/subdomain") {
      return account.subdomain
        ? json({ result: { subdomain: account.subdomain } })
        : refused(404, 10007);
    }
    const [, worker, list] =
      what.match(/^workers\/scripts\/([^/]+)\/(deployments|secrets)$/) ?? [];
    const versions = account.online[worker];
    if (!versions) return refused(404, 10007);
    return list === "secrets"
      ? json({
          result: Object.keys(versions[0].secrets).map((name) => ({ name })),
        })
      : json({
          result: {
            deployments: versions.map(({ id }) => ({
              versions: [{ version_id: id, percentage: 100 }],
            })),
          },
        });
  }
  const [worker] = url.host.split(".");
  const online = account.online[worker]?.[0];
  if (!online?.works) return new Response(null, { status: 503 });
  if (url.pathname === "/v1/status") return json({ ok: true });
  const signed = await checkCall(
    {
      current: online.secrets.MESSAGES_SECRET,
      next: online.secrets.MESSAGES_SECRET_NEXT,
    },
    { method: init.method!, path: url.pathname, body: String(init.body) },
    new Headers(init.headers),
    Date.now(),
  );
  return signed
    ? json({ send: [], unknown: [] })
    : new Response(null, { status: 401 });
}

/** Wrangler, which changes the pretend account. */
const wrangler =
  ({ fails = false, works = true } = {}): Wrangler =>
  async (args) => {
    calls.push(args);
    if (fails) return 1;
    const worker = args.includes("--env=dev") ? DEV : LIVE;
    const online = (account.online[worker] ??= []);
    if (args[0] === "secret") {
      const { [args[2]]: _gone, ...secrets } = online[0].secrets;
      online.unshift({ ...online[0], id: `without-${args[2]}`, secrets });
    }
    if (args[0] === "deploy") {
      const file = args
        .find((arg) => arg.startsWith("--secrets-file="))!
        .slice("--secrets-file=".length);
      secretFiles.push(file);
      online.unshift({
        id: `new-${online.length}`,
        secrets: {
          ...online[0]?.secrets,
          ...JSON.parse(readFileSync(file, "utf8")),
        },
        works,
      });
    }
    if (args[0] === "rollback") {
      const named = online.find(({ id }) => id === args[1]);
      const back = named ?? online[1];
      if (!back) return 1;
      online.unshift(back);
    }
    return 0;
  };

const version = (id: string, letter: string, works = true): Version => ({
  id,
  secrets: { MESSAGES_SECRET: secret(letter) },
  works,
});

beforeEach(() => {
  account = {
    keyWorks: true,
    subdomain: "made-up",
    buckets: ["app-messages-files", "app-messages-files-dev"],
    loadTests: ["messages-load-test (load)"],
    liveSteps: [],
    online: {},
  };
  calls = [];
  secretFiles = [];
  vi.stubGlobal("fetch", vi.fn(answer));
});
afterEach(() => vi.unstubAllGlobals());

const stopped = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Stop);
  const { message } = error as Stop;
  for (const value of [ENV.MESSAGES_SECRET, ENV.MESSAGES_SECRET_DEV])
    expect(message).not.toContain(value);
  return message;
};

describe("checking before a deploy", () => {
  it("passes when everything is there", async () => {
    expect(await check(ENV, copies)).toEqual([]);
  });

  it("names every missing key at once", async () => {
    const message = await stopped(check({}, copies));
    for (const name of [
      "CLOUDFLARE_DEPLOY_TOKEN",
      "MESSAGES_SECRET",
      "MESSAGES_SECRET_DEV",
      "R2_ACCOUNT_ID",
    ])
      expect(message).toContain(name);
  });

  it("tells a deploy key that's gone from one that was never there by earlier runs", async () => {
    const env = { ...ENV, CLOUDFLARE_DEPLOY_TOKEN: "" };
    const thrown = () => check(env, copies).catch((error: unknown) => error);
    account.liveSteps = ["skipped", "failure"];
    expect(await thrown()).toBeInstanceOf(NotSetUp);
    account.liveSteps = ["skipped", "success"];
    expect(await thrown()).not.toBeInstanceOf(NotSetUp);
    // Renamed there, the step would never be found.
    expect(readFileSync(".github/workflows/messages.yml", "utf8")).toContain(
      `- name: ${LIVE_STEP}\n        id: live\n`,
    );
  });

  it("stops when the two copies share a secret, the next one included", async () => {
    for (const env of [
      { ...ENV, MESSAGES_SECRET_DEV: ENV.MESSAGES_SECRET },
      { ...ENV, MESSAGES_SECRET_DEV_NEXT: ENV.MESSAGES_SECRET },
    ])
      expect(await stopped(check(env, copies))).toContain("the same secret");
  });

  it("stops on a secret that's too short", async () => {
    const env = { ...ENV, MESSAGES_SECRET_NEXT: "short" };
    expect(await stopped(check(env, copies))).toContain("MESSAGES_SECRET_NEXT");
  });

  it("names a bucket that isn't there", async () => {
    account.buckets = ["app-messages-files-dev"];
    const message = await stopped(check(ENV, copies));
    expect(message).toContain("bucket app-messages-files doesn't exist");
    expect(message).not.toContain("app-messages-files-dev");
  });

  it("goes on, and says so, when the key can't look at buckets", async () => {
    account.buckets = "can't look";
    expect(await check(ENV, copies)).toHaveLength(2);
  });

  it("asks for a workers.dev name when the account has none", async () => {
    account.subdomain = null;
    expect(await stopped(check(ENV, copies))).toContain("workers.dev name");
  });

  it("doesn't take a refused key for a service that isn't online", async () => {
    account.keyWorks = false;
    expect(await stopped(check(ENV, copies))).toContain(
      "CLOUDFLARE_DEPLOY_TOKEN",
    );
  });

  it("wants a load test that passed before the first deploy, and not after", async () => {
    account.loadTests = ["messages-load-test (limits)"];
    expect(await stopped(check(ENV, copies))).toContain("load test");
    account.online[LIVE] = [version(V1, "l")];
    expect(await check(ENV, copies)).toEqual([]);
  });
});

describe("deploying a copy", () => {
  it("sends each copy its own secret in a file that's gone afterwards", async () => {
    await deploy(ENV, copies.dev, wrangler(), quick);
    await deploy(ENV, copies.live, wrangler(), quick);
    expect(account.online[DEV][0].secrets.MESSAGES_SECRET).toBe(secret("d"));
    expect(account.online[LIVE][0].secrets.MESSAGES_SECRET).toBe(secret("l"));
    expect(calls.flat().join()).not.toContain(secret("d"));
    expect(calls.flat().join()).not.toContain(secret("l"));
    expect(secretFiles).toHaveLength(2);
    for (const file of secretFiles) expect(existsSync(file)).toBe(false);
  });

  it("says the old version is still running when Cloudflare refuses the new one", async () => {
    account.online[LIVE] = [version(V1, "l")];
    const message = await stopped(
      deploy(ENV, copies.live, wrangler({ fails: true }), quick),
    );
    expect(message).toContain("still running");
    expect(account.online[LIVE][0].id).toBe(V1);
  });

  it("stops when the new version doesn't work, so the live copy isn't reached", async () => {
    const message = await stopped(
      deploy(ENV, copies.dev, wrangler({ works: false }), quick),
    );
    expect(message).toContain("The live copy wasn't touched");
  });

  it("sends the next secret while there is one, and deletes it once there isn't", async () => {
    const replacing = { ...ENV, MESSAGES_SECRET_NEXT: secret("n") };
    await deploy(replacing, copies.live, wrangler(), quick);
    expect(account.online[LIVE][0].secrets.MESSAGES_SECRET_NEXT).toBe(
      secret("n"),
    );
    await deploy(ENV, copies.live, wrangler(), quick);
    expect(account.online[LIVE][0].secrets).toEqual({
      MESSAGES_SECRET: secret("l"),
    });
    // Deleted first, so the version before the deploy doesn't have it either.
    await goBack(ENV, copies.live, undefined, wrangler(), quick);
    expect(account.online[LIVE][0].secrets).toEqual({
      MESSAGES_SECRET: secret("l"),
    });
  });
});

describe("going back", () => {
  it("brings back the version before, or the one that's named", async () => {
    account.online[LIVE] = [
      version("bad", "l", false),
      version("good", "l"),
      version(V1, "l"),
    ];
    expect(
      await goBack(ENV, copies.live, undefined, wrangler(), quick),
    ).toContain("from version bad to good");
    expect(await goBack(ENV, copies.live, V1, wrangler(), quick)).toContain(
      `to ${V1}`,
    );
  });

  it("isn't done a second time by running the same run again", async () => {
    account.online[LIVE] = [version("good", "l"), version("bad", "l", false)];
    const again = { ...ENV, GITHUB_RUN_ATTEMPT: "2" };
    expect(
      await stopped(goBack(again, copies.live, undefined, wrangler(), quick)),
    ).toContain("Nothing was changed");
    expect(calls).toEqual([]);
  });

  it("stops when there's nothing to go back to", async () => {
    expect(
      await stopped(goBack(ENV, copies.live, undefined, wrangler(), quick)),
    ).toContain("never been online");
    account.online[LIVE] = [version(V1, "l")];
    expect(
      await stopped(goBack(ENV, copies.live, undefined, wrangler(), quick)),
    ).toContain(`still on version ${V1}`);
  });

  it("refuses a version that isn't an ID, and runs nothing", async () => {
    expect(
      await stopped(goBack(ENV, copies.live, "--name=x", wrangler(), quick)),
    ).toContain("isn't a version's ID");
    expect(calls).toEqual([]);
  });

  it("is red when the version it went back to has a secret from before", async () => {
    account.online[LIVE] = [version("new", "l"), version("old", "o")];
    expect(
      await stopped(goBack(ENV, copies.live, undefined, wrangler(), quick)),
    ).toContain("keeps the secret it was deployed with");
  });
});
