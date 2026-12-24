import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { report } from "../../scripts/dev-site.ts";

// The issue that says a version didn't go live. GitHub is a stand-in.

const SHA = "a".repeat(40);
const ENV = {
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_REPOSITORY: "made-up/repository",
  GITHUB_TOKEN: "made-up-token",
  GITHUB_SHA: SHA,
  RUN_URL: "https://github.com/made-up/repository/actions/runs/1",
};

let issues: { number: number; title: string }[];
let sent: { method: string; path: string; body: Record<string, string> }[];

beforeEach(() => {
  issues = [{ number: 3, title: "Something else" }];
  sent = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(input);
    if (!init.method) {
      // Anyone can open an issue with the same title, so only the workflow's own count.
      expect(searchParams.get("creator")).toBe("github-actions[bot]");
      return Response.json(issues);
    }
    const path = pathname.replace("/repos/made-up/repository/", "");
    const body = JSON.parse(String(init.body));
    sent.push({ method: init.method, path, body });
    if (path === "issues") issues.push({ number: 9, title: body.title });
    return Response.json({});
  });
});
afterEach(() => vi.unstubAllGlobals());

it("opens one issue for a failure, adds the next to it, and closes it once a version is live", async () => {
  await report({ ...ENV, PASSED: "false", WENT_LIVE: "false" });
  await report({ ...ENV, PASSED: "true", WENT_LIVE: "false" });
  await report({ ...ENV, PASSED: "true", WENT_LIVE: "true" });
  expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST issues",
    "POST issues/9/comments",
    "POST issues/9/comments",
    "PATCH issues/9",
  ]);
  expect(sent[0].body.body).toContain("the live site and its database stay");
  expect(sent[0].body.body).toContain(ENV.RUN_URL);
  expect(sent[1].body.body).toContain("the live site doesn't run it yet");
  expect(sent[3].body).toEqual({ state: "closed" });
});

it("says nothing when a version goes live and no failure is open", async () => {
  await report({ ...ENV, PASSED: "true", WENT_LIVE: "true" });
  expect(sent).toEqual([]);
});
