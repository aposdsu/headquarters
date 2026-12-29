// The messages service's load test: the workflow that runs it on a throwaway
// Worker, that Worker's settings, and the one command for your own computer.
//
// The workflow's own shell steps are run here, in a copy of the repository with
// no installed packages, against stand-ins for pnpm, wrangler and curl that keep
// a pretend account in a file. Nothing reaches Cloudflare and no load is made.
// No YAML parser is installed as a direct dependency, so the workflow is read as
// text.
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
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
import { afterAll, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(path.join(ROOT, "package.json"));
const at = (rel: string) => path.join(ROOT, rel);
// A missing file fails the read itself, with an error that names it.
const read = (rel: string) =>
  readFileSync(at(rel), "utf8").replaceAll("\r\n", "\n");

const SERVICE_DIR = "workers/messages";
const LOAD_DIR = `${SERVICE_DIR}/load`;
const WORKFLOW = ".github/workflows/messages-load-test.yml";
const WORKER = "app-messages-load-test";
const COPY_CONFIG = `${LOAD_DIR}/wrangler.jsonc`;
// Deployed over the copy before it's deleted, to delete its objects' data.
const GONE_CONFIG = `${LOAD_DIR}/gone/wrangler.jsonc`;

function jsonc(rel: string) {
  const ts = require("typescript") as typeof import("typescript");
  const { config, error } = ts.parseConfigFileTextToJson(rel, read(rel));
  expect(error, rel).toBeUndefined();
  return config;
}

// Reading the workflow.

type Step = {
  name: string;
  id?: string;
  if: string;
  run?: string;
  uses?: string;
  shell?: string;
  dir?: string;
  env: Record<string, string>;
  continues: boolean;
};

const unquote = (value: string) =>
  value.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");

/** The lines under `key:` that are indented further than the key itself. */
function block(text: string, key: string, indent: number) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) =>
    new RegExp(`^ {${indent}}${key}:`).test(line),
  );
  if (start < 0) return undefined;
  const inline = lines[start].slice(lines[start].indexOf(":") + 1).trim();
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.search(/\S/) <= indent) break;
    body.push(line);
  }
  return { inline, body };
}

function scalar(text: string, key: string, indent: number) {
  const found = block(text, key, indent);
  if (!found) return undefined;
  if (!/^[|>]/.test(found.inline))
    return unquote(
      [found.inline, ...found.body.map((line) => line.trim())].join(" ").trim(),
    );
  const depth = Math.min(
    ...found.body.filter((line) => line.trim()).map((l) => l.search(/\S/)),
  );
  return found.body
    .map((line) => line.slice(depth))
    .join(found.inline.startsWith(">") ? " " : "\n")
    .trim();
}

function mapping(text: string, key: string, indent: number) {
  const out: Record<string, string> = {};
  const found = block(text, key, indent);
  for (const line of found?.body ?? []) {
    const pair = line.match(/^\s*([\w.-]+):\s*(.*)$/);
    if (pair) out[pair[1]] = unquote(pair[2]);
  }
  return out;
}

function workflow() {
  const text = read(WORKFLOW).replace(/^\s*#.*\n/gm, "");
  const [head, body = ""] = text.split(/^jobs:\s*$/m);
  const jobs = new Map<string, string>();
  for (const chunk of body.split(/^(?= {2}[\w-]+:)/m)) {
    const id = chunk.match(/^ {2}([\w-]+):/)?.[1];
    if (id) jobs.set(id, chunk);
  }
  return { text, head, jobs };
}

function theJob() {
  const { jobs } = workflow();
  expect([...jobs.keys()], "one job does it all").toHaveLength(1);
  return [...jobs.values()][0];
}

function steps(job: string): Step[] {
  const list = block(job, "steps", 4)?.body.join("\n") ?? "";
  return list
    .split(/^(?= {6}- )/m)
    .filter((item) => item.startsWith("      - "))
    .map((item, index) => {
      const step = item.replace(/^ {6}- /, "        ");
      return {
        name: scalar(step, "name", 8) ?? `step ${index + 1}`,
        id: scalar(step, "id", 8),
        if: scalar(step, "if", 8) ?? "",
        run: scalar(step, "run", 8),
        uses: scalar(step, "uses", 8),
        shell: scalar(step, "shell", 8),
        dir: scalar(step, "working-directory", 8),
        env: mapping(step, "env", 8),
        continues: scalar(step, "continue-on-error", 8) === "true",
      };
    });
}

// Running the workflow's steps.

type Contexts = Record<string, unknown>;
type Status = { failed: boolean; cancelled: boolean };

function evaluate(source: string, contexts: Contexts, status: Status) {
  // A name can hold a hyphen, which JavaScript reads as a minus.
  const expr = source.replace(
    /\.([A-Za-z_]\w*(?:-\w+)+)/g,
    (_, name) => `["${name}"]`,
  );
  const names = Object.keys(contexts);
  return new Function(
    "always",
    "cancelled",
    "success",
    "failure",
    ...names,
    `return (${expr});`,
  )(
    () => true,
    () => status.cancelled,
    () => !status.cancelled && !status.failed,
    () => status.failed && !status.cancelled,
    ...names.map((name) => contexts[name]),
  ) as unknown;
}

function holds(condition: string, contexts: Contexts, status: Status) {
  let expr = condition.replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").trim() || "true";
  if (!/\b(always|cancelled|success|failure)\s*\(/.test(expr))
    expr = `success() && (${expr})`;
  return Boolean(evaluate(expr, contexts, status));
}

const fill = (text: string, contexts: Contexts, status: Status) =>
  text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expr) =>
    String(evaluate(expr.trim(), contexts, status) ?? ""),
  );

// pnpm, npx, wrangler, curl and node, as the steps see them.
const STAND_IN = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const [tool, ...args] = process.argv.slice(2);
const WORKER = "app-messages-load-test";
const scenario = JSON.parse(process.env.SCENARIO);
const stateFile = process.env.STATE_FILE;
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const note = (call) => {
  state.calls.push({
    step: Number(process.env.STEP),
    env: { ...process.env },
    ...call,
  });
  save();
};
const end = (code, out = "", err = "") => {
  if (out) process.stdout.write(out + "\n");
  if (err) process.stderr.write(err + "\n");
  save();
  process.exit(code);
};
const stdin = () => {
  try { return fs.readFileSync(0, "utf8"); } catch { return ""; }
};
const valueOf = (list, ...flags) => {
  for (let i = 0; i < list.length; i++)
    for (const flag of flags) {
      if (list[i] === flag) return list[i + 1];
      if (list[i].startsWith(flag + "=")) return list[i].slice(flag.length + 1);
    }
};

const MISSING = "This Worker does not exist on your account. [code: 10007]";
const UNREACHABLE = "A request to the Cloudflare API failed. fetch failed";

/** The load test itself: recorded, never made. */
function load(list) {
  note({ kind: "load", args: list, stdin: "" });
  if (scenario.cancelAt === "load") { state.cancel = true; end(130); }
  end(scenario.loadFails ? 1 : 0, scenario.loadFails ? "FAIL" : "PASS");
}

function remove() {
  if (scenario.deleteFails) end(1, "", UNREACHABLE);
  if (!state.exists) end(1, "", MISSING);
  if (!scenario.stubborn) state.exists = false;
  end(0, "Successfully deleted " + WORKER);
}

// Read straight away, since a file looked for first can change before it's read.
function textOf(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/** The settings file wrangler would use, and what it says. */
function settings(list, cwd) {
  const given = valueOf(list, "--config", "-c");
  if (given) {
    const file = path.resolve(cwd, given);
    return { file, text: textOf(file) || "" };
  }
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    for (const name of ["wrangler.json", "wrangler.jsonc", "wrangler.toml"]) {
      const file = path.join(dir, name);
      const text = textOf(file);
      if (text !== undefined) return { file, text };
    }
    if (dir === path.dirname(dir)) return { file: "", text: "" };
  }
}

function wrangler(list, cwd) {
  cwd = path.resolve(cwd, valueOf(list, "--cwd") || ".");
  const words = list.filter(
    (word, i) =>
      !word.startsWith("-") &&
      !["--config", "-c", "--name", "--cwd", "--env", "-e"].includes(list[i - 1]),
  );
  const [verb, sub] = words;
  const { file: config, text } = settings(list, cwd);
  const configName = (text.match(/"name"\s*:\s*"([^"]+)"/) || [])[1] || "";
  const name =
    valueOf(list, "--name") || (verb === "delete" && sub) || configName;
  const secrets = valueOf(list, "--secrets-file");
  const secretsFile = secrets ? path.resolve(cwd, secrets) : "";
  const call = {
    kind: "wrangler",
    verb,
    sub,
    args: list,
    name,
    config,
    environment: valueOf(list, "--env", "-e") || "",
    stdin: verb === "secret" || verb === "deploy" ? stdin() : "",
    secretsFile,
    file: secretsFile ? fs.readFileSync(secretsFile, "utf8") : "",
  };
  note(call);
  if (list.includes("--dry-run")) end(0);
  if (verb === "deploy") {
    state.exists = true;
    if (/(^|\/)load\/gone\//.test(config.replaceAll("\\", "/"))) {
      if (scenario.goneDeployFails) end(1, "", UNREACHABLE);
      end(0, "Deployed " + WORKER);
    }
    if (scenario.cancelAt === "deploy") { state.cancel = true; end(130); }
    if (scenario.deployFails) end(1, "", UNREACHABLE);
    end(0, "Deployed " + WORKER + "\n  https://" + WORKER + ".made-up.workers.dev");
  }
  if (verb === "delete") remove();
  if (verb === "deployments" || verb === "versions") {
    if (scenario.blind && state.deleteTried) end(1, "", UNREACHABLE);
    if (!state.exists) end(1, "", MISSING);
    end(0, list.includes("--json") ? '[{"id":"made-up"}]' : "Version made-up of " + WORKER);
  }
  end(0);
}

function curl(list) {
  const url = list.find((word) => /^https?:|workers\.dev|api\.cloudflare\.com/.test(word)) || "";
  const short = list.filter((word) => /^-[A-Za-z]+$/.test(word)).join("");
  const method =
    valueOf(list, "-X", "--request") ||
    (list.some((word) => /^(-d|--data.*|--json|-F)$/.test(word)) ? "POST" : "GET");
  note({ kind: "curl", args: list, url, method, stdin: "" });
  const reply = (status, result) => {
    const body = JSON.stringify(
      status < 400
        ? { success: true, errors: [], result }
        : { success: false, errors: [{ code: status === 404 ? 10007 : 10000, message: status === 404 ? MISSING : "Authentication error" }], result: null },
    );
    const file = valueOf(list, "-o", "--output");
    let out = "";
    if (file && file !== "/dev/null") fs.writeFileSync(file, body);
    else if (!file) out = body;
    const format = valueOf(list, "-w", "--write-out");
    if (format) out += format.replace(/%\{(http_code|response_code)\}/g, String(status)).replace(/\\n/g, "\n");
    if (out) process.stdout.write(out);
    const fails = list.includes("--fail") || list.includes("--fail-with-body") || short.includes("f");
    end(fails && status >= 400 ? 22 : 0);
  };
  const pretend = { id: WORKER };
  const mine = url.includes(WORKER);
  if (method === "DELETE" && mine) {
    state.deleteTried = true;
    if (scenario.deleteFails) reply(500);
    const was = state.exists;
    if (!scenario.stubborn) state.exists = false;
    reply(was ? 200 : 404, null);
  }
  if (scenario.blind && state.deleteTried) reply(403);
  if (/\/subdomain/.test(url)) reply(200, { subdomain: "made-up" });
  if (/\/workers\/(scripts|services)\/?($|\?)/.test(url))
    reply(200, state.exists ? [pretend] : []);
  if (/\/durable_objects\/namespaces/.test(url))
    reply(200, state.exists ? [{ script: WORKER }] : []);
  if (mine) reply(state.exists ? 200 : 404, pretend);
  reply(200, null);
}

function command(name, list, cwd) {
  if (name === "wrangler") {
    const tried = list.includes("delete") && !list.includes("--dry-run");
    if (tried) state.deleteTried = true;
    return wrangler(list, cwd);
  }
  if (name === "curl") return curl(list);
  if (name === "pnpm" || name === "npx") {
    const rest = [...list];
    while (rest.length) {
      const word = rest[0];
      if (word === "--dir" || word === "-C") { cwd = path.resolve(cwd, rest[1]); rest.splice(0, 2); }
      else if (word.startsWith("--dir=")) { cwd = path.resolve(cwd, word.slice(6)); rest.shift(); }
      else if (word === "--filter") rest.splice(0, 2);
      else if (word.startsWith("-") || ["exec", "run", "dlx"].includes(word)) rest.shift();
      else break;
    }
    const [next, ...after] = rest;
    if (next && /^wrangler(@.*)?$/.test(next)) return command("wrangler", after, cwd);
    if (next === "load") return load(after);
    if (next === "node") return command("node", after, cwd);
    note({ kind: "other", args: [name, ...list], stdin: "" });
    end(0);
  }
  if (name === "node") {
    const script = list.find((word) => /\.[cm]?[jt]s$/.test(word));
    if (script && /(^|\/)load\//.test(path.resolve(cwd, script).replaceAll("\\", "/")))
      return load(list);
    const real = spawnSync(process.execPath, list, { stdio: "inherit" });
    process.exit(real.status ?? 1);
  }
  end(1, "", name + " isn't available in this test");
}

command(tool, args, process.cwd());
`;

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "load-test-"));
  temps.push(dir);
  return dir;
}

// Git's own bash on Windows, where a plain `bash` can be another system's.
function bashPath() {
  if (process.platform !== "win32") return "bash";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  return path.resolve(git.stdout.trim(), "../../../bin/bash.exe");
}

const slashes = (p: string) => p.replaceAll("\\", "/");

type Scenario = {
  part?: "load" | "limits" | "connections";
  /** What was typed in the "confirm" box. */
  confirm?: string;
  loadFails?: boolean;
  deployFails?: boolean;
  /** The deploy that deletes the objects' data fails. */
  goneDeployFails?: boolean;
  deleteFails?: boolean;
  /** Deleting reports success and leaves the Worker there. */
  stubborn?: boolean;
  /** After deleting, Cloudflare can't be asked whether it's there. */
  blind?: boolean;
  cancelAt?: "deploy" | "load";
};

type Call = {
  kind: "wrangler" | "curl" | "load" | "other";
  step: number;
  args: string[];
  env: Record<string, string>;
  stdin: string;
  verb?: string;
  sub?: string;
  name?: string;
  config?: string;
  environment?: string;
  file?: string;
  secretsFile?: string;
  url?: string;
  method?: string;
};

function play(scenario: Scenario = {}) {
  const part = scenario.part ?? "load";
  const { head } = workflow();
  const job = theJob();
  const list = steps(job);
  expect(list.length, "the job has steps").toBeGreaterThan(0);

  const repo = tempDir();
  for (const dir of [SERVICE_DIR, "scripts", ".github"])
    cpSync(at(dir), path.join(repo, dir), {
      recursive: true,
      filter: (from) => !/(node_modules|\.wrangler)$/.test(from),
    });
  for (const file of ["package.json", "agency.json"])
    cpSync(at(file), path.join(repo, file));

  const home = tempDir();
  const bin = path.join(home, "bin");
  mkdirSync(bin);
  const standIn = path.join(home, "stand-in.cjs");
  writeFileSync(standIn, STAND_IN);
  for (const tool of ["pnpm", "npx", "wrangler", "curl", "wget", "node"])
    writeFileSync(
      path.join(bin, tool),
      `#!/usr/bin/env bash\nexec "$REAL_NODE" "$STAND_IN" ${tool} "$@"\n`,
      { mode: 0o755 },
    );
  writeFileSync(path.join(bin, "sleep"), "#!/usr/bin/env bash\n", {
    mode: 0o755,
  });
  const stateFile = path.join(home, "state.json");
  writeFileSync(stateFile, JSON.stringify({ exists: false, calls: [] }));

  const status: Status = { failed: false, cancelled: false };
  const contexts = {
    secrets: new Proxy(
      {},
      { get: (_, name) => `made-up-${String(name)}-value` },
    ) as Record<string, string>,
    vars: {},
    inputs: { part, confirm: scenario.confirm ?? "" },
    github: {
      ref: "refs/heads/main",
      ref_name: "main",
      event_name: "workflow_dispatch",
      event: { inputs: { part, confirm: scenario.confirm ?? "" } },
      run_id: "1",
      workspace: slashes(repo),
      repository: "made-up/repository",
    },
    runner: { temp: slashes(home), os: "Linux" },
    env: {} as Record<string, string>,
    steps: {} as Record<string, unknown>,
  };

  const carried: Record<string, string> = {};
  const shared = {
    ...mapping(head, "env", 0),
    ...mapping(job, "env", 4),
  };
  const defaultDir =
    scalar(job, "defaults", 4)?.match(/working-directory:\s*(\S+)/)?.[1] ??
    scalar(head, "defaults", 0)?.match(/working-directory:\s*(\S+)/)?.[1];
  let output = "";
  const ran: number[] = [];
  /** Secrets files still on disk once the step that handed them over ended. */
  const left: string[] = [];

  list.forEach((step, index) => {
    contexts.env = { ...carried };
    if (!holds(step.if, contexts, status)) return;
    ran.push(index);
    if (!step.run) return;
    const env: Record<string, string> = { ...carried };
    for (const [key, value] of Object.entries({ ...shared, ...step.env })) {
      contexts.env = { ...env };
      env[key] = fill(value, contexts, status);
    }
    contexts.env = env;
    const files = Object.fromEntries(
      ["ENV", "OUTPUT", "PATH", "STEP_SUMMARY"].map((kind) => {
        const file = path.join(home, `${kind}-${index}`);
        writeFileSync(file, "");
        return [kind, file];
      }),
    );
    const script = path.join(home, `step-${index}.sh`);
    writeFileSync(
      script,
      // Git's bash puts its own curl ahead of anything given to it.
      `PATH="$(cd "$FAKE_BIN" && pwd):$PATH"\n${fill(step.run, contexts, status)}\n`,
    );
    const result = spawnSync(
      bashPath(),
      [
        ...(step.shell === "bash" ? ["-eo", "pipefail"] : ["-e"]),
        slashes(script),
      ],
      {
        cwd: path.join(
          repo,
          fill(step.dir ?? defaultDir ?? ".", contexts, status),
        ),
        encoding: "utf8",
        timeout: 60_000,
        // Only these, so no real token or setting is ever within reach, and
        // anything that slips past the stand-ins has no way out.
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH,
          SYSTEMROOT: process.env.SYSTEMROOT,
          TEMP: home,
          TMPDIR: slashes(home),
          HOME: home,
          HTTP_PROXY: "http://127.0.0.1:9",
          HTTPS_PROXY: "http://127.0.0.1:9",
          CI: "true",
          GITHUB_ACTIONS: "true",
          GITHUB_REF: "refs/heads/main",
          GITHUB_EVENT_NAME: "workflow_dispatch",
          GITHUB_WORKSPACE: slashes(repo),
          RUNNER_TEMP: slashes(home),
          GITHUB_ENV: slashes(files.ENV),
          GITHUB_OUTPUT: slashes(files.OUTPUT),
          GITHUB_PATH: slashes(files.PATH),
          GITHUB_STEP_SUMMARY: slashes(files.STEP_SUMMARY),
          FAKE_BIN: slashes(bin),
          REAL_NODE: slashes(process.execPath),
          STAND_IN: slashes(standIn),
          SCENARIO: JSON.stringify(scenario),
          STATE_FILE: stateFile,
          STEP: String(index),
          ...env,
        },
      },
    );
    output += `\n--- ${step.name}\n${result.stdout}${result.stderr}`;

    const written = (file: string) => {
      const values: Record<string, string> = {};
      const lines = readFileSync(file, "utf8").replaceAll("\r", "").split("\n");
      for (let i = 0; i < lines.length; i++) {
        const long = lines[i].match(/^([\w-]+)<<(.+)$/);
        const pair = lines[i].match(/^([\w-]+)=(.*)$/);
        if (long) {
          const body: string[] = [];
          while (++i < lines.length && lines[i] !== long[2])
            body.push(lines[i]);
          values[long[1]] = body.join("\n");
        } else if (pair) values[pair[1]] = pair[2];
      }
      return values;
    };
    Object.assign(carried, written(files.ENV));

    const state = JSON.parse(readFileSync(stateFile, "utf8"));
    for (const call of state.calls as Call[])
      if (
        call.step === index &&
        call.secretsFile &&
        existsSync(call.secretsFile)
      )
        left.push(call.secretsFile);
    const cancelledHere = state.cancel && !status.cancelled;
    if (cancelledHere) status.cancelled = true;
    const ok = result.status === 0 && !cancelledHere;
    if (step.id)
      contexts.steps[step.id] = {
        outputs: written(files.OUTPUT),
        outcome: ok ? "success" : cancelledHere ? "cancelled" : "failure",
        conclusion: ok || step.continues ? "success" : "failure",
      };
    if (!ok && !cancelledHere && !step.continues) status.failed = true;
  });

  const state = JSON.parse(readFileSync(stateFile, "utf8")) as {
    exists: boolean;
    calls: Call[];
  };
  return { ...status, ...state, output, repo, ran, left };
}

type Run = ReturnType<typeof play>;

const deploys = (run: Run) =>
  run.calls.filter(
    (c) =>
      c.kind === "wrangler" &&
      c.verb === "deploy" &&
      !c.args.includes("--dry-run"),
  );
const deploysFrom = (run: Run, call: Call, config: string) =>
  path.resolve(call.config!) === path.join(run.repo, config);
const isDelete = (c: Call) =>
  (c.kind === "wrangler" && c.verb === "delete") ||
  (c.kind === "curl" && c.method === "DELETE");
/** Asking Cloudflare whether the Worker is there. */
const isLook = (c: Call) =>
  (c.kind === "wrangler" &&
    (c.verb === "deployments" || c.verb === "versions")) ||
  (c.kind === "curl" && c.method === "GET");

/** The Worker was deleted, then looked for, and is gone. */
function expectRemoved(run: Run) {
  expect(deploys(run).length, `it was deployed${run.output}`).toBeGreaterThan(
    0,
  );
  const removed = run.calls.findLastIndex(isDelete);
  expect(removed, `it was deleted${run.output}`).toBeGreaterThan(-1);
  expect(
    run.calls
      .slice(0, removed)
      .some(
        (c) => deploys(run).includes(c) && deploysFrom(run, c, GONE_CONFIG),
      ),
    `its data was deleted first${run.output}`,
  ).toBe(true);
  expect(run.exists, `the Worker is gone${run.output}`).toBe(false);
  expect(
    run.calls.slice(removed + 1).some(isLook),
    `then it was checked to be gone${run.output}`,
  ).toBe(true);
}

const masked = (run: Run) =>
  [...run.output.matchAll(/::add-mask::(.+)/g)].map((m) => m[1].trim());

describe("The messages load test's workflow", () => {
  let passing: Run;
  const clean = () => (passing ??= play());

  it("Confirm the load test is started only by hand, choosing the load, limits or connections part", () => {
    const { head } = workflow();
    const on = block(head, "on", 0);
    expect(on, "it says when it runs").toBeDefined();
    const events = on!.body
      .filter((line) => /^ {2}\S/.test(line))
      .map((line) => line.trim().replace(/:.*$/, ""));
    expect(events).toEqual(["workflow_dispatch"]);
    const part = on!.body.join("\n").split(/^ {6}part:\s*$/m)[1] ?? "";
    expect(part, "it asks which part").toMatch(/^ {8}type:\s*choice\s*$/m);
    const options =
      part.match(/options:\s*\[([^\]]*)\]/)?.[1].split(",") ??
      [...part.matchAll(/^ {10}- (.+)$/gm)].map((m) => m[1]);
    expect(options.map(unquote)).toEqual(["load", "limits", "connections"]);
  });

  it("Confirm the load test runs only on main, in the environment that holds the live messages settings", () => {
    const job = theJob();
    const environment =
      scalar(job, "environment", 4)?.replace(/^name:\s*/, "") ?? "";
    expect(environment).toBe("messages-live");
    const condition = scalar(job, "if", 4) ?? "";
    const runsOn = (ref: string) =>
      holds(
        condition,
        {
          github: {
            ref,
            ref_name: ref.replace(/^refs\/(heads|tags)\//, ""),
            event_name: "workflow_dispatch",
          },
        },
        { failed: false, cancelled: false },
      );
    expect(runsOn("refs/heads/main"), condition).toBe(true);
    for (const ref of [
      "refs/heads/feat/anything",
      "refs/heads/main-copy",
      "refs/tags/main",
    ])
      expect(runsOn(ref), `${ref}: ${condition}`).toBe(false);
  });

  it("Confirm the load test's token can only read the repository, it has a time limit and two runs can't overlap", () => {
    const { head } = workflow();
    const job = theJob();
    // A job's own permissions replace the workflow's.
    const permissions =
      block(job, "permissions", 4) ?? block(head, "permissions", 0);
    expect(permissions, "permissions are declared").toBeDefined();
    const granted = [permissions!.inline, ...permissions!.body]
      .map((line) => line.trim())
      .filter(Boolean);
    expect(granted.length).toBeGreaterThan(0);
    for (const line of granted)
      expect(line).toMatch(/^(read-all|\{\}|[\w-]+:\s*(read|none))$/);

    const minutes = Number(scalar(job, "timeout-minutes", 4));
    expect(minutes).toBeGreaterThan(5);
    expect(minutes).toBeLessThan(360);

    const concurrency =
      block(head, "concurrency", 0) ?? block(job, "concurrency", 4);
    expect(concurrency, "runs share a group").toBeDefined();
    const group =
      concurrency!.inline ||
      concurrency!.body.join("\n").match(/group:\s*(.+)/)?.[1] ||
      "";
    expect(group).not.toBe("");
    // Anything that differs between runs would give each its own group.
    expect(
      group.replaceAll(/\$\{\{\s*github\.workflow\s*\}\}/g, ""),
    ).not.toMatch(/\$\{\{/);
  });

  it("Confirm no input or secret is written into a shell script of the load test", () => {
    const scripts = steps(theJob()).filter((step) => step.run);
    expect(scripts.length).toBeGreaterThan(0);
    for (const step of scripts)
      for (const [, expr] of step.run!.matchAll(/\$\{\{([\s\S]*?)\}\}/g))
        expect(expr, `${step.name}: give it through env instead`).not.toMatch(
          /\binputs\b|\bsecrets\b|github\.event|secret|token/i,
        );
  });

  it("Confirm the load test never names the real messages service or its development copy", () => {
    const { text } = workflow();
    expect(text).not.toMatch(/app-messages(-dev)?(?![\w-])/);
  });

  it("Confirm a passing run deploys only the throwaway Worker, plays the load, then deletes it and checks it's gone", () => {
    const run = clean();
    expect(run.failed, run.output).toBe(false);
    expectRemoved(run);
    for (const call of run.calls.filter((c) => c.kind === "wrangler")) {
      if (["deploy", "delete", "secret", "rollback"].includes(call.verb!)) {
        expect(call.name, call.args.join(" ")).toBe(WORKER);
        expect(call.environment, call.args.join(" ")).toBe("");
      }
      expect(call.env.CLOUDFLARE_API_TOKEN, call.args.join(" ")).toBe(
        "made-up-CLOUDFLARE_DEPLOY_TOKEN-value",
      );
      expect(call.env.CLOUDFLARE_ACCOUNT_ID, call.args.join(" ")).toBe(
        "made-up-R2_ACCOUNT_ID-value",
      );
    }
    for (const call of run.calls.filter(isDelete))
      expect(
        call.kind === "curl" ? call.url : call.name,
        call.args.join(" "),
      ).toMatch(new RegExp(`${WORKER}(?![\\w-])`));

    const loaded = run.calls.findIndex((c) => c.kind === "load");
    expect(loaded, `the load was played${run.output}`).toBeGreaterThan(-1);
    const removed = run.calls.findIndex(isDelete);
    expect(removed, "it's deleted after the load").toBeGreaterThan(loaded);
    const made = deploys(run).filter((c) => run.calls.indexOf(c) < loaded);
    const after = deploys(run).filter((c) => run.calls.indexOf(c) > loaded);
    expect(made.length, "the copy is deployed first").toBeGreaterThan(0);
    for (const call of made)
      expect(
        deploysFrom(run, call, COPY_CONFIG),
        `before the load: ${call.args.join(" ")}`,
      ).toBe(true);
    expect(
      after.length,
      "its data is deleted by a deploy after the load",
    ).toBeGreaterThan(0);
    for (const call of after) {
      expect(
        deploysFrom(run, call, GONE_CONFIG),
        `after the load: ${call.args.join(" ")}`,
      ).toBe(true);
      expect(run.calls.indexOf(call), "before the delete").toBeLessThan(
        removed,
      );
    }
  }, 120_000);

  it("Confirm the chosen part is the one the script is asked to run", () => {
    const run = play({ part: "limits" });
    const call = run.calls.find((c) => c.kind === "load");
    expect(call, `the script ran${run.output}`).toBeDefined();
    const given = [...call!.args, ...Object.values(call!.env)];
    expect(given.some((value) => /(^|=)limits$/.test(value))).toBe(true);
    expectRemoved(run);
  }, 120_000);

  it("Confirm the connections part is passed to the script, and the typed phrase reaches it only through the environment", () => {
    const typed = "typed-phrase-7c1e";
    const run = play({ part: "connections", confirm: typed });
    const call = run.calls.find((c) => c.kind === "load");
    expect(call, `the script ran${run.output}`).toBeDefined();
    const at = call!.args.indexOf("--part");
    expect(at, "--part is on the script's command line").toBeGreaterThan(-1);
    expect(call!.args[at + 1], "the part chosen").toBe("connections");
    expect(call!.env.PART, "the chosen part is in its environment").toBe(
      "connections",
    );
    expect(call!.env.CONFIRM, "the typed phrase is in its environment").toBe(
      typed,
    );
    const where = call!.args.indexOf("--address");
    expect(where, "it's pointed at the throwaway copy").toBeGreaterThan(-1);
    expect(call!.args[where + 1]).toBe(
      `https://${WORKER}.made-up.workers.dev`,
    );
    expectRemoved(run);
    const running = steps(theJob()).find((s) => /--part/.test(s.run ?? ""));
    expect(running, "a step runs the script").toBeDefined();
    expect(
      running!.run,
      "the phrase isn't written into the script",
    ).not.toMatch(/\$\{\{\s*inputs\.confirm/);
    expect(
      running!.run,
      "the part isn't written into the script",
    ).not.toMatch(/\$\{\{\s*inputs\.part/);
    expect(Object.values(running!.env).join("\n")).toMatch(
      /\$\{\{\s*inputs\.confirm\s*\}\}/,
    );
    expect(Object.values(running!.env).join("\n")).toMatch(
      /\$\{\{\s*inputs\.part\s*\}\}/,
    );
  }, 120_000);

  it("Confirm each run makes a new random secret, hides it from the log and gives it to the Worker and the script", () => {
    const secrets = [clean(), play()].map((run) => {
      const load = run.calls.find((c) => c.kind === "load");
      expect(load, `the script ran${run.output}`).toBeDefined();
      const given = [...load!.args, ...Object.values(load!.env)].join("\n");
      const secret = masked(run).find(
        (value) => value.length >= 32 && given.includes(value),
      );
      expect(
        secret,
        `a masked secret of 32 characters or more${run.output}`,
      ).toBeDefined();
      expect(
        run.calls
          .filter((c) => c.kind === "wrangler")
          .some((c) =>
            [c.stdin, c.file, ...c.args].join("\n").includes(secret!),
          ),
        "the Worker is given it",
      ).toBe(true);
      expect(
        run.output.replaceAll(/::add-mask::.*/g, ""),
        "it isn't printed",
      ).not.toContain(secret!);
      return secret;
    });
    expect(secrets[0]).not.toBe(secrets[1]);
    expect(workflow().text).not.toContain(secrets[0]!);
  }, 180_000);

  it.each([
    ["passes", {}],
    ["fails", { deployFails: true }],
  ] as const)(
    "Confirm the file holding the secret is off the disk once the deploy step %s",
    (_, scenario) => {
      const run = play(scenario);
      expect(
        deploys(run).some((call) => call.secretsFile),
        `wrangler was handed a file${run.output}`,
      ).toBe(true);
      expect(run.left, run.output).toEqual([]);
    },
    120_000,
  );

  it.each([
    ["the load test fails", { loadFails: true }],
    ["the deploy fails partway", { deployFails: true }],
    ["it's cancelled during the deploy", { cancelAt: "deploy" }],
    ["it's cancelled during the load", { cancelAt: "load" }],
  ] as const)(
    "Confirm the throwaway Worker is deleted and checked to be gone when %s",
    (_, scenario) => {
      const run = play(scenario);
      expect(run.failed || run.cancelled, run.output).toBe(true);
      expectRemoved(run);
    },
    120_000,
  );

  it("Confirm the throwaway Worker is still deleted and checked to be gone when deleting its data first fails", () => {
    const run = play({ goneDeployFails: true });
    expectRemoved(run);
  }, 120_000);

  it.each([
    ["deleting the Worker fails", { deleteFails: true }],
    ["the Worker is still there after deleting it", { stubborn: true }],
    ["Cloudflare can't say whether the Worker is gone", { blind: true }],
  ] as const)(
    "Confirm the run fails when %s",
    (_, scenario) => {
      const run = play(scenario);
      expect(deploys(run).length, run.output).toBeGreaterThan(0);
      expect(run.calls.some(isDelete), run.output).toBe(true);
      expect(run.failed, run.output).toBe(true);
    },
    120_000,
  );
});

describe("The throwaway Worker's settings", () => {
  it("Confirm the throwaway Worker has a name of its own, the real one's two objects, no record of each call and no bucket", () => {
    const load = jsonc(COPY_CONFIG);
    const real = jsonc(`${SERVICE_DIR}/wrangler.jsonc`);
    expect(load.name).toBe(WORKER);
    expect(load.durable_objects).toEqual(real.durable_objects);
    expect(load.exports).toEqual(real.exports);
    expect(load.observability?.logs?.invocation_logs).toBe(false);
    expect(load.r2_buckets ?? []).toEqual([]);
    // Another environment or an address of the real service would reach past it.
    expect(load.env).toBeUndefined();
    expect(load.routes ?? load.route).toBeUndefined();
    expect(existsSync(path.resolve(at(LOAD_DIR), String(load.main)))).toBe(
      true,
    );
  });

  it("Confirm removing the copy marks every one of its classes as deleted, with code that holds none of them", async () => {
    const copy = jsonc(COPY_CONFIG);
    const gone = jsonc(GONE_CONFIG);
    expect(gone.name).toBe(WORKER);
    // Read from the copy's own settings, so a class added later counts too.
    const classes: string[] = [
      ...new Set<string>([
        ...Object.keys(copy.exports),
        ...copy.durable_objects.bindings.map(
          (binding: { class_name: string }) => binding.class_name,
        ),
      ]),
    ];
    expect(classes.length).toBeGreaterThan(0);
    for (const name of classes)
      expect(gone.exports?.[name], name).toEqual({
        type: "durable-object",
        state: "deleted",
      });
    // Cloudflare refuses to delete a class that's still bound or in the code.
    expect(gone.durable_objects).toBeUndefined();
    const main = path.resolve(path.dirname(at(GONE_CONFIG)), String(gone.main));
    const code = await import(/* @vite-ignore */ pathToFileURL(main).href);
    expect(code.default, "it's still a Worker").toBeDefined();
    for (const name of classes)
      expect(Object.keys(code), "the code").not.toContain(name);
  });

  it("Confirm the real messages service never includes the load test", () => {
    expect(existsSync(at(LOAD_DIR)), "the load test exists").toBe(true);
    const inLoad = (target: string) =>
      !path.relative(at(LOAD_DIR), target).startsWith("..");
    const source = at(`${SERVICE_DIR}/src`);
    const files = readdirSync(source, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.[cm]?[jt]sx?$/.test(file))
      .map((file) => path.join(source, file));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files)
      for (const [, specifier] of readFileSync(file, "utf8").matchAll(
        /(?:\bfrom|\bimport|\brequire\s*\()\s*\(?\s*["']([^"']+)["']/g,
      )) {
        const imports = specifier.startsWith(".")
          ? inLoad(path.resolve(path.dirname(file), specifier))
          : /(^|\/)load(\/|$)/.test(specifier);
        expect(
          imports,
          `${path.relative(ROOT, file)} imports ${specifier}`,
        ).toBe(false);
      }
    const { main } = jsonc(`${SERVICE_DIR}/wrangler.jsonc`);
    expect(inLoad(path.resolve(at(SERVICE_DIR), main))).toBe(false);
  });

  it("Confirm one command plays the load test on your own computer", () => {
    const { commands } = JSON.parse(read("agency.json"));
    expect(commands.messages_load).toBe(`pnpm --dir ${SERVICE_DIR} load`);
    const { scripts } = JSON.parse(read(`${SERVICE_DIR}/package.json`));
    expect(scripts.load, "the service has a load script").toBeDefined();
    expect(scripts.load).not.toMatch(/--remote|wrangler\s+(deploy|delete)/);
  });
});

describe("The connections part of the load test", () => {
  const guards = async () =>
    (await import(
      /* @vite-ignore */ pathToFileURL(at(`${LOAD_DIR}/guards.ts`)).href
    )) as {
      LIMITS_PHRASE: string;
      CONNECTIONS_PHRASE: string;
      refusal(what: {
        part: "load" | "limits" | "connections";
        address?: string;
        confirm?: string;
      }): string | null;
    };
  const COPY = "https://app-messages-load-test.made-up.workers.dev";

  it("Confirm the connections part needs the throwaway copy's address and its own typed phrase", async () => {
    const { refusal, CONNECTIONS_PHRASE, LIMITS_PHRASE } = await guards();
    expect(CONNECTIONS_PHRASE).toBeTruthy();
    expect(CONNECTIONS_PHRASE).not.toBe(LIMITS_PHRASE);
    const part = "connections" as const;
    expect(refusal({ part, address: COPY }), "no phrase").toContain(
      CONNECTIONS_PHRASE,
    );
    expect(
      refusal({ part, address: COPY, confirm: "yes" }),
      "wrong phrase",
    ).toContain(CONNECTIONS_PHRASE);
    expect(
      refusal({ part, address: COPY, confirm: LIMITS_PHRASE }),
      "the other part's phrase",
    ).toContain(CONNECTIONS_PHRASE);
    expect(
      refusal({ part: "limits", address: COPY, confirm: CONNECTIONS_PHRASE }),
      "this part's phrase doesn't unlock the limits part",
    ).toContain(LIMITS_PHRASE);
    expect(
      refusal({
        part,
        address: "https://app-messages.made-up.workers.dev",
        confirm: CONNECTIONS_PHRASE,
      }),
      "not the throwaway copy",
    ).toMatch(/throwaway/);
    expect(
      refusal({ part, address: COPY, confirm: CONNECTIONS_PHRASE }),
    ).toBeNull();
  });

  it("Confirm the connections part sends more than 100,000 small messages unless told otherwise", async () => {
    const source = await import(
      /* @vite-ignore */ pathToFileURL(at(`${LOAD_DIR}/connections.ts`)).href
    );
    expect(source.DEFAULT_MESSAGES).toBeGreaterThan(100_000);
    expect(source.CONNECTIONS).toBe(100);
    expect(read(`${LOAD_DIR}/run.ts`)).toMatch(/--messages/);
  });

  it("Confirm the connections part prints how many were answered, how many reached the object, the rows written and whether calls still answer, without burning rows", async () => {
    const home = tempDir();
    const report = path.join(home, "report.md");
    const log = path.join(home, "copy.json");
    const server = path.join(home, "copy.cjs");
    const preload = path.join(home, "preload.cjs");
    writeFileSync(server, PRETEND_COPY);
    // The script starts the service with wrangler, which isn't installed here:
    // the preload makes that start the pretend copy instead.
    writeFileSync(
      preload,
      `const cp = require("node:child_process");
const real = cp.spawn;
cp.spawn = (command, args, options) =>
  /wrangler\\.js$/.test(String(args?.[0]))
    ? real(command, [${JSON.stringify(server)}, ...args.slice(1)], options)
    : real(command, args, options);`,
    );
    const run = await runScript(
      [
        ...["--require", preload],
        ...["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "load/run.ts"],
        ...["--part", "connections", "--messages", "1000"],
        ...["--report", report],
      ],
      { PRETEND_COPY_LOG: log },
    );
    const said = `${run.stdout}\n${run.stderr}`;
    expect(said).not.toMatch(/Writing stopped after/);
    const number = (pattern: RegExp) => {
      const found = said.match(pattern);
      expect(found, `${pattern}\n${said}`).not.toBeNull();
      return Number(found![1]);
    };
    expect(number(/(\d+) were answered/)).toBe(1000);
    expect(number(/(\d+) reached the object/)).toBe(1000);
    // Joining the chat writes some rows. A small message writes none, so the
    // total stays far under the 150,000 a burn writes.
    expect(number(/Rows written: (\d+)/)).toBeLessThan(5_000);
    expect(said).toMatch(/Calls still answer afterwards: yes/);
    expect(readFileSync(report, "utf8")).toMatch(/reached the object/);
    expect(run.status).toBe(0);
    const seen = JSON.parse(readFileSync(log, "utf8"));
    expect(seen.connections, "100 connections were held").toBe(100);
    expect(seen.received, "the copy was sent every message").toBe(1000);
    expect(seen.rows, "the copy wasn't made to write a row each").toBeLessThan(
      5_000,
    );
  }, 120_000);

  it("Confirm the script refuses the connections part at the copy's address without the typed phrase, before reaching it", async () => {
    const { CONNECTIONS_PHRASE } = await guards();
    const refused = await runScript(
      [
        ...["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "load/run.ts"],
        ...["--part", "connections", "--address", COPY],
      ],
      { MESSAGES_SECRET: "made-up" },
    );
    expect(refused.status, "it stopped with an error").not.toBe(0);
    expect(refused.stderr).toContain(CONNECTIONS_PHRASE);
    expect(refused.stdout).not.toMatch(/were answered/);
  }, 120_000);
});

/**
 * A pretend throwaway copy, in the place of the Worker that wrangler would run
 * on this computer. It answers HQ's calls, counts what it's asked, and answers
 * every "visible" command on a connection without writing a row, as the real
 * one does. What it counted is kept in the file PRETEND_COPY_LOG.
 */
const PRETEND_COPY = String.raw`
const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const args = process.argv;
const port = Number(args[args.indexOf("--port") + 1]);
const counted = { started: crypto.randomUUID(), rows: 0, received: 0, connections: 0 };
const keep = () =>
  fs.writeFileSync(process.env.PRETEND_COPY_LOG, JSON.stringify(counted));
keep();
const server = http.createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const send = (status, body) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.url === "/v1/status") return send(200, { ok: true, pausedUntil: null });
    if (!Object.keys(request.headers).some((h) => /sign|auth/i.test(h)))
      return send(401, { failure: { name: "unsigned", message: "not signed" } });
    if (request.url === "/load") {
      const asked = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (asked.do !== "usage") return send(400, {});
      return send(200, {
        started: counted.started,
        rowsRead: 0,
        rowsWritten: counted.rows,
        alarms: 0,
        alarmRuns: 0,
        received: counted.received,
      });
    }
    // A member or a chat told to the object is a row written each.
    counted.rows += 1;
    keep();
    response.writeHead(200).end();
  });
});
const frame = (opcode, payload) => {
  const head =
    payload.length < 126
      ? Buffer.from([0x80 | opcode, payload.length])
      : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255]);
  return Buffer.concat([head, payload]);
};
server.on("upgrade", (request, socket) => {
  const offered = String(request.headers["sec-websocket-protocol"] || "");
  if (request.url !== "/v1/connect" || !offered.includes("app-messages.v1"))
    return void socket.destroy();
  const accept = crypto
    .createHash("sha1")
    .update(request.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      "Sec-WebSocket-Accept: " + accept,
      "Sec-WebSocket-Protocol: app-messages.v1",
      "",
      "",
    ].join("\r\n"),
  );
  counted.connections += 1;
  keep();
  let pending = Buffer.alloc(0);
  socket.on("error", () => {});
  socket.on("data", (data) => {
    pending = Buffer.concat([pending, data]);
    for (;;) {
      if (pending.length < 2) return;
      const opcode = pending[0] & 15;
      let length = pending[1] & 127;
      let at = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (pending.length < 10) return;
        length = Number(pending.readBigUInt64BE(2));
        at = 10;
      }
      if (pending.length < at + 4 + length) return;
      const mask = pending.subarray(at, at + 4);
      const payload = Buffer.from(
        pending.subarray(at + 4, at + 4 + length).map((b, i) => b ^ mask[i % 4]),
      );
      pending = pending.subarray(at + 4 + length);
      if (opcode === 8) return void socket.end(frame(8, payload));
      if (opcode !== 1) continue;
      const text = payload.toString("utf8");
      if (text === "ping") {
        socket.write(frame(1, Buffer.from("pong")));
        continue;
      }
      const sent = JSON.parse(text);
      if (sent.type === "visible") {
        counted.received += 1;
        keep();
      }
      socket.write(
        frame(1, Buffer.from(JSON.stringify({ type: "done", requestId: sent.requestId }))),
      );
    }
  });
});
server.listen(port, "127.0.0.1");
`;

/** The load script with these arguments, run on this computer. */
function runScript(args: string[], env: Record<string, string>) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const child = spawn(process.execPath, args, {
        cwd: at(SERVICE_DIR),
        env: { ...process.env, CI: "true", ...env },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (data) => (stdout += data));
      child.stderr.on("data", (data) => (stderr += data));
      const timer = setTimeout(() => child.kill(), 100_000);
      child.on("close", (status) => {
        clearTimeout(timer);
        resolve({ status, stdout, stderr });
      });
    },
  );
}
