// Acceptance tests for "Report a bug", server side. Vitest + PGlite + the fake
// GitHub (fake-github-server.ts). The screens are in bug-reports.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/actions/bugs.ts  reportBug(db, actor, { key, description, path, userAgent, recordingUrl? })
//                           -> { ok: true, data: { url } }, url being the issue's html_url.
//                           `key` is a UUID made once per report: sending it again files nothing new.
//   server/features/list.ts a "bug-reports" switch with no pages of its own.
//   env: GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY (PEM), GITHUB_APP_REPOSITORY
//        ("owner/name") and GITHUB_TEST_URL, read
//        only when APP_TEST_PAGES=1. The page address's origin is BETTER_AUTH_URL.
import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  DOWN_MARKER,
  GITHUB_APP_ID,
  GITHUB_APP_PRIVATE_KEY,
  GITHUB_APP_REPOSITORY,
  startFakeGitHub,
} from "./fake-github-server.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const RECORDING = "https://us.posthog.com/project/12345/replay/rec-abc123";
const ORIGIN = "https://hq.example.org";
const NOON = new Date("2027-02-10T20:00:00Z"); // noon in Los Angeles

const LIMIT = "You've sent 5 reports today. You can send more tomorrow.";
const FAILED =
  "Your report didn't go through. Your text is still here. Try again in a few minutes.";
const refusal = (message: string) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { "": [message] },
});

let github: Awaited<ReturnType<typeof startFakeGitHub>>;
const ENV = [
  "VERCEL_ENV",
  "APP_SWITCHES",
  "APP_TEST_PAGES",
  "GITHUB_TEST_URL",
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_REPOSITORY",
  "BETTER_AUTH_URL",
] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const closers: (() => Promise<void>)[] = [];

beforeAll(async () => {
  github = await startFakeGitHub();
});
afterAll(async () => {
  await github.close();
});
beforeEach(() => {
  delete process.env.VERCEL_ENV;
  delete process.env.APP_SWITCHES;
  Object.assign(process.env, {
    APP_TEST_PAGES: "1",
    GITHUB_TEST_URL: github.url,
    GITHUB_APP_ID,
    GITHUB_APP_PRIVATE_KEY,
    GITHUB_APP_REPOSITORY,
    BETTER_AUTH_URL: ORIGIN,
  });
  github.down = false;
  github.loseAnswer = false;
  github.dropLabels = false;
  github.issues.length = 0;
});
afterEach(async () => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  (await load("@root/server/clock.ts")).unpinClock();
  while (closers.length) await closers.pop()!();
});

async function world({ switchState = "everyone" } = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOON);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  closers.push(t.close);
  const db = t.db;
  await db
    .insert(s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await db
    .insert(s.featureSwitches)
    .values({ name: "bug-reports", state: switchState });

  let n = 0;
  const member = async ({ recordVisits = true } = {}) => {
    n++;
    const who = {
      accountId: `account-zq${n}`,
      firstName: "Zelda",
      lastName: `Quimby${n}`,
      email: `zelda.quimby${n}@example.test`,
    };
    await db.insert(s.accounts).values({
      id: who.accountId,
      name: `${who.firstName} ${who.lastName}`,
      email: who.email,
      recordVisits,
    });
    const [row] = await db.insert(s.members).values(who).returning();
    return { ...who, id: row.id as string, actor: { memberId: row.id } };
  };

  /** Sends a report as this member (null: nobody signed in). */
  const report = async (
    actor: { memberId: string } | null,
    input: Record<string, unknown> = {},
  ) => {
    const { reportBug } = await load("@root/server/actions/bugs.ts");
    return reportBug(db, actor, {
      key: randomUUID(),
      description: "The events page is blank.",
      path: "/events",
      userAgent: IPHONE,
      ...input,
    });
  };
  return { member, report, pin: (at: string) => clock.pinClock(new Date(at)) };
}

describe("Filing the issue", () => {
  it("Confirm a report files one issue labelled bug, with an installation token, holding the description, the page address without its query string, the device and the recording link", async () => {
    const w = await world();
    const me = await w.member();
    process.env.VERCEL_ENV = "production";

    const result = await w.report(me.actor, {
      description: "Saving an event does nothing.",
      path: "/events?search=secret-word#details",
      recordingUrl: RECORDING,
    });

    // The fake only files an issue for a token it gave out in exchange for a
    // JWT signed with the app's private key.
    expect(github.issues).toHaveLength(1);
    const [issue] = github.issues;
    expect(result).toMatchObject({
      ok: true,
      data: { url: issue.html_url },
    });
    expect(issue.labels).toEqual(["bug"]);
    expect(issue.title.trim()).not.toBe("");
    expect(issue.body).toContain("Saving an event does nothing.");
    expect(issue.body).toContain(`${ORIGIN}/events`);
    expect(issue.body).toContain("iPhone, Safari");
    expect(issue.body).toContain(RECORDING);
    const all = `${issue.title}\n${issue.body}`;
    expect(all).not.toContain("secret-word");
    expect(all).not.toContain("#details");
  });

  it("Confirm the device is named by its system and browser, never the full browser string", async () => {
    const w = await world();
    const me = await w.member();
    await w.report(me.actor, { userAgent: ANDROID });
    expect(github.issues[0].body).toContain("Android, Chrome");
    expect(github.issues[0].body).not.toContain("Mozilla/5.0");
  });

  it("Confirm a report has no recording link outside the live site, or when the member turned recording off", async () => {
    const w = await world();
    const recorded = await w.member();
    const notRecorded = await w.member({ recordVisits: false });

    process.env.VERCEL_ENV = "preview";
    expect(
      (await w.report(recorded.actor, { recordingUrl: RECORDING })).ok,
    ).toBe(true);
    process.env.VERCEL_ENV = "production";
    expect(
      (await w.report(notRecorded.actor, { recordingUrl: RECORDING })).ok,
    ).toBe(true);

    expect(github.issues).toHaveLength(2);
    for (const issue of github.issues) {
      expect(issue.body).not.toContain("posthog");
      expect(issue.body).not.toContain("rec-abc123");
    }
  });

  it("Confirm a report holds no name, email or HQ id of the member, even from a page whose address has ids in it", async () => {
    const w = await world();
    const me = await w.member();
    const other = randomUUID();

    await w.report(me.actor, { path: `/members/${me.id}/roles/${other}` });

    const [issue] = github.issues;
    expect(issue.body).toContain(`${ORIGIN}/members/:id/roles/:id`);
    const all = JSON.stringify(issue).toLowerCase();
    for (const secret of [
      me.id,
      other,
      me.accountId,
      me.email,
      me.firstName,
      me.lastName,
    ]) {
      expect(all).not.toContain(secret.toLowerCase());
    }
  });

  it("Confirm the same report sent twice files one issue", async () => {
    const w = await world();
    const me = await w.member();
    const key = randomUUID();

    const first = await w.report(me.actor, { key });
    const second = await w.report(me.actor, { key });

    expect(first.ok).toBe(true);
    expect(second).toMatchObject({
      ok: true,
      data: { url: first.data.url },
    });
    // Another page and recording alone aren't something else in the report.
    expect(second).not.toHaveProperty("keptFirst");
    const moved = await w.report(me.actor, {
      key,
      path: "/members",
      recordingUrl: RECORDING,
    });
    expect(moved).not.toHaveProperty("keptFirst");
    const changed = await w.report(me.actor, {
      key,
      description: "The events page is blank, on my laptop too.",
    });
    expect(changed).toMatchObject({
      ok: true,
      data: { url: first.data.url },
      keptFirst: true,
    });
    expect(github.issues).toHaveLength(1);
  });

  it("Confirm a description over 2,000 characters is refused and files nothing", async () => {
    const w = await world();
    const me = await w.member();
    const long = await w.report(me.actor, { description: "a".repeat(2001) });
    expect(long).toMatchObject({ ok: false, error: "invalid-input" });
    expect(github.issues).toHaveLength(0);
    expect(
      (await w.report(me.actor, { description: "a".repeat(2000) })).ok,
    ).toBe(true);
  });
});

describe("The limit of 5 a day", () => {
  it("Confirm a sixth report in one chapter-time day is refused, saying to send more tomorrow", async () => {
    const w = await world();
    const me = await w.member();
    for (let i = 0; i < 5; i++) {
      expect((await w.report(me.actor)).ok, `report ${i + 1}`).toBe(true);
    }

    // 10pm the same day in Los Angeles, already the next day in UTC.
    w.pin("2027-02-11T06:00:00Z");
    expect(await w.report(me.actor)).toEqual(refusal(LIMIT));
    expect(github.issues).toHaveLength(5);

    // Someone else still can.
    expect((await w.report((await w.member()).actor)).ok).toBe(true);

    // 1am the next day in Los Angeles.
    w.pin("2027-02-11T09:00:00Z");
    expect((await w.report(me.actor)).ok).toBe(true);
  });
});

describe("GitHub down", () => {
  it("Confirm a report sent while GitHub is down is refused with words saying the text is kept, and sending it again later files it", async () => {
    const w = await world();
    const me = await w.member();
    const key = randomUUID();

    github.down = true;
    expect(await w.report(me.actor, { key })).toEqual(refusal(FAILED));
    expect(github.issues).toHaveLength(0);

    github.down = false;
    expect((await w.report(me.actor, { key })).ok).toBe(true);
    expect(github.issues).toHaveLength(1);
  });

  it("Confirm sending a report again after GitHub filed it but its answer was lost files no second issue, even one closed since or filed without its label, and links to the first even when a newer issue copies it", async () => {
    const w = await world();
    const me = await w.member();
    const key = randomUUID();

    // GitHub leaves off a label the app may not set, without saying so.
    github.dropLabels = true;
    github.loseAnswer = true;
    expect(await w.report(me.actor, { key })).toEqual(refusal(FAILED));
    expect(github.issues).toHaveLength(1);
    github.issues[0].closed = true;

    // Another report with the same words is its own.
    expect((await w.report(me.actor)).ok).toBe(true);
    expect(github.issues).toHaveLength(2);

    // Someone else files a newer issue holding a copy of the report's hidden
    // mark. The first issue with it is still the member's.
    const number = github.issues.length + 1;
    github.issues.push({
      ...github.issues[0],
      number,
      closed: false,
      html_url: github.issues[0].html_url.replace(/\d+$/, String(number)),
    });

    expect(await w.report(me.actor, { key })).toMatchObject({
      ok: true,
      data: { url: github.issues[0].html_url },
    });
    expect(github.issues).toHaveLength(3);
    // It counts as sent now, so once more doesn't ask GitHub.
    github.down = true;
    expect((await w.report(me.actor, { key })).ok).toBe(true);
  });

  it("Confirm reports that didn't go through don't count toward the 5", async () => {
    const w = await world();
    const me = await w.member();
    for (let i = 0; i < 6; i++) {
      expect(await w.report(me.actor, { description: DOWN_MARKER })).toEqual(
        refusal(FAILED),
      );
    }
    for (let i = 0; i < 5; i++) {
      expect((await w.report(me.actor)).ok, `report ${i + 1}`).toBe(true);
    }
    expect(await w.report(me.actor)).toEqual(refusal(LIMIT));
  });
});

describe("Who may send one", () => {
  it("Confirm a report is refused when nobody is signed in", async () => {
    const w = await world();
    expect(await w.report(null)).toEqual({ ok: false, error: "not-signed-in" });
    expect(github.issues).toHaveLength(0);
  });

  it("Confirm a report is refused while the bug-reports switch is off", async () => {
    const w = await world({ switchState: "off" });
    const me = await w.member();
    expect(await w.report(me.actor)).toEqual({ ok: false, error: "not-found" });
    expect(github.issues).toHaveLength(0);
  });

  it("Confirm bug-reports is a feature switch with no pages of its own", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const found = FEATURES.find(
      (f: { name: string }) => f.name === "bug-reports",
    );
    expect(found?.paths).toEqual([]);
  });
});
