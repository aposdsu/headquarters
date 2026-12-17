import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect } from "../support/test";

// Component screenshot tests on a test-only page.
// Setup: playwright.screenshots.config.ts (its own config, so the default
// config keeps running every test at exactly phone and desktop width), specs
// in tests/screenshots/ with their pictures next to them, projects named
// "light" and "dark" at 390px wide, Linux only.
// That production answers not found for the test-only page is in component-screenshots.test.ts.

const ROOT = process.cwd();
const CONFIG = path.join(ROOT, "playwright.screenshots.config.ts");
const SHOTS = path.join(ROOT, "tests", "screenshots");
const REASON = "Screenshots only run in CI on Linux";

function read(...p: string[]) {
  const file = path.join(ROOT, ...p);
  expect(existsSync(file), `${p.join("/")} exists`).toBe(true);
  return readFileSync(file, "utf8");
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
}

async function loadConfig() {
  expect(existsSync(CONFIG), "playwright.screenshots.config.ts exists").toBe(
    true,
  );
  // Playwright compiles this file to CommonJS, so the config can sit one level
  // deeper (module.exports.default) than a plain ES import gives.
  const mod = await import(CONFIG);
  return (mod.default?.default ?? mod.default) as {
    testDir: string;
    projects: {
      name: string;
      use: {
        colorScheme?: string;
        viewport?: { width: number };
        screenshot?: unknown;
      };
    }[];
    use?: { viewport?: { width: number } };
    expect?: { toHaveScreenshot?: { animations?: string } };
  };
}

function runShots(
  args: string[],
  configFile = CONFIG,
  env: Record<string, string> = {},
) {
  const r = spawnSync(
    "pnpm",
    ["exec", "playwright", "test", "--config", `"${configFile}"`, ...args],
    {
      cwd: ROOT,
      shell: true,
      encoding: "utf8",
      timeout: 300_000,
      env: { ...process.env, ...env },
    },
  );
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

test.describe("Component screenshot tests", () => {
  test.describe.configure({ timeout: 360_000 });

  test("Confirm the screenshot settings compare components at phone width in light mode and in dark mode, with animations off", async () => {
    const config = await loadConfig();
    expect(config.testDir).toMatch(/tests[\\/]screenshots/);
    const light = config.projects.find((p) => p.use.colorScheme === "light");
    const dark = config.projects.find((p) => p.use.colorScheme === "dark");
    expect(light?.name, "a project with colorScheme light is named light").toBe(
      "light",
    );
    expect(dark?.name, "a project with colorScheme dark is named dark").toBe(
      "dark",
    );
    expect(config.projects).toHaveLength(2);
    // The width may be set once for all projects (top-level use) or per project.
    for (const p of config.projects)
      expect(p.use.viewport?.width ?? config.use?.viewport?.width).toBe(390);
    // No tolerance for differing pixels, in the config or on a single picture:
    // a loosened comparison would let a change through.
    expect(config.expect?.toHaveScreenshot).toEqual({
      animations: "disabled",
      caret: "hide",
    });
    for (const file of walk(SHOTS).filter((f) => f.endsWith(".ts"))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /maxDiffPixels|maxDiffPixelRatio|threshold|ignoreSnapshots/,
      );
    }
  });

  test("Confirm the fixture example on /test/components has a saved picture for light and for dark, taken on Linux", async ({
    page,
  }) => {
    const response = await page.goto("/test/components");
    expect(response?.status()).toBe(200);

    const specs = walk(SHOTS).filter((f) => f.endsWith(".spec.ts"));
    expect(
      specs.length,
      "a screenshot spec in tests/screenshots",
    ).toBeGreaterThan(0);
    const src = specs.map((f) => readFileSync(f, "utf8")).join("\n");
    expect(src).toContain("/test/components");
    expect(src).toContain("toHaveScreenshot");

    const pictures = walk(SHOTS).filter((f) => f.endsWith(".png"));
    for (const mode of ["light", "dark"]) {
      expect(
        pictures.filter((f) => new RegExp(`-${mode}-linux\\.png$`).test(f)),
        `a saved ${mode} picture (…-${mode}-linux.png) committed in tests/screenshots`,
      ).not.toHaveLength(0);
    }
  });

  test("Confirm CI runs the screenshot tests", async () => {
    const ci = read(".github", "workflows", "ci.yml");
    expect(ci).toMatch(/playwright\.screenshots\.config\.ts|pnpm screenshots/);
    // Comparing, never rewriting: an updating run passes whatever changed.
    expect(ci).not.toMatch(/screenshots:update|--update-snapshots/);
    const { scripts } = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    expect(scripts.screenshots).not.toMatch(/--update-snapshots/);
    expect(ci).not.toMatch(/continue-on-error:\s*true/);
  });

  // The saved pictures are compared by CI's screenshots job, so the suite isn't
  // run again here. A throwaway picture of a made-up box, taken and compared
  // with the screenshot settings, shows that those settings catch a change.
  test("Confirm a change to a component's look fails the screenshot test and shows the difference", async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "run once");
    const pw = JSON.stringify(
      createRequire(CONFIG).resolve("@playwright/test"),
    );
    const tmp = mkdtempSync(path.join(tmpdir(), "shots-diff-"));
    writeFileSync(
      path.join(tmp, "box.spec.js"),
      `const { test, expect } = require(${pw});
test("box", async ({ page }) => {
  await page.setContent('<div style="width:200px;height:100px;background:' + process.env.BOX_COLOR + '"></div>');
  await expect(page.locator("div")).toHaveScreenshot("box.png");
});
`,
    );
    const tmpConfig = path.join(tmp, "playwright.changed.config.ts");
    writeFileSync(
      tmpConfig,
      `import base from ${JSON.stringify(CONFIG.replaceAll("\\", "/"))};
export default {
  ...base,
  testDir: ${JSON.stringify(tmp)},
  testMatch: "*.spec.js",
  outputDir: ${JSON.stringify(path.join(tmp, "out"))},
  snapshotPathTemplate: ${JSON.stringify(tmp.replaceAll("\\", "/") + "/{arg}-{projectName}{ext}")},
  reporter: "line",
  webServer: undefined,
};
`,
    );
    const shoot = (color: string, ...args: string[]) =>
      runShots(["--project=light", ...args], tmpConfig, { BOX_COLOR: color });

    const saved = shoot("white", "--update-snapshots");
    expect(saved.code, saved.out).toBe(0);
    const same = shoot("white");
    expect(same.code, same.out).toBe(0);
    const changed = shoot("black");
    expect(changed.code, changed.out).not.toBe(0);
    expect(changed.out).toMatch(
      /Screenshot comparison failed|pixels .* are different/i,
    );
    expect(
      walk(path.join(tmp, "out")).some((f) => f.endsWith("-diff.png")),
      "the failure leaves a -diff.png picture showing the difference",
    ).toBe(true);
  });

  // The Windows and Mac behaviour, checked here by really running it.
  test("Confirm the screenshot tests are skipped with a message on Windows and Mac", async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "run once");
    const src = walk(SHOTS)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    expect(src, "specs skip off Linux with the message").toContain(REASON);
    expect(src).toMatch(/process\.platform\s*!==\s*"linux"/);

    test.skip(
      process.platform === "linux",
      "the skip itself only shows off Linux",
    );
    const tmp = mkdtempSync(path.join(tmpdir(), "shots-skip-"));
    const r = runShots(["--reporter=json", "--output", `"${tmp}"`]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(REASON);
    const report = JSON.parse(
      r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1),
    );
    expect(report.stats.skipped).toBeGreaterThan(0);
    expect(report.stats.unexpected).toBe(0);
  });

  test("Confirm pnpm screenshots:update rewrites the pictures, they are not git-ignored, and the how-to says so", async () => {
    const pkg = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    const update = pkg.scripts["screenshots:update"];
    expect(update, "package.json has a screenshots:update script").toBeTruthy();
    expect(update).toContain("playwright.screenshots.config.ts");
    expect(update).toMatch(/--update-snapshots/);

    const ignored = spawnSync(
      "git",
      [
        "check-ignore",
        "-q",
        "tests/screenshots/x.spec.ts-snapshots/a-light-linux.png",
      ],
      { cwd: ROOT },
    );
    expect(ignored.status, "saved pictures are not git-ignored").toBe(1);

    const readme = read("tests", "README.md");
    expect(readme).toContain("pnpm screenshots:update");
    expect(readme).toContain("/test/components");
    expect(readme).toMatch(/Linux/);
  });
});
