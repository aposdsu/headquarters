// Says in one GitHub issue that the messages service wasn't put online, adds to
// it while it's open, and closes it once a deploy of the live copy works. The
// `messages` workflow runs this last:
//
//   node scripts/messages-report.ts
//
// It imports only what Node has, so no installed package runs beside the
// permission to write issues.

import { keepIssue, Stop, type Env } from "./dev-site.ts";

const TITLE = "The messages service wasn't put online";

export async function report(env: Env): Promise<void> {
  const { GITHUB_SHA: sha, RUN_URL: run, LIVE } = env;
  if (LIVE === "success")
    return keepIssue(
      env,
      TITLE,
      `The live copy is online from ${sha}. [The run](${run}).`,
      { close: true },
    );
  await keepIssue(
    env,
    TITLE,
    `The workflow \`messages\` failed at ${sha}. [The run](${run}) says why, and which version of each copy is online.\n\nIf it was a passing problem, start a new run: **Actions › messages › Run workflow**, with **Use workflow from: main** and **deploy**. Otherwise land a fix. The next deploy of the live copy that works closes this.`,
  );
}

if (import.meta.main) {
  try {
    await report(process.env);
    console.log("Reported.");
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    console.log(`::error title=The messages service::${error.message}`);
    process.exitCode = 1;
  }
}
