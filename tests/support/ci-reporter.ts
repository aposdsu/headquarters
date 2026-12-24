import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
} from "@playwright/test/reporter";

// CI's extra reporter. It lists in the job summary the tests that only passed
// on a retry, and the failed ones tagged @quarantine. A quarantined test is
// known to be flaky: it still runs, but a run where nothing else failed passes.
// The names of the specs that failed go to a file beside the traces, for the
// nightly run to look for what broke them.

const QUARANTINE = "@quarantine";

export default class CiReporter implements Reporter {
  private suite?: Suite;
  private rootDir = "";
  private errorOutsideTests = false;

  onBegin(config: FullConfig, suite: Suite) {
    this.suite = suite;
    this.rootDir = config.rootDir;
  }

  onError() {
    this.errorOutsideTests = true;
  }

  async onEnd(
    result: FullResult,
  ): Promise<{ status: FullResult["status"] } | undefined> {
    const tests = this.suite?.allTests() ?? [];
    const flaky = tests.filter((test) => test.outcome() === "flaky");
    const failed = tests.filter((test) => test.outcome() === "unexpected");
    const quarantined = failed.filter((test) => test.tags.includes(QUARANTINE));

    this.list("Flaky: failed, then passed on a retry", flaky);
    this.list("Quarantined: failed without failing the run", quarantined);
    this.keep(failed.filter((test) => !quarantined.includes(test)));

    if (
      result.status === "failed" &&
      !this.errorOutsideTests &&
      failed.length > 0 &&
      quarantined.length === failed.length
    )
      return { status: "passed" };
  }

  printsToStdio() {
    return false;
  }

  private keep(failed: TestCase[]) {
    const folder = failed[0]?.parent.project()?.outputDir;
    if (!process.env.GITHUB_ACTIONS || !folder) return;
    const specs = new Set(failed.map((t) => basename(t.location.file)));
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "failed-specs.txt"),
      [...specs].map((spec) => `${spec}\n`).join(""),
    );
  }

  private list(heading: string, tests: TestCase[]) {
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!summary || tests.length === 0) return;
    const lines = tests.map((test) => {
      const file = relative(this.rootDir, test.location.file);
      const project = test.parent.project()?.name;
      return `- \`${file}:${test.location.line}\`${project ? ` (${project})` : ""}: ${test.title}`;
    });
    appendFileSync(summary, `\n### ${heading}\n\n${lines.join("\n")}\n`);
  }
}
