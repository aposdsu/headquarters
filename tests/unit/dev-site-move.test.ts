// Moving main again after a try that stopped partway. GitHub is a stand-in.
import { afterEach, expect, it, vi } from "vitest";
import { moveMain } from "../../scripts/dev-site.ts";

const SHA = "2".repeat(40);

afterEach(() => vi.unstubAllGlobals());

/** GitHub with main already at or past the commit; returns what was asked to change. */
function alreadyThere(status = "identical") {
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const path = new URL(input).pathname.split("/repository/")[1];
    if (init.method) {
      writes.push(path);
      return new Response(null, { status: 204 });
    }
    return Response.json(
      path.startsWith("git/ref/")
        ? { object: { sha: SHA } }
        : // The commit is on staging; only main's standing varies.
          { status: path.endsWith("...staging") ? "identical" : status },
    );
  });
  return writes;
}

const env = (attempt: string) => ({
  GITHUB_API_URL: "https://api.github.com",
  GITHUB_REPOSITORY: "made-up/repository",
  GITHUB_SHA: SHA,
  GITHUB_RUN_ATTEMPT: attempt,
});

it("starts the messages deploy when a job run again finds main already moved", async () => {
  const writes = alreadyThere();
  expect(await moveMain(env("2"))).toBe("already");
  expect(writes).toEqual(["actions/workflows/messages.yml/dispatches"]);
});

it("starts it too when a later landing has moved main further", async () => {
  const writes = alreadyThere("behind");
  expect(await moveMain(env("2"))).toBe("already");
  expect(writes).toEqual(["actions/workflows/messages.yml/dispatches"]);
});

it("starts none on a first try that finds main already there", async () => {
  const writes = alreadyThere();
  expect(await moveMain(env("1"))).toBe("already");
  expect(writes).toEqual([]);
});
