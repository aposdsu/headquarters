import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// These commands run in plain Node, which can't load every package the app's
// build can. One import too many, anywhere below them, stops them as they start.
const COMMANDS = [
  "recover",
  "finish-deletions",
  "migrate",
  "seed",
  "switch",
  "redact-advisor-email",
  "qstash-schedule",
  "drive-key-check",
];

test.each(COMMANDS)("scripts/%s.ts loads in plain Node", (name) => {
  const script = readFileSync(`scripts/${name}.ts`, "utf8");
  const modules = [
    ...new Set(
      [...script.matchAll(/["']\.\.\/((?:server|lib)\/[^"']+\.ts)["']/g)].map(
        ([, path]) => path,
      ),
    ),
  ];
  expect(modules, `what scripts/${name}.ts imports`).not.toEqual([]);
  const load = modules.map((path) => `await import("./${path}");`).join("\n");
  expect(() =>
    execFileSync(process.execPath, ["--input-type=module", "-e", load], {
      stdio: "pipe",
      encoding: "utf8",
    }),
  ).not.toThrow();
});
