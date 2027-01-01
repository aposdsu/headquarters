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

const SCREENS = "app/(app)/(shell)/messages/_parts";

function tree(...files: string[]): string {
  return treeWith("server/route-rules", ...files);
}

function treeWith(target: string, ...files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "hq-lists-name-"));
  dirs.push(root);
  for (const folder of [
    "server/features/entries",
    "server/menu-entries",
    "server/jobs/work",
    "server/route-rules",
    target,
  ]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  for (const file of files) {
    writeFileSync(join(root, target, file), "export default {};\n");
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

it("takes components only in the screens' folder", () => {
  const root = treeWith(SCREENS, "emoji-picker.tsx", "polls.ts");
  expect(lists(root).status).toBe(0);
  const index = readFileSync(join(root, SCREENS, "index.generated.ts"), "utf8");
  expect(index).toContain('from "./emoji-picker.tsx";');
  expect(index).toContain('from "./polls.ts";');

  const run = lists(treeWith("lib/messages/parts", "emoji-picker.tsx"));
  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain("lib/messages/parts");
  expect(run.stderr).toContain("emoji-picker.tsx");
});

it("leaves out a unit test beside the entries", () => {
  const root = treeWith(SCREENS, "polls.ts", "polls.test.ts", "emoji.test.tsx");
  expect(lists(root).status).toBe(0);
  const index = readFileSync(join(root, SCREENS, "index.generated.ts"), "utf8");
  expect(index).toContain('from "./polls.ts";');
  expect(index).not.toContain(".test.");
});

it("refuses a .ts and a .tsx file with one name", () => {
  const run = lists(treeWith(SCREENS, "polls.ts", "polls.tsx"));
  expect(run.status).not.toBe(0);
  expect(run.stderr).toContain("keep one of the .ts and .tsx files");
  expect(run.stderr).toContain("polls");
});

it("makes an empty list where a feature's folder isn't there yet", () => {
  const root = tree();
  expect(lists(root).status).toBe(0);
  for (const folder of [
    "lib/messages/parts",
    "workers/messages/src/parts",
    SCREENS,
  ]) {
    const index = readFileSync(
      join(root, folder, "index.generated.ts"),
      "utf8",
    );
    expect(index).not.toContain("import ");
    expect(index).toContain("export default [\n] as const;");
  }
});
