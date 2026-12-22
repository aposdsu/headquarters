import { appendFileSync } from "node:fs";
import { relative } from "node:path";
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
