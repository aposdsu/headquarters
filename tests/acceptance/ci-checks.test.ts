// What the CI checks do: which end-to-end specs a pull request, the merge queue
// and the nightly run run and on how many runners, what happens to flaky and
// quarantined tests, where Vitest runs, and how component pictures are updated. No YAML parser is installed as a direct dependency, so the workflow checks read text.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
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
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
  leftNotice(left: string[], own: string[]): string;
  planQueue(
    picked: "all" | string[],
    tests: Record<string, number>,
  ): { full: boolean; specs: string[]; shards: number };
  reaches(changed: string[]): {
    file: string;
    specs: "all" | string[];
    unplaced?: true;
  }[];
  picked(reaches: unknown[]): "all" | string[];
  pickNotice(reaches: unknown[]): string | null;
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

  // So what's closest to the change still runs when the rest doesn't fit.
  describe("in order of how close they are to the change", () => {
    const near: SpecMap = {
      "app/events": ["alpha", "beta", "gamma", "delta"],
      "app/dues": ["omega", "alpha"],
      "app/store": ["store"],
      "app/animals": ["aardvark", "zebra"],
      "components/sheet.tsx": ["gamma"],
    };
    const files = [
      "aardvark",
      "alpha",
      "beta.alone",
      "beta",
      "delta",
      "gamma",
      "gamma.switches-off",
      "omega",
      "store",
      "zebra",
    ].map(spec);
    const order = async (...changed: string[]) =>
      (await planner()).mappedSpecs(changed, near, files).specs;

    it("Confirm the specs of an entry with few features come before those of one with many", async () => {
      expect(await order("app/events/a.tsx", "app/store/a.tsx")).toEqual(
        [
          "store",
          "alpha",
          "beta.alone",
          "beta",
          "delta",
          "gamma",
          "gamma.switches-off",
        ].map(spec),
      );
    });

    it("Confirm a feature that several entries name adds up what each gives it", async () => {
      // alpha: a quarter and a half. omega: a half. The others: a quarter.
      expect(await order("app/events/a.tsx", "app/dues/a.tsx")).toEqual(
        [
          "alpha",
          "omega",
          "beta.alone",
          "beta",
          "delta",
          "gamma",
          "gamma.switches-off",
        ].map(spec),
      );
    });

    it("Confirm every changed file counts, whatever order they come in", async () => {
      // Three files give each of events' four features three quarters, and one
      // file gives each of the animals a half.
      const changed = [
        "app/animals/a.tsx",
        "app/events/a.tsx",
        "app/events/b.tsx",
        "app/events/deep/c.tsx",
      ];
      const expected = [
        "alpha",
        "beta.alone",
        "beta",
        "delta",
        "gamma",
        "gamma.switches-off",
        "aardvark",
        "zebra",
      ].map(spec);
      expect(await order(...changed)).toEqual(expected);
      expect(await order(...changed.toReversed())).toEqual(expected);
    });

    it("Confirm a file the map names by its path counts like a folder", async () => {
      expect(await order("app/events/a.tsx", "components/sheet.tsx")).toEqual(
        [
          "gamma",
          "gamma.switches-off",
          "alpha",
          "beta.alone",
          "beta",
          "delta",
        ].map(spec),
      );
    });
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

  it("Confirm specs still too many run the ones the change adds or changes and as many mapped ones as fit", async () => {
    expect(await plan({ own: 100 }, { n: 700, m: 500 }, { z: 5 })).toEqual({
      specs: ["n", "own"].map(spec),
      shards: 3,
      left: ["m", "z"].map(spec),
    });
  });

  it("Confirm the mapped specs are taken in the order given, and one that doesn't fit is skipped for a later one that does", async () => {
    // The two from above, the other way round.
    expect(await plan({ own: 100 }, { m: 500, n: 700 })).toEqual({
      specs: ["m", "own"].map(spec),
      shards: 2,
      left: [spec("n")],
    });
    expect(await plan({ own: 100 }, { z: 700, a: 500, k: 400, b: 1 })).toEqual({
      specs: ["k", "own", "z"].map(spec),
      shards: 4,
      left: ["a", "b"].map(spec),
    });
  });

  it("Confirm a mapped spec that runs alone needs room for twice its tests", async () => {
    expect(
      await plan({ own: 100 }, { "a.alone": 551, b: 10, "c.alone": 545, d: 1 }),
    ).toEqual({
      specs: ["b", "c.alone", "own"].map(spec),
      shards: 4,
      left: ["a.alone", "d"].map(spec),
    });
  });

  it("Confirm too many mapped specs fill the runners when the change adds or changes none", async () => {
    expect(await plan({}, { a: 700, b: 600, c: 500 }, { z: 1 })).toEqual({
      specs: ["a", "c"].map(spec),
      shards: 4,
      left: ["b", "z"].map(spec),
    });
    // Alone, a single one can be too many.
    expect(await plan({}, { a: 1201 })).toEqual({
      specs: [],
      shards: 0,
      left: [spec("a")],
    });
  });

  it("Confirm a changed spec that the map picks too is counted once", async () => {
    expect(await plan({ own: 700 }, { own: 700, a: 500, b: 1 })).toEqual({
      specs: ["a", "own"].map(spec),
      shards: 4,
      left: [spec("b")],
    });
  });

  it("Confirm changed specs too many for four runners run as many as fit, with mapped ones in what's left", async () => {
    expect(await plan({ b: 700, a: 501 }, { c: 1 }, { d: 1 })).toEqual({
      specs: ["a", "c"].map(spec),
      shards: 2,
      left: ["b", "d"].map(spec),
    });
  });

  it("Confirm changed specs are taken closest to the change first, then the ones no map entry picks by name", async () => {
    // By name alone, a and m would go in and leave no room for z.
    expect(await plan({ a: 400, m: 500, z: 700 }, { z: 700, m: 500 })).toEqual({
      specs: ["m", "z"].map(spec),
      shards: 4,
      left: [spec("a")],
    });
    expect(await plan({ c: 700, b: 600, a: 500 })).toEqual({
      specs: ["a", "b"].map(spec),
      shards: 4,
      left: [spec("c")],
    });
  });

  it("Confirm every changed spec comes before the mapped ones that weren't changed, however close those are", async () => {
    // near is the closest, and own isn't mapped at all.
    expect(
      await plan(
        { own: 600, edited: 500 },
        { near: 200, edited: 500, far: 100 },
      ),
    ).toEqual({
      specs: ["edited", "far", "own"].map(spec),
      shards: 4,
      left: [spec("near")],
    });
  });

  it("Confirm nothing runs when no single spec fits", async () => {
    expect(await plan({ a: 1201 }, { "b.alone": 601 }, { c: 1 })).toEqual({
      specs: [],
      shards: 0,
      left: ["a", "b.alone", "c"].map(spec),
    });
  });
});

describe("Saying which specs a pull request left to the merge queue", () => {
  const listed = (notice: string) =>
    notice.match(/tests\/acceptance\/\S+?\.spec\.ts/g);

  it("Confirm the specs the change edits are named first, then the others, each in the order given, with how many there are", async () => {
    const { leftNotice } = await planner();
    const left = ["d", "a", "e", "b", "c"].map(spec);
    // One it edits did run, so it isn't left out.
    const notice = leftNotice(left, ["b", "ran", "e"].map(spec));
    expect(listed(notice)).toEqual(["e", "b", "d", "a", "c"].map(spec));
    expect(notice).toMatch(/\b5 spec files\b/);
    // The notice ends where its line does.
    expect(notice).not.toMatch(/[\r\n]/);
  });

  it("Confirm it starts by saying how many of the change's own specs didn't fit, and says nothing of them when they all ran", async () => {
    const { leftNotice } = await planner();
    const left = ["a", "b", "c"].map(spec);
    const own = /^2 of the spec files this change edits didn't fit\. /;
    const some = leftNotice(left, ["c", "ran", "a"].map(spec));
    expect(some).toMatch(own);
    const none = leftNotice(left, [spec("ran")]);
    expect(none).not.toMatch(/edits/);
    // The rest is the same but for the order.
    expect(some.replace(own, "").split(": ")[0]).toBe(none.split(": ")[0]);
  });

  it("Confirm an edited spec left out is still named where GitHub cuts a long notice short", async () => {
    const { leftNotice } = await planner();
    const others = Array.from({ length: 250 }, (_, i) =>
      spec(`a-spec-with-a-fairly-long-name-${i}`),
    );
    const edited = ["y-edited", "z-edited"].map(spec);
    const notice = leftNotice([...others, ...edited], edited);
    expect(notice.length).toBeGreaterThan(4_096);
    expect(listed(notice.slice(0, 4_096))!.slice(0, 2)).toEqual(edited);
  });

  it("Confirm the run prints that notice, and the plan's own list stays in name order", async () => {
    const { planSpecs } = await planner();
    const { left } = planSpecs({
      own: ["z", "m"].map(spec),
      mapped: ["m", "b", "z"].map(spec),
      importers: ["c", "a"].map(spec),
      tests: Object.fromEntries(
        ["z", "m", "b", "c", "a"].map((name) => [spec(name), 1_201]),
      ),
    });
    expect(left).toEqual(["a", "b", "c", "m", "z"].map(spec));
    expect(read(SCRIPT)).toContain("`::notice::${leftNotice(plan.left, own)}`");
  });
});

const STACK = "scripts/stack-base.ts";
type Stack = {
  parentOf(body: string | null, labels: string[]): number | null;
  ownBase(commits: {
    main: string;
    head: string;
    left: string;
    cwd?: string;
  }): string;
};
async function stacks(): Promise<Stack> {
  expect(existsSync(at(STACK)), `${STACK} exists`).toBe(true);
  const url = pathToFileURL(at(STACK)).href;
  return (await import(/* @vite-ignore */ url)) as Stack;
}

describe("Reading which pull request another one builds on", () => {
  it.each([
    ["on a line of its own", "Builds on #12"],
    ["among other lines", "## Summary\n\nBuilds on #12\n\nMore."],
    ["with Windows line ends", "Summary\r\nBuilds on #12\r\nMore."],
    ["with words after it", "Builds on #12, which adds the table."],
    ["at the end of a sentence", "Builds on #12."],
    ["in bold", "**Builds on #12**"],
    ["in a list", "- Builds on #12"],
    ["in a list with stars, indented", "  * Builds on #12"],
    ["in any case", "BUILDS ON #12"],
    ["said twice", "Builds on #12\n\nbuilds on #12"],
    ["named twice on one line", "Builds on #12 and #12"],
    [
      "with another one in a remark",
      "Builds on #12 (review against `x`, see #13)",
    ],
    ["with another one later in the line", "Builds on #12, which replaces #13"],
    ["before a comment", "Builds on #12 <!-- the parent -->"],
    ["after a comment", "<!--\nBuilds on #13\n-->\nBuilds on #12"],
    ["after a comment about code", "<!-- ``` -->\nBuilds on #12"],
    ["after code", "```\nBuilds on #13\n```\nBuilds on #12"],
    ["after code with a comment in it", "```html\n<!--\n```\nBuilds on #12"],
    ["after code closed with a longer fence", "```\nx\n`````\nBuilds on #12"],
    ["after code with another fence in it", "~~~\n```\n~~~\nBuilds on #12"],
    ["after a comment's sign in code", "Hidden with `<!--`.\n\nBuilds on #12"],
    ["after code on Windows", "```\r\nx\r\n```\r\nBuilds on #12\r\n"],
  ])("Confirm the number is read %s", async (_, body) => {
    const { parentOf } = await stacks();
    expect(parentOf(body, [])).toBe(12);
    expect(parentOf(body, ["bug"])).toBe(12);
  });

  it.each([
    ["no text", null],
    ["empty text", ""],
    ["no such line", "Closes #12"],
    ["two different numbers", "Builds on #12\nBuilds on #13"],
    ["two numbers with and", "Builds on #749 and #746"],
    ["two numbers with a comma", "Builds on #749, #746"],
    ["two numbers with an ampersand", "Builds on #749 & #746"],
    ["three numbers", "Builds on #749, #746 and #745"],
    ["a comment", "<!-- Builds on #12 -->"],
    ["a line of its own in a comment", "<!--\nBuilds on #12\n-->"],
    [
      "a longer comment",
      "<!-- For a stack:\n\nBuilds on #12\n\nThanks -->\nHi",
    ],
    ["a comment on Windows", "<!--\r\nBuilds on #12\r\n-->"],
    ["a comment never closed", "<!-- For a stack:\nBuilds on #12"],
    ["a code block", "```\nBuilds on #12\n```"],
    ["a code block with a language", "```md\nBuilds on #12\n```"],
    ["a code block of tildes", "~~~\nBuilds on #12\n~~~"],
    ["a code block of tildes with a language", "~~~ md\nBuilds on #12\n~~~"],
    ["a code block never closed", "```\nBuilds on #12\n\nMore."],
    ["a code block of tildes never closed", "~~~\nBuilds on #12"],
    [
      "a code block with a shorter fence in it",
      "````\n```\nBuilds on #12\n````",
    ],
    ["inline code", "`Builds on #12`"],
    ["inline code in two backticks", "``Builds on #12``"],
    ["a sentence that starts with code", "`x` Builds on #12"],
    ["a number inside a sentence", "This builds on #12."],
    ["a quoted line", "> Builds on #12"],
    ["no number", "Builds on #"],
    ["no number sign", "Builds on 12"],
    ["zero", "Builds on #0"],
    ["a letter after the digits", "Builds on #12a"],
    ["a number written another way", "Builds on #1e3"],
    ["zeros and letters", "Builds on #0012abc"],
    ["more than nine digits", "Builds on #1234567890"],
    ["a minus sign", "Builds on #-12"],
    ["a command in place of the number", "Builds on #$(id)"],
    ["a command in backticks", "Builds on #`id`"],
    ["another repository's", "Builds on someone/else#12"],
    ["the number on the next line", "Builds on\n#12"],
  ])("Confirm nothing is read from %s", async (_, body) => {
    const { parentOf } = await stacks();
    expect(parentOf(body, [])).toBeNull();
  });

  it.each([
    "Builds on #12; rm -rf /",
    "Builds on #12$(id)",
    "Builds on #12`id`",
    "Builds on #12 && id",
    "Builds on #12 | id",
    "Builds on #12\u0000id",
    'Builds on #12"; id; "',
    "Builds on #12\n::set-output name=base::id",
  ])(
    "Confirm text trying to break out gives the plain number or nothing: %j",
    async (body) => {
      const { parentOf } = await stacks();
      expect([null, 12]).toContain(parentOf(body, []));
    },
  );

  it("Confirm a pull request that lands a group is compared with main whatever its text says", async () => {
    const { parentOf } = await stacks();
    expect(parentOf("Builds on #12", ["landing group"])).toBeNull();
    expect(parentOf("Builds on #12", ["bug", "landing group"])).toBeNull();
  });
});

// Nobody's own git settings: a runner has no name to commit with, and Windows
// may change line ends.
function useOwnGitSettings() {
  beforeAll(() => {
    const settings = path.join(tempDir(), "gitconfig");
    writeFileSync(settings, "");
    vi.stubEnv("GIT_CONFIG_GLOBAL", settings);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });
}

const WHO = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
};

/** What a file holds, or null to delete it. */
type Files = Record<string, string | null>;

/** A repository of its own, whose main starts with these files. */
function gitRepository(start: Files) {
  const cwd = tempDir();
  const git = (...args: string[]) => {
    const done = spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...WHO },
    });
    expect(done.status, `git ${args.join(" ")}: ${done.stderr}`).toBe(0);
    return done.stdout.trim();
  };
  const put = (files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(cwd, name);
      if (text === null) rmSync(file);
      else {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    }
  };
  /** Commits on a branch, made from `from` when it's new. */
  const commit = (branch: string, files: Files, from?: string) => {
    git("checkout", "-q", ...(from ? ["-b", branch, from] : [branch]));
    put(files);
    git("add", "-A");
    git("commit", "-q", "-m", `on ${branch}`);
  };
  const merge = (into: string, from: string) => {
    git("checkout", "-q", into);
    git("merge", "-q", "--no-ff", "--no-edit", from);
  };
  git("init", "-q", "-b", "main");
  put(start);
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  return { cwd, git, put, commit, merge };
}

describe("Comparing a stacked pull request with the one it builds on", () => {
  useOwnGitSettings();

  function repository() {
    const repo = gitRepository({
      "both.txt": "top\n\n\n\n\n\n\n\nbottom\n",
      "app/changes.txt": "as it was\n",
      "app/parents.txt": "as it was\n",
      "app/goes.txt": "on its way out\n",
      "app/old name.txt": "the same words in a file that moves\n",
      swaps: "a file\n",
    });
    // What each branch changes. The parent's never shows in the child's answer.
    repo.commit(
      "parent",
      {
        "both.txt": "parent's top\n\n\n\n\n\n\n\nbottom\n",
        "app/parents.txt": "parent's\n",
        "app/parent new.txt": "parent's\n",
      },
      "main",
    );
    return repo;
  }
  type Repository = ReturnType<typeof repository>;

  const OWN = {
    "app/changes.txt": "child's\n",
    "app/child é new.txt": "child's\n",
  };
  const OWN_CHANGES = ["A app/child é new.txt", "M app/changes.txt"];

  /**
   * What the child changes, as CI would see it: checked out as its merge into
   * main, with work in progress that has to be left alone.
   */
  async function changes(
    { cwd, git, put }: Repository,
    { parent = "parent" } = {},
  ) {
    const { ownBase } = await stacks();
    const main = git("rev-parse", "main");
    const head = git("rev-parse", "child");
    const left = git("merge-base", parent, "child");
    git("checkout", "-q", "--detach", main);
    git("merge", "-q", "--no-ff", "--no-edit", head);
    put({ "staged.txt": "staged\n", "both.txt": "not staged\n" });
    git("add", "staged.txt");

    const state = () => ({
      head: git("rev-parse", "HEAD"),
      refs: git("for-each-ref"),
      index: git("ls-files", "--stage"),
      status: git("status", "--porcelain"),
      both: readFileSync(path.join(cwd, "both.txt"), "utf8"),
    });
    const before = state();
    const base = ownBase({ main, head, left, cwd });
    expect(state(), "the checkout and the branches are as they were").toEqual(
      before,
    );
    expect(base).toMatch(/^[0-9a-f]{40}$/);
    expect(git("cat-file", "-t", base)).toBe("commit");

    const list = (...options: string[]) =>
      git("diff", "--name-status", "--no-renames", "-z", ...options)
        .split("\0")
        .filter(Boolean)
        .reduce<string[]>(
          (all, part, i) =>
            i % 2
              ? [...all.slice(0, -1), `${all.at(-1)} ${part}`]
              : [...all, part],
          [],
        )
        .sort();
    const found = list(base, "HEAD");
    // The answer has main's own version of each of them.
    const names = found.map((line) => line.slice(2));
    if (names.length)
      expect(list(main, base, "--", ...names), "as main has them").toEqual([]);
    return found;
  }

  it("Confirm a child on its parent is compared for its own files only", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    expect(await changes(repo)).toEqual(OWN_CHANGES);
  });

  it("Confirm commits pushed to the parent since the child left it change nothing", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    repo.commit("parent", {
      "app/parents.txt": "parent's second\n",
      "app/parent new.txt": null,
      "app/parent later.txt": "parent's\n",
    });
    expect(await changes(repo)).toEqual(OWN_CHANGES);
  });

  it("Confirm main merged into the child, and not into its parent, adds none of main's files", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    repo.commit("main", {
      "app/news.txt": "main's\n",
      "app/goes.txt": "main's\n",
    });
    repo.merge("child", "main");
    repo.commit("child", { "app/after.txt": "child's\n" });
    expect(await changes(repo)).toEqual(["A app/after.txt", ...OWN_CHANGES]);
  });

  it("Confirm main moving on since adds none of its files", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    repo.commit("main", {
      "app/news.txt": "main's\n",
      "app/goes.txt": null,
    });
    expect(await changes(repo)).toEqual(OWN_CHANGES);
  });

  it("Confirm a file that both the parent and the child changed counts as the child's", async () => {
    const repo = repository();
    repo.commit(
      "child",
      { "both.txt": "parent's top\n\n\n\n\n\n\n\nchild's bottom\n" },
      "parent",
    );
    expect(await changes(repo)).toEqual(["M both.txt"]);
  });

  it("Confirm files the child adds, deletes, renames and turns into a folder are each listed as that", async () => {
    const repo = repository();
    repo.commit(
      "child",
      {
        "app/child é new.txt": "child's\n",
        "app/goes.txt": null,
        "app/old name.txt": null,
        "app/new name.txt": "the same words in a file that moves\n",
        // Its parent's own, so main never had it.
        "app/parent new.txt": null,
        swaps: null,
        "swaps/inside.txt": "a folder now\n",
      },
      "parent",
    );
    expect(await changes(repo)).toEqual(
      [
        "A app/child é new.txt",
        "A app/new name.txt",
        "A swaps/inside.txt",
        "D app/goes.txt",
        "D app/old name.txt",
        "D swaps",
      ].sort(),
    );
  });

  it("Confirm a child that holds none of its parent is compared for everything it changes", async () => {
    const repo = repository();
    repo.commit("main", { "app/news.txt": "main's\n" });
    repo.commit("child", OWN, "main");
    expect(await changes(repo)).toEqual(OWN_CHANGES);
  });

  it("Confirm a child with nothing of its own is compared for nothing", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    repo.commit("child", {
      "app/changes.txt": "as it was\n",
      "app/child é new.txt": null,
    });
    expect(await changes(repo)).toEqual([]);
  });

  // Nothing changed since it left itself, so without care it would pass with no
  // spec run and nothing said.
  const ALL_CHANGES = [
    "A app/child é new.txt",
    "A app/parent new.txt",
    "M app/changes.txt",
    "M app/parents.txt",
    "M both.txt",
  ];

  it("Confirm a pull request that says it builds on itself is compared with main", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    expect(await changes(repo, { parent: "child" })).toEqual(ALL_CHANGES);
  });

  it("Confirm a pull request that builds on an open one already holding its commits is compared with main", async () => {
    const repo = repository();
    repo.commit("child", OWN, "parent");
    repo.commit("group", { "app/group.txt": "the group's\n" }, "main");
    repo.merge("group", "child");
    expect(await changes(repo, { parent: "group" })).toEqual(ALL_CHANGES);
  });
});

describe("Asking GitHub what a pull request builds on", () => {
  it.each([
    ["a pull request", { PR_NUMBER: "12" }],
    ["a run started by hand", { PR_NUMBER: "" }],
  ])(
    "Confirm %s is compared with main, with a warning, when GitHub can't be read",
    (_, pr) => {
      const nowhere = tempDir();
      const env = { ...process.env };
      // Windows has it as Path.
      for (const key of Object.keys(env))
        if (key.toUpperCase() === "PATH") delete env[key];
      const main = "a".repeat(40);
      const r = spawnSync(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", at(STACK), main],
        {
          cwd: ROOT,
          encoding: "utf8",
          timeout: 60_000,
          env: {
            ...env,
            // A computer without GitHub's own command.
            PATH: nowhere,
            GITHUB_REPOSITORY: "someone/something",
            GITHUB_SHA: "b".repeat(40),
            ...pr,
          },
        },
      );
      expect(r.status, r.stderr).toBe(0);
      // The workflow takes the whole output as the commit.
      expect(r.stdout).toBe(`${main}\n`);
      expect(r.stderr).toMatch(/^::warning::.*compared with main/m);
    },
    90_000,
  );
});

const REPORTER = "tests/support/ci-reporter.ts";

// Runs Playwright for real, without a browser, on small specs in a temporary
// folder, with only the CI reporter and a line reporter.
function runPlaywright(
  files: Record<string, string>,
  {
    summary,
    teardown,
    actions,
  }: { summary?: string; teardown?: string; actions?: boolean } = {},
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
  delete env.GITHUB_ACTIONS;
  if (summary) env.GITHUB_STEP_SUMMARY = summary;
  if (actions) env.GITHUB_ACTIONS = "true";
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
  const failed = path.join(dir, "out", "failed-specs.txt");
  return {
    code: r.status,
    out: `${r.stdout ?? ""}${r.stderr ?? ""}`,
    failedSpecs: existsSync(failed) ? readFileSync(failed, "utf8") : null,
  };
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

  it(
    "Confirm on a runner the files of the specs that failed are written down, without the quarantined ones",
    () => {
      const r = runPlaywright(
        {
          "passes.spec.js": PASSES,
          "wobbly.spec.js": FLAKY,
          "shelved.spec.js": QUARANTINED,
          "broken.spec.js": BROKEN,
        },
        { actions: true },
      );
      expect(r.failedSpecs, r.out).toBe("broken.spec.js\n");
    },
    timeout,
  );

  it("Confirm CI adds the reporter and retries a failed test only in the merge queue and the nightly run", async () => {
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
        "schedule",
        "pull_request",
        "workflow_dispatch",
      ]) {
        const config = await load(event);
        expect(JSON.stringify(config.reporter), event).toContain("ci-reporter");
        if (event === "merge_group" || event === "schedule")
          expect(config.retries, event).toBeGreaterThan(0);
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

/** The name a job shows on a pull request. */
const jobName = (job: string) =>
  job.match(/^ {4}name:\s*(.+)$/m)?.[1].replace(/^(["'])(.*)\1$/, "$2");

/** Says on the pull request itself that a green run tested nothing in a browser. */
const NONE_RAN =
  "e2e (no browser specs ran: too many, left to the merge queue)";
const NONE_PICKED = "e2e (no browser specs ran: this change picks none)";

describe("The ci workflow", () => {
  it("Confirm pull requests run the planned specs split over the planned runners, all behind the required check", () => {
    const { text, jobs } = workflow("ci.yml");
    expect(text).toContain("scripts/e2e-specs.ts");
    const sharded = [...jobs.values()].filter(
      (job) =>
        job.includes("--shard=") &&
        job.includes("fromJSON(needs.e2e-plan.outputs.shards)"),
    );
    expect(
      sharded.length,
      "a job splits the picked specs over the planned runners",
    ).toBe(1);
    const needs = jobs.get("ci")?.match(/^ {4}needs:\s*\[([^\]]*)\]/m)?.[1];
    const needed = (needs ?? "").split(",").map((n) => n.trim());
    for (const id of jobs.keys())
      if (id !== "ci") expect(needed, `ci waits for ${id}`).toContain(id);
  });

  it("Confirm a pull request is compared with the one it builds on, by a job whose token can only read", () => {
    const { head, jobs } = workflow("ci.yml");
    const picking = [...jobs.values()].find((job) => job.includes(SCRIPT));
    expect(picking, "one job picks the specs").toBeDefined();
    expect(picking, "it asks what the pull request builds on").toContain(STACK);
    // A job's own permissions replace the workflow's.
    const permissions =
      picking!.match(/^ {4}permissions:.*(\n {6,}.*)*/m)?.[0] ??
      head.match(/^permissions:.*(\n {2,}.*)*/m)?.[0];
    expect(permissions, "its permissions are set").toBeDefined();
    expect(permissions).not.toMatch(/write/);
    expect(picking).not.toMatch(/secrets\.(?!GITHUB_TOKEN\b)/);
  });

  it("Confirm nothing a pull request says about itself is written into a command", () => {
    const { text } = workflow("ci.yml");
    const lines = text.split("\n");
    const commands: string[] = [];
    for (const [i, line] of lines.entries()) {
      const [, indent, first] = line.match(/^(\s*(?:- )?)run:\s*(.*)$/) ?? [];
      if (first === undefined) continue;
      let command = first;
      for (const next of lines.slice(i + 1)) {
        if (next.trim() && next.search(/\S/) <= indent.length) break;
        command += `\n${next}`;
      }
      commands.push(command);
    }
    expect(commands.length).toBeGreaterThan(5);
    // Its text, title, number, branch and labels are anyone's to write; a
    // command reads them from the environment or from GitHub.
    for (const command of commands)
      for (const [, value] of command.matchAll(/\$\{\{([\s\S]*?)\}\}/g))
        expect(value, command).not.toMatch(
          /github\s*\.\s*(event\b|head_ref|ref_name)|toJSON|inputs\s*\./i,
        );
  });

  it("Confirm the pull request's token is given to nothing but the script that asks what it builds on", () => {
    const { head, jobs } = workflow("ci.yml");
    const picking = [...jobs.values()].find((job) => job.includes(SCRIPT))!;
    const token = /github\.token|GITHUB_TOKEN|GH_TOKEN/;
    const [job, ...steps] = picking.split(/^(?= {6}- )/m);
    expect(job, "not for the whole job").not.toMatch(token);
    const given = steps.filter((step) => token.test(step));
    expect(given, "one step can read GitHub").toHaveLength(1);
    expect(given[0]).toContain(STACK);
    // Nothing else runs in that step, nor hears the token from it.
    expect(given[0]).not.toContain(SCRIPT);
    expect(given[0]).not.toMatch(/\b(pnpm|npm|npx|GITHUB_ENV)\b/);
    // Unless told not to, checkout leaves it in .git/config for every later step.
    const checkouts = steps.filter((step) =>
      /uses:\s*actions\/checkout@/.test(step),
    );
    expect(checkouts.length).toBeGreaterThan(0);
    for (const checkout of checkouts)
      expect(checkout).toMatch(/^ {10}persist-credentials:\s*false\s*$/m);
    expect(head, "not for the whole workflow").not.toMatch(token);
  });

  it("Confirm a green run with no browser specs says why in one job's name, and no other run shows either", () => {
    const { jobs } = workflow("ci.yml");
    const [picking, plan] = [...jobs].find(([, text]) =>
      text.includes(SCRIPT),
    )!;
    // How many were left goes from the script, through the picking job, to here.
    expect(read(SCRIPT)).toContain("left=${plan.left.length}\\n");
    expect(plan).toMatch(
      /^ {6}left:\s*\$\{\{\s*steps\.plan\.outputs\.left\s*\}\}/m,
    );

    const shows = (name: string) => {
      const found = [...jobs.values()].filter((job) => jobName(job) === name);
      expect(found, `one job is named "${name}"`).toHaveLength(1);
      expect(found[0]).not.toMatch(/:\s*write|write-all/);
      const condition = found[0].match(/^ {4}if:\s*(.+)$/m)?.[1] ?? "";
      expect(condition, "it only runs on a condition").not.toBe("");
      // So it's skipped with the picking job, on docs only.
      expect(condition).not.toMatch(/\b(always|cancelled|failure)\s*\(/);
      expect(found[0]).toMatch(
        new RegExp(`^ {4}needs:.*\\b${picking}\\b`, "m"),
      );
      const evaluate = new Function(
        "plan",
        "github",
        `return (${condition
          .replace(/^\$\{\{([\s\S]*)\}\}$/, "$1")
          .replaceAll(`needs.${picking}`, "plan")});`,
      );
      return (shards: string, left: string, full: string) =>
        Boolean(
          evaluate(
            { outputs: { shards, left, full } },
            { event_name: "pull_request" },
          ),
        );
    };
    const tooMany = shows(NONE_RAN);
    const nothing = shows(NONE_PICKED);
    // GitHub reads an output that was never written as empty.
    for (const [what, shards, left, full, named] of [
      ["every picked spec was left", "[]", "7", "false", NONE_RAN],
      ["no spec was picked", "[]", "0", "false", NONE_PICKED],
      ["every picked spec ran", "[1]", "0", "false", null],
      ["some specs ran", "[1,2]", "7", "false", null],
      ["the whole suite runs", "[]", "0", "true", null],
      ["the picking job was skipped", "", "", "", null],
    ] as const) {
      expect(tooMany(shards, left, full), `${what}: too many`).toBe(
        named === NONE_RAN,
      );
      expect(nothing(shards, left, full), `${what}: picks none`).toBe(
        named === NONE_PICKED,
      );
    }
  });

  it("Confirm the changed specs' job says in its name how many spec files were left to the merge queue, and nothing extra when none were", () => {
    const { jobs } = workflow("ci.yml");
    const changed = [...jobs.values()].find((job) =>
      job.includes("needs.e2e-plan.outputs.specs"),
    )!;
    const { browser_checks: checks } = JSON.parse(read("agency.json"));
    // The name as GitHub works it out.
    const shown = (left: string) =>
      (jobName(changed) ?? "").replace(
        /\$\{\{([\s\S]*?)\}\}/g,
        (_, expression: string) =>
          String(
            new Function(
              "plan",
              "matrix",
              "total",
              "format",
              `return (${expression
                .replaceAll("needs.e2e-plan", "plan")
                .replaceAll("strategy.job-total", "total")
                // Two in a row are one, in YAML's own single quotes.
                .replace(
                  /(?<=[\w ])''(?=[\w,{])|(?<=[\w}])''(?=[\w ,)])/g,
                  "'",
                )});`,
            )(
              { outputs: { left, shards: "[1,2,3]" } },
              { shard: 1 },
              3,
              (text: string, ...values: unknown[]) =>
                text.replace(/\{(\d+)\}/g, (__, n) =>
                  String(values[Number(n)]),
                ),
            ),
          ),
      );
    expect(shown("0")).toBe("e2e (changed specs 1/3)");
    for (const left of ["1", "190"]) {
      const name = shown(left);
      expect(name).toMatch(/^e2e \(changed specs 1\/3\b.*\)$/);
      // The same words whatever the number, so it reads right for one too.
      expect(name).toContain(`left to the merge queue: ${left})`);
      expect(name, "agency.json knows it as a browser job").toMatch(
        new RegExp(checks.ran),
      );
      expect([NONE_RAN, NONE_PICKED]).not.toContain(name);
    }
  });

  it("Confirm agency.json tells the browser jobs that ran, the specs left out and the spec files apart", async () => {
    const { browser_checks: checks } = JSON.parse(read("agency.json")) as {
      browser_checks?: Record<"ran" | "left_out" | "specs", string>;
    };
    expect(checks, "agency.json has browser_checks").toBeDefined();
    const { jobs } = workflow("ci.yml");

    // The names GitHub shows, with a matrix's parts filled in.
    const shown = (job: string) =>
      (jobName(job) ?? "")
        .replace(/\$\{\{\s*matrix\.project\s*\}\}/g, "phone")
        .replace(/\$\{\{[^}]*\}\}/g, "2");
    const ran = [...jobs]
      .filter(([, job]) => new RegExp(checks!.ran).test(shown(job)))
      .map(([id]) => id);
    const changed = [...jobs]
      .filter(([, job]) => job.includes("needs.e2e-plan.outputs.specs"))
      .map(([id]) => id);
    expect(changed).toHaveLength(1);
    expect(ran, "only the job that runs the picked specs").toEqual(changed);

    // The notice as the script writes it, with and without edited specs in it.
    const { leftNotice } = await planner();
    const left = ["events", "guests.alone.switches-off", "roster"].map(spec);
    for (const [out, own] of [
      [left, []],
      [left, [spec("roster")]],
      [left, left],
      [[left[0]], []],
      [[left[0]], [left[0]]],
    ]) {
      const notice = leftNotice(out, own);
      const named = notice.match(new RegExp(checks!.left_out))?.[1];
      expect(named?.split(", ").sort(), notice).toEqual(out);
    }
    expect("Playwright listed no tests").not.toMatch(
      new RegExp(checks!.left_out),
    );

    const specs = new RegExp(checks!.specs);
    const files = readdirSync(at("tests/acceptance")).map(
      (file) => `tests/acceptance/${file}`,
    );
    expect(files.filter((file) => specs.test(file))).toEqual(
      files.filter((file) => file.endsWith(".spec.ts")),
    );
    for (const other of [
      "tests/screenshots/buttons.spec.ts",
      "app/tests/acceptance/events.spec.ts",
      "tests/acceptance/events.spec.ts.snap",
    ])
      expect(other).not.toMatch(specs);
  });

  it("Confirm a merge queue run never has more than 18 jobs side by side, with the whole suite or the most picked specs", async () => {
    // The most runners the queue plans before it takes the whole suite instead.
    const { planQueue } = await planner();
    let picked = 0;
    for (let tests = 1; tests < 100_000; tests += 100) {
      const plan = planQueue([spec("x")], { [spec("x")]: tests });
      if (plan.full) break;
      picked = Math.max(picked, plan.shards);
    }
    expect(picked, "picked specs run in the queue").toBeGreaterThan(0);
    const shards = Array.from({ length: picked }, (_, i) => i + 1);

    const { jobs } = workflow("ci.yml");
    const needs = jobNeeds(jobs);

    /** How many runners a job takes: one for each combination of its matrix. */
    const runners = (id: string) => {
      const matrix = jobs.get(id)!.match(/^ {6}matrix:.*(\n {7,}.*)*/m)?.[0];
      if (!matrix) return 1;
      if (/fromJSON\(\s*github\./.test(matrix))
        return shardList(jobs.get(id)!, "merge_group").length;
      // As many as the picking job says.
      if (matrix.includes("fromJSON(needs.e2e-plan.outputs.shards)"))
        return picked;
      const lists = [...matrix.matchAll(/^ {8}[\w-]+:\s*\[([^\]]*)\]/gm)];
      const entries = matrix.match(/^ {10}- /gm)?.length ?? 0;
      expect(
        Boolean(entries) !== Boolean(lists.length),
        `${id}: a matrix this test can count, a list of entries or of values`,
      ).toBe(true);
      return (
        entries ||
        lists.reduce((all, [, list]) => all * list.split(",").length, 1)
      );
    };

    const after = (id: string): string[] =>
      needs.get(id)!.flatMap((other) => [other, ...after(other)]);

    /** The largest group of jobs that can run side by side for one plan. */
    const busiest = (plan: Record<string, string>) => {
      const changes = {
        docs_only: "",
        screenshots: "true",
        messages: "true",
      };
      const outputs = Object.fromEntries(
        [...jobs.keys()].map((id) => [
          id,
          { outputs: id === "e2e-plan" ? plan : changes },
        ]),
      );
      // None of a group waits for another in it.
      let most = { count: 0, jobs: [] as string[] };
      const grow = (rest: string[], group: string[], count: number) => {
        if (count > most.count) most = { count, jobs: group };
        rest.forEach((id, i) => {
          const free = group.every(
            (one) => !after(id).includes(one) && !after(one).includes(id),
          );
          if (free)
            grow(rest.slice(i + 1), [...group, id], count + runners(id));
        });
      };
      grow(jobsThatRun(jobs, "merge_group", outputs), [], 0);
      return most;
    };

    const whole = busiest({ full: "true", shards: "[]", left: "0" });
    // The whole suite alone takes 14, so fewer would mean jobs went uncounted.
    expect(whole.count).toBeGreaterThan(14);
    expect(whole.count, whole.jobs.join(", ")).toBeLessThanOrEqual(18);
    const some = busiest({
      full: "false",
      shards: JSON.stringify(shards),
      left: "0",
    });
    expect(some.jobs).toContain("e2e-changed");
    expect(some.jobs).not.toContain("e2e");
    expect(some.count, some.jobs.join(", ")).toBeLessThanOrEqual(18);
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

  it("Confirm the check before launch gives its runners the same time limit as the merge queue's", () => {
    // Both split the same tests the same way, so they need the same time.
    const limit = (file: string) => {
      const suite = [...workflow(file).jobs.values()].filter((job) =>
        /project:\s*desktop\b/.test(job),
      );
      expect(suite, `${file} has one job for the whole suite`).toHaveLength(1);
      const minutes = suite[0].match(/^ {4}timeout-minutes:\s*(\d+)/m)?.[1];
      expect(minutes, `${file} sets a time limit`).toBeDefined();
      return minutes;
    };
    expect(limit("launch-check.yml")).toBe(limit("ci.yml"));
  });

  it("Confirm Vitest runs in a job of its own, split over four runners on a pull request and two in the merge queue, the nightly run and a run started by hand, with every part run", () => {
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

    for (const [event, count] of [
      ["pull_request", 4],
      ["merge_group", 2],
      ["schedule", 2],
      ["workflow_dispatch", 2],
    ] as const)
      expect(shardList(job, event), `${id} on ${event}`).toEqual(
        Array.from({ length: count }, (_, i) => i + 1),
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
    // job-total counts every combination, so shard is the only thing varied.
    expect(total).toContain("strategy.job-total");
    const matrix = job.match(/^ {6}matrix:.*(\n {7,}.*)*/m)?.[0] ?? "";
    expect([...matrix.matchAll(/^ {8}([\w-]+):/gm)].map((m) => m[1])).toEqual([
      "shard",
    ]);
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

  it.each([
    [
      "the sheet that shares a calendar",
      "app/(app)/(shell)/events/share-calendar.tsx",
      ["calendar-sharing"],
    ],
    // Hundreds of specs import it, far more than the runners can take.
    [
      "the calendars on the server",
      "server/calendars.ts",
      ["calendar-sharing"],
    ],
  ])(
    "Confirm a change to %s picks the specs that open it",
    async (_, file, features) => {
      expect(existsSync(at(file)), `${file} exists`).toBe(true);
      const { mappedSpecs } = await planner();
      const got = mappedSpecs([file], load(), specFiles());
      expect(got.specs).toEqual(expect.arrayContaining(features.map(spec)));
      expect(got.unmapped).toEqual([]);
    },
  );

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
  run: {
    cancelled: boolean;
    failed: boolean;
    event: string;
    ref?: string;
    needs?: Record<string, { outputs: Record<string, string> }>;
  },
) {
  let expr = condition.replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").trim() || "true";
  if (!/\b(always|cancelled|success|failure)\s*\(/.test(expr))
    expr = `success() && (${expr})`;
  // A job's name can hold a hyphen, which JavaScript reads as a minus.
  expr = expr.replace(/\bneeds\.([\w-]+)\./g, 'needs["$1"].');
  const evaluate = new Function(
    "always",
    "cancelled",
    "success",
    "failure",
    "github",
    "needs",
    `return (${expr});`,
  );
  return Boolean(
    evaluate(
      () => true,
      () => run.cancelled,
      () => !run.cancelled && !run.failed,
      () => run.failed,
      { event_name: run.event, ref_name: run.ref },
      run.needs,
    ),
  );
}

// The jobs each job waits for.
function jobNeeds(jobs: Map<string, string>) {
  return new Map(
    [...jobs].map(([id, job]) => {
      const list = job.match(
        /^ {4}needs:([ \t]*[\w-]+|\s*\[[^\]]*\]|(\n {6}- [\w-]+)+)/m,
      )?.[1];
      return [id, list?.match(/\w[\w-]*/g) ?? []];
    }),
  );
}

/** The jobs GitHub starts when every job that runs passes. */
function jobsThatRun(
  jobs: Map<string, string>,
  event: string,
  outputs: Record<string, { outputs: Record<string, string> }>,
) {
  const needs = jobNeeds(jobs);
  // Without a status function, a job is also left out when one it needs was.
  const runs = (id: string): boolean => {
    const condition = jobs.get(id)!.match(/^ {4}if:\s*(.+)$/m)?.[1] ?? "true";
    const waits = /\b(always|cancelled|failure)\s*\(/.test(condition);
    return (
      (waits || needs.get(id)!.every(runs)) &&
      jobRuns(condition, {
        cancelled: false,
        failed: false,
        event,
        needs: outputs,
      })
    );
  };
  return [...jobs.keys()].filter(runs);
}

/** A job's `shard` matrix on one event, written out or worked out from it. */
function shardList(job: string, event: string): number[] {
  const value = job
    .match(/^ {8}shard:(.*(?:\n {9,}.*)*)/m)?.[1]
    .replace(/^\s*[>|][+-]?/, "")
    .replace(/\s+/g, " ")
    .trim();
  expect(value, "the job has a shard matrix").toBeTruthy();
  const expr = value!.match(/^\$\{\{(.*)\}\}$/)?.[1];
  if (!expr) return JSON.parse(value!) as number[];
  const evaluate = new Function("github", "fromJSON", `return (${expr});`);
  return evaluate({ event_name: event }, JSON.parse) as number[];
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

const ciJob = () => workflow("ci.yml").jobs.get("ci") ?? "";

/**
 * The required check's own shell step, run for real on made-up results. `jq`
 * is a command to run in jq's place, for when it goes wrong.
 */
function requiredCheck({ jq }: { jq?: string } = {}) {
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
      jq
        ? `jq() { ${jq}; }`
        : `command -v jq > /dev/null || jq() { "${slashes(process.execPath)}" "${slashes(standIn)}" "$@"; }`,
      ...body,
    ].join("\n"),
  );
  const bash = bashPath();

  // Docs only, no component drawn and no plan: the run that lets the most jobs
  // be skipped.
  const check = (
    results: Record<string, string>,
    run: Record<string, string> = {},
  ) => {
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
        SHARDS: "",
        FULL: "",
        LANDING: "",
        GITHUB_EVENT_NAME: "pull_request",
        ...run,
      },
    });
    return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  };
  return { needed, check };
}

describe("The required ci check", () => {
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
    const { needed, check } = requiredCheck();
    const skipped = check({ changes: "success" });
    expect(skipped.code, skipped.out).toBe(0);
    for (const id of needed)
      for (const result of ["failure", "cancelled"]) {
        const r = check({ changes: "success", [id]: result });
        expect(r.code, `${id} ${result}: ${r.out}`).toBe(1);
        expect(r.out).toContain(`${id} didn't pass (${result})`);
      }
  }, 120_000);

  it("Confirm the required check fails when it can't read which jobs ran", () => {
    const unread = "Couldn't read which jobs ran";
    // Nothing else is wrong, so only the reading can fail it.
    const { check: failing } = requiredCheck({ jq: "return 5" });
    const failed = failing({ changes: "success" });
    expect(failed.code, `jq failed: ${failed.out}`).not.toBe(0);

    const { check: silent } = requiredCheck({ jq: "true" });
    const empty = silent({ changes: "success" });
    expect(empty.code, `jq said nothing: ${empty.out}`).toBe(1);
    expect(empty.out).toContain(unread);

    const { check } = requiredCheck();
    const none = check({ changes: "success" }, { NEEDS: "{}" });
    expect(none.code, `no jobs listed: ${none.out}`).toBe(1);
    expect(none.out).toContain(unread);
  }, 120_000);

  it("Confirm the required check accepts the jobs that say no browser specs ran as skipped or passed, and never as failed or cancelled", () => {
    const { needed, check } = requiredCheck();
    const jobs = [...workflow("ci.yml").jobs];
    const [tooMany, nothing] = [NONE_RAN, NONE_PICKED].map((name) => {
      const id = jobs.find(([, job]) => jobName(job) === name)?.[0];
      expect(id, `a job is named "${name}"`).toBeDefined();
      expect(needed).toContain(id);
      return id!;
    });
    const passed = Object.fromEntries(needed.map((id) => [id, "success"]));
    const neither = { [tooMany]: "skipped", [nothing]: "skipped" };
    const run = (results: Record<string, string>, shards: string) =>
      check(
        { ...passed, e2e: "skipped", ...results },
        {
          DOCS_ONLY: "",
          SCREENSHOTS: "true",
          SHARDS: shards,
          FULL: "false",
        },
      );

    const ran = run(neither, "[1]");
    expect(ran.code, ran.out).toBe(0);
    const whole = check(
      { ...passed, ...neither, "e2e-changed": "skipped" },
      { DOCS_ONLY: "", SCREENSHOTS: "true", SHARDS: "[]", FULL: "true" },
    );
    expect(whole.code, whole.out).toBe(0);

    for (const shown of [tooMany, nothing]) {
      const said = { ...neither, "e2e-changed": "skipped" };
      const green = run({ ...said, [shown]: "success" }, "[]");
      expect(green.code, `${shown}: ${green.out}`).toBe(0);
      for (const result of ["failure", "cancelled"]) {
        const r = run({ ...said, [shown]: result }, "[]");
        expect(r.code, `${shown} ${result}: ${r.out}`).toBe(1);
        expect(r.out).toContain(`${shown} didn't pass (${result})`);
      }
    }
    // Only those jobs' skips are new: the others still have to run.
    const quick = run({ ...neither, quick: "skipped" }, "[1]");
    expect(quick.code, quick.out).toBe(1);
  }, 120_000);
  it.each([
    [
      "the plan failed",
      { "e2e-plan": "failure", "e2e-changed": "skipped", e2e: "skipped" },
      { SHARDS: "", FULL: "" },
      "e2e-plan didn't pass (failure)",
    ],
    [
      "the plan was skipped",
      { "e2e-plan": "skipped", "e2e-changed": "skipped", e2e: "skipped" },
      { SHARDS: "", FULL: "" },
      "didn't pass (skipped)",
    ],
    [
      "the plan passed and wrote nothing",
      { "e2e-changed": "skipped", e2e: "skipped" },
      { SHARDS: "", FULL: "" },
      "didn't pass (skipped)",
    ],
    [
      "the plan asked for every spec and they were skipped",
      { "e2e-changed": "skipped", e2e: "skipped" },
      { SHARDS: "[]", FULL: "true" },
      "e2e didn't pass (skipped)",
    ],
    [
      "the plan picked specs and they were skipped",
      { "e2e-changed": "skipped", e2e: "skipped" },
      { SHARDS: "[1,2]", FULL: "false" },
      "e2e-changed didn't pass (skipped)",
    ],
  ])(
    "Confirm the required check fails when %s",
    (_, results, plan, said) => {
      expect(ciJob()).toMatch(
        /^ {10}SHARDS:\s*\$\{\{\s*needs\.e2e-plan\.outputs\.shards\s*\}\}\s*$/m,
      );
      expect(ciJob()).toMatch(
        /^ {10}FULL:\s*\$\{\{\s*needs\.e2e-plan\.outputs\.full\s*\}\}\s*$/m,
      );
      const { needed, check } = requiredCheck();
      const passed = Object.fromEntries(needed.map((id) => [id, "success"]));
      const r = check(
        {
          ...passed,
          "e2e-none": "skipped",
          "e2e-nothing": "skipped",
          ...results,
        },
        { DOCS_ONLY: "", SCREENSHOTS: "true", ...plan },
      );
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain(said);
    },
    60_000,
  );

  it("Confirm the required check counts the messages job, and passes it skipped only when nothing it's made of changed", () => {
    const { needed, check } = requiredCheck();
    expect(needed).toContain("messages");
    expect(ciJob()).toMatch(
      /^ {10}MESSAGES:\s*\$\{\{\s*needs\.changes\.outputs\.messages\s*\}\}\s*$/m,
    );
    const passed = Object.fromEntries(needed.map((id) => [id, "success"]));
    const run = (result: string, messages: string) =>
      check(
        { ...passed, messages: result },
        {
          DOCS_ONLY: "",
          SCREENSHOTS: "true",
          SHARDS: "[1]",
          FULL: "false",
          MESSAGES: messages,
        },
      );

    const green = run("success", "true");
    expect(green.code, green.out).toBe(0);
    for (const result of ["skipped", "failure", "cancelled"]) {
      const r = run(result, "true");
      expect(r.code, `${result}: ${r.out}`).toBe(1);
      expect(r.out).toContain(`messages didn't pass (${result})`);
    }
    const other = run("skipped", "");
    expect(other.code, other.out).toBe(0);
    // Without knowing what changed, a skip says nothing.
    const unknown = check(
      { ...passed, changes: "failure", messages: "skipped" },
      { DOCS_ONLY: "", SCREENSHOTS: "true", SHARDS: "[1]", MESSAGES: "" },
    );
    expect(unknown.code, unknown.out).toBe(1);
  }, 120_000);
});

const LANDING = "scripts/landing-group.ts";
type CheckRun = {
  name: string;
  status: string;
  conclusion: string | null;
  app: { slug: string } | null;
  check_suite: { id: number };
};
type Pull = {
  number: number;
  body: string | null;
  state: string;
  merged_at: string | null;
  base: { ref: string };
  head: { sha: string; repo: { full_name: string } | null };
};
type Landing = {
  LEFT_TO_QUEUE: string;
  testedAlready(input: {
    main: string;
    head: string;
    number: number;
    github: {
      repo: string;
      open(): Pull[];
      pull(number: number): Pull;
      checks(sha: string): CheckRun[];
    };
    cwd?: string;
  }): { tested: boolean; why: string };
};
async function landingScript(): Promise<Landing> {
  expect(existsSync(at(LANDING)), `${LANDING} exists`).toBe(true);
  return (await import(pathToFileURL(at(LANDING)).href)) as Landing;
}

const run = (
  name: string,
  conclusion: string | null,
  suite = 1,
  app = "github-actions",
): CheckRun => ({
  name,
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  app: { slug: app },
  check_suite: { id: suite },
});
const PASSED = [run("ci", "success")];

const REPO = "someone/something";
/** The landing pull request's own number. */
const ITSELF = 9;

type Fake = {
  number: number;
  branch: string;
  checks?: CheckRun[];
  body?: string;
  state?: "open" | "closed";
  merged?: boolean;
  from?: string;
  /** The branch it was opened against. */
  base?: string;
};

function landingRepository() {
  const repo = gitRepository({
    "both.txt": "top\n\n\n\n\n\n\n\nbottom\n",
    "app/start.txt": "as it was\n",
  });
  repo.git("branch", "landing", "main");
  const sha = (ref: string) => repo.git("rev-parse", ref);
  /** A pull request's branch with one commit of its own. */
  const work = (branch: string, from = "main", files?: Files) =>
    repo.commit(branch, files ?? { [`app/${branch}.txt`]: "work\n" }, from);
  const land = (...branches: string[]) => {
    for (const branch of branches) repo.merge("landing", branch);
  };
  /** Merges into the landing branch, stopping before the commit is made. */
  const mergeByHand = (branch: string, status: number, files: Files) => {
    repo.git("checkout", "-q", "landing");
    const merged = spawnSync(
      "git",
      ["merge", "--no-ff", "--no-commit", branch],
      { cwd: repo.cwd, env: { ...process.env, ...WHO } },
    );
    expect(merged.status, `merging ${branch}`).toBe(status);
    repo.put(files);
    repo.git("add", "-A");
    repo.git("commit", "-q", "--no-edit");
  };

  /** Asks about the landing branch, with GitHub knowing these pull requests. */
  const ask = async (...pulls: Fake[]) => {
    const { testedAlready } = await landingScript();
    const all: Fake[] = [
      ...pulls,
      // Its own checks are the run that's asking.
      { number: ITSELF, branch: "landing", checks: [run("ci", null)] },
    ];
    const asPull = (p: Fake): Pull => ({
      number: p.number,
      body: p.body ?? null,
      state: p.state ?? "open",
      merged_at: p.merged ? "2026-01-01T00:00:00Z" : null,
      base: { ref: p.base ?? "main" },
      head: { sha: sha(p.branch), repo: { full_name: p.from ?? REPO } },
    });
    const state = () => [
      sha("HEAD"),
      repo.git("for-each-ref"),
      repo.git("status", "--porcelain"),
    ];
    const before = state();
    const answer = testedAlready({
      main: sha("main"),
      head: sha("landing"),
      number: ITSELF,
      cwd: repo.cwd,
      github: {
        repo: REPO,
        open: () => all.map(asPull).filter((p) => p.state === "open"),
        pull: (number) => {
          const found = all.find((p) => p.number === number);
          if (!found) throw new Error(`no pull request #${number}`);
          return asPull(found);
        },
        checks: (commit) =>
          all
            .filter((p) => sha(p.branch) === commit)
            .flatMap((p) => p.checks ?? []),
      },
    });
    expect(state(), "the checkout and the branches are as they were").toEqual(
      before,
    );
    expect(answer.why).toEqual(expect.any(String));
    return answer;
  };
  return { ...repo, sha, work, land, mergeByHand, ask };
}

const passed = (
  number: number,
  branch: string,
  more?: Partial<Fake>,
): Fake => ({
  number,
  branch,
  checks: PASSED,
  ...more,
});

describe("Telling whether a landing pull request was tested already", () => {
  useOwnGitSettings();

  const TOP = { "both.txt": "a's top\n\n\n\n\n\n\n\nbottom\n" };
  const BOTTOM = { "both.txt": "top\n\n\n\n\n\n\n\nb's bottom\n" };
  const SAME_LINE = { "both.txt": "b's top\n\n\n\n\n\n\n\nbottom\n" };
  const MARKED =
    "<<<<<<< HEAD\na's top\n=======\nb's top\n>>>>>>> b\n\n\n\n\n\n\n\nbottom\n";

  it("Confirm a landing pull request whose pull requests each passed on the commit it holds, joined by clean merges, was tested already", async () => {
    const repo = landingRepository();
    repo.work("a", "main", TOP);
    repo.work("b", "main", BOTTOM);
    repo.work("elsewhere");
    repo.land("a", "b");
    const answer = await repo.ask(
      passed(1, "a", {
        checks: [...PASSED, run("something else", "failure")],
      }),
      passed(2, "b"),
      // Not held, so how it did says nothing about this one.
      { number: 3, branch: "elsewhere", checks: [run("ci", "failure")] },
    );
    expect(answer.tested, answer.why).toBe(true);
  });

  it("Confirm clean merges of main, into the landing branch and into a pull request, still count as tested", async () => {
    const repo = landingRepository();
    repo.work("a");
    repo.work("b");
    repo.land("a");
    repo.commit("main", { "app/news.txt": "main's\n" });
    repo.merge("b", "main");
    repo.land("b");
    repo.commit("main", { "app/more news.txt": "main's\n" });
    repo.merge("landing", "main");
    const answer = await repo.ask(passed(1, "a"), passed(2, "b"));
    expect(answer.tested, answer.why).toBe(true);
  });

  it("Confirm a conflict settled by hand in the landing branch means everything runs", async () => {
    const repo = landingRepository();
    repo.work("a", "main", TOP);
    repo.work("b", "main", SAME_LINE);
    repo.land("a");
    repo.mergeByHand("b", 1, {
      "both.txt": "a's and b's top\n\n\n\n\n\n\n\nbottom\n",
    });
    const answer = await repo.ask(passed(1, "a"), passed(2, "b"));
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm a merge committed with its conflict markers left in means everything runs", async () => {
    const repo = landingRepository();
    repo.work("a", "main", TOP);
    repo.work("b", "main", SAME_LINE);
    repo.land("a");
    repo.mergeByHand("b", 1, { "both.txt": MARKED });
    const answer = await repo.ask(passed(1, "a"), passed(2, "b"));
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm an edit slipped into an otherwise clean merge means everything runs", async () => {
    const repo = landingRepository();
    repo.work("a");
    repo.work("b");
    repo.land("a");
    repo.mergeByHand("b", 0, { "app/start.txt": "slipped in\n" });
    const answer = await repo.ask(passed(1, "a"), passed(2, "b"));
    expect(answer.tested, answer.why).toBe(false);
  });

  it.each([
    [
      "a commit made on the landing branch",
      (repo: ReturnType<typeof landingRepository>) =>
        repo.commit("landing", { "app/extra.txt": "extra\n" }),
    ],
    [
      "a merged branch that has no pull request",
      (repo: ReturnType<typeof landingRepository>) => {
        repo.work("loose");
        repo.land("loose");
      },
    ],
    [
      "one merge of three commits",
      (repo: ReturnType<typeof landingRepository>) => {
        repo.work("c");
        repo.work("d");
        repo.git("checkout", "-q", "landing");
        repo.git("merge", "-q", "--no-ff", "--no-edit", "c", "d");
      },
    ],
  ])("Confirm %s means everything runs", async (_, add) => {
    const repo = landingRepository();
    repo.work("a");
    repo.land("a");
    add(repo);
    const others = repo.git("branch", "--list", "c", "d")
      ? [passed(3, "c"), passed(4, "d")]
      : [];
    const answer = await repo.ask(passed(1, "a"), ...others);
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm an older commit of a pull request, merged instead of its latest, means everything runs", async () => {
    const repo = landingRepository();
    repo.work("a");
    repo.commit("a", { "app/a second.txt": "more\n" });
    repo.work("b");
    repo.land("a~1", "b");
    const answer = await repo.ask(passed(1, "a"), passed(2, "b"));
    expect(answer.tested, answer.why).toBe(false);
  });

  it.each([
    ["has no ci check", { checks: [] }],
    [
      "has a ci check only from another app",
      { checks: [run("ci", "success", 1, "someone-else")] },
    ],
    ["is still running ci", { checks: [run("ci", null)] }],
    ["failed ci", { checks: [run("ci", "failure")] }],
    ["had ci cancelled", { checks: [run("ci", "cancelled")] }],
    [
      "failed one of its two ci runs",
      { checks: [...PASSED, run("ci", "failure", 2)] },
    ],
    ["comes from a fork", { from: "somebody/fork" }],
  ])(
    "Confirm everything runs when a pull request it holds %s, even with its commits inside one that passed",
    async (_, how) => {
      const repo = landingRepository();
      repo.work("a");
      repo.work("b", "a");
      repo.land("b");
      const answer = await repo.ask(passed(1, "a", how), passed(2, "b"));
      expect(answer.tested, answer.why).toBe(false);
    },
  );

  it("Confirm the label on an ordinary pull request, which holds no other, skips nothing", async () => {
    const repo = landingRepository();
    repo.commit("landing", { "app/own.txt": "its own\n" });
    repo.commit("main", { "app/news.txt": "main's\n" });
    repo.merge("landing", "main");
    repo.work("elsewhere");
    for (const own of [[run("ci", null)], PASSED]) {
      const answer = await repo.ask(passed(3, "elsewhere"), {
        number: ITSELF,
        branch: "landing",
        checks: own,
      });
      expect(answer.tested, answer.why).toBe(false);
    }
  });

  it("Confirm a pull request that skipped its own tests for the merge queue proves nothing by itself", async () => {
    const { LEFT_TO_QUEUE } = await landingScript();
    const repo = landingRepository();
    repo.work("a");
    repo.land("a");
    const skipped = [run("ci", "success"), run(LEFT_TO_QUEUE, "success")];
    const answer = await repo.ask(passed(1, "a", { checks: skipped }));
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm a pull request that skipped its own tests doesn't stop the skip when another that ran them holds its commits", async () => {
    const { LEFT_TO_QUEUE } = await landingScript();
    const repo = landingRepository();
    repo.work("a");
    repo.work("b", "a");
    repo.land("b");
    const skipped = [run("ci", "success"), run(LEFT_TO_QUEUE, "success")];
    const answer = await repo.ask(
      passed(1, "a", { checks: skipped }),
      passed(2, "b"),
    );
    expect(answer.tested, answer.why).toBe(true);
  });

  it("Confirm a pass counts when the job for skipped tests was itself skipped, or the browser specs were left to the merge queue", async () => {
    const { LEFT_TO_QUEUE } = await landingScript();
    const repo = landingRepository();
    repo.work("a");
    repo.work("b");
    repo.land("a", "b");
    const answer = await repo.ask(
      passed(1, "a", {
        checks: [run("ci", "success"), run(LEFT_TO_QUEUE, "skipped")],
      }),
      passed(2, "b", {
        checks: [run("ci", "success"), run(NONE_RAN, "success")],
      }),
    );
    expect(answer.tested, answer.why).toBe(true);
  });

  /** #2 is built on #1 and says so; the landing branch holds #2 from its top. */
  function stack() {
    const repo = landingRepository();
    repo.work("a");
    repo.work("b", "a");
    repo.land("b");
    return repo;
  }
  const child = passed(2, "b", { body: "Builds on #1" });

  it("Confirm a stack held through its top was tested already when the one below passed too, or has merged", async () => {
    const open = await stack().ask(passed(1, "a"), child);
    expect(open.tested, open.why).toBe(true);
    const merged = await stack().ask(
      passed(1, "a", { state: "closed", merged: true }),
      child,
    );
    expect(merged.tested, merged.why).toBe(true);
  });

  it("Confirm everything runs when the one below in a stack was closed without merging", async () => {
    const answer = await stack().ask(
      passed(1, "a", { state: "closed" }),
      child,
    );
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm everything runs when the one below in a stack has moved on to a commit that isn't held", async () => {
    const repo = stack();
    repo.commit("a", { "app/a later.txt": "later\n" });
    const answer = await repo.ask(passed(1, "a"), child);
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm everything runs when a pull request it holds was opened against a branch other than main", async () => {
    const repo = landingRepository();
    // No pull request holds this branch's own commit.
    repo.work("untested");
    repo.work("docs", "untested", { "docs/notes.md": "notes\n" });
    repo.land("docs");
    const onMain = await repo.ask(passed(1, "docs"));
    expect(onMain.tested, onMain.why).toBe(true);
    const answer = await repo.ask(passed(1, "docs", { base: "untested" }));
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm everything runs when the one below in a stack was merged into a branch other than main", async () => {
    const below = { state: "closed", merged: true } as const;
    const onMain = await stack().ask(passed(1, "a", below), child);
    expect(onMain.tested, onMain.why).toBe(true);
    const answer = await stack().ask(
      passed(1, "a", { ...below, base: "other" }),
      child,
    );
    expect(answer.tested, answer.why).toBe(false);
  });

  it("Confirm the command prints false, with a warning, when GitHub can't be read", () => {
    const repo = landingRepository();
    repo.work("a");
    repo.land("a");
    // As CI has it: the pull request merged into main.
    repo.git("checkout", "-q", "--detach", "main");
    repo.git("merge", "-q", "--no-ff", "--no-edit", "landing");
    expect(existsSync(at(LANDING)), `${LANDING} exists`).toBe(true);
    const env: NodeJS.ProcessEnv = { ...process.env, ...WHO };
    // Windows has it as Path.
    for (const key of Object.keys(env))
      if (key.toUpperCase() === "PATH") delete env[key];
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        at(LANDING),
        repo.sha("main"),
      ],
      {
        cwd: repo.cwd,
        encoding: "utf8",
        timeout: 60_000,
        env: {
          ...env,
          // A computer without GitHub's own command.
          PATH: tempDir(),
          GITHUB_REPOSITORY: REPO,
          PR_NUMBER: String(ITSELF),
          GITHUB_SHA: repo.sha("HEAD"),
        },
      },
    );
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe("false\n");
    expect(r.stderr).toMatch(/^::warning::/m);
  }, 90_000);

  it("Confirm the job that shows the tests were skipped isn't counted as browser specs having run", async () => {
    const { LEFT_TO_QUEUE } = await landingScript();
    const { browser_checks } = JSON.parse(read("agency.json")) as {
      browser_checks: { ran: string };
    };
    expect(LEFT_TO_QUEUE).toEqual(expect.any(String));
    expect(LEFT_TO_QUEUE).not.toBe("");
    expect(LEFT_TO_QUEUE).not.toMatch(new RegExp(browser_checks.ran));
  });
});

/** The `changes` job's step that asks whether the change was tested already. */
function landingStep() {
  const step = workflow("ci.yml")
    .jobs.get("changes")!
    .split(/^(?= {6}- )/m)
    .find((s) => /^(?: {6}- | {8})id:\s*landing\s*$/m.test(s));
  expect(step, "the changes job has a step with the id landing").toBeDefined();
  return step!;
}

/** Whether GitHub would run that step on this event. */
function looksOn(event: string) {
  const condition =
    landingStep().match(/^(?: {6}- | {8})if:\s*(.+)$/m)?.[1] ?? "";
  return jobRuns(condition, { cancelled: false, failed: false, event });
}

/** The jobs that run on a change to everything, for what `changes` said. */
function ranFor(event: string, landing: string) {
  const { jobs } = workflow("ci.yml");
  const changes = {
    docs_only: "",
    screenshots: "true",
    messages: "true",
    database: "true",
    landing,
  };
  const plan = { full: "true", shards: "[]", left: "0" };
  const outputs = Object.fromEntries(
    [...jobs.keys()].map((id) => [
      id,
      {
        outputs: id === "changes" ? changes : id === "e2e-plan" ? plan : {},
      },
    ]),
  );
  return jobsThatRun(jobs, event, outputs).sort();
}

/** The jobs a landing pull request that was tested already has no use for. */
const LEFT_OUT = [
  "tests",
  "e2e-plan",
  "e2e-none",
  "e2e-nothing",
  "e2e-changed",
  "e2e",
  "screenshots",
  "messages",
  "live-on-changed",
];

/** The required check's verdict when those are skipped and the rest passed. */
function skippedAll(
  given: Record<string, string> = {},
  results: Record<string, string> = {},
) {
  const { needed, check } = requiredCheck();
  expect(needed).toContain("landing-tested");
  return check(
    {
      ...Object.fromEntries(needed.map((id) => [id, "success"])),
      ...Object.fromEntries(LEFT_OUT.map((id) => [id, "skipped"])),
      ...results,
    },
    {
      DOCS_ONLY: "",
      SCREENSHOTS: "true",
      MESSAGES: "true",
      DATABASE: "true",
      LANDING: "true",
      ...given,
    },
  );
}

/**
 * Commands put first on PATH for the step that asks. `node` answers as
 * ANSWER says, `git` does nothing, and `timeout` notes the limit it was given
 * and runs the real one, with a short limit when SHORTEN is set.
 */
const STEP_STAND_INS = {
  node: `case "$*" in *scripts/landing-group.ts*) ;; *) exit 64 ;; esac
case "$ANSWER" in
  true | false) echo "$ANSWER" ;;
  fails) exit 1 ;;
  fails-after-true) echo true; exit 1 ;;
  hangs) echo true; exec sleep 30 ;;
esac`,
  git: `exit 0`,
  timeout: `kill= options=
while :; do
  case "$1" in
    -k | --kill-after) kill="$2"; shift 2 ;;
    --kill-after=*) kill="\${1#*=}"; shift ;;
    -k*) kill="\${1#-k}"; shift ;;
    -s | --signal) options="$options $1 $2"; shift 2 ;;
    -*) options="$options $1"; shift ;;
    *) break ;;
  esac
done
limit="$1"; shift
echo "$limit \${kill:-0}" >> "$LIMITS"
if [ -n "$SHORTEN" ]; then limit=3; kill="\${kill:+1}"; fi
exec "$REAL_TIMEOUT" $options \${kill:+-k "$kill"} "$limit" "$@"`,
};

/** Runs the step's own commands, with the script behaving as `answer` says. */
function ask(command: string, answer: string) {
  const dir = tempDir();
  const slashes = (p: string) => p.replaceAll("\\", "/");
  for (const [name, body] of Object.entries(STEP_STAND_INS)) {
    writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(dir, name), 0o755);
  }
  const output = path.join(dir, "output");
  const limits = path.join(dir, "limits");
  writeFileSync(output, "");
  writeFileSync(limits, "");
  const r = spawnSync(
    bashPath(),
    [
      "-e",
      "-c",
      `export REAL_TIMEOUT="$(command -v timeout)"\nPATH="$(cd "$STAND_INS" && pwd):$PATH"\n${command}`,
    ],
    {
      cwd: dir,
      encoding: "utf8",
      timeout: 25_000,
      env: {
        ...process.env,
        STAND_INS: slashes(dir),
        LIMITS: slashes(limits),
        ANSWER: answer,
        SHORTEN: answer === "hangs" ? "1" : "",
        GITHUB_OUTPUT: slashes(output),
        BASE: "a".repeat(40),
      },
    },
  );
  return {
    status: r.status,
    stderr: r.stderr,
    output: readFileSync(output, "utf8").split("\n").filter(Boolean),
    limits: readFileSync(limits, "utf8").split("\n").filter(Boolean),
  };
}

/** A duration as `timeout` reads it, in seconds. */
function seconds(duration: string) {
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[duration.slice(-1)];
  return unit ? Number(duration.slice(0, -1)) * unit : Number(duration);
}

describe("A landing pull request that was tested already", () => {
  it("Confirm CI asks only on a pull request, hands on the answer, and runs everything when asking fails or takes too long", () => {
    const step = landingStep();
    expect(step).toContain("scripts/landing-group.ts");
    expect(step).toMatch(/^ {10}GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/m);
    expect(step).toMatch(
      /^ {10}PR_NUMBER:\s*\$\{\{\s*github\.event\.pull_request\.number\s*\}\}/m,
    );
    expect(looksOn("pull_request")).toBe(true);
    for (const event of ["merge_group", "workflow_dispatch", "schedule"])
      expect(looksOn(event), event).toBe(false);

    const changes = workflow("ci.yml").jobs.get("changes")!;
    const key = changes.match(
      /^ {6}landing:\s*\$\{\{\s*steps\.landing\.outputs\.([\w-]+)\s*\}\}/m,
    )?.[1];
    expect(key, "the changes job has an output landing").toBeDefined();

    // The step's own commands, whatever the script does.
    const body = step.split(/^(?: {6}- | {8})run:[ \t]*/m)[1] ?? "";
    const command = body.replace(/^[|>][+-]?\n/, "").replace(/^ {10}/gm, "");
    let limits: string[] = [];
    for (const [answer, expected] of [
      ["true", "true"],
      ["false", "false"],
      ["fails", "false"],
      ["fails-after-true", "false"],
      ["hangs", "false"],
    ]) {
      const ran = ask(command, answer);
      expect(ran.status, `${answer}: ${ran.stderr}`).toBe(0);
      expect(ran.output, answer).toEqual([`${key}=${expected}`]);
      limits = ran.limits;
    }

    // A step that fails or is stopped by GitHub would fail the job, so the
    // script's own limit has to come first.
    expect(step).not.toMatch(/continue-on-error/);
    expect(limits, "the script runs under one time limit").toHaveLength(1);
    const [limit, kill] = limits[0].split(" ").map(seconds);
    expect(limit).toBeGreaterThan(0);
    const minutes = (text: string, indent: RegExp) =>
      Number(text.match(indent)?.[1] ?? Infinity);
    const job = minutes(changes, /^ {4}timeout-minutes:\s*(\d+)\s*$/m);
    expect(job, "the changes job has a time limit").toBeLessThan(Infinity);
    expect(limit + kill).toBeLessThan(job * 60);
    expect(
      minutes(step, /^(?: {6}- | {8})timeout-minutes:\s*(\d+)\s*$/m) * 60,
    ).toBeGreaterThan(limit + kill);
  }, 150_000);

  it("Confirm a landing pull request that was tested already runs only the quick checks, and ci passes", async () => {
    const { LEFT_TO_QUEUE } = await landingScript();
    expect(ranFor("pull_request", "true")).toEqual(
      ["changes", "ci", "landing-tested", "quick"].sort(),
    );
    const job = workflow("ci.yml").jobs.get("landing-tested")!;
    expect(jobName(job)).toBe(LEFT_TO_QUEUE);
    expect(jobNeeds(workflow("ci.yml").jobs).get("ci")).toContain(
      "landing-tested",
    );
    expect(ciJob()).toMatch(
      /^ {10}LANDING:\s*\$\{\{\s*needs\.changes\.outputs\.landing\s*\}\}\s*$/m,
    );
    const r = skippedAll();
    expect(r.code, r.out).toBe(0);
  }, 60_000);

  it("Confirm any other pull request runs everything as before, and ci passes", () => {
    const ran = ranFor("pull_request", "false");
    expect(ran).toEqual(
      expect.arrayContaining([
        "quick",
        "tests",
        "e2e-plan",
        "e2e",
        "screenshots",
        "messages",
        "live-on-changed",
      ]),
    );
    expect(ran).not.toContain("landing-tested");
    expect(ranFor("pull_request", "")).toEqual(ran);
    const { needed, check } = requiredCheck();
    expect(needed).toContain("landing-tested");
    for (const LANDING of ["", "false"]) {
      const r = check(
        {
          ...Object.fromEntries(needed.map((id) => [id, "success"])),
          "landing-tested": "skipped",
        },
        { DOCS_ONLY: "", SCREENSHOTS: "true", SHARDS: "[1]", LANDING },
      );
      expect(r.code, r.out).toBe(0);
    }
  }, 60_000);

  it("Confirm a landing pull request in the merge queue gets the full checks, and ci never passes them skipped there", () => {
    // A step that doesn't run writes nothing.
    expect(looksOn("merge_group")).toBe(false);
    const ran = ranFor("merge_group", "");
    expect(ran).toEqual(
      expect.arrayContaining([
        "quick",
        "tests",
        "e2e-plan",
        "e2e",
        "screenshots",
        "messages",
        "live-on-changed",
      ]),
    );
    expect(ran).not.toContain("landing-tested");
    const r = skippedAll({ GITHUB_EVENT_NAME: "merge_group" });
    expect(r.code, r.out).toBe(1);
  }, 60_000);

  it("Confirm ci passes those jobs skipped only for a pull request whose answer is exactly true", () => {
    const yes = skippedAll();
    expect(yes.code, yes.out).toBe(0);
    for (const [what, given, results] of [
      ["no answer", { LANDING: "" }, {}],
      ["no", { LANDING: "false" }, {}],
      ["capitals", { LANDING: "TRUE" }, {}],
      ["more than true", { LANDING: "true false" }, {}],
      ["a run started by hand", { GITHUB_EVENT_NAME: "workflow_dispatch" }, {}],
      ["changes failed", {}, { changes: "failure" }],
      ["changes skipped", {}, { changes: "skipped" }],
      ["quick skipped", {}, { quick: "skipped" }],
      ["nothing says it was skipped", {}, { "landing-tested": "skipped" }],
    ] as const) {
      const r = skippedAll(given, results);
      expect(r.code, `${what}: ${r.out}`).toBe(1);
    }
  }, 120_000);

  it("Confirm asking only reads, and the nightly run grants every permission ci asks for", () => {
    const block = (text: string, indent: number) =>
      text.match(
        new RegExp(`^ {${indent}}permissions:.*(\\n {${indent + 2},}.*)*`, "m"),
      )?.[0];
    const scopes = (text: string) =>
      Object.fromEntries(
        [...text.matchAll(/^\s+([\w-]+):\s*(read|write|none)\s*$/gm)].map(
          (m) => [m[1], m[2]],
        ),
      );
    const ci = workflow("ci.yml");
    const changes = block(ci.jobs.get("changes")!, 4);
    expect(changes, "the changes job sets its permissions").toBeDefined();
    expect(scopes(changes!)).toEqual({
      contents: "read",
      "pull-requests": "read",
      checks: "read",
    });

    const caller = workflow("nightly.yml").jobs.get("everything")!;
    const granted = scopes(block(caller, 4) ?? "");
    const level: Record<string, number> = { none: 0, read: 1, write: 2 };
    const workflowWide = block(ci.head, 0)!;
    for (const [id, job] of ci.jobs)
      for (const [scope, asked] of Object.entries(
        scopes(block(job, 4) ?? workflowWide),
      ))
        expect(
          level[granted[scope] ?? "none"],
          `${id} asks for ${scope}: ${asked}`,
        ).toBeGreaterThanOrEqual(level[asked]);
  });
});

const json = (value: unknown) => JSON.stringify(value, null, 2);
const SETTINGS = {
  project: "headquarters",
  commands: { install: "pnpm install", test: "pnpm test" },
  browser_checks: { ran: "^e2e" },
  environments: { production_url: "https://example.org" },
};
const LIMITS = { files: 20, lines: 400 };
const both = (base: unknown, head: unknown): Settings => ({
  base: json(base),
  head: json(head),
});
const UNREAD_SETTING = both(SETTINGS, { ...SETTINGS, size_limits: LIMITS });

/** What the `changes` job says to run, and where it said it from. */
function said(
  what: string,
  files: string[],
  event: string,
  settings: Settings,
) {
  const lines = changes(files, event, settings);
  return {
    what: `${what}, ${event}`,
    docs_only: lines.includes("docs_only=true"),
    screenshots: lines.includes("screenshots=true"),
    messages: lines.includes("messages=true"),
  };
}
const skipsAll = (what: string) => ({
  what,
  docs_only: true,
  screenshots: false,
  messages: false,
});
const runsAll = (what: string) => ({
  what,
  docs_only: false,
  screenshots: true,
  messages: true,
});

function expectSkipped(
  what: string,
  files: string[],
  event: string,
  settings: Settings,
) {
  const got = said(what, files, event, settings);
  expect(got).toEqual(skipsAll(got.what));
}
function expectEverything(
  what: string,
  files: string[],
  event: string,
  settings: Settings,
) {
  const got = said(what, files, event, settings);
  expect(got).toEqual(runsAll(got.what));
}

/** Changes to docs and to settings nothing reads, and nothing else. */
const UNREAD: [string, string[], Settings][] = [
  ["a setting added", ["agency.json"], UNREAD_SETTING],
  [
    "a setting changed, with docs",
    ["README.md", "docs/services.md", "agency.json"],
    both(
      { ...SETTINGS, size_limits: LIMITS },
      { ...SETTINGS, size_limits: { files: 30 } },
    ),
  ],
  [
    "a setting removed",
    ["agency.json"],
    both({ ...SETTINGS, size_limits: LIMITS }, SETTINGS),
  ],
  [
    "the same values laid out and ordered differently",
    ["agency.json", "docs/services.md"],
    {
      base: json(SETTINGS),
      head: JSON.stringify(
        Object.fromEntries(Object.entries(SETTINGS).toReversed()),
      ),
    },
  ],
];

/**
 * Runs the workflow's jobs for what the `changes` job said, then the required
 * check on their results.
 */
function expectOnlyChangesAndCi(
  files: string[],
  event: string,
  settings: Settings,
) {
  const lines = changes(files, event, settings);
  const value = (name: string) =>
    lines.find((line) => line.startsWith(`${name}=`))?.slice(name.length + 1) ??
    "";
  const found = {
    docs_only: value("docs_only"),
    screenshots: value("screenshots"),
    messages: value("messages"),
    database: "false",
  };
  const { jobs } = workflow("ci.yml");
  // A job that is skipped writes no outputs.
  const outputs = Object.fromEntries(
    [...jobs.keys()].map((id) => [
      id,
      { outputs: id === "changes" ? found : {} },
    ]),
  );
  const ran = jobsThatRun(jobs, event, outputs);
  expect(ran.sort(), `${event}: the jobs that run`).toEqual(["changes", "ci"]);

  const { check } = requiredCheck();
  const r = check(
    { changes: "success" },
    {
      DOCS_ONLY: found.docs_only,
      SCREENSHOTS: found.screenshots,
      MESSAGES: found.messages,
      DATABASE: found.database,
    },
  );
  expect(r.code, `${event}: ${r.out}`).toBe(0);
}

describe("A change to docs and to settings in agency.json", () => {
  it("Confirm a pull request that changes only docs and settings nothing reads skips the app tests, browser specs, screenshots and messages checks, and ci passes", () => {
    for (const event of ["pull_request", "workflow_dispatch"]) {
      for (const [what, files, settings] of UNREAD)
        expectSkipped(what, files, event, settings);
      expectOnlyChangesAndCi(
        ["README.md", "agency.json"],
        event,
        UNREAD_SETTING,
      );
    }
  }, 240_000);

  it("Confirm the merge queue skips the same checks for docs and settings nothing reads", () => {
    for (const [what, files, settings] of UNREAD)
      expectSkipped(what, files, "merge_group", settings);
    expectSkipped("docs alone", ["README.md"], "merge_group", UNCHANGED);
    expectOnlyChangesAndCi(
      ["README.md", "agency.json"],
      "merge_group",
      UNREAD_SETTING,
    );
  }, 240_000);

  it("Confirm a change to only a Markdown file directly in design/ is docs-only", () => {
    for (const event of ["pull_request", "merge_group", "workflow_dispatch"])
      expectSkipped("design/colors.md", ["design/colors.md"], event, UNCHANGED);
  }, 240_000);

  it("Confirm a change to a non-Markdown file in design/, or a Markdown file in a design/ subfolder, is not docs-only", () => {
    for (const event of ["pull_request", "merge_group", "workflow_dispatch"]) {
      for (const file of ["design/logo.svg", "design/sub/notes.md"]) {
        const got = said(file, [file], event, UNCHANGED);
        expect(got.docs_only, got.what).toBe(false);
      }
    }
  }, 240_000);

  it("Confirm a change to a command, or to any setting not known to be unread, runs everything", () => {
    const test = { ...SETTINGS.commands, test: "pnpm test --bail" };
    const others: [string, unknown][] = [
      ["a command changed", { ...SETTINGS, commands: test }],
      [
        "a command added",
        { ...SETTINGS, commands: { ...SETTINGS.commands, e2e: "pnpm e2e" } },
      ],
      [
        "a command named like the unread setting",
        {
          ...SETTINGS,
          commands: { ...SETTINGS.commands, size_limits: "true" },
        },
      ],
      ["browser_checks changed", { ...SETTINGS, browser_checks: {} }],
      ["environments changed", { ...SETTINGS, environments: {} }],
      ["a setting nobody has heard of", { ...SETTINGS, lantern: "lit" }],
      [
        "a setting removed",
        Object.fromEntries(
          Object.entries(SETTINGS).filter(([key]) => key !== "project"),
        ),
      ],
    ];
    for (const event of ["pull_request", "merge_group", "workflow_dispatch"]) {
      expectSkipped("the unread one", ["agency.json"], event, UNREAD_SETTING);
      for (const [what, head] of others) {
        const withLimits = { ...(head as object), size_limits: LIMITS };
        expectEverything(what, ["agency.json"], event, both(SETTINGS, head));
        expectEverything(
          `${what}, with the unread one and docs`,
          ["README.md", "agency.json"],
          event,
          both(SETTINGS, withLimits),
        );
      }
    }
  }, 600_000);

  it("Confirm an app or test change with a setting nothing reads runs what it would without it", () => {
    for (const event of ["pull_request", "merge_group", "workflow_dispatch"]) {
      expectSkipped(
        "the setting alone",
        ["agency.json"],
        event,
        UNREAD_SETTING,
      );
      for (const file of ["app/page.tsx", "tests/unit/dates.test.ts"])
        expectEverything(file, [file, "agency.json"], event, UNREAD_SETTING);
    }
  }, 240_000);

  it("Confirm an agency.json that can't be read or compared runs everything", () => {
    const good = json(SETTINGS);
    const limited = json({ ...SETTINGS, size_limits: LIMITS });
    const withValue = (value: string) =>
      `{ "project": "headquarters", "size_limits": ${value} }`;
    const flag = (value: unknown) =>
      json({ ...SETTINGS, browser_checks: { strict: [value] } });
    const cases: [string, string | null, string | null][] = [
      ["no file before", null, json({ size_limits: LIMITS })],
      ["no file after", json({ size_limits: LIMITS }), null],
      ["invalid JSON before", "{ nope", limited],
      ["invalid JSON after", good, "{ nope"],
      ...["[]", '"text"', "1", "null", "true"].map(
        (text): [string, string, string] => [
          `${text} on both sides`,
          text,
          text,
        ],
      ),
      ["a list before", "[]", "{}"],
      ["a list after", "{}", "[]"],
      ...["NaN", "Infinity", "-Infinity"].flatMap(
        (value): [string, string, string][] => [
          [`${value} before`, withValue(value), withValue("1")],
          [`${value} after`, withValue("1"), withValue(value)],
        ],
      ),
      ["true turned into 1", flag(true), flag(1)],
      ["0 turned into false", flag(0), flag(false)],
    ];
    for (const event of ["pull_request", "merge_group", "workflow_dispatch"]) {
      expectSkipped("a file that can", ["agency.json"], event, UNREAD_SETTING);
      for (const [what, base, head] of cases)
        expectEverything(what, ["agency.json"], event, { base, head });
    }
  }, 600_000);

  it("Confirm moving a file into docs/ is not a docs-only change", () => {
    // Nobody's own git settings, and git's own default of following renames.
    const config = path.join(tempDir(), "gitconfig");
    writeFileSync(config, "");
    const own = {
      GIT_CONFIG_GLOBAL: config,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.test",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.test",
    };
    const words = "a line that stays the same\n".repeat(20);
    for (const [from, to] of [
      ["app/page.tsx", "docs/page.tsx"],
      ["agency.json", "docs/agency.json"],
    ]) {
      const cwd = tempDir();
      const git = (...args: string[]) => {
        const done = spawnSync("git", args, {
          cwd,
          encoding: "utf8",
          env: { ...process.env, ...own },
        });
        expect(done.status, `git ${args.join(" ")}: ${done.stderr}`).toBe(0);
        return done.stdout.trim();
      };
      git("init", "-q", "-b", "main");
      git("config", "diff.renames", "true");
      mkdirSync(path.dirname(path.join(cwd, from)), { recursive: true });
      writeFileSync(
        path.join(cwd, from),
        from === "agency.json" ? json(SETTINGS) : words,
      );
      git("add", "-A");
      git("commit", "-q", "-m", "start");
      const base = git("rev-parse", "HEAD");
      mkdirSync(path.join(cwd, "docs"));
      git("mv", from, to);
      git("commit", "-q", "-m", "move");
      expect(
        git("diff", "--name-only", base, "HEAD"),
        "git follows the move, so it names only where the file went",
      ).toBe(to);

      for (const event of [
        "pull_request",
        "merge_group",
        "workflow_dispatch",
      ]) {
        const lines = diffStep(
          event,
          [
            'git() { case "$1" in fetch) ;; ls-remote) printf "%s\\trefs/heads/main\\n" "$BASE" ;; *) command git "$@" ;; esac; }',
            'gh() { [ "$1" = api ] || return 9; echo "$BASE"; }',
          ],
          { cwd, env: { ...own, BASE: base } },
        );
        expect(lines, `${from} moved, ${event}`).toContain(`base=${base}`);
        expect(lines, `${from} moved, ${event}`).not.toContain(
          "docs_only=true",
        );
      }
    }
  }, 120_000);

  it("Confirm Prettier leaves agency.json alone, since a settings change can skip lint", () => {
    const ignored = (file: string) => {
      const r = spawnSync(
        process.execPath,
        [at("node_modules/prettier/bin/prettier.cjs"), "--file-info", file],
        { cwd: ROOT, encoding: "utf8", timeout: 30_000 },
      );
      expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
      return (JSON.parse(r.stdout) as { ignored: boolean }).ignored;
    };
    expect(ignored("agency.json"), "agency.json is ignored").toBe(true);
    expect(ignored("package.json"), "package.json is still checked").toBe(
      false,
    );
  }, 60_000);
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

/**
 * agency.json as the compared commit and as the change have it, each as the
 * file's text, or null where that commit has no such file.
 */
type Settings = { base: string | null; head: string | null };
const UNCHANGED: Settings = {
  base: '{ "commands": { "test": "pnpm test" } }',
  head: '{ "commands": { "test": "pnpm test" } }',
};

// Windows' own `python3` can be a shortcut to the store that runs nothing.
const PYTHON_STAND_IN =
  'python3 -c "" > /dev/null 2>&1 || python3() { py -3 "$@"; }';

const slashes = (p: string) => p.replaceAll("\\", "/");

/** What GitHub tells a run about the repository and what it's for. */
type Repository = {
  /** The branch new pull requests are opened against. */
  defaultBranch?: string;
  /** The branch a queued change is to land on, as GitHub names it. */
  queueRef?: string;
  devSite?: string;
};

/** A step's `env` and script, with GitHub's expressions filled in. */
function stepOf(id: string, event: string, at: Repository) {
  const job = workflow("ci.yml").jobs.get("changes") ?? "";
  const step = job
    .split(/^(?= {6}- )/m)
    .find((s) => new RegExp(`^(?: {6}- | {8})id:\\s*${id}\\s*$`, "m").test(s));
  expect(step, `the changes job has a step with the id ${id}`).toBeDefined();
  const contexts = {
    github: {
      event_name: event,
      token: "made-up-token",
      event: {
        repository: { default_branch: at.defaultBranch ?? "main" },
        merge_group:
          event === "merge_group"
            ? { base_ref: at.queueRef, base_sha: "queued-ahead" }
            : {},
        pull_request: event === "pull_request" ? { number: 9 } : {},
      },
    },
    vars: { DEV_SITE: at.devSite ?? "" },
    steps: { diff: { outputs: { base: "compared-with" } } },
  };
  const fill = (text: string) =>
    text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expr: string) =>
      String(
        new Function(...Object.keys(contexts), `return (${expr});`)(
          ...Object.values(contexts),
        ) ?? "",
      ),
    );
  const lines = step!.split("\n");
  const env: Record<string, string> = {};
  const from = lines.findIndex((line) => /^ {8}env:\s*$/.test(line));
  for (const line of from < 0 ? [] : lines.slice(from + 1)) {
    const pair = line.match(/^ {10}([\w-]+):\s*(.*)$/);
    if (!pair) break;
    env[pair[1]] = fill(pair[2].replace(/^(["'])(.*)\1$/, "$2"));
  }
  return { lines, env, fill };
}

/**
 * The `changes` job's own shell step, run for real after `standIns`, the shell
 * lines that answer for what it can't reach. Returns the outputs it wrote.
 */
function diffStep(
  event: string,
  standIns: string[],
  {
    cwd,
    env,
    id = "diff",
    repository = {},
  }: {
    cwd?: string;
    env: Record<string, string>;
    id?: string;
    repository?: Repository;
  },
) {
  const step = stepOf(id, event, repository);
  const { lines } = step;
  const start = lines.findIndex((line) => /^ {8}run: \|/.test(line));
  expect(start, "the step has a script").toBeGreaterThan(-1);
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && !line.startsWith(" ".repeat(10))) break;
    body.push(step.fill(line.slice(10)));
  }

  const dir = tempDir();
  const output = path.join(dir, "output");
  writeFileSync(output, "");
  const script = path.join(dir, "step.sh");
  writeFileSync(script, [...standIns, PYTHON_STAND_IN, ...body].join("\n"));
  const r = spawnSync(bashPath(), ["-e", slashes(script)], {
    cwd,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      ...process.env,
      GITHUB_REPOSITORY: "owner/repository",
      GITHUB_SHA: "change",
      GITHUB_EVENT_NAME: event,
      GITHUB_OUTPUT: slashes(output),
      ...step.env,
      ...env,
    },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  return readFileSync(output, "utf8").split(/\r?\n/);
}

/** The `changes` job's own shell step, run on a made-up list of files. */
function changes(
  files: string[],
  event = "pull_request",
  settings = UNCHANGED,
  repository: Repository = {},
) {
  const dir = tempDir();
  for (const side of ["base", "head"] as const) {
    const text = settings[side];
    if (text !== null) writeFileSync(path.join(dir, side), text);
  }
  return diffStep(
    event,
    [
      // Git answers with the made-up change, where main is and either side's
      // agency.json, and fetches nothing. GitHub answers where a branch left
      // main.
      'git() { case "$1" in diff) printf "%s\\n" "$FILES" ;; rev-parse) echo base ;; ls-remote) [ "$3" = "$TARGET" ] || return 9; printf "target-now\\t%s\\n" "$3" ;; show) case "$2" in "$COMPARED:agency.json") cat "$SETTINGS/base" 2> /dev/null || return 128 ;; HEAD:agency.json) cat "$SETTINGS/head" 2> /dev/null || return 128 ;; *) return 9 ;; esac ;; fetch) ;; *) return 9 ;; esac; }',
      'gh() { [ "$1" = api ] || return 9; case "$2" in */compare/"$DEFAULT"...change) echo branch-point ;; *) return 9 ;; esac; }',
    ],
    {
      repository,
      env: {
        TARGET: repository.queueRef ?? "refs/heads/main",
        DEFAULT: repository.defaultBranch ?? "main",
        FILES: files.join("\n"),
        SETTINGS: slashes(dir),
        COMPARED:
          event === "pull_request"
            ? "base"
            : event === "merge_group"
              ? "target-now"
              : "branch-point",
        // What GitHub says the queued change was merged onto.
        QUEUE_BASE: "queued-ahead",
      },
    },
  );
}

// Changes land on `main` until the repository's default branch is `staging`,
// and from then on there, with `main` holding the version members have.
describe("What a change is compared with when changes land on staging", () => {
  const BEFORE = { defaultBranch: "main" };
  const AFTER = { defaultBranch: "staging" };
  const compared = (event: string, repository: Repository) =>
    changes(["app/page.tsx"], event, UNCHANGED, repository);

  it("Confirm a queued change is compared with the branch its queue lands on", () => {
    for (const repository of [BEFORE, AFTER])
      for (const branch of ["main", "staging"])
        expect(
          compared("merge_group", {
            ...repository,
            queueRef: `refs/heads/${branch}`,
          }),
          branch,
        ).toContain("base=target-now");
  }, 120_000);

  it("Confirm a run started by hand is compared with where the branch left the default branch", () => {
    for (const repository of [BEFORE, AFTER])
      expect(
        compared("workflow_dispatch", repository),
        repository.defaultBranch,
      ).toContain("base=branch-point");
  }, 60_000);

  /** The commit the job says members have, with main at `on-main`. */
  const membersHave = (repository: Repository) =>
    diffStep(
      "pull_request",
      [
        'git() { case "$1" in ls-remote) case "$3" in refs/heads/main) printf "on-main\\t%s\\n" "$3" ;; esac ;; fetch) ;; *) return 9 ;; esac; }',
      ],
      { id: "live", repository, env: {} },
    )
      .filter((line) => line.startsWith("commit="))
      .join();

  it("Confirm until the switch the version members have is the one compared with, whatever DEV_SITE says", () => {
    for (const devSite of ["", "off", "on", "hold"])
      expect(membersHave({ ...BEFORE, devSite }), devSite).toBe(
        "commit=compared-with",
      );
  }, 60_000);

  it("Confirm after the switch the version members have is the one on main, whatever DEV_SITE says", () => {
    for (const devSite of ["", "off", "on", "hold"])
      expect(membersHave({ ...AFTER, devSite }), devSite).toBe(
        "commit=on-main",
      );
  }, 60_000);

  it("Confirm the landing check is told which branch pull requests are opened against", () => {
    for (const repository of [BEFORE, AFTER])
      expect(
        stepOf("landing", "pull_request", repository).env.DEFAULT_BRANCH,
      ).toBe(repository.defaultBranch);
  });
});

/** Stands in for GitHub's own command inside the landing check's process. */
const GH_STAND_IN = `
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const github = JSON.parse(process.env.MADE_UP_GITHUB);
const real = childProcess.execFileSync;
childProcess.execFileSync = (command, args, options) => {
  if (command !== "gh") return real(command, args, options);
  const path = args[1];
  const lines = (items) => items.map((item) => JSON.stringify(item)).join("\\n");
  if (path.includes("/pulls?")) return lines(github.pulls.filter((p) => p.state === "open"));
  const runs = path.match(/commits\\/(\\w+)\\/check-runs/);
  if (runs) return lines(github.checks[runs[1]] ?? []);
  const number = Number(path.match(/pulls\\/(\\d+)$/)[1]);
  return JSON.stringify(github.pulls.find((p) => p.number === number));
};
syncBuiltinESMExports();
`;

describe("A landing pull request when changes land on staging", () => {
  useOwnGitSettings();

  /** What the command prints for a group holding #1, opened against `base`. */
  function ask(base: string, defaultBranch?: string) {
    const repo = landingRepository();
    repo.work("a");
    repo.land("a");
    repo.git("checkout", "-q", "--detach", "main");
    repo.git("merge", "-q", "--no-ff", "--no-edit", "landing");
    const pull = (number: number, branch: string, against: string) => ({
      number,
      body: null,
      state: "open",
      merged_at: null,
      base: { ref: against },
      head: { sha: repo.sha(branch), repo: { full_name: REPO } },
      labels: number === ITSELF ? [{ name: "landing group" }] : [],
    });
    const preload = path.join(tempDir(), "gh.mjs");
    writeFileSync(preload, GH_STAND_IN);
    const env: NodeJS.ProcessEnv = { ...process.env, ...WHO };
    delete env.DEFAULT_BRANCH;
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        `--import=${pathToFileURL(preload).href}`,
        at(LANDING),
        repo.sha("main"),
      ],
      {
        cwd: repo.cwd,
        encoding: "utf8",
        timeout: 60_000,
        env: {
          ...env,
          ...(defaultBranch ? { DEFAULT_BRANCH: defaultBranch } : {}),
          GITHUB_REPOSITORY: REPO,
          PR_NUMBER: String(ITSELF),
          MADE_UP_GITHUB: JSON.stringify({
            pulls: [
              pull(1, "a", base),
              pull(ITSELF, "landing", defaultBranch ?? "main"),
            ],
            checks: { [repo.sha("a")]: PASSED },
          }),
        },
      },
    );
    expect(r.status, r.stderr).toBe(0);
    return r.stdout;
  }

  it("Confirm it counts the pull requests opened against the default branch", () => {
    expect(ask("main")).toBe("true\n");
    expect(ask("staging", "staging")).toBe("true\n");
  }, 90_000);

  it("Confirm it counts no pull request opened against another branch", () => {
    expect(ask("main", "staging")).toBe("false\n");
    expect(ask("staging")).toBe("false\n");
  }, 90_000);
});

// The messages service is a package of its own in workers/messages/, deployed
// to Cloudflare. The app never installs, checks or builds it.
const SERVICE_DIR = "workers/messages";

describe("The messages service's checks", () => {
  it("Confirm a queued change is compared with main, not with the queued change ahead of it", () => {
    expect(changes(["app/page.tsx"], "merge_group")).toContain(
      "base=target-now",
    );
    expect(workflow("ci.yml").jobs.get("changes")).not.toMatch(
      /merge_group\.base_sha/,
    );
  });

  it("Confirm CI checks the messages service when it or what it shares with the app changes, and in the merge queue for every change to the app", () => {
    for (const file of [
      `${SERVICE_DIR}/src/index.ts`,
      `${SERVICE_DIR}/package.json`,
      "lib/messages/contract.ts",
      "lib/messages/parts/reactions.ts",
    ]) {
      expect(changes([file, "app/page.tsx"]), file).toContain("messages=true");
    }
    for (const files of [
      ["app/page.tsx", "server/db/seed.ts"],
      ["lib/dates.ts"],
    ]) {
      expect(changes(files), files.join()).not.toContain("messages=true");
      expect(changes(files, "merge_group"), files.join()).toContain(
        "messages=true",
      );
    }
    for (const event of ["pull_request", "merge_group"])
      expect(changes(["README.md"], event), event).not.toContain(
        "messages=true",
      );
  }, 120_000);

  it("Confirm the messages job runs the service's install, lint, typecheck, tests and browser check, only when the change calls for it", () => {
    const { jobs } = workflow("ci.yml");
    expect(jobs.get("changes")).toMatch(
      /^ {6}messages:\s*\$\{\{\s*steps\.diff\.outputs\.messages\s*\}\}/m,
    );
    const job = jobs.get("messages");
    expect(job, "ci.yml has a job named messages").toBeDefined();
    expect(job).toMatch(/^ {4}needs:\s*\[?\s*changes\b/m);
    // Whatever a job it waits for did, only the change decides.
    const condition = job!.match(/^ {4}if:\s*(.+)$/m)?.[1] ?? "";
    const runs = (messages: string, failed: boolean, cancelled = false) =>
      jobRuns(condition, {
        cancelled,
        failed,
        event: "pull_request",
        needs: { changes: { outputs: { messages } } },
      });
    for (const failed of [false, true]) {
      expect(runs("true", failed), condition).toBe(true);
      expect(runs("", failed), condition).toBe(false);
    }
    expect(runs("true", false, true), "a cancelled run").toBe(false);
    expect(job).not.toMatch(/continue-on-error/);

    const { commands } = JSON.parse(read("agency.json"));
    const { scripts } = JSON.parse(read(`${SERVICE_DIR}/package.json`));
    const run = job!.match(/for key in ([^;]+);/)?.[1].split(/\s+/) ?? [];
    for (const key of [
      "messages_install",
      "messages_lint",
      "messages_typecheck",
      "messages_test",
      "messages_browsers",
    ]) {
      expect(run, "the job's commands").toContain(key);
      expect(commands[key], key).toContain(`--dir ${SERVICE_DIR} `);
      const script = key.replace("messages_", "");
      if (script !== "install") expect(scripts, key).toHaveProperty(script);
    }
    expect(commands.messages_install).toContain("--frozen-lockfile");
  });

  it("Confirm one command runs the service on your own computer with the made-up secret in its example file", () => {
    const { commands } = JSON.parse(read("agency.json"));
    expect(commands.messages_dev).toBe(`pnpm --dir ${SERVICE_DIR} dev`);
    const { scripts } = JSON.parse(read(`${SERVICE_DIR}/package.json`));
    expect(scripts.dev).toContain("wrangler dev --env-file example.vars");
    const secret = read(`${SERVICE_DIR}/example.vars`).match(
      /^MESSAGES_SECRET="?([^"\n]+)"?/m,
    )?.[1];
    expect(secret).toContain("made-up");
    expect(secret!.length).toBeGreaterThanOrEqual(32);
    expect(read("README.md"), "the command is written down").toContain(
      commands.messages_dev,
    );
    // A fresh clone has only what git keeps.
    const ignored = spawnSync(
      "git",
      ["check-ignore", "-q", `${SERVICE_DIR}/example.vars`],
      { cwd: ROOT },
    );
    expect(ignored.status, "example.vars is committed").toBe(1);
  });

  it("Confirm nothing in workers/messages/ is part of the app's install, type check or build", () => {
    // Install: the service is its own workspace, with a lockfile of its own.
    expect(read("pnpm-workspace.yaml")).not.toMatch(/workers/);
    expect(JSON.parse(read("package.json")).workspaces).toBeUndefined();
    expect(read("pnpm-lock.yaml")).not.toMatch(/^ {2}workers\//m);
    expect(existsSync(at(`${SERVICE_DIR}/pnpm-workspace.yaml`))).toBe(true);
    expect(existsSync(at(`${SERVICE_DIR}/pnpm-lock.yaml`))).toBe(true);

    // Type check, the build's own included: the files TypeScript would read.
    expect(existsSync(at(`${SERVICE_DIR}/src`)), "the service exists").toBe(
      true,
    );
    const ts = require("typescript") as typeof import("typescript");
    const config = ts.readConfigFile(at("tsconfig.json"), ts.sys.readFile);
    const { fileNames } = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      ROOT,
    );
    expect(fileNames.length).toBeGreaterThan(100);
    const inService = (file: string) =>
      path.relative(ROOT, file).replaceAll("\\", "/").startsWith("workers/");
    expect(fileNames.filter(inService)).toEqual([]);

    // Build: nothing the app is built from imports the service.
    const imports = spawnSync(
      "git",
      [
        "grep",
        "-nE",
        "(from|import|require)[ (]*[\"'][^\"']*workers/messages",
        "--",
        "app",
        "components",
        "lib",
        "server",
        "scripts",
        "*.config.ts",
        "*.config.mjs",
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    expect(imports.stdout).toBe("");
  });

  it("Confirm Cloudflare keeps no record of each call, which would hold its address", () => {
    const ts = require("typescript") as typeof import("typescript");
    const file = `${SERVICE_DIR}/wrangler.jsonc`;
    const { config, error } = ts.parseConfigFileTextToJson(file, read(file));
    expect(error).toBeUndefined();
    expect(config.observability?.logs?.invocation_logs).toBe(false);
  });
});

describe("Picking the specs for a change to this repository", () => {
  const FILES = {
    job: "server/jobs/work/group-email.ts",
    script: "scripts/nightly-cause.ts",
    workflow: ".github/workflows/backup.yml",
    page: "app/(app)/(shell)/events/page.tsx",
    component: "components/ui/button.tsx",
    unknown: "infra/thing.unknown",
  };
  type Found = ReturnType<Planner["reaches"]>[number];
  let plan: Planner;
  let found: Record<keyof typeof FILES, Found>;

  // Reading who imports what takes a while, so once for all of them.
  beforeAll(async () => {
    plan = await planner();
    for (const [what, file] of Object.entries(FILES))
      if (what !== "unknown") expect(existsSync(at(file)), file).toBe(true);
    const all = plan.reaches(Object.values(FILES));
    found = Object.fromEntries(
      Object.keys(FILES).map((what, i) => [what, all[i]]),
    ) as typeof found;
  }, 120_000);

  const specCount = () =>
    readdirSync(at("tests/acceptance")).filter((f) => f.endsWith(".spec.ts"))
      .length;

  // Some browser specs run the jobs themselves, so those can notice one.
  it("Confirm a change to a background job runs the specs that run the job and only a small part of the suite", () => {
    const { specs } = found.job;
    expect(specs).not.toBe("all");
    expect(specs).toContain(spec("group-email"));
    expect(specs).not.toContain(spec("events"));
    expect(specs.length).toBeLessThan(specCount() / 4);
  });

  it.each(["script", "workflow"] as const)(
    "Confirm a change to a %s runs no browser spec",
    (what) => {
      expect(found[what].specs).toEqual([]);
      expect(plan.picked([found[what]])).toEqual([]);
    },
  );

  it("Confirm a change to a page's own file runs that page's specs and not the whole suite", () => {
    const { specs } = found.page;
    expect(specs).not.toBe("all");
    expect(specs).toEqual(
      expect.arrayContaining(["events", "events-calendar"].map(spec)),
    );
    expect(specs).not.toContain(spec("about-privacy"));
  });

  it("Confirm a change to a shared component runs the whole suite", () => {
    expect(found.component.specs).toBe("all");
  });

  it("Confirm a file that can't be placed runs the whole suite, and the run names it", () => {
    expect(found.unknown).toMatchObject({ specs: "all", unplaced: true });
    expect(plan.pickNotice([found.unknown])).toContain(FILES.unknown);
  });

  // Specs reach these through addresses they put together from constants.
  describe("by a form's address", () => {
    const APP = "app/(app)/(shell)";
    const FORMS = [
      [
        "General settings",
        "settings/chapter/general/page.tsx",
        "leaving-forms",
      ],
      [
        "Check-in settings",
        "settings/chapter/check-in/page.tsx",
        "leaving-forms",
      ],
      ["Events settings", "settings/chapter/events/page.tsx", "leaving-forms"],
      ["Positions", "settings/chapter/positions/page.tsx", "leaving-forms"],
      [
        "account type",
        "settings/chapter/account-types/new/page.tsx",
        "leaving-forms",
      ],
      [
        "profile field",
        "settings/chapter/profile-fields/new/page.tsx",
        "leaving-forms",
      ],
      ["term", "settings/chapter/terms/new/page.tsx", "leaving-forms"],
      ["calendar", "settings/chapter/calendars/new/page.tsx", "leaving-forms"],
      [
        "announcement",
        "announcements/manage/announcement-form.tsx",
        "leaving-forms",
      ],
      ["requirement", "requirements/requirement-form.tsx", "save-again"],
    ].map(([form, file, feature]) => ({
      form: form!,
      file: `${APP}/${file}`,
      feature: feature!,
    }));
    let reached: Found[];
    beforeAll(() => {
      for (const { file } of FORMS)
        expect(existsSync(at(file)), file).toBe(true);
      reached = plan.reaches(FORMS.map(({ file }) => file));
    }, 120_000);

    it.each(FORMS.map((f, i) => [f.form, f.feature, i] as const))(
      "Confirm a change to the %s form runs %s",
      (_, feature, i) => {
        expect(reached[i]!.specs).not.toBe("all");
        expect(reached[i]!.specs).toContain(spec(feature));
      },
    );
  });

  // What's in these folders is gathered into a list, so nothing that imports a
  // file by name changes when it goes.
  describe("that takes a file out of a gathered folder", () => {
    const EXISTING = "server/jobs/work/backups.ts";
    const PAGES = ["menu-entries", "route-rules", "features/entries"].map(
      (folder) => `server/${folder}/a-file-that-is-gone.ts`,
    );
    const JOB = "server/jobs/work/a-file-that-is-gone.ts";
    let reached: Found[];
    beforeAll(() => {
      expect(existsSync(at(EXISTING)), EXISTING).toBe(true);
      reached = plan.reaches([EXISTING, JOB, ...PAGES]);
    }, 120_000);

    it.each(PAGES.map((file, i) => [file, i + 2] as const))(
      "Confirm deleting %s runs the whole suite",
      (_, i) => {
        expect(reached[i]!.specs).toBe("all");
      },
    );

    it("Confirm deleting a background job runs what a change to another job runs", () => {
      const [existing, gone] = reached;
      expect(gone!.specs).not.toBe("all");
      expect(gone!.specs.length).toBeGreaterThan(0);
      expect(gone!.specs).toEqual(existing!.specs);
    });
  });
});

describe("The nightly run of everything", () => {
  const nightly = () => workflow("nightly.yml");

  it("Confirm it starts every night, never on a push or a pull request", () => {
    const { head } = nightly();
    const on = head.match(/^on:.*(\n([ \t]+.*)?)*/m)?.[0] ?? "";
    expect(
      [...on.matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]).sort(),
    ).toEqual(["schedule", "workflow_dispatch"]);
    expect(on).toMatch(/cron:\s*"43 10 \* \* \*"/);
  });

  it("Confirm it runs all of the ci checks with every browser spec", () => {
    const callers = [...nightly().jobs.values()].filter((job) =>
      /^ {4}uses:\s*\.\/\.github\/workflows\/ci\.yml\s*$/m.test(job),
    );
    expect(callers).toHaveLength(1);
    expect(callers[0]).toMatch(/^ {6}everything:\s*true\s*$/m);
    expect(callers[0]).not.toMatch(/^ {4}if:/m);

    const ci = workflow("ci.yml");
    expect(ci.head).toMatch(/^ {2}workflow_call:/m);
    // The word the picking job hands the script, as GitHub works it out.
    const mode = ci.jobs
      .get("e2e-plan")!
      .match(/^ {10}MODE:\s*\$\{\{(.*)\}\}\s*$/m)?.[1];
    expect(mode, "the picking job says how to pick").toBeDefined();
    const said = (everything: boolean, event: string) =>
      new Function("inputs", "github", `return (${mode});`)(
        { everything },
        { event_name: event },
      );
    expect(said(true, "schedule")).toBe("--everything");
    expect(said(true, "workflow_dispatch")).toBe("--everything");
    expect(said(false, "merge_group")).toBe("--queue");
    expect(said(false, "pull_request")).toBe("");
  });

  it("Confirm asked for everything, the picking script asks for the whole suite", () => {
    const output = path.join(tempDir(), "output");
    writeFileSync(output, "");
    const r = spawnSync(
      process.execPath,
      [
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        at(SCRIPT),
        "HEAD",
        "--everything",
      ],
      {
        cwd: ROOT,
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, GITHUB_OUTPUT: output },
      },
    );
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(output, "utf8").split("\n")).toEqual(
      expect.arrayContaining(["full=true", "shards=[]", "left=0"]),
    );
  }, 90_000);

  it("Confirm it looks for what broke a spec only after a failure on main or staging, and can't write to the repository's contents", () => {
    const { text, head, jobs } = nightly();
    const cause = [...jobs.values()].filter((job) =>
      job.includes("scripts/nightly-cause.ts"),
    );
    expect(cause).toHaveLength(1);
    const condition = cause[0].match(/^ {4}if:\s*(.+)$/m)?.[1] ?? "";
    const runs = (ref: string, failed: boolean) =>
      jobRuns(condition, {
        cancelled: false,
        failed,
        event: "schedule",
        ref,
      });
    expect(runs("main", true), condition).toBe(true);
    expect(runs("main", false), condition).toBe(false);
    expect(runs("staging", true), condition).toBe(true);
    expect(runs("staging", false), condition).toBe(false);
    expect(runs("some-branch", true), condition).toBe(false);

    expect(head).toMatch(/^permissions:\s*\n {2}contents:\s*read\s*$/m);
    expect(text).not.toMatch(/contents:\s*write|write-all/);
    expect(cause[0]).not.toMatch(/:\s*write\s*$/m);
    expect(cause[0]).toMatch(/^ {10}persist-credentials:\s*false\s*$/m);
    expect(text).not.toMatch(/\bsecrets\b|git push/);
  });

  it("Confirm it shares no group with a run by hand on main, and nothing cancels it", () => {
    const block =
      workflow("ci.yml").head.match(/^concurrency:(\n[ \t]+.*)+/m)?.[0] ?? "";
    const value = (key: string) => {
      const line = block.match(new RegExp(`^ {2}${key}:\\s*(.+)$`, "m"))?.[1];
      expect(line, `concurrency sets ${key}`).toBeDefined();
      // The text with each expression worked out, for one run.
      return (event: string, everything?: boolean) =>
        line!.replace(/\$\{\{(.*?)\}\}/g, (_, expression: string) =>
          String(
            new Function(
              "inputs",
              "github",
              "format",
              `return (${expression});`,
            )(
              { everything },
              {
                event_name: event,
                ref_name: "main",
                repository_owner: "owner",
                event: { pull_request: { head: {} } },
              },
              (text: string, ...parts: string[]) =>
                text.replace(/\{(\d+)\}/g, (__, n) => parts[Number(n)]!),
            ),
          ),
        );
    };
    const group = value("group");
    const cancels = value("cancel-in-progress");
    const byHand = group("workflow_dispatch");
    for (const event of ["schedule", "workflow_dispatch"]) {
      expect(group(event, true), event).not.toBe(byHand);
      expect(cancels(event, true), event).toBe("false");
    }
    expect(cancels("pull_request")).toBe("true");
  });

  it("Confirm the pages each spec opened are checked even when a browser test failed", () => {
    const pages = [...nightly().jobs.values()].filter((job) =>
      job.includes("scripts/opened-pages.ts"),
    );
    expect(pages).toHaveLength(1);
    const condition = pages[0]!.match(/^ {4}if:\s*(.+)$/m)?.[1] ?? "";
    const runs = (failed: boolean, cancelled = false) =>
      jobRuns(condition, { cancelled, failed, event: "schedule", ref: "main" });
    expect(runs(true), condition).toBe(true);
    expect(runs(false), condition).toBe(true);
    expect(runs(false, true), "a cancelled run").toBe(false);
    expect(pages[0]).toMatch(/^ {4}needs:\s*everything\s*$/m);

    // A shard with a failed test still hands over what its specs opened.
    const kept = workflow("ci.yml")
      .jobs.get("e2e")!
      .split(/^ {6}- /m)
      .find((step) => step.includes("name: opened-pages-"));
    expect(kept, "the browser jobs keep the pages").toBeDefined();
    expect(kept).toMatch(/if:.*!cancelled\(\)/);
  });
});
