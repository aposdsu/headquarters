// Every version runs on a dev site before it goes live: main builds the dev
// site, a check runs there, and only then does the live site move to that commit.
//
// GitHub, Vercel's deploy hook and both sites are stand-ins behind fetch, so
// nothing reaches a real service. No YAML parser is installed as a direct
// dependency, so the workflow is read as text.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The live site's version answer must not need the database.
vi.mock("../../server/db/index.ts", () => ({
  schema: {},
  getDb: () => {
    throw new Error("The database was asked.");
  },
}));

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (rel: string) =>
  readFileSync(path.join(ROOT, rel), "utf8").replaceAll("\r\n", "\n");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// The app.

const DEV_ENV = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "main" };

describe("which site this is", () => {
  it("Confirm only the preview of main itself counts as the dev site", async () => {
    const { siteOf } = await import("../../server/site.ts");
    expect(siteOf({ VERCEL_ENV: "production" })).toBe("live");
    expect(siteOf(DEV_ENV)).toBe("dev");
    for (const env of [
      { ...DEV_ENV, VERCEL_GIT_COMMIT_REF: "feat/something" },
      // A pull request from a fork whose branch is called main.
      { ...DEV_ENV, VERCEL_GIT_PULL_REQUEST_ID: "12" },
      { ...DEV_ENV, PREVIEW_DATABASE: "preview_12" },
      { VERCEL_GIT_COMMIT_REF: "main" },
      {},
    ]) {
      expect(siteOf(env), JSON.stringify(env)).toBe("other");
    }
  });

  it("Confirm the dev site has its own database and the live site keeps its own", async () => {
    const { databaseAddress } = await import("../../server/db/address.ts");
    const address =
      "postgres://made-up:made-up@db.example/shared?sslmode=require";
    expect(databaseAddress(address, DEV_ENV)).toBe(
      address.replace("/shared?", "/dev_site?"),
    );
    expect(databaseAddress(address, { VERCEL_ENV: "production" })).toBe(
      address,
    );
  });

  const GOOGLE_KEYS = [
    "GOOGLE_INTERNAL_CLIENT_SECRET",
    "GOOGLE_MEMBERS_CLIENT_SECRET",
    "GOOGLE_API_KEY",
  ];
  const VALUE = "made-up-value-never-shown";

  async function startupError(env: Record<string, string | undefined>) {
    const { checkTestSettings } =
      await import("../../server/features/startup.ts");
    try {
      checkTestSettings(env);
    } catch (error) {
      return (error as Error).message;
    }
    return null;
  }

  it("Confirm the dev site won't start with a key that reaches a real service", async () => {
    const refused: [string, Record<string, string>][] = [
      ...[...GOOGLE_KEYS, "GITHUB_APP_PRIVATE_KEY"].flatMap(
        (name): [string, Record<string, string>][] => {
          const url = name.startsWith("GITHUB")
            ? "GITHUB_TEST_URL"
            : "GOOGLE_TEST_URL";
          return [
            [name, {}],
            [name, { APP_TEST_PAGES: "1" }],
            [name, { [url]: "http://mock.example" }],
          ];
        },
      ),
      ["QSTASH_TOKEN", { APP_TEST_PAGES: "1" }],
      ["VAPID_PRIVATE_KEY", { APP_TEST_PAGES: "1" }],
    ];
    for (const [name, extra] of refused) {
      const message = await startupError({
        ...DEV_ENV,
        ...extra,
        [name]: VALUE,
      });
      expect(message ?? "it started", JSON.stringify(extra)).toContain(name);
      expect(message).not.toContain(VALUE);
    }
  });

  it("Confirm the dev site starts with keys for mocks, and other previews aren't checked", async () => {
    const { siteOf } = await import("../../server/site.ts");
    const mocked = {
      ...DEV_ENV,
      APP_TEST_PAGES: "1",
      GOOGLE_TEST_URL: "http://mock.example",
      GITHUB_TEST_URL: "http://mock.example",
      ...Object.fromEntries(
        [...GOOGLE_KEYS, "GITHUB_APP_PRIVATE_KEY"].map((k) => [k, VALUE]),
      ),
    };
    expect(siteOf(mocked)).toBe("dev");
    expect(await startupError(mocked)).toBeNull();
    const preview = {
      ...DEV_ENV,
      VERCEL_GIT_COMMIT_REF: "feat/something",
      QSTASH_TOKEN: VALUE,
      VAPID_PRIVATE_KEY: VALUE,
      GOOGLE_API_KEY: VALUE,
    };
    expect(siteOf(preview)).toBe("other");
    expect(await startupError(preview)).toBeNull();
  });

  it("Confirm the live site's build fails when a test-only setting is set", () => {
    const root = mkdtempSync(path.join(tmpdir(), "live-build-"));
    const settings = [
      "GOOGLE_TEST_URL",
      "GITHUB_TEST_URL",
      "NEON_API_URL",
      "R2_TEST_URL",
      "LINK_TEST_ADDRESS",
      "APP_TEST_PAGES",
      "APP_SWITCHES",
    ];
    const clean: NodeJS.ProcessEnv = {
      ...process.env,
      VERCEL_ENV: "production",
    };
    for (const name of settings) delete clean[name];
    const build = (extra: Record<string, string>) =>
      spawnSync(
        process.execPath,
        ["scripts/check-live-build.ts", "--root", root],
        { cwd: ROOT, env: { ...clean, ...extra }, encoding: "utf8" },
      );
    try {
      const none = build({});
      expect(none.status, none.stderr).toBe(0);
      for (const name of settings) {
        const result = build({ [name]: "1" });
        expect(result.status, name).toBe(1);
        expect(result.stdout + result.stderr).toContain(name);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("Confirm the live site says which commit it runs without touching the database", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "c".repeat(40));
    const route = await import("../../app/api/version/route.ts");
    const get = route.GET as (request: Request) => Response | Promise<Response>;
    const response = await get(new Request("https://app.example/api/version"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      site: "live",
      commit: "c".repeat(40),
    });
  });
});

// The script that waits for the dev site and moves the live site.

const OLD = "1".repeat(40);
const SHA = "2".repeat(40);
const NEWER = "3".repeat(40);
/** A commit made from OLD that never reached main. */
const SIDE = "4".repeat(40);
const PARENT: Record<string, string> = {
  [SHA]: OLD,
  [NEWER]: SHA,
  [SIDE]: OLD,
};

const REPO = "made-up/repository";
const DEV_URL = "https://app-git-main-team.vercel.app";
const BUILD_URL = "https://app-abc123-team.vercel.app";
const LIVE_URL = "https://app.example";
const HOOK =
  "https://api.vercel.com/v1/integrations/deploy/made-up-hook-secret";
const BYPASS = "made-up-bypass";
const ENV = {
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_REPOSITORY: REPO,
  GITHUB_SHA: SHA,
  GITHUB_TOKEN: "made-up-token",
  DEV_SITE_URL: DEV_URL,
  VERCEL_BYPASS_SECRET: BYPASS,
  LIVE_SITE_URL: LIVE_URL,
  DEPLOY_HOOK_URL: HOOK,
};
const quick = { tries: 3, pauseMs: 0 };

type Answer = { site: string; commit: string; url?: string };
const dev = (commit: string, url = BUILD_URL): Answer => ({
  site: "dev",
  commit,
  url,
});
const live = (commit: string): Answer => ({ site: "live", commit });

/** GitHub, the two sites and the deploy hook, as far as the script asks them. */
let world: {
  main: string;
  live: string;
  /** The Vercel build's status on a commit, when it has one. */
  build?: string;
  /** What each site answers in turn; the last one repeats. */
  devSays: Answer[];
  liveSays: Answer[];
  /** What the live site answers once the hook has been called. */
  afterHook?: Answer[];
  signIn: boolean;
  hookStatus: number | "unreachable";
};
let hooks: number;
let patches: unknown[];
let bypasses: (string | null)[];

function history(commit: string): string[] {
  return PARENT[commit] ? [commit, ...history(PARENT[commit])] : [commit];
}

function compare(base: string, head: string) {
  const named = (ref: string) =>
    ref === "main" ? world.main : ref === "live" ? world.live : ref;
  const [a, b] = [named(base), named(head)];
  if (a === b) return "identical";
  if (history(b).includes(a)) return "ahead";
  return history(a).includes(b) ? "behind" : "diverged";
}

const next = (answers: Answer[]) =>
  Response.json(answers.length > 1 ? answers.shift() : answers[0]);

async function answer(input: string | URL | Request, init: RequestInit = {}) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (request.url === HOOK) {
    expect(request.method).toBe("POST");
    hooks += 1;
    if (world.hookStatus === "unreachable")
      throw new TypeError(`fetch failed: ${HOOK}`);
    if (world.afterHook) world.liveSays = world.afterHook;
    return Response.json({ job: {} }, { status: world.hookStatus });
  }
  if (url.origin === DEV_URL && url.pathname === "/api/version") {
    bypasses.push(request.headers.get("x-vercel-protection-bypass"));
    if (!world.signIn) return next(world.devSays);
    const location = "https://vercel.com/sso-api?url=made-up";
    if (init.redirect === "manual")
      return new Response(null, { status: 307, headers: { location } });
    if (init.redirect === "error") throw new TypeError("unexpected redirect");
    return new Response("<html>Log in to Vercel</html>", {
      headers: { "content-type": "text/html" },
    });
  }
  if (url.origin === LIVE_URL && url.pathname === "/api/version")
    return next(world.liveSays);
  if (url.host !== "api.github.com") throw new Error(`Asked ${url.origin}`);

  const what = decodeURIComponent(url.pathname).replace(`/repos/${REPO}/`, "");
  const range = what.match(/^compare\/(.+)\.\.\.(.+)$/);
  if (range) return Response.json({ status: compare(range[1], range[2]) });
  if (what === "git/ref/heads/main")
    return Response.json({ object: { sha: world.main } });
  if (what === "git/ref/heads/live")
    return Response.json({ object: { sha: world.live } });
  if (what === "git/refs/heads/live" && request.method === "PATCH") {
    const body = (await request.json()) as { sha: string };
    patches.push(body);
    world.live = body.sha;
    return Response.json({ object: { sha: world.live } });
  }
  if (/^commits\/[^/]+\/status$/.test(what)) {
    return Response.json({
      statuses: world.build ? [{ context: "Vercel", state: world.build }] : [],
    });
  }
  return Response.json({ message: "Not Found" }, { status: 404 });
}

const script = () => import("../../scripts/dev-site.ts");

beforeEach(() => {
  world = {
    main: SHA,
    live: OLD,
    devSays: [dev(SHA)],
    liveSays: [live(OLD)],
    signIn: false,
    hookStatus: 201,
  };
  hooks = 0;
  patches = [];
  bypasses = [];
  vi.stubGlobal("fetch", vi.fn(answer));
});

describe("waiting for the dev site", () => {
  it("Confirm the check waits until the dev site runs the new commit", async () => {
    const { waitForDevSite } = await script();
    world.devSays = [dev(OLD), dev(SHA)];
    expect(await waitForDevSite(ENV, quick)).toEqual({
      state: "dev",
      url: BUILD_URL,
    });
    expect(bypasses).toEqual([BYPASS, BYPASS]);
  });

  it("Confirm a build address anywhere else is refused", async () => {
    const { waitForDevSite, Stop } = await script();
    for (const url of [
      "https://elsewhere.example",
      "https://app-abc123-team.vercel.app.elsewhere.example",
    ]) {
      world.devSays = [dev(SHA, url)];
      await expect(waitForDevSite(ENV, quick), url).rejects.toThrow(Stop);
    }
  });

  it("Confirm nothing is moved while main still updates the live site by itself", async () => {
    const { waitForDevSite } = await script();
    world.devSays = [live(SHA)];
    expect(await waitForDevSite(ENV, quick)).toEqual({ state: "live" });
  });

  it("Confirm a commit that a newer one has overtaken is left to the newer one", async () => {
    const { waitForDevSite } = await script();
    world.main = NEWER;
    world.devSays = [dev(NEWER)];
    expect(await waitForDevSite(ENV, quick)).toEqual({ state: "replaced" });
    world.devSays = [dev(OLD)];
    world.build = "failure";
    expect(await waitForDevSite(ENV, quick)).toEqual({ state: "replaced" });
  });

  it("Confirm a failed build of the newest commit stops the release", async () => {
    const { waitForDevSite, Stop } = await script();
    world.devSays = [dev(OLD)];
    for (const state of ["failure", "error"]) {
      world.build = state;
      await expect(waitForDevSite(ENV, quick), state).rejects.toThrow(Stop);
    }
  });

  it("Confirm a dev site that can't be checked stops the release", async () => {
    const { waitForDevSite, Stop } = await script();
    world.devSays = [dev(OLD)];
    world.build = "pending";
    await expect(waitForDevSite(ENV, quick), "never").rejects.toThrow(Stop);
    world.devSays = [{ site: "other", commit: SHA }];
    await expect(waitForDevSite(ENV, quick), "other").rejects.toThrow(Stop);
    world.devSays = [dev(SHA)];
    await expect(
      waitForDevSite({ ...ENV, VERCEL_BYPASS_SECRET: "" }, quick),
      "no secret",
    ).rejects.toThrow(Stop);
    world.signIn = true;
    await expect(waitForDevSite(ENV, quick), "sign-in").rejects.toThrow(Stop);
  });
});

describe("moving the live site", () => {
  it("Confirm the live branch moves forward to the commit that passed, never by force", async () => {
    const { moveLive } = await script();
    expect(await moveLive(ENV)).toBe("moved");
    expect(patches).toEqual([{ sha: SHA, force: false }]);
  });

  it("Confirm the live branch never goes back to an older commit", async () => {
    const { moveLive } = await script();
    world.main = NEWER;
    for (const at of [SHA, NEWER]) {
      world.live = at;
      expect(await moveLive(ENV)).toBe("already");
    }
    expect(patches).toEqual([]);
  });

  it("Confirm the live branch stays put when it has diverged or the commit isn't on main", async () => {
    const { moveLive, Stop } = await script();
    world.live = SIDE;
    await expect(moveLive(ENV), "diverged").rejects.toThrow(Stop);
    world.live = OLD;
    await expect(
      moveLive({ ...ENV, GITHUB_SHA: SIDE }),
      "not on main",
    ).rejects.toThrow(Stop);
    expect(patches).toEqual([]);
  });

  it("Confirm the live site is published once and waited for until it runs the commit", async () => {
    const { goLive } = await script();
    world.afterHook = [live(OLD), live(SHA)];
    await goLive(ENV, quick);
    expect(hooks).toBe(1);
    expect(world.liveSays).toEqual([live(SHA)]);
  });

  it("Confirm a live site already on this commit or a newer one isn't published again", async () => {
    const { goLive } = await script();
    world.main = NEWER;
    for (const commit of [SHA, NEWER]) {
      world.liveSays = [live(commit)];
      await goLive(ENV, quick);
    }
    expect(hooks).toBe(0);
  });

  it("Confirm a live site that doesn't update is reported without giving away the hook", async () => {
    const { goLive, Stop } = await script();
    for (const status of [201, 500, "unreachable"] as const) {
      world.hookStatus = status;
      const error = await goLive(ENV, quick).then(
        () => null,
        (thrown: Error) => thrown,
      );
      expect(error, String(status)).toBeInstanceOf(Stop);
      expect(`${error?.message} ${String(error?.cause)}`).not.toContain(
        "made-up-hook-secret",
      );
    }
  });
});

// The workflow and the host's settings.

const WORKFLOW = ".github/workflows/dev-site.yml";

/** The lines under `key:` that are indented further than the key itself. */
function block(text: string, key: string, indent: number) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) =>
    new RegExp(`^ {${indent}}${key}:`).test(line),
  );
  if (start < 0) return "";
  let end = start + 1;
  while (
    end < lines.length &&
    (!lines[end].trim() || lines[end].search(/\S/) > indent)
  )
    end += 1;
  return lines.slice(start, end).join("\n");
}

function workflow() {
  const text = read(WORKFLOW).replace(/^\s*#.*\n/gm, "");
  const [head, body = ""] = text.split(/^jobs:\s*$/m);
  const jobs = body.split(/^(?= {2}[\w-]+:)/m).flatMap((chunk) => {
    const id = chunk.match(/^ {2}([\w-]+):/)?.[1];
    if (!id) return [];
    const needs = block(chunk, "needs", 4)
      .replace("needs:", "")
      .match(/[\w-]+/g);
    return [
      {
        id,
        text: chunk,
        name: chunk.match(/^ {4}name:\s*["']?([^"'\n]+)/m)?.[1].trim(),
        needs: needs ?? [],
        when: block(chunk, "if", 4),
      },
    ];
  });
  return { text, head, jobs };
}

describe("the dev site's workflow", () => {
  it("Confirm the release starts only from a push to main, when switched on, one at a time", () => {
    const { text, head, jobs } = workflow();
    const on = block(head, "on", 0);
    expect([...on.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1])).toEqual([
      "push",
    ]);
    expect(on).toMatch(
      /branches:\s*(\[\s*["']?main["']?\s*\]|\n\s*- ["']?main["']?\s*$)/,
    );
    expect(text).not.toMatch(
      /pull_request|workflow_dispatch|repository_dispatch/,
    );

    expect(jobs.length).toBeGreaterThan(0);
    const gated = (id: string): boolean => {
      const job = jobs.find((one) => one.id === id)!;
      if (/vars\.DEV_SITE\s*==\s*'on'/.test(job.when)) return true;
      // A job whose needs were all skipped is skipped too, unless it insists.
      return (
        !/always\(\)|cancelled\(\)/.test(job.when) &&
        job.needs.length > 0 &&
        job.needs.every(gated)
      );
    };
    for (const job of jobs) expect(gated(job.id), job.id).toBe(true);
    // Running only the failed jobs again skips the ones they need, so a job
    // that changes something asks for the switch itself.
    const changing = jobs.filter((job) =>
      /contents:\s*write|DEPLOY_HOOK_URL/.test(job.text),
    );
    expect(changing.length).toBeGreaterThanOrEqual(2);
    for (const job of changing)
      expect(job.when, job.id).toMatch(/vars\.DEV_SITE\s*==\s*'on'/);

    // Every waiting run is kept, so running an old one again can't push the
    // newest landing out of the queue.
    expect(block(head, "concurrency", 0)).toMatch(/^ +queue:\s*max\s*$/m);
    expect(text).not.toMatch(/cancel-in-progress:\s*(true|\$\{\{)/);
  });

  it("Confirm only the job after a passing check can move the live branch", () => {
    const { text, head, jobs } = workflow();
    expect(block(head, "permissions", 0).trim()).toMatch(
      /^permissions:\s*(\{\s*\}|\n\s+contents:\s*read)$/,
    );
    expect(text).not.toContain("write-all");
    const check = jobs.find(
      (job) => job.id === "dev-site-check" || job.name === "dev-site-check",
    );
    expect(check, "a job named dev-site-check").toBeDefined();

    const writers = jobs.filter((job) => /contents:\s*write/.test(job.text));
    expect(writers).toHaveLength(1);
    const [mover] = writers;
    expect(mover.needs).toContain(check!.id);
    if (/always\(\)|failure\(\)|cancelled\(\)/.test(mover.when))
      expect(mover.when).toContain(`needs.${check!.id}.result == 'success'`);
    expect(head + mover.text).not.toContain("secrets.");
    expect(mover.text).not.toMatch(
      /\b(pnpm|npm|yarn|bun)\s+(install|i|ci|add)\b|uses:\s*\.\//,
    );
  });

  it("Confirm a failed release is reported", () => {
    const { jobs } = workflow();
    const reporters = jobs.filter((job) => /issues:\s*write/.test(job.text));
    expect(reporters.length).toBeGreaterThan(0);
    expect(
      reporters.some((job) => /failure/.test(job.when) && job.needs.length),
    ).toBe(true);
  });

  it("Confirm a push to the live branch publishes nothing by itself", () => {
    const { git } = JSON.parse(read("vercel.json")) as {
      git: { deploymentEnabled: Record<string, boolean> };
    };
    expect(git.deploymentEnabled.live).toBe(false);
    expect(git.deploymentEnabled.main).not.toBe(false);
  });
});
