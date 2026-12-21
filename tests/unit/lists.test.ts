import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

// `pnpm lists` turns each file name into an import name, so a name that
// can't be one is refused with the rule, not left to fail the build.
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "hq-lists-name-"));
  dirs.push(root);
  for (const folder of [
    "server/features/entries",
    "server/menu-entries",
    "server/jobs/work",
    "server/route-rules",
  ]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  for (const file of files) {
    writeFileSync(
      join(root, "server/route-rules", file),
      "export default {};\n",
    );
  }
  return root;
}

function lists(root: string) {
  return spawnSync(process.execPath, ["scripts/lists.ts", "--root", root], {
    encoding: "utf8",
  });
}

it("refuses a file name that starts with a digit", () => {
  const run = lists(tree("2fa-gate.ts"));
  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain("starting with a letter");
  expect(run.stderr).toContain("2fa-gate.ts");
});

it("accepts lowercase words joined by dashes", () => {
  expect(lists(tree("two-step-gate.ts")).status).toBe(0);
});

it("gives names that differ only by a dash different import names", () => {
  const root = tree("step-2.ts", "step2.ts");
  expect(lists(root).status).toBe(0);
  const index = readFileSync(
    join(root, "server/route-rules/index.generated.ts"),
    "utf8",
  );
  const imported = [...index.matchAll(/^import (\w+) from/gm)].map((m) => m[1]);
  expect(imported).toHaveLength(2);
  expect(new Set(imported).size).toBe(2);
});
