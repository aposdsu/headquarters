// The most people a group can have, and the messages service's daily usage
// numbers, on the server (PGlite). The screens are in
// message-settings.alone.spec.ts. Project modules are loaded with load() so a
// missing module fails only the test that needs it.
//
// The interface these tests build to:
//   server/actions/message-settings.ts
//     saveMessageSettings(db, { mostPeople: number | null, spaceGb: number })
//       (defineSystemAction "message-settings.save"). null means everyone in
//       the chapter and removes the chapter_settings row
//       "messages:group-limit"; a number is saved there as text, 3 to 500.
//   server/messages/usage.ts
//     checkMessageUsage({ errors, fetch?, env? }): DailyTask
//       Reads the UTC day before the clock's from Cloudflare's GraphQL API, in
//       several requests, and saves what it read in the chapter_settings row
//       "usage:messages".
//   server/meter-alerts.ts
//     checkMeterAlerts() also checks the "messages" meter, from what was saved.
//   server/system-page.ts
//     readSystemPage(...).messages: null while the switch is off for everyone,
//     { read: false, why: "not-set-up" | "not-yet" | "no-answer" }, or
//     { read: true, day, limits: [{ name, used, limit, status }] };
//     needsLook kinds "messages-unreadable" and "messages-near-limit".
//   server/jobs/work wires checkMessageUsage() into the daily sweep.
import { inspect } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { jobWorkSource } from "./job-work-source.ts";
import { accountSetting } from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  (await load("@root/server/clock.ts")).unpinClock();
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const ADMIN = "sysadmin@example.test";
const ADVISOR = "advisor@example.test";
const GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";
const TOKEN = "cf-secret-token-value";
const ACCOUNT = "cf-account-id-value";

// Early enough in UTC that the chapter's own day is still the one before.
const SWEEP = "2027-02-20T03:00:00Z";
const YESTERDAY = "2027-02-19";

type Numbers = {
  requests: number;
  rowsRead: number;
  rowsWritten: number;
  duration: number;
  storedBytes: number;
};

const QUIET: Numbers = {
  requests: 1_234,
  rowsRead: 30_000,
  rowsWritten: 2_000,
  duration: 400,
  storedBytes: 5_000_000,
};

const LIMITS = {
  requests: 100_000,
  rowsWritten: 100_000,
  rowsRead: 5_000_000,
  runTime: 13_000,
  stored: 5_000_000_000,
};

/** Cloudflare's GraphQL API: answers with the datasets the query names. */
function fakeCloudflare() {
  const requests: { url: string; authorization: string; body: string }[] = [];
  const state = {
    numbers: { ...QUIET },
    fails: null as null | "network" | "unauthorized" | "errors",
    unknownField: null as string | null,
    /** Several storage rows for the day; the biggest is what's stored. */
    storageRows: null as number[] | null,
  };
  const fetch = (async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = await request.text();
    requests.push({
      url: request.url,
      authorization: request.headers.get("authorization") ?? "",
      body,
    });
    if (request.url !== GRAPHQL || request.method !== "POST") {
      throw new Error(`Unexpected request: ${request.method} ${request.url}`);
    }
    if (state.fails === "network") throw new TypeError("fetch failed");
    const refuse = (status: number, message: string) =>
      Response.json({ data: null, errors: [{ message }] }, { status });
    if (state.fails === "unauthorized") return refuse(401, "not authorized");
    if (state.fails === "errors") return refuse(200, "quota exceeded");
    const { query } = JSON.parse(body) as { query: string };
    if (state.unknownField && query.includes(state.unknownField)) {
      return refuse(400, `unknown field "${state.unknownField}"`);
    }
    const n = state.numbers;
    const datasets = {
      durableObjectsInvocationsAdaptiveGroups: {
        // Requests and run time are asked for in separate requests, so the
        // row carries only the fields the query names.
        sum: {
          ...(query.includes("requests") && { requests: n.requests }),
          ...(query.includes("wallTime") && {
            wallTime: Math.round((n.duration / 0.128) * 1e6),
          }),
        },
      },
      durableObjectsPeriodicGroups: {
        sum: {
          rowsRead: n.rowsRead,
          rowsWritten: n.rowsWritten,
        },
      },
    };
    // Source-backed: durableObjectsStorageGroups with max { storedBytes }, in
    // bytes (Cloudflare docs); and sum { wallTime } on
    // durableObjectsInvocationsAdaptiveGroups, the same data set and date
    // filter as requests (the grafana-do-dashboard repo's dashboard.json).
    // Unverified: that wallTime is in microseconds (its docs state no unit),
    // and that invocation wall time equals the billed duration. Run time in
    // GB-s is wallTime / 1e6 * 0.128 (128 MB per object; free plan limit
    // 13,000 GB-s a day), so the test's `duration` GB-s is turned back into
    // microseconds here.
    const storage = (state.storageRows ?? [n.storedBytes]).map(
      (storedBytes) => ({
        max: { storedBytes },
      }),
    );
    const account = {
      ...Object.fromEntries(
        Object.entries(datasets)
          .filter(([name]) => query.includes(name))
          .map(([name, row]) => [name, [row]]),
      ),
      ...(query.includes("durableObjectsStorageGroups") && {
        durableObjectsStorageGroups: storage,
      }),
    };
    return Response.json({
      data: { viewer: { accounts: [account] } },
      errors: null,
    });
  }) as typeof globalThis.fetch;
  return { fetch, requests, state };
}

async function world({ switchState = "everyone", token = true } = {}) {
  const clock = await load("@root/server/clock.ts");
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  clock.pinClock(new Date(SWEEP));

  await db.insert(s.featureSwitches).values({
    name: "messages",
    state: switchState,
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  await db.insert(s.systemAdmins).values({
    id: "a1",
    name: "a1",
    email: ADMIN,
    emailVerified: true,
    twoFactorEnabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db
    .insert(s.chapterSettings)
    .values([{ name: "advisorEmail", value: ADVISOR }]);

  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    R2_ACCOUNT_ID: ACCOUNT,
    ...(token && { CLOUDFLARE_ANALYTICS_TOKEN: TOKEN }),
  };
  const setting = accountSetting("sending", SENDING, "1//0g-refresh-token");
  Object.assign(env, setting);
  // Pages and actions read the server's own environment.
  for (const [name, value] of Object.entries(setting)) vi.stubEnv(name, value);
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const recipients: string[] = [];
  const gmailFetch = (async (url: string, init?: RequestInit) => {
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) {
      const { raw } = JSON.parse(init!.body as string) as { raw: string };
      const to = /^To: .*?([^\s<>"]+@[^\s<>"]+?)>?\r?$/m.exec(
        Buffer.from(raw, "base64url").toString("utf8"),
      );
      recipients.push(to![1].toLowerCase());
    }
    return response;
  }) as typeof globalThis.fetch;

  const cloudflare = fakeCloudflare();
  const captureException = vi.fn();

  return {
    db,
    s,
    clock,
    cloudflare,
    captureException,
    /** The daily sweep at `at`: usage, then the alerts, then the outbox. */
    async sweep(at = SWEEP) {
      clock.pinClock(new Date(at));
      const { checkMessageUsage } = await load(
        "@root/server/messages/usage.ts",
      );
      await checkMessageUsage({
        errors: { captureException },
        fetch: cloudflare.fetch,
        env,
      })({ db, qstash: null });
      const alerts = await load("@root/server/meter-alerts.ts");
      await alerts.checkMeterAlerts()({ db, qstash: null });
      const { processOutbox } = await load("@root/server/jobs/outbox.ts");
      await processOutbox(
        db,
        alerts.meterAlertHandlers({
          google: { fetch: gmailFetch, sleep: async () => {}, env },
        }),
      );
    },
    async page(at = SWEEP) {
      clock.pinClock(new Date(at));
      const { readSystemPage } = await load("@root/server/system-page.ts");
      // The page shows what the sweep saved, so it gets no way to any service.
      const page = await readSystemPage({
        db,
        env,
        fetch: (async () => {
          throw new Error("offline");
        }) as typeof fetch,
      });
      return {
        messages: page.messages,
        needsLook: (page.needsLook as { kind: string }[])
          .map((n) => n.kind)
          .filter((kind) => kind.startsWith("messages-")),
      };
    },
    /** The System page's Limits box and Problems, as the words on them. */
    async shown(at = SWEEP) {
      clock.pinClock(new Date(at));
      const { readSystemPage } = await load("@root/server/system-page.ts");
      const reading = await readSystemPage({
        db,
        env,
        fetch: (async () => {
          throw new Error("offline");
        }) as typeof fetch,
      });
      const { Limits } = await load("@root/app/(app)/system/limits.tsx");
      const { Problems } = await load("@root/app/(app)/system/problems.tsx");
      const words = (markup: string) =>
        markup
          .replace(/<[^>]*>/g, " ")
          .replace(/&#x27;|&#39;/g, "'")
          .replace(/&amp;/g, "&")
          .replace(/\s+/g, " ")
          .trim();
      const limits = renderToStaticMarkup(createElement(Limits, { reading }));
      const messagesRow = limits.slice(limits.indexOf('id="messages"'));
      const problems = renderToStaticMarkup(
        await Problems({
          reading: Promise.resolve(reading),
          failedJobs: Promise.resolve([]),
          env: {},
        }),
      );
      return {
        /** The Messages row of the Limits box, from its id to the next row. */
        row: words(messagesRow.split(/<div id="(?!messages")/)[0]!),
        problems: words(problems),
      };
    },
    /** Saves who gets the alerts; the levels and the switch are not choices. */
    async saveAlert(input: { memberIds?: string[]; advisorEmail?: string }) {
      const actions = await load("@root/server/actions/alert-settings.ts");
      const people = await actions.saveAlertRecipients(db, {
        memberIds: input.memberIds ?? [],
      });
      if (!people.ok) return people;
      return actions.saveAdvisorEmail(db, {
        email: input.advisorEmail ?? ADVISOR,
      });
    },
    async member(email: string) {
      return (
        await db
          .insert(s.members)
          .values({ firstName: "Test", lastName: email.split("@")[0], email })
          .returning()
      )[0].id as string;
    },
    async saveLimit(mostPeople: number | null) {
      const { saveMessageSettings } = await load(
        "@root/server/actions/message-settings.ts",
      );
      return saveMessageSettings(db, { mostPeople, spaceGb: 5 });
    },
    async stored(name: string): Promise<string | undefined> {
      const rows = await db.select().from(s.chapterSettings);
      return rows.find((r: { name: string }) => r.name === name)?.value;
    },
    async audit() {
      return (await db.select().from(s.auditLog)).filter(
        (r: { action: string }) => r.action === "message-settings.save",
      );
    },
    sentTo: () => [...recipients].sort(),
  };
}

// Run time is asked for on its own, so a refused or unknown run time field
// loses only run time: it stays not read.
const NOT_READ = { used: null, status: "within-limit" };

/** What the page shows for these numbers, by each limit's name. */
function limitsByName(messages: {
  limits: { name: string; [key: string]: unknown }[];
}) {
  return Object.fromEntries(messages.limits.map((l) => [l.name, l]));
}

describe("The most people a group can have", () => {
  it("Confirm a saved limit is what groups follow, and each save is recorded as the system admin's", async () => {
    const w = await world();
    const { groupLimit } = await load("@root/server/messages/chats.ts");
    expect(await groupLimit(w.db)).toBe(500);

    for (const most of [40, 3, 500]) {
      expect(await w.saveLimit(most)).toMatchObject({ ok: true });
      expect(await w.stored("messages:group-limit")).toBe(String(most));
      expect(await groupLimit(w.db)).toBe(most);
    }
    expect(await w.saveLimit(null)).toMatchObject({ ok: true });
    expect(await w.stored("messages:group-limit")).toBeUndefined();
    expect(await groupLimit(w.db)).toBe(500);

    const audit = await w.audit();
    expect(audit).toHaveLength(4);
    for (const entry of audit) expect(entry.actorKind).toBe("system-admin");
  });

  it("Confirm a limit below 3, above 500 or not a whole number is refused and nothing changes", async () => {
    const w = await world();
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "messages:group-limit", value: "40" });
    for (const most of [2, 501, 3.5]) {
      expect(await w.saveLimit(most), String(most)).toMatchObject({
        ok: false,
        error: "invalid-input",
        fieldErrors: { mostPeople: ["Enter a number from 3 to 500."] },
      });
    }
    expect(await w.stored("messages:group-limit")).toBe("40");
    expect(await w.audit()).toEqual([]);
  });

  it("Confirm lowering the limit under a group's size leaves everyone in it", async () => {
    const w = await world();
    const [chat] = await w.db
      .insert(w.s.chats)
      .values({ kind: "group", peopleKey: "these-five" })
      .returning();
    const people = await w.db
      .insert(w.s.members)
      .values(
        [1, 2, 3, 4, 5].map((i) => ({
          firstName: "Test",
          lastName: `P${i}`,
          email: `p${i}@example.test`,
        })),
      )
      .returning();
    await w.db.insert(w.s.chatMembers).values(
      people.map((p: { id: string }) => ({
        chatId: chat.id,
        memberId: p.id,
        seesFrom: new Date(SWEEP),
      })),
    );

    expect(await w.saveLimit(3)).toMatchObject({ ok: true });
    const rows = await w.db.select().from(w.s.chatMembers);
    expect(rows).toHaveLength(5);
    expect(
      rows.filter((r: { leftAt: Date | null }) => r.leftAt === null),
    ).toHaveLength(5);
  });
});

describe("With messages switched off", () => {
  it("Confirm nothing about messages can be saved, shown or asked of Cloudflare", async () => {
    const w = await world({ switchState: "off" });
    expect(await w.saveLimit(40)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.stored("messages:group-limit")).toBeUndefined();
    await w.sweep();
    expect(w.cloudflare.requests).toEqual([]);
    expect((await w.page()).messages).toBeNull();
  });
});

describe("The messages service's usage", () => {
  it("Confirm the System page shows yesterday's numbers against their limits, storage and run time read in GB-s, asked with the token in the header only", async () => {
    const w = await world();
    await w.sweep();

    const { messages, needsLook } = await w.page();
    expect(messages).toMatchObject({ read: true, day: YESTERDAY });
    expect(messages.limits).toHaveLength(5);
    const within = (used: number, limit: number) => ({
      used,
      limit,
      status: "within-limit",
    });
    expect(limitsByName(messages)).toMatchObject({
      requests: within(1_234, LIMITS.requests),
      rowsWritten: within(2_000, LIMITS.rowsWritten),
      rowsRead: within(30_000, LIMITS.rowsRead),
      runTime: within(QUIET.duration, LIMITS.runTime),
      stored: within(QUIET.storedBytes, LIMITS.stored),
    });
    expect(needsLook).toEqual([]);

    expect(w.cloudflare.requests.length).toBeGreaterThan(0);
    for (const request of w.cloudflare.requests) {
      expect(request.url).toBe(GRAPHQL);
      expect(request.authorization).toBe(`Bearer ${TOKEN}`);
      expect(request.body).not.toContain(TOKEN);
      expect(request.body).toContain(ACCOUNT);
      expect(request.body).toContain(YESTERDAY);
      expect(request.body).not.toContain("2027-02-18");
    }
    const asked = w.cloudflare.requests.map((r) => r.body).join("\n");
    expect(asked).toContain("wallTime");
    // Run time has its own request, apart from the one for requests.
    for (const request of w.cloudflare.requests) {
      expect(
        request.body.includes("wallTime") && request.body.includes("requests"),
      ).toBe(false);
    }
    expect(asked).toContain("durableObjectsStorageGroups");
    expect(asked).toContain("storedBytes");
  });

  it("Confirm several storage rows give the biggest one, never their sum", async () => {
    const w = await world();
    w.cloudflare.state.storageRows = [1_000, 2_000_000_000, 2_000];
    await w.sweep();
    const { messages } = await w.page();
    expect(limitsByName(messages).stored).toMatchObject({
      used: 2_000_000_000,
      limit: LIMITS.stored,
      status: "within-limit",
    });
  });

  it("Confirm storage at 80% of its limit reads as near it and a full one as reached, and the page says to look", async () => {
    const w = await world();
    w.cloudflare.state.numbers = {
      ...QUIET,
      storedBytes: LIMITS.stored * 0.8,
    };
    await w.sweep();
    let page = await w.page();
    expect(limitsByName(page.messages).stored).toMatchObject({
      status: "near-limit",
    });
    expect(page.needsLook).toEqual(["messages-near-limit"]);

    w.cloudflare.state.numbers = { ...QUIET, storedBytes: LIMITS.stored };
    await w.sweep();
    page = await w.page();
    expect(limitsByName(page.messages).stored).toMatchObject({
      status: "limit-reached",
    });
  });

  it("Confirm a refused storage question loses only what's stored", async () => {
    const w = await world();
    w.cloudflare.state.unknownField = "storedBytes";
    await w.sweep();
    const { messages } = await w.page();
    expect(messages).toMatchObject({ read: true, day: YESTERDAY });
    expect(limitsByName(messages)).toMatchObject({
      requests: { used: 1_234 },
      rowsWritten: { used: 2_000 },
      rowsRead: { used: 30_000 },
      runTime: { used: QUIET.duration },
      stored: NOT_READ,
    });
  });

  it("Confirm a number at 80% of its limit reads as near it, a full one as reached, and the page says to look", async () => {
    const w = await world();
    w.cloudflare.state.numbers = {
      ...QUIET,
      requests: 80_000,
      rowsWritten: 100_000,
      rowsRead: 3_999_999,
    };
    await w.sweep();
    const { messages, needsLook } = await w.page();
    expect(limitsByName(messages)).toMatchObject({
      requests: { status: "near-limit" },
      rowsWritten: { status: "limit-reached" },
      rowsRead: { status: "within-limit" },
    });
    expect(needsLook).toEqual(["messages-near-limit"]);
  });

  it("Confirm numbers older than the day before yesterday read as no answer", async () => {
    const w = await world();
    await w.sweep();
    // A day without a sweep: what's saved is the day before yesterday's.
    expect((await w.page("2027-02-21T03:00:00Z")).messages).toMatchObject({
      read: true,
      day: YESTERDAY,
    });
    expect(await w.page("2027-02-22T03:00:00Z")).toEqual({
      messages: { read: false, why: "no-answer" },
      needsLook: ["messages-unreadable"],
    });
  });

  it("Confirm with no token HQ asks nothing and reports no fault, and with one it waits for the first sweep", async () => {
    const w = await world({ token: false });
    await w.sweep();
    expect(w.cloudflare.requests).toEqual([]);
    expect(w.captureException).not.toHaveBeenCalled();
    expect(w.sentTo()).toEqual([]);
    expect(await w.page()).toEqual({
      messages: { read: false, why: "not-set-up" },
      needsLook: [],
    });

    const configured = await world();
    expect(await configured.page()).toEqual({
      messages: { read: false, why: "not-yet" },
      needsLook: [],
    });
  });

  it.each(["network", "unauthorized", "errors"] as const)(
    "Confirm the sweep goes on when Cloudflare fails (%s), reports it once without the token, and the page says there's no answer",
    async (failure) => {
      const w = await world();
      w.cloudflare.state.fails = failure;
      await w.sweep();
      expect(w.captureException).toHaveBeenCalledTimes(1);
      expect(
        inspect(w.captureException.mock.calls, { depth: 10 }),
      ).not.toContain(TOKEN);
      expect(w.sentTo()).toEqual([]);
      expect(await w.page()).toEqual({
        messages: { read: false, why: "no-answer" },
        needsLook: ["messages-unreadable"],
      });
    },
  );

  it("Confirm one field Cloudflare doesn't know leaves the other numbers showing", async () => {
    const w = await world();
    w.cloudflare.state.unknownField = "rowsWritten";
    await w.sweep();
    const { messages } = await w.page();
    expect(messages).toMatchObject({ read: true, day: YESTERDAY });
    const limits = limitsByName(messages);
    expect(limits).toMatchObject({
      requests: { used: 1_234 },
      runTime: { used: QUIET.duration },
      stored: { used: QUIET.storedBytes },
      rowsWritten: { used: null, status: "within-limit" },
    });
    // Rows read may be asked for together with rows written, and be lost too.
    expect([30_000, null]).toContain(limits.rowsRead.used);
  });

  it("Confirm the real daily sweep is wired to the messages usage check", () => {
    expect(jobWorkSource()).toMatch(/checkMessageUsage\s*\(/);
  });
});

describe("The System page's Messages row in the Limits box", () => {
  const ENDS_AT = /messages stop for everyone until \d{1,2}:\d{2} [AP]M\./;

  it("Confirm storage nearest its limit says there's no daily reset, and messages stop until space is freed", async () => {
    const w = await world();
    w.cloudflare.state.numbers = {
      ...QUIET,
      storedBytes: LIMITS.stored * 0.9,
    };
    await w.sweep();
    const { row, problems } = await w.shown();
    expect(row).toContain("Messages");
    expect(row).toContain("No daily reset");
    expect(row).toContain(
      "Private chats between members. At the limit, messages stop for everyone until space is freed.",
    );
    expect(row).not.toMatch(/Counted for/);
    expect(row).not.toMatch(ENDS_AT);
    expect(problems).toContain(
      "At the limit, messages stop for everyone until space is freed. The rest of the app keeps working.",
    );
    expect(problems).not.toContain("when Cloudflare's day starts again");
  });

  it("Confirm run time nearest its limit shows the day it was counted and when messages start again", async () => {
    const w = await world();
    w.cloudflare.state.numbers = {
      ...QUIET,
      duration: LIMITS.runTime * 0.9,
    };
    await w.sweep();
    const { row, problems } = await w.shown();
    expect(row).toContain("11,700 of 13,000 GB-seconds");
    expect(row).toContain("Counted for Feb 19");
    expect(row).toMatch(ENDS_AT);
    expect(row).not.toContain("No daily reset");
    expect(row).not.toContain("space is freed");
    expect(problems).toMatch(
      /At the limit, messages stop for everyone until \d{1,2}:\d{2} [AP]M, when Cloudflare's day starts again\. The rest of the app keeps working\./,
    );
  });

  it("Confirm the row follows whichever of run time and storage is nearer", async () => {
    const w = await world();
    w.cloudflare.state.numbers = {
      ...QUIET,
      duration: LIMITS.runTime * 0.85,
      storedBytes: LIMITS.stored * 0.5,
    };
    await w.sweep();
    expect((await w.shown()).row).toContain("Counted for Feb 19");

    w.cloudflare.state.numbers = {
      ...QUIET,
      duration: LIMITS.runTime * 0.5,
      storedBytes: LIMITS.stored * 0.85,
    };
    await w.sweep();
    expect((await w.shown()).row).toContain("No daily reset");
  });

  it("Confirm the row says the app, not HQ, can't read Cloudflare's numbers yet when there is no token", async () => {
    const w = await world({ token: false });
    const { row } = await w.shown();
    expect(row).toContain("The app can't read Cloudflare's numbers yet.");
    expect(row).not.toContain("HQ can't");
  });
});

describe("Messages usage alerts", () => {
  it("Confirm passing 60% and then 80% of a limit emails the system admin and the advisor once per level for each day", async () => {
    const w = await world();
    const both = [ADVISOR, ADMIN];
    const sorted = (times: number) =>
      Array.from({ length: times }, () => both)
        .flat()
        .sort();

    w.cloudflare.state.numbers = { ...QUIET, rowsRead: 3_000_000 };
    await w.sweep();
    await w.sweep();
    expect(w.sentTo()).toEqual(sorted(1));

    w.cloudflare.state.numbers = { ...QUIET, rowsRead: 4_000_000 };
    await w.sweep();
    await w.sweep();
    expect(w.sentTo()).toEqual(sorted(2));

    // The next day over a level alerts again, whichever limit it is.
    w.cloudflare.state.numbers = { ...QUIET, requests: 60_000 };
    await w.sweep("2027-02-21T03:00:00Z");
    expect(w.sentTo()).toEqual(sorted(3));
  });

  it("Confirm a refused run time question loses only run time, and the rest of the sweep runs", async () => {
    const w = await world();
    w.cloudflare.state.unknownField = "wallTime";
    await w.sweep();
    const { messages } = await w.page();
    expect(messages).toMatchObject({ read: true, day: YESTERDAY });
    expect(limitsByName(messages)).toMatchObject({
      requests: { used: 1_234 },
      rowsWritten: { used: 2_000 },
      rowsRead: { used: 30_000 },
      runTime: NOT_READ,
      stored: { used: QUIET.storedBytes },
    });
  });

  it("Confirm run time at 80% of its limit reads as near it and a full one as reached, and the page says to look", async () => {
    const w = await world();
    w.cloudflare.state.numbers = { ...QUIET, duration: LIMITS.runTime * 0.8 };
    await w.sweep();
    let page = await w.page();
    expect(limitsByName(page.messages).runTime).toMatchObject({
      used: LIMITS.runTime * 0.8,
      status: "near-limit",
    });
    expect(page.needsLook).toEqual(["messages-near-limit"]);

    w.cloudflare.state.numbers = { ...QUIET, duration: LIMITS.runTime };
    await w.sweep();
    page = await w.page();
    expect(limitsByName(page.messages).runTime).toMatchObject({
      status: "limit-reached",
    });
  });

  it("Confirm run time passing 60% and then 80% of its limit emails the system admin and the advisor once per level", async () => {
    const w = await world();
    const both = [ADVISOR, ADMIN].sort();
    w.cloudflare.state.numbers = { ...QUIET, duration: LIMITS.runTime * 0.6 };
    await w.sweep();
    await w.sweep();
    expect(w.sentTo()).toEqual(both);
    w.cloudflare.state.numbers = { ...QUIET, duration: LIMITS.runTime * 0.8 };
    await w.sweep();
    await w.sweep();
    expect(w.sentTo()).toEqual([...both, ...both].sort());
  });

  it("Confirm storage passing 60% and then 80% of its limit emails the system admin and the advisor once per level", async () => {
    const w = await world();
    const both = [ADVISOR, ADMIN].sort();
    w.cloudflare.state.numbers = { ...QUIET, storedBytes: LIMITS.stored * 0.6 };
    await w.sweep();
    await w.sweep();
    expect(w.sentTo()).toEqual(both);
    w.cloudflare.state.numbers = { ...QUIET, storedBytes: LIMITS.stored * 0.8 };
    await w.sweep();
    await w.sweep();
    expect(w.sentTo()).toEqual([...both, ...both].sort());
  });

  it("Confirm the messages alert has no off switch or level to change: 85% of requests emails the system admin and the advisor, and nothing below 60% does", async () => {
    const w = await world();
    w.cloudflare.state.numbers = { ...QUIET, requests: 55_000 };
    await w.sweep();
    expect(w.sentTo()).toEqual([]);
    w.cloudflare.state.numbers = { ...QUIET, requests: 85_000 };
    await w.sweep();
    expect(w.sentTo()).toEqual([ADVISOR, ADMIN].sort());
  });

  it("Confirm the messages alert follows the chosen recipients and the advisor address, and always reaches every system admin", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    expect(
      await w.saveAlert({ memberIds: [chosen], advisorEmail: "" }),
    ).toMatchObject({ ok: true });
    w.cloudflare.state.numbers = { ...QUIET, requests: 90_000 };
    await w.sweep();
    expect(w.sentTo()).toEqual(["chosen@example.test", ADMIN].sort());
  });
});
