import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect } from "../support/test";
import { UNSORTED_SPECS } from "../support/unsorted-specs";

// Project setup: test tools, commands and CI.
// The chapter's domain word is built at runtime so this file never contains it
// (the address check would flag it).
const WORD = ["apo", "sdsu"].join("");

const ROOT = process.cwd();
const require = createRequire(path.join(ROOT, "package.json"));

type Commands = Record<string, string>;
const agency = JSON.parse(
  readFileSync(path.join(ROOT, "agency.json"), "utf8"),
) as {
  commands: Commands;
};

function run(cmd: string, args: string[], cwd = ROOT) {
  const r = spawnSync(cmd, args, {
    cwd,
    shell: true,
    encoding: "utf8",
    timeout: 180_000,
    // The full suite's JSON test list is over Node's 1 MiB default; past it the child is killed and status is null.
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

function tempDir(label: string) {
  return mkdtempSync(path.join(tmpdir(), `t21-${label}-`));
}

function ciWorkflow() {
  const file = path.join(ROOT, ".github", "workflows", "ci.yml");
  expect(existsSync(file), ".github/workflows/ci.yml exists").toBe(true);
  return readFileSync(file, "utf8");
}

// The ci jobs read each command from agency.json by key in a loop, so assert
// the key is in one of those loops and agency.json is what is read.
function expectCiRuns(ci: string, key: string) {
  expect(ci).toContain("agency.json");
  const loops = [...ci.matchAll(/for\s+key\s+in\s+([^;\r\n]+)/g)];
  expect(
    loops.length,
    "ci runs loops over agency.json command keys",
  ).toBeGreaterThan(0);
  expect(
    loops.some((l) => l[1].trim().split(/\s+/).includes(key)),
    `a ci loop includes ${key}`,
  ).toBe(true);
}

type Suite = {
  title: string;
  specs?: {
    file: string;
    title: string;
    // Without the leading "@".
    tags: string[];
    tests?: { projectName: string }[];
  }[];
  suites?: Suite[];
};

const REQUIRED = ["install", "lint", "typecheck", "test", "e2e", "build"];

test.describe("Project setup: test tools, commands and CI", () => {
  test.describe.configure({ timeout: 240_000 });

  test("Confirm every agency.json command is filled in and CI runs lint and typecheck", async () => {
    for (const name of REQUIRED) {
      expect(
        agency.commands[name]?.trim(),
        `agency.json commands.${name} is not empty`,
      ).toBeTruthy();
    }
    expect(agency.commands.e2e).toMatch(/e2e|playwright/);

    // lint and typecheck aren't run from here: CI runs them as their own steps,
    // and a failure there fails the ci check.
    const ci = ciWorkflow();
    for (const name of ["lint", "typecheck"]) expectCiRuns(ci, name);
    expect(ci).not.toMatch(/continue-on-error:\s*true/);
  });

  test("Confirm a failing Vitest test makes the Vitest run, and so the ci check, fail", async () => {
    const dir = tempDir("vitest-fail");
    writeFileSync(
      path.join(dir, "bad.test.ts"),
      "test('deliberately failing', () => { expect(1).toBe(2); });\n",
    );
    const bad = run("pnpm", [
      "exec",
      "vitest",
      "run",
      "--globals",
      "--root",
      JSON.stringify(dir),
    ]);
    expect(bad.code, bad.out).not.toBe(0);
    expect(bad.out).toContain("deliberately failing");

    const okDir = tempDir("vitest-ok");
    writeFileSync(
      path.join(okDir, "ok.test.ts"),
      "test('fine', () => { expect(1).toBe(1); });\n",
    );
    const ok = run("pnpm", [
      "exec",
      "vitest",
      "run",
      "--globals",
      "--root",
      JSON.stringify(okDir),
    ]);
    expect(ok.code, ok.out).toBe(0);

    const ci = ciWorkflow();
    expect(ci).toMatch(/^\s*ci:/m);
    expectCiRuns(ci, "test");
    expect(ci).not.toMatch(/continue-on-error:\s*true/);
  });

  test("Confirm a failing Playwright test makes the Playwright run, and so the ci check, fail", async () => {
    const pw = JSON.stringify(require.resolve("@playwright/test"));
    const make = (label: string, body: string) => {
      const dir = tempDir(label);
      writeFileSync(
        path.join(dir, "playwright.config.js"),
        "module.exports = { testDir: __dirname, testMatch: '*.spec.js', reporter: 'line', outputDir: require('path').join(__dirname, 'out') };\n",
      );
      writeFileSync(
        path.join(dir, "x.spec.js"),
        `const { test, expect } = require(${pw});\ntest('deliberately failing', async () => { ${body} });\n`,
      );
      return path.join(dir, "playwright.config.js");
    };
    const bad = run("pnpm", [
      "exec",
      "playwright",
      "test",
      "-c",
      JSON.stringify(make("pw-bad", "expect(1).toBe(2);")),
    ]);
    expect(bad.code, bad.out).not.toBe(0);
    expect(bad.out).toContain("deliberately failing");

    const ok = run("pnpm", [
      "exec",
      "playwright",
      "test",
      "-c",
      JSON.stringify(make("pw-ok", "expect(1).toBe(1);")),
    ]);
    expect(ok.code, ok.out).toBe(0);

    const ci = ciWorkflow();
    expectCiRuns(ci, "e2e");
    expect(ci).toMatch(/playwright(@\S+)?\s+install/);
    expect(ci).not.toMatch(/continue-on-error:\s*true/);
  });

  test("Confirm a page with an accessibility problem fails the test with axe's report", async ({
    page,
  }) => {
    await page.route("**/__a11y-bad-page", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><head><title>Bad</title></head><body><main><h1>Bad page</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></main></body></html>',
      }),
    );
    let message = "";
    try {
      await page.goto("/__a11y-bad-page");
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message, "visiting the bad page should throw axe's report").not.toBe(
      "",
    );
    expect(message).toContain("image-alt");
    expect(message).toMatch(/critical|serious|moderate|minor/);
    expect(message).toContain("img");

    // Leave the page on a clean one so the end-of-test axe check passes.
    await page.goto("/");
  });

  test("Confirm every test runs at exactly the screen sizes it is marked for", async ({
    page,
  }, testInfo) => {
    await page.goto("/");
    const width = await page.evaluate(() => window.innerWidth);
    if (testInfo.project.name === "phone") expect(width).toBe(390);
    else expect(testInfo.project.name).toBe("desktop");
    if (testInfo.project.name === "desktop") expect(width).toBe(1280);

    test.skip(testInfo.project.name !== "desktop", "list once");
    const r = run("pnpm", [
      "exec",
      "playwright",
      "test",
      "--list",
      "--reporter=json",
      // own output dir: a run empties its outputDir, which would delete the
      // traces of the tests running alongside this one
      "--output",
      JSON.stringify(tempDir("pw-list")),
    ]);
    expect(r.code, r.out).toBe(0);
    const json = JSON.parse(r.out.slice(r.out.indexOf("{"))) as {
      suites: Suite[];
    };
    const seen = new Map<
      string,
      { file: string; tags: string[]; projects: string[] }
    >();
    // A file's own suite is titled by its path, and the ones inside it by
    // their describe, so tests with one title in two describes stay apart.
    const walk = (s: Suite, titles: string[]) => {
      for (const spec of s.specs ?? []) {
        const name = [...titles, spec.title].join(" > ");
        const found = seen.get(name) ?? {
          file: spec.file,
          tags: spec.tags,
          projects: [],
        };
        for (const t of spec.tests ?? []) found.projects.push(t.projectName);
        seen.set(name, found);
      }
      for (const child of s.suites ?? []) walk(child, [...titles, child.title]);
    };
    for (const file of json.suites) walk(file, [file.title]);
    expect(seen.size).toBeGreaterThan(0);

    const wrong: string[] = [];
    for (const [name, { file, tags, projects }] of seen) {
      const both = UNSORTED_SPECS.includes(file) || tags.includes("both");
      const sizes = both
        ? ["desktop", "phone"]
        : tags.includes("desktop")
          ? ["desktop"]
          : ["phone"];
      // Specs that run apart have their own project at each width.
      const alone = /\.alone(\.switches-off)?\.spec\.ts$/.test(file);
      const expected = sizes.map((size) => (alone ? `${size}-alone` : size));
      const actual = projects.sort();
      if (actual.join() !== expected.join())
        wrong.push(
          `${name}: expected ${expected.join(" and ")}, runs at ${actual.join(" and ") || "no size"}`,
        );
    }
    expect(wrong, "tests that run at the wrong screen sizes").toEqual([]);
  });

  test("Confirm TypeScript strict mode is on for app, scripts and tests", async () => {
    const cfg = run("pnpm", ["exec", "tsc", "--showConfig"]);
    expect(cfg.code, cfg.out).toBe(0);
    expect(JSON.parse(cfg.out).compilerOptions.strict).toBe(true);

    const files = run("pnpm", ["exec", "tsc", "--listFilesOnly"]);
    const listed = files.out.replaceAll("\\", "/");
    for (const dir of ["/app/", "/lib/", "/scripts/", "/tests/"]) {
      expect(listed, `tsconfig covers ${dir}`).toContain(dir);
    }
    expect(listed).toContain("/scripts/check-address.ts");

    const tracked = run("git", ["ls-files", "--", "**tsconfig*.json"])
      .out.split(/\r?\n/)
      .filter(Boolean);
    for (const f of tracked) {
      const text = readFileSync(path.join(ROOT, f), "utf8");
      expect(text, `${f} must not turn strict off`).not.toMatch(
        /"strict"\s*:\s*false/,
      );
    }
  });

  test("Confirm code containing the chapter's domain word fails the check and names the file and line", async () => {
    const bad = tempDir("addr-bad");
    mkdirSync(path.join(bad, "src"));
    writeFileSync(
      path.join(bad, "src", "page.ts"),
      `export const a = 1;\nexport const b = 2;\nexport const url = "https://x.${WORD.toUpperCase()}.org";\n`,
    );
    const r = run("node", ["scripts/check-address.ts", JSON.stringify(bad)]);
    expect(r.code, r.out).toBe(1);
    expect(r.out.replaceAll("\\", "/")).toMatch(/src\/page\.ts:3:/);

    // Allowed places and a clean tree pass.
    const ok = tempDir("addr-ok");
    for (const rel of [
      "README.md",
      "docs/a.ts",
      "content/a.ts",
      "tests/unit/fixtures/a.ts",
      ".env.example",
      "src/clean.ts",
    ]) {
      const f = path.join(ok, rel);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(
        f,
        rel === "src/clean.ts" ? "export const x = 1;\n" : `${WORD}\n`,
      );
    }
    const good = run("node", ["scripts/check-address.ts", JSON.stringify(ok)]);
    expect(good.code, good.out).toBe(0);

    // The check is part of lint, and CI runs lint.
    expect(readFileSync(path.join(ROOT, "package.json"), "utf8")).toContain(
      "check-address",
    );
    expectCiRuns(ciWorkflow(), "lint");
  });
});
