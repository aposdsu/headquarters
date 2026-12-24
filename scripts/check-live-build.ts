// Stops a live build that has the stand-in messages service or a mock of an
// outside service in it. Their made-up secrets would let anyone who read them
// sign calls, and made-up chats would show to members. It also stops one with a
// test-only setting, which switches mocks on: the app refuses to start with one,
// and stopping here leaves the version before in place instead. `pnpm build`
// runs this last; any other build may have either.
//
//   node scripts/check-live-build.ts [--root <dir>]   (default: .next)

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { testOnlySet } from "../server/features/startup.ts";
import { MOCK_NAMES } from "../server/mocks/failures.ts";

/** Only the stand-in has these words, so finding them finds it. */
export const STAND_IN_MARK = "stand-in-messages-secret-for-tests-only";

/** Only the mocks of outside services have these: their made-up keys, and each mock. */
export const MOCKS_MARKS = [
  "made-up-for-the-mocks-signing-key",
  ...Object.values(MOCK_NAMES).map((name) => `The mock ${name} doesn't know`),
];

/** The built files that have these words in them. The build's own cache isn't served. */
export function filesWith(mark: string, root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory())
      return entry.name === "cache" ? [] : filesWith(mark, path);
    if (!entry.isFile()) return [];
    return readFileSync(path).includes(mark) ? [path] : [];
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
  const root = at === -1 ? ".next" : args[at + 1]!;
  for (const [what, marks, loader] of [
    [
      "The stand-in messages service",
      [STAND_IN_MARK],
      "lib/messages/load-stand-in.ts",
    ],
    ["A mock of an outside service", MOCKS_MARKS, "server/mocks/load.ts"],
  ] as const) {
    const found = [...new Set(marks.flatMap((mark) => filesWith(mark, root)))];
    if (found.length === 0) {
      console.log(
        `${what} isn't in this build. Looked for: ${marks.join("; ")}.`,
      );
      continue;
    }
    console.error(
      `${what} is in this live build: ${found.join(", ")}. Reach it only through ${loader}, which leaves it out.`,
    );
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2));
