// Stops a live build that has the stand-in messages service in it. Its made-up
// secret would let anyone who read it sign calls, and its made-up chats would
// show to members. It also stops one with a test-only setting, which switches
// mocks on: the app refuses to start with one, and stopping here leaves the
// version before in place instead. `pnpm build` runs this last; any other build
// may have either.
//
//   node scripts/check-live-build.ts [--root <dir>]   (default: .next)

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { testOnlySet } from "../server/features/startup.ts";

/** Only the stand-in has these words, so finding them finds it. */
export const STAND_IN_MARK = "stand-in-messages-secret-for-tests-only";

/** The built files that have the stand-in in them. The build's own cache isn't served. */
export function filesWithStandIn(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory())
      return entry.name === "cache" ? [] : filesWithStandIn(path);
    if (!entry.isFile()) return [];
    return readFileSync(path).includes(STAND_IN_MARK) ? [path] : [];
  });
}

function main(args: string[]) {
  if (process.env.VERCEL_ENV !== "production") return;
  const settings = testOnlySet(process.env);
  if (settings.length > 0) {
    console.error(
      `Test-only settings are set for this live build: ${settings.join(", ")}. Take each one out of the Production environment in Vercel, under Settings › Environment Variables.`,
    );
    process.exitCode = 1;
    return;
  }
  const at = args.indexOf("--root");
  const found = filesWithStandIn(at === -1 ? ".next" : args[at + 1]!);
  if (found.length === 0) {
    console.log("The stand-in messages service isn't in this build.");
    return;
  }
  console.error(
    `The stand-in messages service is in this live build: ${found.join(", ")}. Reach it only through lib/messages/load-stand-in.ts, which leaves it out.`,
  );
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2));
