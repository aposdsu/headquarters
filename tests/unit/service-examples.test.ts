import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import installation from "../../docs/services/examples/github/installation.json";
import gitHubError from "../../docs/services/examples/github/error.json";
import issueFiled from "../../docs/services/examples/github/issue-filed.json";
import filedWithoutLabel from "../../docs/services/examples/github/issue-filed-without-its-label.json";
import installationToken from "../../docs/services/examples/github/token.json";
import neonError from "../../docs/services/examples/neon/error.json";
import nearlyUsed from "../../docs/services/examples/neon/project-transfer-nearly-used.json";
import neonProject from "../../docs/services/examples/neon/project.json";
import { readUsage } from "@/server/database-hours.ts";
import { fileBugIssue } from "@/server/github.ts";

// The example answers on the services' pages, read by the code that reads the
// real ones, so a page and the code can't disagree about an answer's shape.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GitHub's examples", () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const env = {
    GITHUB_APP_ID: "1",
    GITHUB_APP_PRIVATE_KEY: privateKey
      .export({ type: "pkcs1", format: "pem" })
      .toString(),
    GITHUB_APP_REPOSITORY: "octocat/Hello-World",
  };
  const report = {
    key: "00000000-0000-4000-8000-000000000001",
    title: "Bug report: made-up",
    body: "made-up",
  };

  /** GitHub answering each path, in turn, with these. */
  function gitHub(answers: Record<string, Response | (() => Response)>) {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const { pathname, search } = new URL(url);
      const key = `${init?.method ?? "GET"} ${pathname}${search}`;
      asked.push(key);
      const answer = answers[key];
      if (!answer) throw new Error(`Nothing answers ${key}.`);
      return typeof answer === "function" ? answer() : answer.clone();
    });
    return asked;
  }

  const LIST = "GET /repos/octocat/Hello-World/issues?state=all&per_page=100";
  const START = {
    "GET /repos/octocat/Hello-World/installation": json(installation),
    "POST /app/installations/1/access_tokens": json(installationToken, 201),
  };

  it("files a new report from the installation, its token and the issue GitHub made", async () => {
    const asked = gitHub({
      ...START,
      [LIST]: json([]),
      "POST /repos/octocat/Hello-World/issues": json(issueFiled, 201),
    });
    expect(await fileBugIssue(report, env)).toEqual({
      number: issueFiled.number,
      url: issueFiled.html_url,
    });
    expect(asked.at(-1)).toBe("POST /repos/octocat/Hello-World/issues");
  });

  it("answers with the issue already filed for the same report, even one GitHub left without its label", async () => {
    const asked = gitHub({ ...START, [LIST]: json([filedWithoutLabel]) });
    expect(await fileBugIssue(report, env)).toEqual({
      number: filedWithoutLabel.number,
      url: filedWithoutLabel.html_url,
    });
    expect(asked).not.toContain("POST /repos/octocat/Hello-World/issues");
  });

  it("throws with the status when GitHub refuses", async () => {
    gitHub({
      "GET /repos/octocat/Hello-World/installation": json(gitHubError, 403),
    });
    await expect(fileBugIssue(report, env)).rejects.toThrow(
      "GitHub answered 403",
    );
  });
});

describe("Neon's examples", () => {
  const env = { NEON_API_KEY: "made-up", NEON_PROJECT_ID: "shiny-wind-028834" };
  const neon = (answer: Response) => async () => answer;

  it("reads the hours, the data sent out and the month's start from a project", async () => {
    expect(await readUsage(neon(json(neonProject)), env)).toEqual({
      hours: neonProject.project.compute_time_seconds / 3600,
      transferBytes: neonProject.project.data_transfer_bytes,
      periodStart: new Date(neonProject.project.consumption_period_start),
    });
  });

  it("reads a month whose data sent out is nearly used up", async () => {
    const usage = await readUsage(neon(json(nearlyUsed)), env);
    expect(usage.hours).toBe(25);
    expect(usage.transferBytes).toBe(4_900_000_000);
  });

  it("throws with the status when Neon refuses", async () => {
    await expect(
      readUsage(neon(json(neonError, 401)), env),
    ).rejects.toThrow("Neon answered 401.");
  });
});
