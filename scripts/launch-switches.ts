// Turns the list of switches that are off at launch
// (tests/launch-switches.json) into the settings for an end-to-end run:
//
//   switches=on except store   what the app server gets as APP_SWITCHES
//   ignore=budgets.spec.ts     spec files that only cover those switches
//
// Usage: node scripts/launch-switches.ts [names]
// names: listed switches to leave off instead of the whole list, separated by
// commas, or "none". In a workflow the same lines become the step's outputs.
import { appendFileSync, existsSync, readFileSync } from "node:fs";

type LaunchList = {
  off: Record<string, { why: string; specs: string[] }>;
};

const root = new URL("../", import.meta.url);

/** The settings for a run with these switches off: the whole list unless given. */
export function launchRun(
  list: LaunchList,
  off: string[] = Object.keys(list.off),
): { switches: string; ignore: string[] } {
  const unlisted = off.filter((name) => !Object.hasOwn(list.off, name));
  if (unlisted.length > 0) {
    throw new Error(
      `Not in tests/launch-switches.json: ${unlisted.join(", ")}. Add it there with the specs that need it, or choose from: ${Object.keys(list.off).join(", ")}.`,
    );
  }
  // A feature's *.switches-off.spec.ts still runs: it has a server of its own.
  const files = off
    .flatMap((name) => list.off[name].specs)
    .flatMap((spec) => [`${spec}.spec.ts`, `${spec}.alone.spec.ts`])
    .filter((file) => existsSync(new URL(`tests/acceptance/${file}`, root)));
  return {
    switches: off.length > 0 ? `on except ${off.join(",")}` : "on",
    ignore: [...new Set(files)].sort(),
  };
}

if (import.meta.main) {
  const names = (process.argv[2] ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const list = JSON.parse(
    readFileSync(new URL("tests/launch-switches.json", root), "utf8"),
  ) as LaunchList;
  try {
    const run = launchRun(
      list,
      names.length === 0 ? undefined : names.join() === "none" ? [] : names,
    );
    const lines = `switches=${run.switches}\nignore=${run.ignore.join(",")}\n`;
    process.stdout.write(lines);
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, lines);
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
