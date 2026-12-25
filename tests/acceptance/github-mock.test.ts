// Acceptance tests for the mock of GitHub (the App's token, the installation's
// token and the issues a bug report is filed as). Vitest integration tests
// (PGlite). HQ's own code files the report the way it does on the dev site,
// through outsideFetch, and any call that gets past the mock fails.
import { createSign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAILED_MESSAGE, reportBug } from "../../server/actions/bugs.ts";
import { now, pinClock, unpinClock } from "../../server/clock.ts";
import {
  accounts,
  chapterSettings,
  featureSwitches,
  members,
} from "../../server/db/schema.ts";
import { fileBugIssue } from "../../server/github.ts";
import { FAILURES } from "../../server/mocks/failures.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const API = "https://api.github.com";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const refusal = (message: string) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { "": [message] },
});

const open: { close: () => Promise<void> }[] = [];
let network: ReturnType<typeof vi.fn> | undefined;
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  if (network) expect(network).not.toHaveBeenCalled();
});

async function world() {
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const t = await createTestDb();
  open.push(t);
  const { db } = t;
  // The mock keeps what it holds in a database of its own: HQ files a report
  // inside a transaction, and the mock can't wait on the one HQ holds.
  const kept = await createTestDb();
  open.push(kept);
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  const settings = mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ });
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  const mocks: Mocks = createMocks({
    db: () => kept.db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);
  vi.spyOn(console, "error").mockImplementation(() => {});

  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await db
    .insert(featureSwitches)
    .values({ name: "bug-reports", state: "everyone" });
  await db.insert(accounts).values({
    id: "account-zq1",
    name: "Zelda Quimby",
    email: "zelda.quimby@example.test",
  });
  const [member] = await db
    .insert(members)
    .values({
      accountId: "account-zq1",
      firstName: "Zelda",
      lastName: "Quimby",
      email: "zelda.quimby@example.test",
    })
    .returning();
  const actor = { memberId: member.id as string };

  let n = 0;
  const report = (input: Record<string, unknown> = {}) =>
    reportBug(db, actor, {
      key: crypto.randomUUID(),
      description: `The events page is blank ${++n}.`,
      path: "/events",
      userAgent: IPHONE,
      ...input,
    });

  /** An App token made as HQ makes it, or as a wrong one would be. */
  const appToken = ({
    iss = settings.GITHUB_APP_ID,
    iat = Math.floor(now().getTime() / 1000) - 60,
    exp = Math.floor(now().getTime() / 1000) + 540,
    key = settings.GITHUB_APP_PRIVATE_KEY,
  }: { iss?: string; iat?: number; exp?: number; key?: string } = {}) => {
    const part = (v: object) =>
      Buffer.from(JSON.stringify(v)).toString("base64url");
    const head = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat, exp, iss })}`;
    const signature = createSign("RSA-SHA256")
      .update(head)
      .sign(key.replace(/\\n/g, "\n"))
      .toString("base64url");
    return `${head}.${signature}`;
  };
  const repo = `/repos/${settings.GITHUB_APP_REPOSITORY}`;
  const call = (
    path: string,
    {
      token,
      method = "GET",
      body,
      version = "2022-11-28",
    }: {
      token?: string;
      method?: string;
      body?: object;
      version?: string;
    } = {},
  ) =>
    mocks.fetch(`${API}${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        ...(token && { authorization: `Bearer ${token}` }),
        "x-github-api-version": version,
      },
      body: body && JSON.stringify(body),
    });
  /** An installation token, got as HQ gets one. */
  const installationToken = async () => {
    const app = appToken();
    const found = (await (
      await call(`${repo}/installation`, { token: app })
    ).json()) as {
      id: number;
    };
    const made = await call(`/app/installations/${found.id}/access_tokens`, {
      token: app,
      method: "POST",
      body: {},
    });
    return ((await made.json()) as { token: string }).token;
  };
  return {
    db,
    mocks,
    settings,
    report,
    appToken,
    call,
    installationToken,
    repo,
  };
}

describe("A bug report filed through the mock GitHub", () => {
  it("Confirm a report is filed as one issue labelled bug, holding the member's words, and the member is given its link", async () => {
    const w = await world();
    const result = await w.report({ description: "The events page is blank." });
    const issues = await w.mocks.github.issues();
    expect(issues).toHaveLength(1);
    expect(result).toMatchObject({
      ok: true,
      data: { url: issues[0].html_url },
    });
    expect(issues[0]).toMatchObject({
      number: 1,
      title: "Bug report: The events page is blank.",
      labels: ["bug"],
    });
    expect(issues[0].body).toContain("The events page is blank.");
    expect(issues[0].html_url).toBe(
      `https://github.com/${w.settings.GITHUB_APP_REPOSITORY}/issues/1`,
    );
  });

  it("Confirm the mock, not the network, answered: the report is in the mock's issues and no call left HQ", async () => {
    const w = await world();
    await w.report();
    expect(await w.mocks.github.issues()).toHaveLength(1);
    expect(network).not.toHaveBeenCalled();
  });

  it("Confirm the same report sent twice files one issue", async () => {
    const w = await world();
    const key = crypto.randomUUID();
    const first = await w.report({ key, description: "Same words." });
    const again = await w.report({ key, description: "Same words." });
    const [issue] = await w.mocks.github.issues();
    expect(first).toMatchObject({ ok: true, data: { url: issue.html_url } });
    expect(again).toMatchObject({ ok: true, data: { url: issue.html_url } });
    expect(await w.mocks.github.issues()).toHaveLength(1);
  });

  it("Confirm fileBugIssue gets the number and address of the issue the mock filed", async () => {
    const w = await world();
    const filed = await fileBugIssue(
      { key: crypto.randomUUID(), title: "Bug report: hi", body: "hello" },
      w.settings,
    );
    const [issue] = await w.mocks.github.issues();
    expect(filed).toEqual({ number: issue.number, url: issue.html_url });
  });
});

describe("What the mock GitHub refuses", () => {
  it("Confirm a token that isn't the App's is refused for the installation and for an installation token", async () => {
    const w = await world();
    for (const token of ["not-a-token", "a.b.c", w.appToken({ iss: "999" })]) {
      expect((await w.call(`${w.repo}/installation`, { token })).status).toBe(
        401,
      );
      expect(
        (
          await w.call("/app/installations/1/access_tokens", {
            token,
            method: "POST",
            body: {},
          })
        ).status,
      ).toBe(401);
    }
    expect((await w.call(`${w.repo}/installation`)).status).toBe(401);
  });

  it("Confirm an App token that has expired, or isn't yet valid, or lasts over ten minutes, or is signed with another key, is refused", async () => {
    const w = await world();
    const at = Math.floor(now().getTime() / 1000);
    const { generateKeyPairSync } = await import("node:crypto");
    const other = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey;
    const tokens = {
      expired: w.appToken({ iat: at - 700, exp: at - 100 }),
      early: w.appToken({ iat: at + 600, exp: at + 900 }),
      tooLong: w.appToken({ iat: at - 60, exp: at + 1200 }),
      otherKey: w.appToken({ key: other }),
    };
    for (const [name, token] of Object.entries(tokens))
      expect(
        (await w.call(`${w.repo}/installation`, { token })).status,
        name,
      ).toBe(401);
    // And one made as HQ makes it is taken.
    expect(
      (await w.call(`${w.repo}/installation`, { token: w.appToken() })).status,
    ).toBe(200);
  });

  it("Confirm the issues refuse a token that isn't an installation token the mock made, the App's own included", async () => {
    const w = await world();
    for (const token of ["ghs_wrong", w.appToken(), undefined])
      expect((await w.call(`${w.repo}/issues`, { token })).status).toBe(401);
    const good = await w.installationToken();
    expect((await w.call(`${w.repo}/issues`, { token: good })).status).toBe(
      200,
    );
  });

  it("Confirm an installation token that was made more than an hour ago is refused", async () => {
    const w = await world();
    const token = await w.installationToken();
    pinClock(new Date(now().getTime() + 61 * 60 * 1000));
    expect((await w.call(`${w.repo}/issues`, { token })).status).toBe(401);
  });

  it("Confirm an API version GitHub doesn't have is refused", async () => {
    const w = await world();
    const token = await w.installationToken();
    const answer = await w.call(`${w.repo}/issues`, {
      token,
      version: "2020-01-01",
    });
    expect(answer.status).toBe(400);
    expect((await answer.json()) as { message: string }).toMatchObject({
      message: expect.stringContaining("2020-01-01"),
    });
  });

  it("Confirm an issue with an empty title is refused and nothing is filed", async () => {
    const w = await world();
    const token = await w.installationToken();
    for (const title of ["", "   ", undefined, 7])
      expect(
        (
          await w.call(`${w.repo}/issues`, {
            token,
            method: "POST",
            body: { title, body: "x" },
          })
        ).status,
      ).toBe(422);
    expect(await w.mocks.github.issues()).toEqual([]);
  });

  it("Confirm a call about any other repository is answered Not Found", async () => {
    const w = await world();
    const token = await w.installationToken();
    const other = "/repos/someone-else/another-repo";
    expect(
      (await w.call(`${other}/installation`, { token: w.appToken() })).status,
    ).toBe(404);
    const issues = await w.call(`${other}/issues`, {
      token,
      method: "POST",
      body: { title: "x" },
    });
    expect(issues.status).toBe(404);
    expect(await w.mocks.github.issues()).toEqual([]);
  });

  it("Confirm HQ pointed at another repository files nothing and fails", async () => {
    const w = await world();
    await expect(
      fileBugIssue(
        { key: crypto.randomUUID(), title: "Bug report: x", body: "y" },
        { ...w.settings, GITHUB_APP_REPOSITORY: "someone-else/another-repo" },
      ),
    ).rejects.toThrow(/404/);
    expect(await w.mocks.github.issues()).toEqual([]);
  });

  it("Confirm listing the issues gives each one's labels as names, newest first, and can be narrowed to a label", async () => {
    const w = await world();
    const token = await w.installationToken();
    for (const [title, labels] of [
      ["first", ["bug"]],
      ["second", []],
    ] as const)
      await w.call(`${w.repo}/issues`, {
        token,
        method: "POST",
        body: { title, labels },
      });
    const all = (await (
      await w.call(`${w.repo}/issues`, { token })
    ).json()) as {
      title: string;
      labels: { name: string }[];
    }[];
    expect(all.map((i) => i.title)).toEqual(["second", "first"]);
    expect(all[1].labels.map((l) => l.name)).toEqual(["bug"]);
    const bugs = (await (
      await w.call(`${w.repo}/issues?labels=bug`, { token })
    ).json()) as { title: string }[];
    expect(bugs.map((i) => i.title)).toEqual(["first"]);
  });
});

const CALL_FAILURES = Object.keys(FAILURES.github).filter(
  (name) =>
    ![
      "label-dropped",
      "filed-answer-lost",
      "dropped-and-lost",
      "slow",
    ].includes(name),
);

describe("A failure of GitHub, played for a bug report", () => {
  it.each(CALL_FAILURES)(
    "Confirm %s: the member is told the report didn't go through and that the text is kept, nothing is filed, and sending it again files it once",
    async (failure) => {
      const w = await world();
      const key = crypto.randomUUID();
      await w.mocks.setFailure("github", failure as never, { times: 1 });
      expect(await w.report({ key })).toEqual(refusal(FAILED_MESSAGE));
      expect(await w.mocks.github.issues()).toHaveLength(0);
      const again = await w.report({ key });
      expect(again).toMatchObject({ ok: true });
      expect(await w.mocks.github.issues()).toHaveLength(1);
    },
  );

  it("Confirm slow: a GitHub that doesn't answer gives the member the same words within HQ's ten seconds, and nothing is filed", async () => {
    const w = await world();
    await w.mocks.setFailure("github", "slow", { times: 1 });
    expect(await w.report()).toEqual(refusal(FAILED_MESSAGE));
    expect(await w.mocks.github.issues()).toHaveLength(0);
  }, 45_000);

  it("Confirm label-dropped: the issue is filed without its label and the member still gets its link", async () => {
    const w = await world();
    await w.mocks.setFailure("github", "label-dropped", { times: 1 });
    const result = await w.report();
    const [issue] = await w.mocks.github.issues();
    expect(issue.labels).toEqual([]);
    expect(result).toMatchObject({
      ok: true,
      data: { url: issue.html_url },
    });
  });

  it("Confirm filed-answer-lost: the member is told it didn't go through, though it was filed, and sending it again links the same issue and files no second", async () => {
    const w = await world();
    const key = crypto.randomUUID();
    await w.mocks.setFailure("github", "filed-answer-lost", { times: 1 });
    expect(await w.report({ key })).toEqual(refusal(FAILED_MESSAGE));
    const [filed] = await w.mocks.github.issues();
    expect(filed).toBeDefined();
    expect(await w.report({ key })).toMatchObject({
      ok: true,
      data: { url: filed.html_url },
    });
    expect(await w.mocks.github.issues()).toHaveLength(1);
  });

  it("Confirm dropped-and-lost: sending the report again finds the issue, though it has no label, and files no second", async () => {
    const w = await world();
    const key = crypto.randomUUID();
    await w.mocks.setFailure("github", "dropped-and-lost", { times: 1 });
    expect(await w.report({ key })).toEqual(refusal(FAILED_MESSAGE));
    const [filed] = await w.mocks.github.issues();
    expect(filed.labels).toEqual([]);
    expect(await w.report({ key })).toMatchObject({
      ok: true,
      data: { url: filed.html_url },
    });
    expect(await w.mocks.github.issues()).toHaveLength(1);
  });

  it("Confirm the failures the page names are the ones the mock can play, none left out", async () => {
    const w = await world();
    for (const failure of Object.keys(FAILURES.github))
      await w.mocks.setFailure("github", failure as never);
    await w.mocks.setFailure("github", null);
    await expect(
      w.mocks.setFailure("github", "invented" as never),
    ).rejects.toThrow(/can't happen to github/);
  });
});
