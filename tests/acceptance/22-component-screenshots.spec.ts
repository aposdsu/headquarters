import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect } from "../support/test";

// Ticket 22: component screenshot tests on a test-only page.
// Design: playwright.screenshots.config.ts (its own config, so the default
// config keeps running every test at exactly phone and desktop width), specs
// in tests/screenshots/ with their pictures next to them, projects named
// "light" and "dark" at 390px wide, Linux only.
// Criterion 3 (production answers not found) is in 22-component-screenshots.test.ts.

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

function runShots(args: string[], configFile = CONFIG) {
  const r = spawnSync(
    "pnpm",
    ["exec", "playwright", "test", "--config", `"${configFile}"`, ...args],
    { cwd: ROOT, shell: true, encoding: "utf8", timeout: 300_000 },
  );
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

test.describe("Component screenshot tests", () => {
  test.describe.configure({ timeout: 360_000 });

  // Criterion 1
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
    expect(config.expect?.toHaveScreenshot?.animations).toBe("disabled");
  });

  // Criterion 1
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

  // Criterion 1
  test("Confirm CI runs the screenshot tests", async () => {
    const ci = read(".github", "workflows", "ci.yml");
    expect(ci).toMatch(/playwright\.screenshots\.config\.ts|pnpm screenshots/);
    expect(ci).not.toMatch(/continue-on-error:\s*true/);
  });

  // Criterion 2 (Linux only: the saved pictures are Linux pictures)
  test("Confirm a change to a component's look fails the screenshot test and shows the difference", async ({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "run once");
    test.skip(process.platform !== "linux", REASON);
    const config = await loadConfig();
    expect(config).toBeTruthy();

    // Stand-in for a changed look: expect the dark picture where the light one
    // should be, using a temporary snapshot folder and config.
    const tmp = mkdtempSync(path.join(tmpdir(), "t22-diff-"));
    const snaps = path.join(tmp, "snaps");
    mkdirSync(snaps);
    const pictures = walk(SHOTS).filter((f) => f.endsWith("-linux.png"));
    const dark = pictures.find((f) => f.endsWith("-dark-linux.png"));
    expect(dark, "a saved dark picture").toBeTruthy();
    for (const f of pictures) {
      const name = path.basename(f).replace(/-linux\.png$/, ".png");
      copyFileSync(name.includes("-light") ? dark! : f, path.join(snaps, name));
    }
    const tmpConfig = path.join(tmp, "playwright.changed.config.ts");
    writeFileSync(
      tmpConfig,
      `import base from ${JSON.stringify(CONFIG.replaceAll("\\", "/"))};
export default {
  ...base,
  testDir: ${JSON.stringify(path.join(ROOT, "tests", "screenshots"))},
  outputDir: ${JSON.stringify(path.join(tmp, "out"))},
  snapshotPathTemplate: ${JSON.stringify(snaps.replaceAll("\\", "/") + "/{arg}-{projectName}{ext}")},
  updateSnapshots: "none",
  reporter: "line",
  webServer: base.webServer && { ...(base.webServer as object), cwd: ${JSON.stringify(ROOT)} },
};
`,
    );
    const r = runShots([], tmpConfig);
    expect(r.code, r.out).not.toBe(0);
    expect(r.out).toMatch(
      /Screenshot comparison failed|pixels .* are different/i,
    );
    expect(
      walk(path.join(tmp, "out")).some((f) => f.endsWith("-diff.png")),
      "the failure leaves a -diff.png picture showing the difference",
    ).toBe(true);
  });

  // Criterion 4 (the Windows and Mac behaviour, checked here by really running it)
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
    const tmp = mkdtempSync(path.join(tmpdir(), "t22-skip-"));
    const r = runShots(["--reporter=json", "--output", `"${tmp}"`]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(REASON);
    const report = JSON.parse(
      r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1),
    );
    expect(report.stats.skipped).toBeGreaterThan(0);
    expect(report.stats.unexpected).toBe(0);
  });

  // Criterion 5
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
