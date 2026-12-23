// What the CI checks do before a change reaches the merge queue: which
// end-to-end specs a pull request runs and on how many runners, what happens to
// flaky and quarantined tests, where Vitest runs, and how component pictures are
// updated. No YAML parser is installed as a direct dependency, so the workflow checks read text.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(path.join(ROOT, "package.json"));

const at = (rel: string) => path.join(ROOT, rel);
function read(rel: string) {
  expect(existsSync(at(rel)), `${rel} exists`).toBe(true);
  return readFileSync(at(rel), "utf8").replaceAll("\r\n", "\n");
}

const temps: string[] = [];
function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "ci-checks-"));
  temps.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of temps)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

type SpecMap = Record<string, string[]>;
type Planner = {
  mappedSpecs(
    changed: string[],
    map: SpecMap,
    specs: string[],
  ): { specs: string[]; unmapped: string[] };
  planSpecs(input: {
    own: string[];
    mapped: string[];
    importers: string[];
    tests: Record<string, number>;
  }): { specs: string[]; shards: number; left: string[] };
};

const SCRIPT = "scripts/e2e-specs.ts";
async function planner(): Promise<Planner> {
  expect(existsSync(at(SCRIPT)), `${SCRIPT} exists`).toBe(true);
  const url = pathToFileURL(at(SCRIPT)).href;
  return (await import(/* @vite-ignore */ url)) as Planner;
}

const spec = (name: string) => `tests/acceptance/${name}.spec.ts`;

describe("Picking the specs for the app folders a change touches", () => {
  const map: SpecMap = {
    "app/events": ["events", "events-calendar"],
    "app/events/[id]/check-in": ["check-in"],
    "app/money": [],
  };
  const all = [
    "events",
    "events.alone",
    "events.switches-off",
    "events.alone.switches-off",
    "events-calendar",
    "events-other",
    "check-in",
    "roster",
  ].map(spec);

  it("Confirm a changed app file picks every spec file of the features mapped to its folder, sorted and once each", async () => {
    const { mappedSpecs } = await planner();
    const got = mappedSpecs(
      ["app/events/event-form.tsx", "app/events/new/page.tsx"],
      map,
      all,
    );
    expect(got.specs).toEqual(
      [
        "events",
        "events.alone",
        "events.switches-off",
        "events.alone.switches-off",
        "events-calendar",
      ]
        .map(spec)
        .sort(),
    );
    expect(got.unmapped).toEqual([]);
  });

  it("Confirm the longest mapped folder decides the specs, matched on whole folder names", async () => {
    const { mappedSpecs } = await planner();
    expect(
      mappedSpecs(["app/events/[id]/check-in/page.tsx"], map, all).specs,
    ).toEqual([spec("check-in")]);
    expect(mappedSpecs(["app/events-old/page.tsx"], map, all)).toEqual({
      specs: [],
      unmapped: ["app/events-old"],
    });
  });

  it("Confirm app folders no entry covers are reported, while empty entries and files outside app add nothing", async () => {
    const { mappedSpecs } = await planner();
    expect(
      mappedSpecs(
        [
          "app/store/page.tsx",
          "app/store/actions.ts",
          "app/layout.tsx",
          "app/money/page.tsx",
          "lib/dates.ts",
          "application/page.tsx",
          "tests/acceptance/roster.spec.ts",
          "README.md",
        ],
        map,
        all,
      ),
    ).toEqual({ specs: [], unmapped: ["app", "app/store"] });
  });

  it("Confirm loading the planning script prints and writes nothing", () => {
    expect(existsSync(at(SCRIPT)), `${SCRIPT} exists`).toBe(true);
    const dir = tempDir();
    const output = path.join(dir, "output");
    const summary = path.join(dir, "summary");
    writeFileSync(output, "");
    writeFileSync(summary, "");
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        "--input-type=module",
        "-e",
        `await import(${JSON.stringify(pathToFileURL(at(SCRIPT)).href)})`,
      ],
      {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 90_000,
        env: {
          ...process.env,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
      },
    );
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout + r.stderr).toBe("");
    expect(readFileSync(output, "utf8")).toBe("");
    expect(readFileSync(summary, "utf8")).toBe("");
  }, 120_000);
});

describe("Planning the runners for a pull request's specs", () => {
  // Each group is spec name to number of tests.
  async function plan(
    own: Record<string, number>,
    mapped: Record<string, number> = {},
    importers: Record<string, number> = {},
  ) {
    const { planSpecs } = await planner();
    const paths = (group: Record<string, number>) =>
      Object.keys(group).map(spec);
    return planSpecs({
      own: paths(own),
      mapped: paths(mapped),
      importers: paths(importers),
      tests: Object.fromEntries(
        Object.entries({ ...own, ...mapped, ...importers }).map(([n, c]) => [
          spec(n),
          c,
        ]),
      ),
    });
  }

  it("Confirm nothing to run plans no runner", async () => {
    expect(await plan({})).toEqual({ specs: [], shards: 0, left: [] });
  });

  it("Confirm changed, mapped and importing specs all run, sorted and once each", async () => {
    expect(await plan({ c: 10 }, { b: 10, c: 10 }, { a: 10, b: 10 })).toEqual({
      specs: ["a", "b", "c"].map(spec),
      shards: 1,
      left: [],
    });
  });

  it("Confirm each runner takes up to 300 tests, over at most four runners", async () => {
    expect((await plan({ a: 200, b: 100 })).shards).toBe(1);
    expect((await plan({ a: 200, b: 101 })).shards).toBe(2);
    expect(await plan({ a: 600 }, { b: 600 })).toEqual({
      specs: ["a", "b"].map(spec),
      shards: 4,
      left: [],
    });
  });

  it("Confirm a test in a spec that runs alone counts as two", async () => {
    expect((await plan({ "a.alone": 150 })).shards).toBe(1);
    expect((await plan({ "a.alone": 151 })).shards).toBe(2);
    expect((await plan({ "a.alone.switches-off": 151 })).shards).toBe(2);
    expect((await plan({ "a.alone": 601 })).shards).toBe(0);
  });

  it("Confirm too many specs leaves the ones that only import a changed file to the merge queue", async () => {
    expect(
      await plan(
        { own: 100 },
        { mapped: 250 },
        { mapped: 250, z: 500, y: 500 },
      ),
    ).toEqual({
      specs: ["mapped", "own"].map(spec),
      shards: 2,
      left: ["y", "z"].map(spec),
    });
  });

  it("Confirm specs still too many run only the ones the change adds or changes", async () => {
    expect(await plan({ own: 100 }, { n: 700, m: 500 }, { z: 5 })).toEqual({
      specs: [spec("own")],
      shards: 1,
      left: ["m", "n", "z"].map(spec),
    });
  });

  it("Confirm changed specs too many for four runners are all left to the merge queue", async () => {
    expect(await plan({ b: 700, a: 501 }, { c: 1 }, { d: 1 })).toEqual({
      specs: [],
      shards: 0,
      left: ["a", "b", "c", "d"].map(spec),
    });
  });
});

const REPORTER = "tests/support/ci-reporter.ts";

// Runs Playwright for real, without a browser, on small specs in a temporary
// folder, with only the CI reporter and a line reporter.
function runPlaywright(
  files: Record<string, string>,
  { summary, teardown }: { summary?: string; teardown?: string } = {},
) {
  expect(existsSync(at(REPORTER)), `${REPORTER} exists`).toBe(true);
  const dir = tempDir();
  const pw = JSON.stringify(require.resolve("@playwright/test"));
  if (teardown)
    writeFileSync(
      path.join(dir, "teardown.js"),
      `module.exports = ${teardown};\n`,
    );
  writeFileSync(
    path.join(dir, "playwright.config.js"),
    `module.exports = {
  testDir: __dirname,
  testMatch: '*.spec.js',
  retries: 1,
  workers: 1,
  outputDir: require('path').join(__dirname, 'out'),
  reporter: [['line'], [${JSON.stringify(at(REPORTER))}]],
  ${teardown ? "globalTeardown: require('path').join(__dirname, 'teardown.js')," : ""}
};\n`,
  );
  for (const [name, body] of Object.entries(files))
    writeFileSync(
      path.join(dir, name),
      `const { test, expect } = require(${pw});\n${body}\n`,
    );
  const env = { ...process.env };
  delete env.GITHUB_STEP_SUMMARY;
  if (summary) env.GITHUB_STEP_SUMMARY = summary;
  const r = spawnSync(
    process.execPath,
    [
      require.resolve("@playwright/test/cli"),
      "test",
      "-c",
      path.join(dir, "playwright.config.js"),
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 150_000 },
  );
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

const PASSES = "test('always fine', () => { expect(1).toBe(1); });";
const FLAKY =
  "test('wobbles once', ({}, info) => { expect(info.retry).toBe(1); });";
const QUARANTINED =
  "test('known to wobble', { tag: '@quarantine' }, () => { expect(1).toBe(2); });";
const BROKEN = "test('really broken', () => { expect(1).toBe(2); });";

const EARLIER = "written by an earlier step\n";
function summaryFile() {
  const file = path.join(tempDir(), "summary.md");
  writeFileSync(file, EARLIER);
  return file;
}

describe("Reporting flaky and quarantined tests", () => {
  const timeout = 200_000;

  it(
    "Confirm flaky and quarantined failures are listed apart in the job summary and do not fail the run",
    () => {
      const summary = summaryFile();
      const r = runPlaywright(
        {
          "passes.spec.js": PASSES,
          "wobbly.spec.js": FLAKY,
          "shelved.spec.js": QUARANTINED,
        },
        { summary },
      );
      expect(r.code, r.out).toBe(0);
      const text = readFileSync(summary, "utf8");
      expect(text.startsWith(EARLIER)).toBe(true);
      expect(text).not.toContain("always fine");
      const sections = text.split(/^(?=#{1,6} )/m);
      const flaky = sections.find((s) => s.includes("wobbles once"));
      const shelved = sections.find((s) => s.includes("known to wobble"));
      expect(flaky, text).toMatch(/^#{1,6} /);
      expect(shelved, text).toMatch(/^#{1,6} /);
      expect(flaky).toContain("wobbly.spec.js");
      expect(flaky).not.toContain("known to wobble");
      expect(shelved).toContain("shelved.spec.js");
    },
    timeout,
  );

  it(
    "Confirm a failing test that is not quarantined still fails the run",
    () => {
      const r = runPlaywright(
        { "shelved.spec.js": QUARANTINED, "broken.spec.js": BROKEN },
        { summary: summaryFile() },
      );
      expect(r.out).toContain("really broken");
      expect(r.code, r.out).toBe(1);
    },
    timeout,
  );

  it(
    "Confirm an error outside any test still fails a run whose only failed tests are quarantined",
    () => {
      const r = runPlaywright(
        { "shelved.spec.js": QUARANTINED },
        {
          summary: summaryFile(),
          teardown: "() => { throw new Error('teardown blew up'); }",
        },
      );
      expect(r.out).toContain("teardown blew up");
      expect(r.code, r.out).toBe(1);
    },
    timeout,
  );

  it(
    "Confirm a spec that throws while loading fails the run",
    () => {
      const r = runPlaywright(
        {
          "passes.spec.js": PASSES,
          "throws.spec.js": "throw new Error('cannot load this spec');",
        },
        { summary: summaryFile() },
      );
      expect(r.out).toContain("cannot load this spec");
      expect(r.code, r.out).toBe(1);
    },
    timeout,
  );

  it(
    "Confirm a run with nothing flaky or quarantined writes nothing to the job summary",
    () => {
      const summary = summaryFile();
      const r = runPlaywright({ "passes.spec.js": PASSES }, { summary });
      expect(r.code, r.out).toBe(0);
      expect(readFileSync(summary, "utf8")).toBe(EARLIER);
    },
    timeout,
  );

  it(
    "Confirm the reporter works where there is no job summary",
    () => {
      const r = runPlaywright({
        "wobbly.spec.js": FLAKY,
        "shelved.spec.js": QUARANTINED,
      });
      expect(r.code, r.out).toBe(0);
      expect(r.out).not.toMatch(/TypeError|ENOENT|Error in reporter/);
    },
    timeout,
  );

  it("Confirm CI adds the reporter and retries a failed test only in the merge queue", async () => {
    const before = { ...process.env };
    const load = async (event: string) => {
      vi.stubEnv("CI", "true");
      vi.stubEnv("GITHUB_EVENT_NAME", event);
      vi.resetModules();
      return (await import("../../playwright.config")).default;
    };
    try {
      for (const event of [
        "merge_group",
        "pull_request",
        "workflow_dispatch",
      ]) {
        const config = await load(event);
        expect(JSON.stringify(config.reporter), event).toContain("ci-reporter");
        if (event === "merge_group") expect(config.retries).toBeGreaterThan(0);
        else expect(config.retries, event).toBe(0);
      }
    } finally {
      vi.unstubAllEnvs();
      // Loading the config sets the e2e server's variables.
      for (const key of Object.keys(process.env))
        if (!(key in before)) delete process.env[key];
      Object.assign(process.env, before);
    }
  });
});

// Runs Vitest for real on a small test in a temporary folder, with the project's
// config and only the test folder swapped, as on a GitHub runner for `event`, or
// on someone's own computer when there is none.
function runVitest(event: string | undefined, body: string) {
  const dir = tempDir();
  const config = JSON.stringify(at("vitest.config.mts").replaceAll("\\", "/"));
  writeFileSync(
    path.join(dir, "vitest.config.mjs"),
    `import base from ${config};
export default {
  ...base,
  root: ${JSON.stringify(dir)},
  test: { ...base.test, include: ["*.test.js"], globals: true },
};\n`,
  );
  writeFileSync(path.join(dir, "small.test.js"), `${body}\n`);
  const summary = path.join(dir, "summary.md");
  writeFileSync(summary, "");
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  delete env.GITHUB_EVENT_NAME;
  delete env.GITHUB_STEP_SUMMARY;
  if (event)
    Object.assign(env, {
      CI: "true",
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: event,
      GITHUB_STEP_SUMMARY: summary,
    });
  const r = spawnSync(
    process.execPath,
    [
      path.join(
        path.dirname(require.resolve("vitest/package.json")),
        "vitest.mjs",
      ),
      "run",
      "--config",
      path.join(dir, "vitest.config.mjs"),
    ],
    { cwd: ROOT, env, encoding: "utf8", timeout: 90_000 },
  );
  return {
    code: r.status,
    out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
    summary: readFileSync(summary, "utf8"),
  };
}

describe("Retrying a failed Vitest test", () => {
  // The count outlives an attempt, so the test passes on attempt `n`.
  const passesOnAttempt = (n: number) =>
    `let runs = 0;\nit("wobbles", () => { expect(++runs).toBe(${n}); });`;

  it("Confirm Vitest retries a failed test once in the merge queue only, and lists it as flaky in the job summary", () => {
    const queued = runVitest("merge_group", passesOnAttempt(2));
    expect(queued.code, queued.out).toBe(0);
    expect(queued.summary).toMatch(/flaky/i);
    expect(queued.summary).toContain("wobbles");

    const twice = runVitest("merge_group", passesOnAttempt(3));
    expect(twice.code, twice.out).toBe(1);

    for (const event of ["pull_request", "workflow_dispatch", undefined]) {
      const r = runVitest(event, passesOnAttempt(2));
      expect(r.code, `${event ?? "local"}: ${r.out}`).toBe(1);
    }
  }, 300_000);
});

// A workflow's text without comment lines, and its jobs' text by name.
function workflow(name: string) {
  const text = read(`.github/workflows/${name}`).replace(/^\s*#.*\n/gm, "");
  const [head, body = ""] = text.split(/^jobs:\s*$/m);
  const jobs = new Map<string, string>();
  for (const block of body.split(/^(?= {2}[\w-]+:)/m)) {
    const id = block.match(/^ {2}([\w-]+):/)?.[1];
    if (id) jobs.set(id, block);
  }
  return { text, head, jobs };
}

describe("The ci workflow", () => {
  it("Confirm pull requests run the planned specs split over the planned runners, all behind the required check", () => {
    const { text, jobs } = workflow("ci.yml");
    expect(text).toContain("scripts/e2e-specs.ts");
    const sharded = [...jobs.values()].filter(
      (job) =>
        job.includes("--shard=") &&
        /^\s+matrix:/m.test(job) &&
        !/^ {4}if:.*==\s*'merge_group'/m.test(job),
    );
    expect(
      sharded.length,
      "a job outside the merge queue splits its specs over a matrix",
    ).toBeGreaterThan(0);
    const needs = jobs.get("ci")?.match(/^ {4}needs:\s*\[([^\]]*)\]/m)?.[1];
    const needed = (needs ?? "").split(",").map((n) => n.trim());
    for (const id of jobs.keys())
      if (id !== "ci") expect(needed, `ci waits for ${id}`).toContain(id);
  });

  it("Confirm the merge queue splits each width over more than two runners with every part run", () => {
    const { text } = workflow("ci.yml");
    const parts = new Map<string, { shard: number; shards: number }[]>();
    for (const [, project, shard, shards] of text.matchAll(
      /project:\s*([\w-]+),?\s+shard:\s*(\d+),?\s+shards:\s*(\d+)/g,
    ))
      parts.set(project, [
        ...(parts.get(project) ?? []),
        { shard: Number(shard), shards: Number(shards) },
      ]);
    expect([...parts.keys()].sort()).toEqual([
      "desktop",
      "desktop-alone",
      "phone",
      "phone-alone",
    ]);
    for (const [project, list] of parts) {
      const count = list[0].shards;
      expect(
        list.map((p) => p.shards),
        `${project}: every part names the same total`,
      ).toEqual(list.map(() => count));
      expect(
        list.map((p) => p.shard).sort((a, b) => a - b),
        `${project}: parts 1 to ${count} each run once`,
      ).toEqual(Array.from({ length: count }, (_, i) => i + 1));
    }
    expect(parts.get("desktop")!.length).toBeGreaterThan(2);
    expect(parts.get("phone")!.length).toBeGreaterThan(2);
  });

  it("Confirm Vitest runs in a job of its own, split over at least two runners with every part run, on pull requests and in the merge queue", () => {
    const { jobs } = workflow("ci.yml");
    // The agency.json command keys a job loops over.
    const keys = (job: string) =>
      [...job.matchAll(/for\s+key\s+in\s+([^;\n]+)/g)].flatMap((m) =>
        m[1].trim().split(/\s+/),
      );
    const running = [...jobs].filter(([, job]) => keys(job).includes("test"));
    expect(
      running.map(([id]) => id),
      "one job runs the test command",
    ).toHaveLength(1);
    const [id, job] = running[0];

    expect(id).not.toBe("quick");
    const quick = jobs.get("quick") ?? "";
    expect(keys(quick)).toEqual(expect.arrayContaining(["lint", "typecheck"]));
    expect(quick).toContain("db:check");

    // Neither the job nor the required check may treat one event differently.
    expect(job.match(/^ {4}if:.*$/m)?.[0] ?? "").not.toContain("event_name");
    expect(jobs.get("ci")).not.toMatch(new RegExp(`= ${id} \\]`));

    const matrix = job.match(/^ {6}matrix:.*(\n {7,}.*)*/m)?.[0] ?? "";
    const list = matrix.match(/\bshard:\s*\[([^\]]*)\]/)?.[1];
    const parts = list
      ? list.split(",").map(Number)
      : [...matrix.matchAll(/\bshard:\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(parts.length, `${id} has at least two parts`).toBeGreaterThan(1);
    expect([...parts].sort((a, b) => a - b)).toEqual(
      parts.map((_, i) => i + 1),
    );

    // The total given to --shard, written out or through a variable.
    const arg = job.match(/--shard=((?:\$\{\{[^}]*\}\}|[^\s"'])+)/)?.[1];
    expect(arg, `${id} passes --shard to the test command`).toBeDefined();
    const variable = arg!.match(/^\$\{?(\w+)\}?$/)?.[1];
    const value = variable
      ? job.match(new RegExp(`^\\s+${variable}:\\s*(.+)$`, "m"))?.[1]
      : arg;
    const [, part, total] =
      value?.match(/^["']?(\$\{\{[^}]*\}\}|\d+)\/(.+?)["']?$/) ?? [];
    expect(part, value).toMatch(/matrix\.shard\b/);
    if (total.includes("strategy.job-total"))
      // job-total counts every combination, so shard is the only thing varied.
      expect(matrix).toMatch(
        /matrix:\s*(\{\s*)?shard:\s*(\[[^\]]*\]|(\n\s+-\s*\d+)+)\s*\}?\s*$/,
      );
    else if (/^\d+$/.test(total)) expect(Number(total)).toBe(parts.length);
    else {
      const totals = [...matrix.matchAll(/\bshards:\s*\[?\s*(\d+)/g)];
      expect(total).toMatch(/matrix\.shards\b/);
      expect(totals.map((m) => Number(m[1]))).toEqual(
        totals.map(() => parts.length),
      );
      expect(totals.length).toBeGreaterThan(0);
    }
  });
});

describe("Updating component pictures from a pull request", () => {
  // The picture commit is checked by a run started by hand, which GitHub doesn't
  // show on the pull request. Without this report the required check would stay
  // missing until someone pushed again, and a picture change takes one push.
  it("Confirm a ci run started by hand reports pass or fail on its commit under the required check's name, and only that job may write statuses", () => {
    const { head, jobs } = workflow("ci.yml");
    const step = jobs
      .get("ci")
      ?.split(/^ {6}- /m)
      .find((s) => s.includes("/statuses/$GITHUB_SHA"));
    expect(
      step,
      "the required check's job reports on the commit",
    ).toBeDefined();
    // always(), so a failed run is reported too.
    expect(step).toMatch(
      /if:\s*always\(\) && github\.event_name == 'workflow_dispatch'/,
    );
    expect(step).toContain("job.status == 'success' && 'success' || 'failure'");
    expect(step).toMatch(/-f state="\$STATE"/);
    expect(step).toMatch(/-f context=ci\s/);

    expect(head).not.toMatch(/statuses:\s*write|write-all/);
    const writers = [...jobs.entries()]
      .filter(([, job]) => /statuses:\s*write|write-all/.test(job))
      .map(([id]) => id);
    expect(writers).toEqual(["ci"]);
  });

  const FILE = "screenshots.yml";
  function jobsByRole() {
    const w = workflow(FILE);
    const all = [...w.jobs.entries()];
    const takes = all.filter(([, j]) =>
      /--update-snapshots|screenshots:update/.test(j),
    );
    const pushes = all.filter(([, j]) => /\bgit\b.*\bpush\b/.test(j));
    expect(takes.length, "one job takes the pictures").toBe(1);
    expect(pushes.length, "one job pushes them").toBe(1);
    const [takeId, take] = takes[0];
    const [pushId, push] = pushes[0];
    expect(takeId).not.toBe(pushId);
    return { ...w, takeId, take, push };
  }

  it("Confirm adding the screenshots label to a pull request from this repository starts it, and the label is taken off afterwards", () => {
    const { text, head } = workflow(FILE);
    expect(head).toMatch(/^\s+pull_request:/m);
    expect(head).toMatch(/types:\s*(\[\s*labeled\s*\]|\n\s*-\s*labeled\b)/);
    expect(text).not.toContain("pull_request_target");
    expect(text).toMatch(/label\.name\s*==\s*'screenshots'/);
    expect(text).toMatch(/head\.repo\.(full_name|fork)/);
    expect(text).toMatch(/--remove-label|labels\/screenshots|removeLabel/);
  });

  it("Confirm the job that runs the pull request's code cannot write, and the job that pushes runs none of it", () => {
    const { text, head, take, takeId, push } = jobsByRole();
    // A job's own permissions replace the workflow's.
    const permissions = (s: string, indent: string) =>
      s.match(
        new RegExp(`^${indent}permissions:.*(\\n${indent} +.*)*`, "m"),
      )?.[0];
    const taking = permissions(take, " {4}") ?? permissions(head, "");
    expect(taking, "the picture job's permissions are set").toBeDefined();
    expect(taking).not.toContain("write");

    expect(permissions(push, " {4}")).toMatch(/contents:\s*write/);
    expect(push).toMatch(new RegExp(`needs:.*\\b${takeId}\\b`));
    expect(push).not.toMatch(/\b(pnpm|npm|npx|yarn|node)\b/);
    expect(push).not.toMatch(/uses:\s*\.\//);

    for (const [, secret] of text.matchAll(/secrets\.(\w+)/g))
      expect(secret).toBe("GITHUB_TOKEN");
    expect(text).not.toMatch(/secrets:\s*inherit/);
  });

  it("Confirm only the pictures are pushed to the pull request's branch and ci starts for that commit", () => {
    const { text, push } = jobsByRole();
    expect(push).toContain("tests/screenshots");
    expect(text).not.toMatch(/\bpush\b[^\n]*\bmain\b/);
    // A push made with the workflow's own token starts no checks.
    expect(text).toMatch(
      /workflow run\s+["']?ci(\.yml)?\b|workflows\/ci\.yml\/dispatches/,
    );
    expect(text).toMatch(/actions:\s*write/);
    expect(workflow("ci.yml").head).toMatch(/^\s+workflow_dispatch:/m);
  });
});

describe("The map from app folders and shared files to specs", () => {
  const MAP = ".github/e2e-map.json";
  const load = () => JSON.parse(read(MAP)) as SpecMap;
  const specFiles = () =>
    readdirSync(at("tests/acceptance"))
      .filter((f) => f.endsWith(".spec.ts"))
      .map((f) => `tests/acceptance/${f}`);

  it("Confirm every folder and shared file in the map exists and every feature in it has a spec", () => {
    const entries = Object.entries(load());
    expect(entries.length).toBeGreaterThan(0);
    const specs = new Set(specFiles());
    for (const [key, features] of entries) {
      // Inside app/ only folders are listed, and outside it only single files.
      const inApp = key === "app" || key.startsWith("app/");
      expect(key).toMatch(/^[^/]+(\/[^/]+)*$/);
      const found = statSync(at(key), { throwIfNoEntry: false });
      expect(
        inApp ? found?.isDirectory() : found?.isFile(),
        `${key} is a ${inApp ? "folder" : "file"}`,
      ).toBe(true);
      expect(Array.isArray(features), key).toBe(true);
      for (const name of features)
        expect(
          ["", ".alone", ".switches-off", ".alone.switches-off"].some((s) =>
            specs.has(spec(`${name}${s}`)),
          ),
          `${key}: ${name} has a spec file`,
        ).toBe(true);
    }
  });

  it("Confirm a change to the event form picks the event specs", async () => {
    const form = "app/(app)/(shell)/events/event-form.tsx";
    expect(existsSync(at(form))).toBe(true);
    const map = load();
    const { mappedSpecs } = await planner();
    const got = mappedSpecs([form], map, specFiles());
    expect(got.specs).toContain(spec("events"));
    expect(got.unmapped).toEqual([]);
  });

  it("Confirm a changed shared file named in the map picks its features' specs, and one beside it that isn't named picks nothing and isn't reported", async () => {
    const { mappedSpecs } = await planner();
    const button = "components/ui/button.tsx";
    const beside = "components/ui/unlisted.tsx";
    const map: SpecMap = { "app/events": ["events"], [button]: ["guests"] };
    const specs = ["events", "guests", "guests.switches-off"].map(spec);
    expect(mappedSpecs([button], map, specs)).toEqual({
      specs: ["guests", "guests.switches-off"].map(spec),
      unmapped: [],
    });
    expect(mappedSpecs([beside], map, specs)).toEqual({
      specs: [],
      unmapped: [],
    });
    expect(mappedSpecs([button], load(), specFiles()).specs).toContain(
      spec("buttons-and-dialogs"),
    );
  });
});

// When GitHub would run a job with this `if`, worked out for one state of the
// jobs it needs. Without a status function, GitHub also requires success().
function jobRuns(
  condition: string,
  run: { cancelled: boolean; failed: boolean; event: string },
) {
  let expr = condition.replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").trim() || "true";
  if (!/\b(always|cancelled|success|failure)\s*\(/.test(expr))
    expr = `success() && (${expr})`;
  const evaluate = new Function(
    "always",
    "cancelled",
    "success",
    "failure",
    "github",
    `return (${expr});`,
  );
  return Boolean(
    evaluate(
      () => true,
      () => run.cancelled,
      () => !run.cancelled && !run.failed,
      () => run.failed,
      { event_name: run.event },
    ),
  );
}

// The only jq call the required check makes, for computers without jq.
const JQ_FILTER = String.raw`to_entries[] | "\(.key)=\(.value.result)"`;
const JQ_STAND_IN = `const [flag, filter] = process.argv.slice(2);
if (flag !== "-r" || filter !== ${JSON.stringify(JQ_FILTER)}) process.exit(3);
const needs = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
for (const [job, { result }] of Object.entries(needs))
  process.stdout.write(job + "=" + result + "\\n");
`;

// Git's own bash on Windows, where a plain `bash` can be another system's.
function bashPath() {
  if (process.platform !== "win32") return "bash";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  return path.resolve(git.stdout.trim(), "../../../bin/bash.exe");
}

describe("The required ci check", () => {
  const ciJob = () => workflow("ci.yml").jobs.get("ci") ?? "";

  const condition = () =>
    (ciJob().match(/^ {4}if:[ \t]*(.*(?:\n {5,}.*)*)/m)?.[1] ?? "")
      .replace(/^[>|][+-]?/, "")
      .replace(/\s+/g, " ")
      .trim();

  const EVENTS = ["pull_request", "merge_group", "workflow_dispatch"];

  it("Confirm the required check still runs after a job it needs failed or timed out", () => {
    const found = condition();
    for (const event of EVENTS)
      for (const failed of [true, false])
        expect(
          jobRuns(found, { cancelled: false, failed, event }),
          `${event}, ${failed ? "a job failed" : "every job passed"}: if: ${found}`,
        ).toBe(true);
  });

  it("Confirm a cancelled pull request or hand-started run does not start the required check, while a cancelled merge queue run still reports", () => {
    const found = condition();
    for (const failed of [true, false]) {
      const cancelled = (event: string) =>
        jobRuns(found, { cancelled: true, failed, event });
      expect(cancelled("pull_request"), `pull request: if: ${found}`).toBe(
        false,
      );
      expect(
        cancelled("workflow_dispatch"),
        `started by hand: if: ${found}`,
      ).toBe(false);
      expect(cancelled("merge_group"), `merge queue: if: ${found}`).toBe(true);
    }
  });

  it("Confirm the required check fails when a job it needs failed or was cancelled, even where a skip is allowed", () => {
    const job = ciJob();
    const needed = (job.match(/^ {4}needs:\s*\[([^\]]*)\]/m)?.[1] ?? "")
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean);
    expect(needed).toContain("changes");

    const lines = job.split("\n");
    const start = lines.findIndex((line) => /^ {8}run: \|/.test(line));
    expect(start, "the job checks results in a shell step").toBeGreaterThan(-1);
    const body: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (line.trim() && !line.startsWith(" ".repeat(10))) break;
      body.push(line.slice(10));
    }

    const dir = tempDir();
    const slashes = (p: string) => p.replaceAll("\\", "/");
    const standIn = path.join(dir, "jq.cjs");
    writeFileSync(standIn, JQ_STAND_IN);
    const script = path.join(dir, "step.sh");
    writeFileSync(
      script,
      [
        `command -v jq > /dev/null || jq() { "${slashes(process.execPath)}" "${slashes(standIn)}" "$@"; }`,
        ...body,
      ].join("\n"),
    );
    const bash = bashPath();

    // Docs only, no component drawn and no specs picked: the run that lets the
    // most jobs be skipped.
    const check = (results: Record<string, string>, event: string) => {
      const needs = Object.fromEntries(
        needed.map((id) => [id, { result: results[id] ?? "skipped" }]),
      );
      const r = spawnSync(bash, ["-e", slashes(script)], {
        encoding: "utf8",
        timeout: 30_000,
        env: {
          ...process.env,
          NEEDS: JSON.stringify(needs, null, 2),
          CHANGES: needs.changes.result,
          DOCS_ONLY: "true",
          SCREENSHOTS: "",
          SHARDS: "[]",
          EVENT: event,
        },
      });
      return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
    };

    for (const event of ["pull_request", "merge_group"]) {
      const skipped = check({ changes: "success" }, event);
      expect(skipped.code, skipped.out).toBe(0);
    }
    for (const id of needed)
      for (const result of ["failure", "cancelled"]) {
        const r = check({ changes: "success", [id]: result }, "pull_request");
        expect(r.code, `${id} ${result}: ${r.out}`).toBe(1);
        expect(r.out).toContain(`${id} didn't pass (${result})`);
      }
  }, 120_000);
});

describe("The pull request description check", () => {
  const FILE = "pr-description.yml";

  it("Confirm the description check runs when a pull request is opened, edited or reopened, and not on a push", () => {
    const { head } = workflow(FILE);
    const on = head.match(/^on:.*(\n([ \t]+.*)?)*/m)?.[0] ?? "";
    const events = [...on.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]);
    expect(events).toEqual(["pull_request"]);
    // Without `types`, GitHub runs it on every push too.
    const types = on.match(/types:\s*(\[[^\]]*\]|(\n\s+-\s*\w+)+)/)?.[1];
    expect([...(types ?? "").matchAll(/\w+/g)].map(String).sort()).toEqual([
      "edited",
      "opened",
      "reopened",
    ]);
  });

  it("Confirm a newer edit cancels the older description check of the same pull request only", () => {
    const { head } = workflow(FILE);
    const block = head.match(/^concurrency:(\n[ \t]+.*)+/m)?.[0] ?? "";
    expect(block).toMatch(/^\s+cancel-in-progress:\s*true\s*$/m);
    const group = block.match(/^\s+group:\s*(.+)$/m)?.[1] ?? "";
    // The number is the one thing that varies: anything per run or per commit
    // would cancel nothing, and nothing at all would cancel other pull requests.
    const expressions = [...group.matchAll(/\$\{\{\s*(.*?)\s*\}\}/g)].map(
      (m) => m[1],
    );
    expect(expressions, group).toEqual(["github.event.pull_request.number"]);
    // A name of its own, so it never cancels another workflow's run.
    expect(group).toMatch(/^[a-z]/i);
  });
});
