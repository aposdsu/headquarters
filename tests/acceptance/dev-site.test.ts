// Every version runs on a dev site before members get it: changes land on the
// branch `staging`, which builds the dev site, a check runs there, and only then
// does `main`, the production branch, move to that commit. Until the
// repository's default branch is `staging`, work lands on `main` and reaches
// members as before, and `staging` is only kept level with it.
//
// GitHub, Vercel's deploy hooks and both sites are stand-ins behind fetch, so
// nothing reaches a real service. No YAML parser is installed as a direct
// dependency, so the workflow is read as text.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

const DEV_ENV = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "staging" };

describe("which site this is", () => {
  it("Confirm only the preview of the branch staging itself counts as the dev site", async () => {
    const { siteOf } = await import("../../server/site.ts");
    expect(siteOf({ VERCEL_ENV: "production" })).toBe("live");
    expect(siteOf(DEV_ENV)).toBe("dev");
    for (const env of [
      { ...DEV_ENV, VERCEL_GIT_COMMIT_REF: "feat/something" },
      // A pull request from a fork whose branch is called staging.
      { ...DEV_ENV, VERCEL_GIT_PULL_REQUEST_ID: "12" },
      { ...DEV_ENV, PREVIEW_DATABASE: "preview_12" },
      // A preview of the production branch isn't the dev site.
      { ...DEV_ENV, VERCEL_GIT_COMMIT_REF: "main" },
      { ...DEV_ENV, VERCEL_GIT_COMMIT_REF: "live" },
      { VERCEL_GIT_COMMIT_REF: "staging" },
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

  it("Confirm the check that runs before landing starts the app as the dev site", async () => {
    const before = { ...process.env };
    try {
      vi.stubEnv("DEV_SITE_URL", "");
      vi.stubEnv("DATABASE_URL", "postgres://app:app@localhost:5432/app");
      vi.stubEnv(
        "DATABASE_URL_UNPOOLED",
        "postgres://app:app@localhost:5432/app",
      );
      const { default: config } =
        await import("../../playwright.dev-site.config.ts");
      const server = [config.webServer].flat()[0]!;
      const { siteOf } = await import("../../server/site.ts");
      expect(siteOf(server.env)).toBe("dev");
    } finally {
      // The config writes the site's settings into the environment.
      vi.unstubAllEnvs();
      for (const name of Object.keys(process.env))
        if (!(name in before)) delete process.env[name];
      Object.assign(process.env, before);
    }
  });
});

// The script that waits for the dev site, moves main, and keeps staging level.

const OLD = "1".repeat(40);
const SHA = "2".repeat(40);
const NEWER = "3".repeat(40);
/** A commit made from OLD that is on no other branch. */
const SIDE = "4".repeat(40);
const PARENT: Record<string, string> = {
  [SHA]: OLD,
  [NEWER]: SHA,
  [SIDE]: OLD,
};

const REPO = "made-up/repository";
const DEV_URL = "https://app-git-staging-team.vercel.app";
const BUILD_URL = "https://app-abc123-team.vercel.app";
const LIVE_URL = "https://app.example";
const HOOK =
  "https://api.vercel.com/v1/integrations/deploy/made-up-hook-secret";
const STAGING_HOOK =
  "https://api.vercel.com/v1/integrations/deploy/made-up-staging-secret";
const BYPASS = "made-up-bypass";
const MOVED_AT = "2026-01-02T10:00:00Z";
const ENV = {
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_REPOSITORY: REPO,
  GITHUB_SHA: SHA,
  GITHUB_TOKEN: "made-up-token",
  DEV_SITE_URL: DEV_URL,
  VERCEL_BYPASS_SECRET: BYPASS,
  LIVE_SITE_URL: LIVE_URL,
  DEPLOY_HOOK_URL: HOOK,
  STAGING_HOOK_URL: STAGING_HOOK,
  MOVED_AT,
};
const quick = { tries: 3, pauseMs: 0, startTries: 3, pushTries: 4 };

type Answer = { site: string; commit: string; url?: string };
const dev = (commit: string, url = BUILD_URL): Answer => ({
  site: "dev",
  commit,
  url,
});
const live = (commit: string): Answer => ({ site: "live", commit });
type Status = { context: string; state: string; created_at: string };
const status = (created_at: string, context = "Vercel"): Status => ({
  context,
  state: "pending",
  created_at,
});

/** GitHub, the two sites and the deploy hooks, as far as the script asks them. */
let world: {
  main: string;
  /** Null when there's no branch called staging. */
  staging: string | null;
  /** The files that differ between main and the commit. */
  files: string[];
  /** The Vercel build's state on a commit, when it has one. */
  build?: string;
  /** The statuses GitHub lists on the commit in turn; the last repeats. */
  statuses: Status[][];
  /** What each site answers in turn; the last one repeats. */
  devSays: Answer[];
  liveSays: Answer[];
  /** What each site answers once its hook has been called. */
  afterHook?: Answer[];
  afterStagingHook?: Answer[];
  signIn: boolean;
  hookStatus: number | "unreachable";
  dispatchStatus: number;
};
let hooks: number;
let stagingHooks: number;
/** Everything that asked GitHub to change something, in order. */
let writes: { method: string; path: string; body: unknown }[];
let bypasses: (string | null)[];

function history(commit: string): string[] {
  return PARENT[commit] ? [commit, ...history(PARENT[commit])] : [commit];
}

function compare(base: string, head: string) {
  const named = (ref: string) =>
    ref === "main" ? world.main : ref === "staging" ? world.staging! : ref;
  const [a, b] = [named(base), named(head)];
  if (a === b) return "identical";
  if (history(b).includes(a)) return "ahead";
  return history(a).includes(b) ? "behind" : "diverged";
}

const next = <T>(answers: T[]) =>
  Response.json(answers.length > 1 ? answers.shift() : answers[0]);

function hookAnswer() {
  if (world.hookStatus === "unreachable")
    throw new TypeError(`fetch failed: ${HOOK} ${STAGING_HOOK}`);
  return Response.json({ job: {} }, { status: world.hookStatus });
}

async function answer(input: string | URL | Request, init: RequestInit = {}) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (request.url === HOOK) {
    expect(request.method).toBe("POST");
    hooks += 1;
    if (world.afterHook) world.liveSays = world.afterHook;
    return hookAnswer();
  }
  if (request.url === STAGING_HOOK) {
    expect(request.method).toBe("POST");
    stagingHooks += 1;
    if (world.afterStagingHook) world.devSays = world.afterStagingHook;
    return hookAnswer();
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
  const missing = () =>
    Response.json({ message: "Not Found" }, { status: 404 });
  if (request.method !== "GET") {
    const body = (await request.json()) as { sha?: string };
    writes.push({ method: request.method, path: what, body });
    if (what === "actions/workflows/messages.yml/dispatches")
      return world.dispatchStatus === 204
        ? new Response(null, { status: 204 })
        : Response.json(
            { message: "Refused" },
            { status: world.dispatchStatus },
          );
    if (what === "git/refs/heads/main") world.main = body.sha!;
    else if (what === "git/refs/heads/staging") world.staging = body.sha!;
    else return missing();
    return Response.json({ object: { sha: body.sha } });
  }
  const range = what.match(/^compare\/(.+)\.\.\.(.+)$/);
  if (range)
    return Response.json({
      status: compare(range[1], range[2]),
      files: world.files.map((filename) => ({ filename })),
    });
  if (what === "git/ref/heads/main")
    return Response.json({ object: { sha: world.main } });
  if (what === "git/ref/heads/staging")
    return world.staging
      ? Response.json({ object: { sha: world.staging } })
      : missing();
  if (/^commits\/[^/]+\/statuses$/.test(what)) return next(world.statuses);
  if (/^commits\/[^/]+\/status$/.test(what))
    return Response.json({
      statuses: world.build ? [{ context: "Vercel", state: world.build }] : [],
    });
  return missing();
}

const script = () => import("../../scripts/dev-site.ts");

/** The error a call ends with, or null. Nothing in it may hold a hook. */
async function failure(call: Promise<unknown>) {
  const error = await call.then(
    () => null,
    (thrown: Error) => thrown,
  );
  expect(`${error?.message} ${String(error?.cause)}`).not.toMatch(
    /made-up-(hook|staging)-secret/,
  );
  return error;
}

beforeEach(() => {
  world = {
    main: OLD,
    staging: SHA,
    files: ["app/page.tsx"],
    statuses: [[]],
    devSays: [dev(SHA)],
    liveSays: [live(OLD)],
    signIn: false,
    hookStatus: 201,
    dispatchStatus: 204,
  };
  hooks = 0;
  stagingHooks = 0;
  writes = [];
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

  it("Confirm a staging build that says it's the live site stops the release", async () => {
    const { waitForDevSite, Stop } = await script();
    world.devSays = [live(SHA)];
    await expect(waitForDevSite(ENV, quick)).rejects.toThrow(Stop);
  });

  it("Confirm a commit that a newer one on staging has overtaken is left to the newer one", async () => {
    const { waitForDevSite } = await script();
    world.staging = NEWER;
    world.devSays = [dev(NEWER)];
    expect(await waitForDevSite(ENV, quick)).toEqual({ state: "replaced" });
    world.devSays = [dev(OLD)];
    world.build = "failure";
    expect(await waitForDevSite(ENV, quick)).toEqual({ state: "replaced" });
  });

  it("Confirm a failed build of the newest commit on staging stops the release", async () => {
    const { waitForDevSite, Stop } = await script();
    // main is behind, as it always is until a version passes.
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

const DISPATCH = {
  method: "POST",
  path: "actions/workflows/messages.yml/dispatches",
  body: { ref: "main", inputs: { do: "deploy" } },
};
const MOVE_MAIN = {
  method: "PATCH",
  path: "git/refs/heads/main",
  body: { sha: SHA, force: false },
};

describe("moving main to the version that passed", () => {
  it("Confirm main moves forward to the commit that passed on staging, never by force", async () => {
    const { moveMain } = await script();
    expect(await moveMain(ENV)).toBe("moved");
    expect(writes).toEqual([MOVE_MAIN]);
  });

  it("Confirm main never goes back to an older commit", async () => {
    const { moveMain } = await script();
    world.staging = NEWER;
    world.files = ["workers/messages/src/index.ts"];
    for (const at of [SHA, NEWER]) {
      world.main = at;
      expect(await moveMain(ENV)).toBe("already");
    }
    expect(writes).toEqual([]);
  });

  it("Confirm main stays put when it has diverged or the commit isn't on staging", async () => {
    const { moveMain, Stop } = await script();
    world.main = SIDE;
    await expect(moveMain(ENV), "diverged").rejects.toThrow(Stop);
    world.main = OLD;
    await expect(
      moveMain({ ...ENV, GITHUB_SHA: SIDE }),
      "not on staging",
    ).rejects.toThrow(Stop);
    expect(writes).toEqual([]);
  });

  it("Confirm moving main starts the messages service's deploy when the service changed", async () => {
    const { moveMain } = await script();
    for (const file of [
      "workers/messages/src/index.ts",
      "lib/messages/contract.ts",
      "lib/links/a/b.ts",
    ]) {
      world.main = OLD;
      world.files = ["app/page.tsx", file];
      writes = [];
      expect(await moveMain(ENV), file).toBe("moved");
      expect(writes, file).toEqual([MOVE_MAIN, DISPATCH]);
    }
  });

  it("Confirm moving main starts no messages deploy when the service didn't change", async () => {
    const { moveMain } = await script();
    world.files = [
      "app/page.tsx",
      "lib/clock.ts",
      "server/messages/address.ts",
      "content/lib/messages/notes.md",
      "workers/other/index.ts",
    ];
    expect(await moveMain(ENV)).toBe("moved");
    expect(writes).toEqual([MOVE_MAIN]);
  });

  it("Confirm a change too big for GitHub to list in full starts the messages deploy", async () => {
    const { moveMain } = await script();
    // GitHub lists at most 300 files of a comparison.
    for (const [count, expected] of [
      [299, [MOVE_MAIN]],
      [300, [MOVE_MAIN, DISPATCH]],
    ] as const) {
      world.main = OLD;
      world.files = Array.from({ length: count }, (_, i) => `app/${i}.ts`);
      writes = [];
      await moveMain(ENV);
      expect(writes, `${count} files`).toEqual(expected);
    }
  });

  it("Confirm a messages deploy that GitHub refuses says to run it by hand", async () => {
    const { moveMain, Stop } = await script();
    world.files = ["lib/messages/contract.ts"];
    for (const refused of [403, 404, 422]) {
      world.main = OLD;
      world.dispatchStatus = refused;
      const error = await failure(moveMain(ENV));
      expect(error, String(refused)).toBeInstanceOf(Stop);
      expect(error!.message).toMatch(/messages/i);
      expect(error!.message).toMatch(/by hand/i);
      expect(error!.message).toMatch(/deploy/i);
    }
  });
});

describe("publishing the version on main", () => {
  const built = (created = "2026-01-02T10:00:05Z") => [[status(created)]];

  it("Confirm a build that Vercel started by itself is waited for, and no second one is asked for", async () => {
    const { goLive } = await script();
    world.statuses = built();
    world.liveSays = [live(OLD), live(OLD), live(OLD), live(SHA)];
    await goLive(ENV, quick);
    expect(hooks).toBe(0);
    expect(world.liveSays).toEqual([live(SHA)]);
  });

  it("Confirm a build that starts a moment after main moved is still waited for", async () => {
    const { goLive } = await script();
    world.statuses = [[], [status(MOVED_AT)]];
    world.liveSays = [live(OLD), live(OLD), live(SHA)];
    await goLive(ENV, quick);
    expect(hooks).toBe(0);
  });

  it("Confirm the deploy hook is called once when Vercel starts no build", async () => {
    const { goLive } = await script();
    for (const [why, statuses] of [
      ["no status", []],
      // The dev site's build of the same commit, from before main moved.
      ["an earlier build", [status("2026-01-02T09:00:00Z")]],
      ["another check", [status("2026-01-02T10:00:05Z", "ci")]],
    ] as const) {
      hooks = 0;
      world.statuses = [[...statuses]];
      world.liveSays = [live(OLD)];
      world.afterHook = [live(OLD), live(SHA)];
      await goLive(ENV, quick);
      expect(hooks, why).toBe(1);
      expect(world.liveSays, why).toEqual([live(SHA)]);
    }
  });

  it("Confirm the deploy hook is called when it isn't known when main moved", async () => {
    const { goLive } = await script();
    world.statuses = built();
    world.afterHook = [live(SHA)];
    await goLive({ ...ENV, MOVED_AT: undefined }, quick);
    expect(hooks).toBe(1);
  });

  it("Confirm a build that started but never reaches the live site is asked for once more", async () => {
    const { goLive } = await script();
    world.statuses = built();
    world.afterHook = [live(OLD), live(SHA)];
    await goLive(ENV, quick);
    expect(hooks).toBe(1);
    expect(world.liveSays).toEqual([live(SHA)]);
  });

  it("Confirm a live site already on this commit or a newer one isn't published again", async () => {
    const { goLive } = await script();
    world.staging = NEWER;
    for (const commit of [SHA, NEWER]) {
      world.liveSays = [live(commit)];
      await goLive(ENV, quick);
    }
    expect(hooks).toBe(0);
  });

  it("Confirm a live site that doesn't update is reported, after one call to the hook, without giving it away", async () => {
    const { goLive, Stop } = await script();
    for (const statuses of [[[]], built()]) {
      for (const hookStatus of [201, 500, "unreachable"] as const) {
        hooks = 0;
        world.statuses = statuses;
        world.hookStatus = hookStatus;
        const error = await failure(goLive(ENV, quick));
        expect(error, String(hookStatus)).toBeInstanceOf(Stop);
        expect(hooks, String(hookStatus)).toBe(1);
      }
    }
  });
});

describe("keeping staging level with main before the switch", () => {
  it("Confirm nothing is written when there's no branch called staging", async () => {
    const { levelStaging } = await script();
    world.main = SHA;
    world.staging = null;
    expect(await levelStaging(ENV)).toBe("absent");
    expect(writes).toEqual([]);
  });

  it("Confirm staging moves forward to what landed on main, never by force", async () => {
    const { levelStaging } = await script();
    world.main = SHA;
    world.staging = OLD;
    expect(await levelStaging(ENV)).toBe("moved");
    expect(writes).toEqual([
      {
        method: "PATCH",
        path: "git/refs/heads/staging",
        body: { sha: SHA, force: false },
      },
    ]);
  });

  it("Confirm a staging that already has the commit is left alone", async () => {
    const { levelStaging } = await script();
    for (const at of [SHA, NEWER]) {
      world.staging = at;
      expect(await levelStaging(ENV)).toBe("already");
    }
    expect(writes).toEqual([]);
  });

  it("Confirm a staging with commits that main doesn't have is left alone and reported", async () => {
    const { levelStaging, Stop } = await script();
    world.main = SHA;
    world.staging = SIDE;
    await expect(levelStaging(ENV)).rejects.toThrow(Stop);
    expect(writes).toEqual([]);
  });

  it("Confirm a dev site that Vercel builds by itself isn't built a second time", async () => {
    const { showStaging } = await script();
    world.staging = NEWER;
    for (const commit of [SHA, NEWER]) {
      world.devSays = [dev(OLD), dev(commit)];
      expect(await showStaging({ ...ENV, STAGING_HOOK_URL: "" }, quick)).toBe(
        "built",
      );
    }
    expect(stagingHooks).toBe(0);
    expect(new Set(bypasses)).toEqual(new Set([BYPASS]));
  });

  it("Confirm a dev site that Vercel didn't build is built by its hook, once", async () => {
    const { showStaging } = await script();
    world.devSays = [dev(OLD)];
    world.afterStagingHook = [dev(OLD), dev(SHA)];
    expect(await showStaging(ENV, quick)).toBe("hooked");
    expect(stagingHooks).toBe(1);
    expect(hooks).toBe(0);
  });

  it("Confirm a dev site that never shows the commit is reported without giving away the hook", async () => {
    const { showStaging, Stop } = await script();
    world.devSays = [dev(OLD)];
    expect(
      await failure(showStaging({ ...ENV, STAGING_HOOK_URL: "" }, quick)),
      "no hook",
    ).toBeInstanceOf(Stop);
    for (const hookStatus of [201, 500, "unreachable"] as const) {
      stagingHooks = 0;
      world.hookStatus = hookStatus;
      expect(
        await failure(showStaging(ENV, quick)),
        String(hookStatus),
      ).toBeInstanceOf(Stop);
      expect(stagingHooks, String(hookStatus)).toBe(1);
    }
  });
});

/** Stands in for `fetch` in the command's own process: GitHub, from `ROUTES`. */
const PRELOAD = `
const routes = JSON.parse(process.env.ROUTES);
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const path = decodeURIComponent(url.pathname).replace("/repos/made-up/repository/", "");
  const found = routes[(init.method ?? "GET") + " " + path];
  return found
    ? Response.json(found)
    : Response.json({ message: "Not Found" }, { status: 404 });
};
`;

/** Runs one of the script's commands as a workflow step does. */
function command(name: string, routes: Record<string, unknown>) {
  const dir = mkdtempSync(path.join(tmpdir(), "dev-site-"));
  try {
    const preload = path.join(dir, "preload.mjs");
    const output = path.join(dir, "output");
    writeFileSync(preload, PRELOAD);
    writeFileSync(output, "");
    const result = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        `--import=${pathToFileURL(preload).href}`,
        "scripts/dev-site.ts",
        name,
      ],
      {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 25_000,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GITHUB_API_URL: ENV.GITHUB_API_URL,
          GITHUB_REPOSITORY: REPO,
          GITHUB_SHA: SHA,
          GITHUB_TOKEN: ENV.GITHUB_TOKEN,
          GITHUB_OUTPUT: output,
          ROUTES: JSON.stringify(routes),
        } as unknown as NodeJS.ProcessEnv,
      },
    );
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    return readFileSync(output, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("what the commands tell the next job", () => {
  it("Confirm moving main says when it moved", () => {
    const before = Date.now();
    const output = command("move", {
      [`GET compare/${SHA}...staging`]: { status: "identical" },
      "GET git/ref/heads/main": { object: { sha: OLD } },
      [`GET compare/${OLD}...${SHA}`]: { status: "ahead", files: [] },
      "PATCH git/refs/heads/main": { object: { sha: SHA } },
    });
    const at = output.match(/^moved_at=(\d{4}-\d\d-\d\dT[\d:.]+Z)$/m)?.[1];
    expect(at, output).toBeDefined();
    // GitHub's own times have no fraction of a second.
    expect(Date.parse(at!)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(at!)).toBeLessThanOrEqual(Date.now());
  }, 30_000);

  it("Confirm keeping staging level says what it did", () => {
    expect(command("level", {})).toMatch(/^result=absent$/m);
    expect(
      command("level", {
        "GET git/ref/heads/staging": { object: { sha: OLD } },
        [`GET compare/${SHA}...staging`]: { status: "behind" },
        [`GET compare/${OLD}...${SHA}`]: { status: "ahead" },
        [`GET compare/staging...${SHA}`]: { status: "ahead" },
        "PATCH git/refs/heads/staging": { object: { sha: SHA } },
      }),
    ).toMatch(/^result=moved$/m);
  }, 60_000);
});

// The workflow and the host's settings.

const WORKFLOW = ".github/workflows/dev-site.yml";
const STAGING_WORKFLOW = ".github/workflows/staging.yml";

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

function workflow(file = WORKFLOW) {
  const text = read(file).replace(/^\s*#.*\n/gm, "");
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

type Job = ReturnType<typeof workflow>["jobs"][number];
type Result = { result: string; outputs: Record<string, string> };
type Run = {
  event: string;
  ref: string;
  defaultBranch: string;
  devSite: string;
};

/** Whether GitHub would start a job, given how the ones it needs ended. */
function starts(job: Job, run: Run, needs: Record<string, Result>) {
  let expr = job.when
    .replace(/^\s*if:\s*([|>]-?)?/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\$\{\{(.*)\}\}$/, "$1")
    .trim();
  const results = job.needs.map((id) => needs[id]?.result ?? "skipped");
  if (!/\b(always|cancelled|success|failure)\s*\(/.test(expr))
    expr = expr ? `success() && (${expr})` : "success()";
  expr = expr
    .replaceAll("needs.*.result", "results")
    .replace(/\.([A-Za-z_]\w*(?:-\w+)+)/g, '["$1"]');
  const contexts = {
    always: () => true,
    cancelled: () => false,
    success: () => results.every((one) => one === "success"),
    failure: () => results.includes("failure"),
    contains: (value: string | string[], part: string) => value.includes(part),
    results,
    needs,
    vars: { DEV_SITE: run.devSite },
    github: {
      ref: run.ref,
      ref_name: run.ref.replace("refs/heads/", ""),
      event_name: run.event,
      event: { repository: { default_branch: run.defaultBranch } },
    },
  };
  return Boolean(
    new Function(...Object.keys(contexts), `return (${expr});`)(
      ...Object.values(contexts),
    ),
  );
}

/** Which jobs of a workflow run, when those that run end as `ends` says. */
function jobsThatRun(
  file: string,
  run: Run,
  ends: Record<string, Partial<Result>> = {},
) {
  const { jobs } = workflow(file);
  const done: Record<string, Result> = {};
  const ran: string[] = [];
  const finish = (job: Job) => {
    if (done[job.id]) return;
    for (const id of job.needs) finish(jobs.find((one) => one.id === id)!);
    if (!starts(job, run, done)) {
      done[job.id] = { result: "skipped", outputs: {} };
      return;
    }
    ran.push(job.id);
    done[job.id] = { result: "success", outputs: {}, ...ends[job.id] };
  };
  jobs.forEach(finish);
  return ran.sort();
}

const STAGING = "refs/heads/staging";
const MAIN = "refs/heads/main";
const SWITCH = ["", "off", "on", "hold"];
const passedAs = (state: string) => ({
  "dev-site-check": { outputs: { state } },
});

describe("the dev site's workflow", () => {
  it("Confirm the release starts from a push to staging or by hand, one at a time", () => {
    const { text, head } = workflow();
    const on = block(head, "on", 0);
    expect(
      [...on.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]).sort(),
    ).toEqual(["push", "workflow_dispatch"]);
    expect(on).toMatch(
      /branches:\s*(\[\s*["']?staging["']?\s*\]|\n\s*- ["']?staging["']?\s*$)/m,
    );
    expect(text).not.toMatch(/pull_request|repository_dispatch/);
    // Every waiting run is kept, so running an old one again can't push the
    // newest landing out of the queue.
    expect(block(head, "concurrency", 0)).toMatch(/^ +queue:\s*max\s*$/m);
    expect(text).not.toMatch(/cancel-in-progress:\s*(true|\$\{\{)/);
    expect(text).toContain(
      "https://headquarters-git-staging-kingsley-ramos-projects.vercel.app",
    );
    expect(text).not.toContain("-git-main-");
  });

  it("Confirm the check runs on staging when switched on, or when started by hand with the switch off", () => {
    for (const defaultBranch of ["main", "staging"])
      for (const devSite of SWITCH)
        for (const event of ["push", "workflow_dispatch"])
          for (const ref of [STAGING, MAIN, "refs/heads/feat/something"]) {
            const run = { event, ref, defaultBranch, devSite };
            expect(
              jobsThatRun(WORKFLOW, run, passedAs("dev")).includes(
                "dev-site-check",
              ),
              JSON.stringify(run),
            ).toBe(
              ref === STAGING &&
                (devSite === "on" || event === "workflow_dispatch"),
            );
          }
  });

  it("Confirm main moves and members get the version only after the switch, with DEV_SITE on and the check passed", () => {
    for (const defaultBranch of ["main", "staging"])
      for (const devSite of SWITCH)
        for (const event of ["push", "workflow_dispatch"]) {
          const run = { event, ref: STAGING, defaultBranch, devSite };
          const changing = jobsThatRun(WORKFLOW, run, passedAs("dev")).filter(
            (id) => id !== "dev-site-check",
          );
          const released = devSite === "on" && defaultBranch === "staging";
          expect(changing, JSON.stringify(run)).toEqual(
            released ? ["go-live", "move-main", "report"] : [],
          );
          // Running only the failed jobs again reuses the check's earlier
          // answer, so each job that changes something asks for itself.
          if (released) continue;
          const passed = {
            "dev-site-check": {
              result: "success",
              outputs: { state: "dev" },
            },
            "move-main": { result: "success", outputs: {} },
            "go-live": { result: "failure", outputs: {} },
          };
          for (const job of workflow().jobs) {
            if (job.id === "dev-site-check") continue;
            expect(
              starts(job, run, passed),
              `${job.id} ${JSON.stringify(run)}`,
            ).toBe(false);
          }
        }
  });

  it("Confirm a failed check or a newer commit moves nothing", () => {
    const run = {
      event: "push",
      ref: STAGING,
      defaultBranch: "staging",
      devSite: "on",
    };
    expect(
      jobsThatRun(WORKFLOW, run, {
        "dev-site-check": { result: "failure" },
      }),
    ).toEqual(["dev-site-check", "report"]);
    expect(jobsThatRun(WORKFLOW, run, passedAs("replaced"))).toEqual([
      "dev-site-check",
    ]);
  });

  it("Confirm only the job that moves main can write, and it has no secret or packages", () => {
    const { text, head, jobs } = workflow();
    expect(block(head, "permissions", 0).trim()).toMatch(
      /^permissions:\s*\{\s*\}$/,
    );
    expect(text).not.toContain("write-all");
    const check = jobs.find((job) => job.id === "dev-site-check");
    expect(check?.name ?? check?.id).toBe("dev-site-check");
    expect(check!.text).toMatch(/^ {4}environment:\s*dev\s*$/m);

    for (const scope of ["contents", "actions"])
      expect(
        jobs
          .filter((job) =>
            new RegExp(`^ +${scope}:\\s*write`, "m").test(job.text),
          )
          .map((job) => job.id),
        scope,
      ).toEqual(["move-main"]);
    const mover = jobs.find((job) => job.id === "move-main")!;
    expect(mover.needs).toContain("dev-site-check");
    expect(mover.text).toContain("dev-site.ts move");
    expect(head + mover.text).not.toContain("secrets.");
    expect(mover.text).not.toMatch(
      /\b(pnpm|npm|yarn|bun)\s+(install|i|ci|add)\b|uses:\s*\.\//,
    );
  });

  it("Confirm the job that publishes is told when main moved", () => {
    const { jobs } = workflow();
    const mover = jobs.find((job) => job.id === "move-main")!;
    expect(mover, "a job named move-main").toBeDefined();
    expect(block(mover.text, "outputs", 4)).toMatch(
      /moved_at:\s*\$\{\{\s*steps\.[\w-]+\.outputs\.moved_at\s*\}\}/,
    );
    const publisher = jobs.find((job) => job.id === "go-live")!;
    expect(publisher.needs).toContain("move-main");
    expect(publisher.text).toMatch(/^ {4}environment:\s*dev\s*$/m);
    expect(publisher.text).toMatch(
      /MOVED_AT:\s*\$\{\{\s*needs\.move-main\.outputs\.moved_at\s*\}\}/,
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
});

describe("the workflow that keeps staging level with main", () => {
  const push = { event: "push", ref: MAIN, devSite: "" };
  const moved = (result: string) => ({ level: { outputs: { result } } });

  it("Confirm it starts only from a push to main", () => {
    const { text, head } = workflow(STAGING_WORKFLOW);
    const on = block(head, "on", 0);
    expect([...on.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1])).toEqual([
      "push",
    ]);
    expect(on).toMatch(
      /branches:\s*(\[\s*["']?main["']?\s*\]|\n\s*- ["']?main["']?\s*$)/m,
    );
    expect(text).not.toMatch(/pull_request|workflow_dispatch/);
  });

  it("Confirm staging follows main until the switch, whatever DEV_SITE says, and stops at it", () => {
    for (const devSite of SWITCH) {
      const run = { ...push, devSite };
      expect(
        jobsThatRun(
          STAGING_WORKFLOW,
          { ...run, defaultBranch: "main" },
          moved("moved"),
        ),
        devSite,
      ).toEqual(["level", "show"]);
      expect(
        jobsThatRun(
          STAGING_WORKFLOW,
          { ...run, defaultBranch: "staging" },
          moved("moved"),
        ),
        devSite,
      ).toEqual([]);
    }
  });

  it("Confirm the dev site is built only when staging moved", () => {
    const run = { ...push, defaultBranch: "main" };
    for (const result of ["absent", "already", ""])
      expect(jobsThatRun(STAGING_WORKFLOW, run, moved(result)), result).toEqual(
        ["level"],
      );
    expect(
      jobsThatRun(STAGING_WORKFLOW, run, {
        level: { result: "failure", outputs: { result: "moved" } },
      }),
    ).toEqual(["level"]);
  });

  it("Confirm the job that can write has no secret or packages, and the one with secrets can't write", () => {
    const { text, head, jobs } = workflow(STAGING_WORKFLOW);
    expect(head).not.toMatch(/\bwrite(-all)?\b\s*$/m);
    expect(head).not.toContain("secrets.");
    expect(text).not.toContain("write-all");
    const level = jobs.find((job) => job.id === "level")!;
    const show = jobs.find((job) => job.id === "show")!;
    expect(
      [...text.matchAll(/^ +([\w-]+):\s*write\s*$/gm)].map((m) => m[1]),
    ).toEqual(["contents"]);
    expect(level.text).toMatch(/^ +contents:\s*write\s*$/m);
    expect(level.text).toContain("dev-site.ts level");
    expect(level.text).not.toContain("secrets.");
    expect(level.text).not.toMatch(
      /\b(pnpm|npm|yarn|bun)\s+(install|i|ci|add)\b|uses:\s*\.\//,
    );
    expect(block(level.text, "outputs", 4)).toMatch(
      /result:\s*\$\{\{\s*steps\.[\w-]+\.outputs\.result\s*\}\}/,
    );

    expect(show.needs).toEqual(["level"]);
    expect(show.text).toMatch(/^ {4}environment:\s*dev\s*$/m);
    expect(show.text).toMatch(/^ +contents:\s*read\s*$/m);
    expect(show.text).toContain("dev-site.ts show");
    for (const name of ["VERCEL_BYPASS_SECRET", "STAGING_HOOK_URL"])
      expect(show.text).toMatch(
        new RegExp(`${name}:\\s*\\$\\{\\{\\s*secrets\\.${name}\\s*\\}\\}`),
      );
    expect(show.text).not.toContain("DEPLOY_HOOK_URL");
    expect(text).toContain(
      "https://headquarters-git-staging-kingsley-ramos-projects.vercel.app",
    );
  });
});

describe("the host's settings", () => {
  it("Confirm Vercel builds pushes to main and staging, and knows no branch called live", () => {
    const { git } = JSON.parse(read("vercel.json")) as {
      git: { deploymentEnabled: Record<string, boolean> };
    };
    expect(git.deploymentEnabled.main).not.toBe(false);
    expect(git.deploymentEnabled.staging).not.toBe(false);
    expect(Object.keys(git.deploymentEnabled)).not.toContain("live");
  });
});
