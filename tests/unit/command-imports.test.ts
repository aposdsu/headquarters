import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, test } from "vitest";

// The commands in scripts/ run in plain Node, which needs each import's exact
// file name. The app's bundler and Vitest don't, so a missing ".ts" anywhere a
// command reaches stops that command and nothing else.
const ROOT = join(import.meta.dirname, "../..");
const slashes = (path: string) => relative(ROOT, path).replaceAll("\\", "/");

/** The files a module loads when Node runs it; types are gone by then. */
function imports(file: string): string[] {
  const code = readFileSync(file, "utf8")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const found = [
    ...code.matchAll(
      /^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm,
    ),
    ...code.matchAll(/\bimport\(\s*["']([^"']+)["']/g),
  ];
  return found.map((m) => m[1]!).filter((name) => /^(\.|@\/)/.test(name));
}

/** Every import, from this file down, that plain Node can't find. */
function missing(start: string): string[] {
  const seen = new Set([start]);
  const lost: string[] = [];
  for (const file of seen) {
    if (!/\.m?ts$/.test(file)) continue;
    for (const name of imports(file)) {
      const path = join(dirname(file), name);
      // Node doesn't know the "@/" short form either.
      if (name.startsWith("@/") || !/\.\w+$/.test(name) || !existsSync(path)) {
        // Lists are written when a command starts, so they may not be here yet.
        if (/index\.generated\.ts$/.test(name)) continue;
        lost.push(`${slashes(file)} imports "${name}"`);
      } else seen.add(path);
    }
  }
  return lost;
}

const scripts = readdirSync(join(ROOT, "scripts")).filter((f) =>
  f.endsWith(".ts"),
);

test.each(scripts)("scripts/%s can start: Node finds every import", (name) => {
  expect(missing(join(ROOT, "scripts", name))).toEqual([]);
});
