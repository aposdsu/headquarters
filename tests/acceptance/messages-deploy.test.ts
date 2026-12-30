// How the messages service gets online: the workflow that deploys it, what its
// check says when the accounts aren't set up yet, the issue that says a deploy
// failed, and which copy of the service each copy of HQ may use.
//
// The workflow is read as text (no YAML parser is a direct dependency) and its
// steps' conditions are evaluated here. The check runs as a real process with a
// made-up environment, and every call it makes is answered by a stub. The step
// that looks for a newer commit runs against a small repository of its own.
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { report } from "../../scripts/messages-report.ts";
import { messagesAddress } from "../../server/messages/address.ts";
import { messagesService } from "../../server/messages/service.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WORKFLOW = ".github/workflows/messages.yml";

const temp = mkdtempSync(path.join(tmpdir(), "messages-deploy-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

// ---- Reading the workflow ----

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
  for (const line of block(text, key, indent)?.body ?? []) {
    const pair = line.match(/^\s*([\w.-]+):\s*(.*)$/);
    if (pair) out[pair[1]] = unquote(pair[2]);
  }
  return out;
}

/** A list, written `[a, b]` or one `- a` to a line. */
function list(text: string, key: string, indent: number) {
  const found = block(text, key, indent);
  if (!found) return undefined;
  const items = found.inline
    ? found.inline.replace(/^\[|\]$/g, "").split(",")
    : found.body
        .filter((line) => line.trim())
        .map((line) => line.trim().replace(/^- /, ""));
  return items.map(unquote).filter(Boolean);
}

/** Writes each `*name` out as the mapping `&name` marks. */
function expandAliases(text: string) {
  const anchors = new Map<string, string[]>();
  for (const [, pad, key, name] of text.matchAll(
    /^( *)([\w-]+): *&([\w-]+) *$/gm,
  )) {
    const rest = text.slice(text.indexOf(`&${name}`));
    anchors.set(
      name,
      block(`${pad}${key}:${rest.slice(name.length + 1)}`, key, pad.length)!
        .body,
    );
  }
  return text.replace(
    /^( *)([\w-]+): *\*([\w-]+) *$/gm,
    (_, pad, key, name) => `${pad}${key}:\n${anchors.get(name)!.join("\n")}`,
  );
}

function workflow() {
  const text = expandAliases(
    readFileSync(path.join(ROOT, WORKFLOW), "utf8")
      .replaceAll("\r\n", "\n")
      .replace(/^\s*#.*\n/gm, ""),
  );
  const [head, body = ""] = text.split(/^jobs:\s*$/m);
  const jobs = body.split(/^(?= {2}[\w-]+:)/m).flatMap((chunk) => {
    const id = chunk.match(/^ {2}([\w-]+):/)?.[1];
    return id ? [{ id, text: chunk }] : [];
  });
  return { head, jobs };
}

function steps(job: string) {
  return (block(job, "steps", 4)?.body.join("\n") ?? "")
    .split(/^(?= {6}- )/m)
    .filter((item) => item.startsWith("      - "))
    .map((item) => {
      const step = item.replace(/^ {6}- /, "        ");
      return {
        name: scalar(step, "name", 8),
        id: scalar(step, "id", 8),
        if: scalar(step, "if", 8) ?? "",
        run: scalar(step, "run", 8) ?? "",
        env: mapping(step, "env", 8),
        continues: scalar(step, "continue-on-error", 8) === "true",
      };
    });
}

// ---- Evaluating a run ----

type Contexts = Record<string, unknown>;

function evaluate(
  source: string,
  contexts: Contexts,
  failed: boolean,
  cancelled = false,
) {
  // A name can hold a hyphen, which JavaScript reads as a minus.
  const expr = source.replace(
    /\.([A-Za-z_]\w*(?:-\w+)+)/g,
    (_, name) => `["${name}"]`,
  );
  const functions = {
    always: () => true,
    cancelled: () => cancelled,
    success: () => !failed && !cancelled,
    failure: () => failed && !cancelled,
    startsWith: (value: unknown, start: string) =>
      String(value ?? "").startsWith(start),
    contains: (value: string | string[], part: string) =>
      (value ?? "").includes(part),
    fromJSON: (value: string) => JSON.parse(value) as unknown,
  };
  const all: Record<string, unknown> = { ...functions, ...contexts };
  return new Function(...Object.keys(all), `return (${expr});`)(
    ...Object.values(all),
  ) as unknown;
}

function holds(
  condition: string,
  contexts: Contexts,
  failed: boolean,
  cancelled = false,
) {
  let expr = condition.replace(/^\$\{\{([\s\S]*)\}\}$/, "$1").trim() || "true";
  if (!/\b(always|cancelled|success|failure)\s*\(/.test(expr))
    expr = `success() && (${expr})`;
  return Boolean(evaluate(expr, contexts, failed, cancelled));
}

const MAIN = "refs/heads/main";
const STAGING = "refs/heads/staging";
const COMMAND =
  /messages-live\.ts["']?\s+(check|deploy\s+(?:dev|live)|back\s+(?:dev|live))/g;

type Run = {
  event?: "push" | "workflow_dispatch";
  what?: string;
  ready?: string;
  devSite?: string;
  ref?: string;
  /** The branch new pull requests are opened against. */
  defaultBranch?: string;
  overtaken?: boolean;
  /** The job is stopped at its time limit. */
  cutOff?: boolean;
  /** Someone cancels the whole run. */
  cancelled?: boolean;
  /** The command that fails. */
  fails?: string;
};

/**
 * What the messages script is asked to do, which steps run, which warnings come
 * out, whether the report is made, and how the run ends.
 */
function simulate({
  event = "push",
  what = "",
  ready = "true",
  devSite = "",
  ref = MAIN,
  defaultBranch = "main",
  fails,
  overtaken = false,
  cutOff = false,
  cancelled = false,
}: Run) {
  const { head, jobs } = workflow();
  const inputs = { do: what, version: "" };
  const commands: string[] = [];
  const ran: string[] = [];
  const done: Record<
    string,
    { result: string; outputs: Record<string, string> }
  > = {};
  let warnings = "";
  let reported = false;
  let red = false;
  for (const job of jobs) {
    const needs = list(job.text, "needs", 4) ?? [];
    // A step that hasn't run has no outputs.
    const outputs: Record<
      string,
      { outcome: string; outputs: Record<string, string> }
    > = {
      newest: { outcome: "skipped", outputs: {} },
      check: { outcome: "skipped", outputs: {} },
      live: { outcome: "skipped", outputs: {} },
    };
    const context: Contexts = {
      github: {
        ref,
        ref_name: ref.replace("refs/heads/", ""),
        event_name: event,
        event: { inputs, repository: { default_branch: defaultBranch } },
        token: "made-up-github-token",
        repository: "made-up/repository",
      },
      inputs,
      vars: { DEV_SITE: devSite },
      secrets: new Proxy({}, { get: (_, name) => `made-up-${String(name)}` }),
      steps: outputs,
      needs: done,
      env: {},
    };
    const blocked = needs.some((id) => done[id].result !== "success");
    const condition = scalar(job.text, "if", 4) ?? "";
    if (!holds(condition, context, blocked, cancelled)) {
      done[job.id] = { result: "skipped", outputs: {} };
      continue;
    }
    let failed = false;
    for (const step of steps(job.text)) {
      if (!holds(step.if, context, failed, cancelled)) continue;
      if (step.id) ran.push(step.id);
      if (step.run.includes("messages-report.ts")) reported = true;
      const asked = [...step.run.matchAll(COMMAND)].map(([, command]) =>
        command.replace(/\s+/, " "),
      );
      let broke = false;
      for (const command of asked) {
        commands.push(command);
        broke = command === fails;
        if (broke) break;
      }
      failed ||= broke && !step.continues;
      const out: Record<string, string> = {};
      if (step.id === "check") out.ready = ready;
      // Its shell needs a repository, so it has a test of its own.
      if (step.id === "newest") {
        if (overtaken) out.overtaken = "true";
      } else if (asked.length === 0 && step.run.includes("::warning")) {
        // Any other step that can warn is really run, so a condition written
        // in its shell counts the same as one in its `if`.
        warnings += shell(step, { head, job: job.text }, context);
      }
      if (step.id)
        outputs[step.id] = {
          outcome: broke ? "failure" : "success",
          outputs: out,
        };
    }
    red ||= failed;
    done[job.id] = {
      result:
        cancelled || (cutOff && needs.length === 0)
          ? "cancelled"
          : failed
            ? "failure"
            : "success",
      outputs: Object.fromEntries(
        Object.entries(mapping(job.text, "outputs", 4)).map(([name, value]) => [
          name,
          String(
            evaluate(
              value.replace(/^\$\{\{|\}\}$/g, "").trim(),
              context,
              failed,
            ) ?? "",
          ),
        ]),
      ),
    };
  }
  return { commands, ran, warnings, reported, red };
}

/** Git's own bash on Windows, where a plain `bash` can be another system's. */
function bashPath() {
  if (process.platform !== "win32") return "bash";
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8" });
  return path.resolve(git.stdout.trim(), "../../../bin/bash.exe");
}

function shell(
  step: { run: string; env: Record<string, string> },
  { head, job }: { head: string; job: string },
  context: Contexts,
) {
  const fill = (text: string) =>
    text.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expr) =>
      String(evaluate(expr.trim(), context, false) ?? ""),
    );
  const env = Object.fromEntries(
    Object.entries({
      ...mapping(head, "env", 0),
      ...mapping(job, "env", 4),
      ...step.env,
    }).map(([name, value]) => [name, fill(value)]),
  );
  const summary = path.join(temp, "step-summary");
  const result = spawnSync(bashPath(), ["-e", "-c", fill(step.run)], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: path.join(temp, "step-output"),
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout
    .split("\n")
    .filter((line) => line.startsWith("::warning"))
    .join("\n");
}

describe("the workflow that puts the messages service online", () => {
  it("starts by itself only for a push to main or staging that changes the service, and by hand", () => {
    const { head } = workflow();
    const on = block(head, "on", 0)!.body.join("\n");
    const events = [...on.matchAll(/^ {2}([\w-]+):/gm)].map(([, name]) => name);
    expect(events.sort()).toEqual(["push", "workflow_dispatch"]);

    const push = block(on, "push", 2)!.body.join("\n");
    expect(list(push, "branches", 4)?.sort()).toEqual(["main", "staging"]);
    const patterns = list(push, "paths", 4) ?? [];
    const starts = (file: string) =>
      patterns.reduce((matched, pattern) => {
        const negated = pattern.startsWith("!");
        const glob = new RegExp(
          `^${pattern
            .slice(negated ? 1 : 0)
            .replaceAll(".", "\\.")
            .replace(/\*\*|\*/g, (stars) =>
              stars === "**" ? ".{0,}" : "[^/]{0,}",
            )}$`,
        );
        return glob.test(file) ? !negated : matched;
      }, false);
    for (const file of [
      "workers/messages/src/index.ts",
      "workers/messages/wrangler.jsonc",
      "lib/messages/contract.ts",
      "lib/links/a/b.ts",
    ])
      expect(starts(file), file).toBe(true);
    for (const file of [
      "app/page.tsx",
      "lib/clock.ts",
      "server/messages/address.ts",
      "scripts/messages-live.ts",
      "workers/other/index.ts",
      "package.json",
    ])
      expect(starts(file), file).toBe(false);

    const dispatch = block(on, "workflow_dispatch", 2)!.body.join("\n");
    const inputs = block(dispatch, "inputs", 4)!.body.join("\n");
    const choice = block(inputs, "do", 6)!.body.join("\n");
    expect(list(choice, "options", 8)).toEqual([
      "deploy",
      "go-back",
      "go-back-previews",
    ]);
  });

  it("runs one at a time, and neither cancels nor drops a run", () => {
    const { head } = workflow();
    const concurrency = mapping(head, "concurrency", 0);
    expect(concurrency.group).toBeTruthy();
    expect(concurrency.group).not.toContain("${{");
    expect(concurrency["cancel-in-progress"]).toBe("false");
    expect(concurrency.queue).toBe("max");
  });

  it("gives its secrets only to jobs in the messages-live environment, on main or, after the switch, staging", () => {
    const { head, jobs } = workflow();
    const secret = /\bsecrets\b(?!\.GITHUB_TOKEN\b)\s*[.[:]/;
    expect(head).not.toMatch(secret);
    const holders = jobs.filter((job) => secret.test(job.text));
    expect(holders.length).toBeGreaterThan(0);
    for (const job of holders) {
      const environment =
        mapping(job.text, "environment", 4).name ??
        scalar(job.text, "environment", 4);
      expect(environment, job.id).toBe("messages-live");
      const condition = scalar(job.text, "if", 4) ?? "";
      for (const event_name of ["push", "workflow_dispatch"])
        for (const [ref, default_branch] of [
          ["refs/heads/feature", "main"],
          ["refs/heads/feature", "staging"],
          ["refs/tags/v1", "main"],
          ["refs/tags/v1", "staging"],
          [STAGING, "main"],
        ])
          expect(
            holds(
              condition,
              {
                github: {
                  ref,
                  ref_name: ref.replace("refs/heads/", ""),
                  event_name,
                  event: { repository: { default_branch } },
                },
                inputs: { do: "" },
                vars: {},
                needs: new Proxy({}, { get: () => ({ outputs: {} }) }),
              },
              false,
            ),
            `${job.id} on ${ref}, default ${default_branch}`,
          ).toBe(false);
      for (const step of steps(job.text)) expect(step.run).not.toMatch(secret);
    }
  });

  it("checks first, then deploys the previews' copy, then the live one, stopping at a failure", () => {
    const all = ["check", "deploy dev", "deploy live"];
    for (const start of [
      { event: "push" },
      { event: "workflow_dispatch", what: "deploy" },
    ] as const) {
      expect(simulate(start).commands, start.event).toEqual(all);
      for (const [index, fails] of all.entries()) {
        const run = simulate({ ...start, fails });
        expect(run.commands, fails).toEqual(all.slice(0, index + 1));
        expect(run.red, fails).toBe(true);
      }
    }
  });

  it("takes back only the copy that was asked for, and deploys nothing", () => {
    for (const [what, command] of [
      ["go-back", "back live"],
      ["go-back-previews", "back dev"],
    ]) {
      const run = simulate({ event: "workflow_dispatch", what });
      expect(run.commands, what).toEqual([command]);
    }
  });

  it("deploys neither copy, and stays green, when the check says it isn't ready", () => {
    const ids = workflow().jobs.flatMap((job) =>
      steps(job.text).map((step) => step.id),
    );
    expect(ids).toContain("check");
    for (const ready of ["false", ""]) {
      const run = simulate({ ready });
      expect(run.commands, ready).toEqual(["check"]);
      expect(run.red).toBe(false);
    }
  });

  it("leaves the live copy where it is on a merge while DEV_SITE is hold, and says so", () => {
    const push = simulate({ devSite: "hold" });
    expect(push.commands).toEqual(["check", "deploy dev"]);
    expect(push.warnings).toMatch(/::warning[^\n]*live/i);
    expect(simulate({}).warnings).not.toContain(push.warnings);
    const byHand = simulate({
      event: "workflow_dispatch",
      what: "deploy",
      devSite: "hold",
    });
    expect(byHand.commands).toEqual(["check", "deploy dev", "deploy live"]);
  });

  it("Confirm nothing is deployed from staging until the default branch is staging, whatever DEV_SITE says", () => {
    for (const devSite of ["", "off", "on", "hold"])
      for (const start of [
        { event: "push" },
        { event: "workflow_dispatch", what: "deploy" },
        { event: "workflow_dispatch", what: "go-back" },
        { event: "workflow_dispatch", what: "go-back-previews" },
      ] as const) {
        const run = simulate({ ...start, devSite, ref: STAGING });
        expect(run.commands, JSON.stringify({ ...start, devSite })).toEqual([]);
        expect(run.reported).toBe(false);
      }
  });

  it("Confirm after the switch a run on staging deploys only the previews' copy", () => {
    for (const devSite of ["", "off", "on", "hold"])
      for (const start of [
        { event: "push" },
        { event: "workflow_dispatch", what: "deploy" },
      ] as const) {
        const run = simulate({
          ...start,
          devSite,
          ref: STAGING,
          defaultBranch: "staging",
        });
        expect(run.commands, `${start.event} ${devSite}`).toEqual([
          "check",
          "deploy dev",
        ]);
        expect(run.red).toBe(false);
      }
  });

  it("Confirm the live copy is deployed or taken back only from main", () => {
    const after = {
      event: "workflow_dispatch",
      defaultBranch: "staging",
    } as const;
    expect(
      simulate({ ...after, what: "go-back", ref: STAGING }).commands,
    ).not.toContain("back live");
    expect(
      simulate({ ...after, what: "go-back-previews", ref: STAGING }).commands,
    ).toEqual(["back dev"]);
    // The release starts this on main, by hand, when the service changed.
    expect(simulate({ ...after, what: "deploy" }).commands).toEqual([
      "check",
      "deploy dev",
      "deploy live",
    ]);
    expect(simulate({ ...after, what: "go-back" }).commands).toEqual([
      "back live",
    ]);
  });

  it("deploys nothing, and stays green, when a newer commit has overtaken the run", () => {
    for (const start of [
      { event: "push" },
      { event: "workflow_dispatch", what: "deploy" },
    ] as const) {
      const run = simulate({ ...start, overtaken: true });
      expect(run.ran, start.event).toContain("newest");
      expect(run.commands, start.event).toEqual([]);
      expect(run.red).toBe(false);
    }
    for (const what of ["go-back", "go-back-previews"]) {
      const run = simulate({ event: "workflow_dispatch", what });
      expect(run.ran, what).not.toContain("newest");
    }
  });

  it("lets only the report job write, and that one only issues, with no secret or packages", () => {
    const { head, jobs } = workflow();
    expect(head).not.toMatch(/\bwrite(-all)?\b\s*$/m);
    const writes = jobs.flatMap((job) =>
      [...job.text.matchAll(/^\s+([\w-]+):\s*write(?:-all)?\s*$/gm)].map(
        ([, scope]) => `${job.id} ${scope}`,
      ),
    );
    expect(writes).toEqual(["report issues"]);
    const job = jobs.find(({ id }) => id === "report")!.text;
    expect(job).not.toMatch(/^ {4}environment:/m);
    expect(job).not.toMatch(/\bsecrets\b/);
    expect(job).not.toMatch(/\b(pnpm|npm|yarn)\b/);
  });

  it("reports a failed or cut off run and a live deploy, and nothing else", () => {
    for (const start of [
      { event: "push" },
      { event: "workflow_dispatch", what: "deploy" },
    ] as const) {
      expect(simulate(start).reported, "live deploy").toBe(true);
      for (const fails of ["check", "deploy dev", "deploy live"])
        expect(simulate({ ...start, fails }).reported, fails).toBe(true);
      expect(simulate({ ...start, cutOff: true, ready: "" }).reported).toBe(
        true,
      );
      for (const quiet of [
        { ready: "false" },
        { overtaken: true },
        { cancelled: true },
        { ref: "refs/heads/feature" },
      ])
        expect(
          simulate({ ...start, ...quiet }).reported,
          JSON.stringify(quiet),
        ).toBe(false);
    }
    expect(simulate({ devSite: "hold" }).reported, "on hold").toBe(false);
    for (const what of ["go-back", "go-back-previews"])
      expect(
        simulate({ event: "workflow_dispatch", what }).reported,
        what,
      ).toBe(false);
  });

  it("sees that main has moved on by really asking git, and fails when it can't", () => {
    const newest = workflow()
      .jobs.flatMap((job) => steps(job.text))
      .find((step) => step.id === "newest")!;
    const root = mkdtempSync(path.join(temp, "git-"));
    const origin = path.join(root, "origin");
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_GLOBAL: path.join(root, "no-config"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "made-up",
      GIT_AUTHOR_EMAIL: "made-up@example.test",
      GIT_COMMITTER_NAME: "made-up",
      GIT_COMMITTER_EMAIL: "made-up@example.test",
    } as unknown as NodeJS.ProcessEnv;
    const git = (cwd: string, ...args: string[]) => {
      const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
    };
    const commit = (file: string) => {
      mkdirSync(path.dirname(path.join(origin, file)), { recursive: true });
      appendFileSync(path.join(origin, file), "more\n");
      git(origin, "add", ".");
      git(origin, "commit", "-m", file);
    };
    mkdirSync(origin);
    git(origin, "init", "--initial-branch=main");
    commit("workers/messages/a.ts");
    commit("lib/messages/b.ts");
    commit("lib/links/c.ts");
    const checkout = (name: string) => {
      const dir = path.join(root, name);
      git(root, "clone", "--depth=1", pathToFileURL(origin).href, dir);
      return dir;
    };
    const look = (
      dir: string,
      branch = { GITHUB_REF: MAIN, GITHUB_REF_NAME: "main" },
    ) => {
      const github: Record<string, string> = {
        ref: branch.GITHUB_REF,
        ref_name: branch.GITHUB_REF_NAME,
      };
      const fill = (text: string) =>
        text.replace(
          /\$\{\{\s*github\.(ref_name|ref)\s*\}\}/g,
          (_, name: string) => github[name],
        );
      const output = `${dir}-output`;
      const summary = `${dir}-summary`;
      const result = spawnSync(bashPath(), ["-e", "-c", fill(newest.run)], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...env,
          ...branch,
          ...Object.fromEntries(
            Object.entries(newest.env).map(([name, value]) => [
              name,
              fill(value),
            ]),
          ),
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
      });
      const read = (file: string) =>
        existsSync(file) ? readFileSync(file, "utf8") : "";
      return {
        status: result.status,
        said: `${result.stdout}\n${result.stderr}`,
        output: read(output),
        summary: read(summary),
      };
    };

    const elsewhere = checkout("elsewhere");
    commit("app/page.tsx");
    const same = look(elsewhere);
    expect(same.status, same.said).toBe(0);
    expect(same.output).not.toContain("overtaken=true");
    expect(same.said).not.toContain("::warning");

    for (const [index, file] of [
      "workers/messages/a.ts",
      "lib/messages/b.ts",
      "lib/links/c.ts",
    ].entries()) {
      const dir = checkout(`old-${index}`);
      commit(file);
      const run = look(dir);
      expect(run.status, run.said).toBe(0);
      expect(run.output, file).toMatch(/^overtaken=true$/m);
      expect(run.said, file).toContain("::warning");
      expect(run.summary, file).toMatch(/nothing\b[^.\n]*\bdeployed/i);
    }

    // A run on staging looks at staging, which is ahead of main until a
    // version passes, and main having other code doesn't overtake it.
    git(origin, "switch", "-c", "staging");
    commit("workers/messages/only-on-staging.ts");
    const onStaging = path.join(root, "staging");
    git(
      root,
      "clone",
      "--depth=1",
      "--branch=staging",
      pathToFileURL(origin).href,
      onStaging,
    );
    const branch = { GITHUB_REF: STAGING, GITHUB_REF_NAME: "staging" };
    const current = look(onStaging, branch);
    expect(current.status, current.said).toBe(0);
    expect(current.output).not.toContain("overtaken=true");
    commit("workers/messages/newer-on-staging.ts");
    const behind = look(onStaging, branch);
    expect(behind.status, behind.said).toBe(0);
    expect(behind.output).toMatch(/^overtaken=true$/m);
    git(origin, "switch", "main");

    const cutOff = checkout("no-origin");
    rmSync(origin, { recursive: true, force: true });
    expect(look(cutOff).status).not.toBe(0);
  });
});

// ---- The check, as the workflow runs it ----

const KEYS = {
  CLOUDFLARE_DEPLOY_TOKEN: "made-up-deploy-token-value",
  R2_ACCOUNT_ID: "made-up-account-value",
  MESSAGES_SECRET: "l".repeat(40),
  MESSAGES_SECRET_DEV: "d".repeat(40),
};
const GITHUB_TOKEN = "made-up-github-token-value";

type Account = {
  refusesToken?: boolean;
  liveOnline?: boolean;
  subdomain?: string | null;
  buckets?: string[];
  loadTestPassed?: boolean;
  /** Earlier runs of the deploy workflow: how each one's live deploy ended. */
  earlier?: string[];
};

/** Stands in for `fetch` in the child: Cloudflare and GitHub, from `ACCOUNT`. */
const PRELOAD = `
import { appendFileSync } from "node:fs";
const account = JSON.parse(process.env.ACCOUNT);
const json = (body, status = 200) => Response.json(body, { status });
const refused = (status, code) =>
  json({ success: false, errors: [{ code }], result: null }, status);
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  appendFileSync(process.env.CALLS, url.href + "\\n");
  if (url.host === "api.github.com") {
    const path = url.pathname.replace("/repos/made-up/repository/actions/", "");
    if (path === "workflows/messages-load-test.yml/runs")
      return json({
        workflow_runs: account.loadTestPassed
          ? [{ display_title: "messages-load-test (load)" }]
          : [],
      });
    if (path === "workflows/messages.yml/runs" && url.searchParams.get("branch") === "main")
      return json({
        workflow_runs: (account.earlier ?? []).map((_, id) => ({ id })),
      });
    const [, id] = path.match(/^runs\\/(\\d+)\\/jobs$/) ?? [];
    if (id === undefined) throw new Error("Not stubbed: " + url.href);
    return json({
      jobs: [
        {
          steps: [
            { name: "Check that everything is there", conclusion: "success" },
            { name: "Deploy the live copy", conclusion: account.earlier[id] },
          ],
        },
      ],
    });
  }
  if (url.host !== "api.cloudflare.com") throw new Error("Not stubbed: " + url.host);
  if (account.refusesToken) return refused(403, 10000);
  const what = url.pathname.split("/accounts/")[1].split("/").slice(1).join("/");
  if (what.startsWith("r2/buckets/")) {
    const name = what.slice("r2/buckets/".length);
    return account.buckets.includes(name)
      ? json({ result: { name } })
      : refused(404, 10006);
  }
  if (what === "workers/subdomain")
    return account.subdomain
      ? json({ result: { subdomain: account.subdomain } })
      : refused(404, 10007);
  if (what === "workers/scripts/app-messages/deployments" && account.liveOnline)
    return json({
      result: { deployments: [{ versions: [{ version_id: "made-up" }] }] },
    });
  return refused(404, 10007);
};
`;

let runs = 0;

function runCheck(keys: Record<string, string>, account: Account = {}) {
  const at = (name: string) => path.join(temp, `${runs}-${name}`);
  runs += 1;
  const preload = at("preload.mjs");
  writeFileSync(preload, PRELOAD);
  const result = spawnSync(
    process.execPath,
    ["scripts/messages-live.ts", "check"],
    {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 25_000,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
        ACCOUNT: JSON.stringify({
          subdomain: "made-up",
          buckets: ["app-messages-files", "app-messages-files-dev"],
          loadTestPassed: true,
          ...account,
        }),
        CALLS: at("calls"),
        GITHUB_OUTPUT: at("output"),
        GITHUB_STEP_SUMMARY: at("summary"),
        GITHUB_REPOSITORY: "made-up/repository",
        GH_TOKEN: GITHUB_TOKEN,
        ...keys,
      } as unknown as NodeJS.ProcessEnv,
    },
  );
  const read = (name: string) =>
    existsSync(at(name)) ? readFileSync(at(name), "utf8") : "";
  const said = `${result.stdout}\n${result.stderr}`;
  const output = read("output");
  const summary = read("summary");
  for (const value of [...Object.values(keys), GITHUB_TOKEN])
    expect(
      `${said}\n${output}\n${summary}`,
      "a secret was shown",
    ).not.toContain(value);
  const lines = (kind: string) =>
    said
      .split("\n")
      .filter((line) => line.startsWith(`::${kind}`))
      .join("\n");
  return {
    status: result.status,
    said,
    output,
    summary,
    warnings: lines("warning"),
    errors: lines("error"),
    calls: read("calls"),
  };
}

const without = (name: keyof typeof KEYS) => {
  const rest: Record<string, string> = { ...KEYS };
  delete rest[name];
  return rest;
};

/** Green, nothing to deploy, and both the warning and the summary say why. */
function expectNotSetUp(run: ReturnType<typeof runCheck>, missing: RegExp[]) {
  expect(run.status, run.said).toBe(0);
  expect(run.output).toMatch(/^ready=false$/m);
  expect(run.errors).toBe("");
  expect(run.summary).toMatch(/nothing\b[^.\n]*\bdeployed/i);
  for (const name of missing) {
    expect(run.warnings, "warning").toMatch(name);
    expect(run.summary, "summary").toMatch(name);
  }
}

describe("the check before a deploy, before the accounts are set up", () => {
  it("is green without any key, names each one, and never asks Cloudflare", () => {
    const run = runCheck({});
    expectNotSetUp(run, [
      /CLOUDFLARE_DEPLOY_TOKEN/,
      /MESSAGES_SECRET(?!_)/,
      /MESSAGES_SECRET_DEV/,
      /R2_ACCOUNT_ID/,
    ]);
    expect(run.calls).not.toContain("cloudflare");
  });

  it("is green, and names what's missing, while the live copy has never been online", () => {
    const cases: [Record<string, string>, Account, RegExp][] = [
      [KEYS, { buckets: ["app-messages-files-dev"] }, /app-messages-files\b/],
      [KEYS, { subdomain: null }, /workers\.dev/],
      [KEYS, { loadTestPassed: false }, /load.test/i],
      [without("MESSAGES_SECRET"), {}, /MESSAGES_SECRET(?!_)/],
      // Earlier runs that skipped or failed the live deploy put nothing online.
      [
        without("CLOUDFLARE_DEPLOY_TOKEN"),
        { earlier: ["skipped", "failure"] },
        /CLOUDFLARE_DEPLOY_TOKEN/,
      ],
    ];
    for (const [keys, account, missing] of cases)
      expectNotSetUp(runCheck(keys, account), [missing]);
  });

  it("says it's ready when everything is there", () => {
    const run = runCheck(KEYS, { liveOnline: false });
    expect(run.status, run.said).toBe(0);
    expect(run.output).toMatch(/^ready=true$/m);
  });
});

describe("the check before a deploy, once something should work", () => {
  it("fails when the live copy is online and a piece is missing or unusable", () => {
    const cases: [Record<string, string>, Account][] = [
      [without("MESSAGES_SECRET"), {}],
      [{ ...KEYS, MESSAGES_SECRET: "too-short" }, {}],
      [KEYS, { buckets: ["app-messages-files-dev"] }],
    ];
    for (const [keys, account] of cases) {
      const run = runCheck(keys, { ...account, liveOnline: true });
      expect(run.status, run.said).toBe(1);
      expect(run.errors).not.toBe("");
      expect(run.output).not.toContain("ready=true");
    }
  });

  it("fails when a key to ask Cloudflare is gone and an earlier run deployed the live copy", () => {
    // Earlier runs are searched for the step by this name.
    const live = workflow()
      .jobs.flatMap((job) => steps(job.text))
      .find((step) => /messages-live\.ts deploy live/.test(step.run));
    expect(live?.name).toBe("Deploy the live copy");
    for (const name of ["CLOUDFLARE_DEPLOY_TOKEN", "R2_ACCOUNT_ID"] as const) {
      const run = runCheck(without(name), {
        earlier: ["skipped", "success"],
      });
      expect(run.status, run.said).toBe(1);
      expect(run.errors).toContain(name);
      expect(run.output).not.toContain("ready=");
    }
  });

  it("fails on a deploy token Cloudflare refuses, and doesn't call it not set up", () => {
    for (const keys of [KEYS, without("MESSAGES_SECRET")]) {
      const run = runCheck(keys, { refusesToken: true });
      expect(run.status, run.said).toBe(1);
      expect(run.errors).not.toBe("");
      expect(run.output).not.toContain("ready=");
    }
  });
});

// ---- The issue that says so ----

describe("the report of a run", () => {
  const run = (n: number) => `https://github.test/made-up/repository/runs/${n}`;
  const ENV = {
    GITHUB_API_URL: "https://api.github.test",
    GITHUB_REPOSITORY: "made-up/repository",
    GITHUB_TOKEN: GITHUB_TOKEN,
    GITHUB_SHA: "abc1234def",
  };

  it("keeps one issue open while runs fail, and closes it once the live copy is online", async () => {
    type Issue = {
      number: number;
      title: string;
      said: string[];
      open: boolean;
    };
    const issues: Issue[] = [];
    vi.stubGlobal(
      "fetch",
      async (input: string | URL, init: RequestInit = {}) => {
        const url = new URL(String(input));
        const what = url.pathname.replace("/repos/made-up/repository/", "");
        const body = init.body ? JSON.parse(String(init.body)) : {};
        const method = init.method ?? "GET";
        const [, number, comments] =
          what.match(/^issues\/(\d+)(\/comments)?$/) ?? [];
        if (method === "GET" && what === "issues") {
          expect(url.searchParams.get("state")).toBe("open");
          expect(url.searchParams.get("creator")).toBe("github-actions[bot]");
          return Response.json(issues.filter((issue) => issue.open));
        }
        if (method === "POST" && what === "issues") {
          issues.push({
            number: issues.length + 1,
            title: body.title,
            said: [body.body],
            open: true,
          });
          return Response.json(issues.at(-1), { status: 201 });
        }
        const issue = issues[Number(number) - 1];
        if (method === "POST" && comments) issue.said.push(body.body);
        else if (method === "PATCH") issue.open = body.state !== "closed";
        else throw new Error(`Not stubbed: ${method} ${url.href}`);
        return Response.json({});
      },
    );
    try {
      await report({ ...ENV, RUN_URL: run(1), LIVE: "success" });
      expect(issues).toEqual([]);
      await report({ ...ENV, RUN_URL: run(2), LIVE: "failure" });
      await report({ ...ENV, RUN_URL: run(3), LIVE: "skipped" });
      expect(issues).toHaveLength(1);
      expect(issues[0].open).toBe(true);
      expect(issues[0].said[0]).toContain(run(2));
      expect(issues[0].said[1]).toContain(run(3));
      await report({ ...ENV, RUN_URL: run(4), LIVE: "success" });
      expect(issues[0].said).toHaveLength(3);
      expect(issues[0].open).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("runs as the workflow runs it, with no packages installed", () => {
    const copy = mkdtempSync(path.join(temp, "bare-"));
    for (const name of ["scripts", "lib", "server", "package.json"])
      cpSync(path.join(ROOT, name), path.join(copy, name), { recursive: true });
    const preload = path.join(copy, "preload.mjs");
    writeFileSync(preload, "globalThis.fetch = async () => Response.json([]);");
    const result = spawnSync(process.execPath, ["scripts/messages-report.ts"], {
      cwd: copy,
      encoding: "utf8",
      timeout: 25_000,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
        ...ENV,
        RUN_URL: run(1),
        LIVE: "success",
      } as unknown as NodeJS.ProcessEnv,
    });
    expect(result.status, result.stderr).toBe(0);
  });
});

describe("which copy of the service HQ uses", () => {
  const LIVE = "https://app-messages.made-up.workers.dev";
  const DEV = "https://app-messages-dev.made-up.workers.dev";
  const live = { VERCEL_ENV: "production" };
  const others = {
    "a preview": {
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "feature",
    },
    "the dev site": { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "main" },
    "a computer": {},
  };

  it("lets only the live site use the live copy, and keeps it off the previews'", () => {
    const uses = (env: Record<string, string>, url: string) => {
      const all = { ...env, MESSAGES_URL: url, MESSAGES_SECRET: "made-up" };
      const address = messagesAddress(all);
      expect(messagesService(all)?.address ?? null).toBe(address);
      return address;
    };
    expect(uses(live, LIVE)).toBe(LIVE);
    expect(uses(live, DEV), "the live site").toBeNull();
    for (const [name, env] of Object.entries(others)) {
      expect(uses(env, LIVE), name).toBeNull();
      expect(uses(env, DEV), name).toBe(DEV);
    }
    expect(uses({}, "http://localhost:8787")).toBe("http://localhost:8787");
  });
});
