import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import installation from "../../server/mocks/answers/github/installation.json";
import gitHubError from "../../server/mocks/answers/github/error.json";
import issueFiled from "../../server/mocks/answers/github/issue-filed.json";
import filedWithoutLabel from "../../server/mocks/answers/github/issue-filed-without-its-label.json";
import installationToken from "../../server/mocks/answers/github/token.json";
import neonError from "../../server/mocks/answers/neon/error.json";
import nearlyUsed from "../../server/mocks/answers/neon/project-transfer-nearly-used.json";
import neonProject from "../../server/mocks/answers/neon/project.json";
import { readUsage } from "@/server/database-hours.ts";
import { fileBugIssue, readDeployments } from "@/server/github.ts";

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
      // Past the token request, only the installation's token may be used.
      const auth = new Headers(init?.headers).get("authorization");
      if (
        pathname.startsWith("/repos/") &&
        pathname !== "/repos/octocat/Hello-World/installation"
      )
        expect(auth).toBe("Bearer made-up-installation-token");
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

  it("asks for a token that can only read when it reads the commits and runs", async () => {
    let asked: unknown = null;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith("/installation")) return json(installation);
      if (pathname.endsWith("/access_tokens")) {
        asked = JSON.parse(String(init?.body));
        return json(installationToken, 201);
      }
      return json([]);
    });
    await readDeployments(3, env);
    expect(asked).toEqual({
      permissions: {
        contents: "read",
        statuses: "read",
        actions: "read",
        issues: "read",
      },
    });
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
    // 100 seconds of compute in the example.
    const usage = await readUsage(neon(json(neonProject)), env);
    expect(usage.hours).toBeCloseTo(0.0278, 4);
    expect(usage.transferBytes).toBe(1_000_000);
    expect(usage.periodStart).toEqual(new Date("2023-02-01T00:00:00Z"));
  });

  it("reads a month whose data sent out is nearly used up", async () => {
    const usage = await readUsage(neon(json(nearlyUsed)), env);
    expect(usage.hours).toBe(25);
    expect(usage.transferBytes).toBe(4_900_000_000);
  });

  it("throws with the status when Neon refuses", async () => {
    await expect(readUsage(neon(json(neonError, 401)), env)).rejects.toThrow(
      "Neon answered 401.",
    );
  });
});
