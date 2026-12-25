// The check run before launch: the whole end-to-end suite with every feature
// switch set the way members will first see it. A list in the repository says
// which switches are off then and which specs cover only those features, a
// script turns it into the settings for a run, and a workflow started by hand
// runs the suite with them. No YAML parser is installed as a direct dependency,
// so the workflow checks read text.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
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

const LIST = "tests/launch-switches.json";
const SCRIPT = "scripts/launch-switches.ts";
type LaunchList = {
  off: Record<string, { why: string; specs: string[] }>;
};
const launchList = () => JSON.parse(read(LIST)) as LaunchList;

async function featureNames(): Promise<string[]> {
  const { FEATURES } = await import("../../server/features/list.ts");
  return FEATURES.map((f) => f.name);
}

/** The spec files the given features have, without the switched-off ones. */
function specFiles(features: string[]): string[] {
  const there = new Set(readdirSync(at("tests/acceptance")));
  const files = features.flatMap((f) =>
    [`${f}.spec.ts`, `${f}.alone.spec.ts`].filter((file) => there.has(file)),
  );
  return [...new Set(files)].sort();
}

/** The names in "on except a,b", sorted; "on" is none. */
function exceptions(switches: string): string[] {
  if (switches === "on") return [];
  expect(switches).toMatch(/^on except [a-z0-9-]+(,[a-z0-9-]+)*$/);
  return switches.slice("on except ".length).split(",").sort();
}

async function launchRun(
  list: LaunchList,
  off?: string[],
): Promise<{ switches: string; ignore: string[] }> {
  expect(existsSync(at(SCRIPT)), `${SCRIPT} exists`).toBe(true);
  const url = pathToFileURL(at(SCRIPT)).href;
  const mod = await import(/* @vite-ignore */ url);
  return mod.launchRun(list, off);
}

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** Runs the script as the workflow does. */
function script(args: string[], output?: string) {
  expect(existsSync(at(SCRIPT)), `${SCRIPT} exists`).toBe(true);
  const env = { ...process.env };
  delete env.GITHUB_OUTPUT;
  if (output) env.GITHUB_OUTPUT = output;
  const run = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", SCRIPT, ...args],
    { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 },
  );
  return { code: run.status, out: run.stdout, err: run.stderr };
}

/** The two lines a run prints, read back. */
function printed(out: string) {
  const lines = out.replaceAll("\r\n", "\n").trimEnd().split("\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^switches=/);
  expect(lines[1]).toMatch(/^ignore=/);
  const ignore = lines[1].slice("ignore=".length);
  return {
    lines,
    off: exceptions(lines[0].slice("switches=".length)),
    ignore: ignore ? ignore.split(",") : [],
  };
}

describe("The list of switches off at launch", () => {
  it("Confirm every switch off at launch is a real switch with a reason, and every spec it names exists", async () => {
    const { off } = launchList();
    expect(typeof off).toBe("object");
    const names = await featureNames();
    for (const [name, entry] of Object.entries(off)) {
      expect(names, `${name} is a switch`).toContain(name);
      expect(entry.why.trim().length, `${name}: why`).toBeGreaterThan(0);
      expect(Array.isArray(entry.specs), `${name}: specs`).toBe(true);
      for (const spec of entry.specs)
        expect(
          specFiles([spec]).length,
          `${name}: ${spec} has a spec file`,
        ).toBeGreaterThan(0);
    }
  });

  it("Confirm private messages are on at launch", async () => {
    expect(await featureNames()).toContain("messages");
    expect(Object.keys(launchList().off)).not.toContain("messages");
  });
});

describe("Turning the list into a run's settings", () => {
  const list: LaunchList = {
    off: {
      store: { why: "Not ready.", specs: ["budgets"] },
      carpools: {
        why: "Not ready.",
        specs: ["calendar-connection", "carpools", "budgets"],
      },
    },
  };

  it("Confirm the listed switches are off and their specs left out, each once, sorted, never the switched-off specs", async () => {
    const run = await launchRun(list);
    expect(exceptions(run.switches)).toEqual(["carpools", "store"]);
    const expected = specFiles(["budgets", "calendar-connection", "carpools"]);
    expect(expected).toContain("budgets.alone.spec.ts");
    expect(run.ignore).toEqual(expected);
    expect(run.ignore.join()).not.toContain("switches-off");
  });

  it("Confirm naming switches leaves off only those, with only their specs left out", async () => {
    const run = await launchRun(list, ["store"]);
    expect(run.switches).toBe("on except store");
    expect(run.ignore).toEqual(specFiles(["budgets"]));
  });

  it("Confirm with nothing off every switch is on and no spec is left out", async () => {
    expect(await launchRun(list, [])).toEqual({ switches: "on", ignore: [] });
    expect(await launchRun({ off: {} })).toEqual({
      switches: "on",
      ignore: [],
    });
  });

  it("Confirm the script prints the settings for the list, and adds the same lines to the workflow's outputs", () => {
    const { off } = launchList();
    const dir = mkdtempSync(path.join(tmpdir(), "launch-switches-"));
    temps.push(dir);
    const output = path.join(dir, "output");
    writeFileSync(output, "earlier=1\n");

    const run = script([], output);
    expect(run.code, run.err).toBe(0);
    const got = printed(run.out);
    expect(got.off).toEqual(Object.keys(off).sort());
    expect(got.ignore).toEqual(
      specFiles(Object.values(off).flatMap((e) => e.specs)),
    );
    expect(readFileSync(output, "utf8").replaceAll("\r\n", "\n")).toBe(
      `earlier=1\n${got.lines.join("\n")}\n`,
    );
    // Without a workflow to tell, it only prints.
    expect(script([]).out).toBe(run.out);
  }, 120_000);

  it("Confirm the script takes switches to leave off in place of the list's, or none", () => {
    const { off } = launchList();
    const none = script(["none"]);
    expect(none.code, none.err).toBe(0);
    expect(printed(none.out).lines).toEqual(["switches=on", "ignore="]);

    for (const [name, entry] of Object.entries(off)) {
      const one = script([name]);
      expect(one.code, one.err).toBe(0);
      expect(printed(one.out).off).toEqual([name]);
      expect(printed(one.out).ignore).toEqual(specFiles(entry.specs));
    }
    const all = Object.keys(off);
    if (all.length > 1) {
      const both = script([all.slice(0, 2).join(",")]);
      expect(both.code, both.err).toBe(0);
      expect(printed(both.out).off).toEqual(all.slice(0, 2).sort());
    }
  }, 300_000);

  it("Confirm the script fails when none is given together with a switch", () => {
    // "none" means nothing is off, so it only counts on its own.
    for (const names of ["none,calendar-adding", "calendar-adding,none"])
      expect(script([names]).code, names).toBe(1);
  }, 120_000);

  it("Confirm the script fails, naming the switch, for a name that isn't on the list", async () => {
    const { off } = launchList();
    const unlisted = (await featureNames()).find((name) => !(name in off))!;
    for (const name of ["not-a-feature", unlisted]) {
      const run = script([name]);
      expect(run.code, name).toBe(1);
      expect(run.err + run.out).toContain(name);
    }
  }, 120_000);
});

describe("The end-to-end settings for a launch run", () => {
  type Server = { url?: string; env?: Record<string, string> };
  async function servers(vars: Record<string, string>) {
    const before = { ...process.env };
    try {
      delete process.env.E2E_SWITCHES;
      delete process.env.E2E_IGNORE;
      delete process.env.E2E_PORT;
      Object.assign(process.env, vars);
      vi.resetModules();
      const config = (await import("../../playwright.config")).default;
      const { baseURL, offURL } = await import("../support/ports");
      const all = config.webServer as Server[];
      return {
        main: all.find((s) => s.url === baseURL)?.env?.APP_SWITCHES,
        off: all.find((s) => s.url === offURL)?.env?.APP_SWITCHES,
      };
    } finally {
      // Loading the config sets the e2e server's variables.
      for (const key of Object.keys(process.env))
        if (!(key in before)) delete process.env[key];
      Object.assign(process.env, before);
      vi.resetModules();
    }
  }

  it("Confirm the main app server takes its switches from E2E_SWITCHES and the second server stays off", async () => {
    expect(await servers({})).toEqual({ main: "on", off: "off" });
    expect(await servers({ E2E_SWITCHES: "on except store" })).toEqual({
      main: "on except store",
      off: "off",
    });
  });

  /** Lists, without running anything, the spec files each project would run. */
  function listed(ignore?: string) {
    const env = { ...process.env };
    delete env.E2E_IGNORE;
    delete env.E2E_SWITCHES;
    delete env.GITHUB_STEP_SUMMARY;
    if (ignore !== undefined) env.E2E_IGNORE = ignore;
    const run = spawnSync(
      process.execPath,
      [
        require.resolve("@playwright/test/cli"),
        "test",
        "--list",
        // Otherwise a filter that matches an -alone spec lists every spec of the
        // projects it depends on.
        "--no-deps",
        "--reporter=list",
        "budgets",
        "events",
      ],
      { cwd: ROOT, env, encoding: "utf8", timeout: 150_000 },
    );
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const found = new Set<string>();
    for (const [, project, file] of run.stdout.matchAll(
      /\[([a-z-]+)\] › ([\w.-]+\.spec\.ts)/g,
    ))
      found.add(`${project} ${file}`);
    return found;
  }

  it("Confirm the specs named in E2E_IGNORE are left out of every project, and no other spec", () => {
    const whole = listed();
    for (const there of [
      "phone budgets.spec.ts",
      "desktop events.spec.ts",
      "phone-alone budgets.alone.spec.ts",
      "desktop-alone budgets.alone.spec.ts",
      "phone budgets.switches-off.spec.ts",
      "phone linked-events.spec.ts",
    ])
      expect(whole).toContain(there);

    const left = ["budgets.spec.ts", "budgets.alone.spec.ts", "events.spec.ts"];
    const rest = [...whole].filter((t) => !left.includes(t.split(" ")[1]));
    expect([...listed(left.join(","))].sort()).toEqual(rest.sort());
  }, 500_000);
});

describe("The launch check workflow", () => {
  const FILE = ".github/workflows/launch-check.yml";

  /** The workflow without its comments. */
  const workflow = () => read(FILE).replace(/^ *#.*$/gm, "");
  /** The lines under a top-level key. */
  const block = (text: string, key: string) =>
    text.match(new RegExp(`^${key}:.*\\n((?:(?: .*)?\\n)*)`, "m"))?.[1] ?? "";
  const matrix = (text: string) =>
    [...text.matchAll(/\{\s*project:[^}]*\}/g)]
      .map(([entry]) => entry.replace(/\s+/g, ""))
      .sort();

  it("Confirm the launch check starts only by hand, with an optional list of switches to leave off", () => {
    const on = block(workflow(), "on");
    const triggers = [...on.matchAll(/^ {2}(\S+?):/gm)].map(([, name]) => name);
    expect(triggers).toEqual(["workflow_dispatch"]);
    expect(on).toMatch(/^ {4}inputs:\n {6}off:/m);
    expect(on).not.toMatch(/required:\s*true/);
    expect(on).not.toMatch(/type:\s*(boolean|number|choice|environment)/);
  });

  it("Confirm the launch check runs the merge queue's end-to-end projects and shards with the script's settings", () => {
    const text = workflow();
    const ci = read(".github/workflows/ci.yml");
    const queue = ci.match(/^ {2}e2e:\n((?:(?: {3}.*)?\n)*)/m)?.[1] ?? "";
    expect(matrix(queue).length).toBeGreaterThan(0);
    expect(matrix(text)).toEqual(matrix(queue));
    expect(text).toContain("--project=${{ matrix.project }}");
    expect(text).toContain("--shard=${{ matrix.shard }}/${{ matrix.shards }}");
    expect(text).toContain("--no-deps");
    expect(text).toContain(
      "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/launch-switches.ts",
    );
    expect(text).toMatch(/E2E_SWITCHES(:|=).*switches/);
    expect(text).toMatch(/E2E_IGNORE(:|=).*ignore/);
  });

  it("Confirm the typed switch names reach the script through an env variable, never written into a shell line", () => {
    const text = workflow();
    const uses = text.split("\n").filter((l) => /\binputs\b[.[]/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses)
      expect(line).toMatch(
        /^\s+[A-Z][A-Z0-9_]*:\s*\$\{\{\s*(github\.event\.)?inputs\.off\s*\}\}\s*$/,
      );
    const name = uses[0].trim().split(":")[0];
    expect(text).toMatch(new RegExp(`\\$\\{?${name}\\b`));
  });

  it("Confirm the launch check can only read the code, uses no secrets and reports nothing as ci", () => {
    const text = workflow();
    expect(block(text, "permissions").trim()).toBe("contents: read");
    for (const [, granted] of text.matchAll(
      /^ +permissions:(.*(?:\n {6,}.*)*)/gm,
    ))
      expect(granted.trim()).toBe("contents: read");
    expect(text).not.toMatch(/\bsecrets\b/);
    // Neither a commit status nor a job's own check may stand in for the
    // required one.
    expect(text).not.toMatch(/context=["']?ci\b|\/statuses\//);
    const jobs = block(text, "jobs");
    expect(jobs).not.toBe("");
    expect(jobs).not.toMatch(/^ {2}ci:/m);
    expect(jobs).not.toMatch(/^ {4}name:\s*["']?ci["']?\s*$/m);
  });

  it("Confirm the launch check runs the messages service as the merge queue's end-to-end job does", () => {
    /** Whether the e2e job starts the service, and the commands it runs. */
    const service = (file: string) => {
      const job =
        read(file)
          .replace(/^ *#.*$/gm, "")
          .match(/^ {2}e2e:\n((?:(?: {3}.*)?\n)*)/m)?.[1] ?? "";
      return {
        on: job.match(/^ +E2E_MESSAGES:\s*(.+?)\s*$/m)?.[1],
        commands: job.match(/\bfor key in (.+?); do/)?.[1].split(/\s+/),
      };
    };
    const queue = service(".github/workflows/ci.yml");
    expect(queue.on).toBe('"1"');
    expect(queue.commands).toContain("messages_install");
    expect(service(FILE)).toEqual(queue);
  });

  it("Confirm the launch check shares no concurrency group with ci and has its own Postgres written out", () => {
    const text = workflow();
    // A group starting like ci's could cancel, or be cancelled by, a ci run.
    for (const [, group] of text.matchAll(/^ *group:\s*["']?(.*)$/gm))
      expect(group).not.toMatch(/^ci-/);
    expect(text).not.toMatch(/^ *concurrency:\s*["']?ci-/m);

    // GitHub reads this file on its own, so the service can't point at another's.
    expect(text).not.toMatch(/(:|-)\s+[&*][A-Za-z]/);
    const image = read(".github/workflows/ci.yml").match(
      /image:\s*(\S*postgres:\d+)/,
    )?.[1];
    expect(image).toBeDefined();
    expect(text).toMatch(/^ +services: *\n +postgres: *$/m);
    expect(text).toContain(`image: ${image}`);
  });
});
