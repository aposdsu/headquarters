import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  chapterSettings,
  emailSends,
  mailboxReads,
  members,
  outbox,
  scheduledJob,
} from "@/server/db/schema.ts";
import {
  createBounceCheckTask,
  isEmailBouncing,
  readBounces,
} from "@/server/email/bounces.ts";
import { sendEmails } from "@/server/email/send.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { handleSweep } from "@/server/jobs/routes.ts";
import { createFakeGoogle } from "../acceptance/fake-google.ts";
import { createFakeQstash, qstashRequest } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
};

let t: Awaited<ReturnType<typeof createTestDb>>;
afterEach(() => t.close());

async function setup() {
  t = await createTestDb();
  const [pat, sam, admin] = await t.db
    .insert(members)
    .values([
      { firstName: "Pat", lastName: "A", email: "pat@example.test" },
      { firstName: "Sam", lastName: "B", email: "sam@example.test" },
      { firstName: "Ad", lastName: "C", email: "admin@example.test" },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: admin.id });
  // Only addresses HQ has emailed lately can be marked.
  await t.db.insert(emailSends).values(
    [pat, sam, admin].map((m) => ({
      jobKey: "earlier",
      kind: "group-email",
      address: m.email!,
      sentAt: new Date(),
    })),
  );
  const google = createFakeGoogle();
  const deps = { fetch: google.fetch, sleep: async () => {}, env };
  const connect = () =>
    saveGoogleConnection(
      t.db,
      {
        account: "sending",
        email: "notifications@example.test",
        refreshToken: "r",
        scopes: [],
      },
      env,
    );
  return { pat, sam, admin, google, deps, connect };
}

const encoded = (text: string) => Buffer.from(text).toString("base64url");

/** A failure notice, its delivery report as an attachment if `kept` names one. */
const notice = (report: string, kept?: string) => ({
  payload: {
    mimeType: "multipart/report",
    headers: [
      { name: "Subject", value: "Delivery Status Notification (Failure)" },
    ],
    parts: [
      { mimeType: "text/plain", body: { data: encoded("It didn't arrive.") } },
      {
        mimeType: "message/delivery-status",
        body: kept ? { attachmentId: kept } : { data: encoded(report) },
      },
    ],
  },
});
const about = (address: string, action: string, status: string) =>
  `Final-Recipient: rfc822; ${address}\nAction: ${action}\nStatus: ${status}\n`;

/** Gmail's list (pages by token) and message answers, on top of fake tokens. */
function mailbox(
  w: { google: ReturnType<typeof createFakeGoogle> },
  pages: Record<string, { messages: { id: string }[]; nextPageToken?: string }>,
  messages: Record<string, unknown>,
) {
  return (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (!url.startsWith(BASE)) return w.google.fetch(url, init);
    const kept = /\/attachments\/(.+)$/.exec(u.pathname)?.[1];
    const body = u.pathname.endsWith("/messages")
      ? pages[u.searchParams.get("pageToken") ?? ""]
      : kept
        ? { size: 1, data: encoded(messages[kept] as string) }
        : messages[u.pathname.split("/").pop()!];
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

it("reads every page of the list, and a report Gmail keeps as an attachment", async () => {
  const w = await setup();
  await w.connect();
  const deps = {
    ...w.deps,
    fetch: mailbox(
      w,
      {
        "": { messages: [{ id: "a" }], nextPageToken: "p2" },
        p2: { messages: [{ id: "b" }] },
      },
      {
        a: notice(about("Pat@Example.test", "failed", "5.1.1")),
        b: notice("", "att-1"),
        "att-1": about("sam@example.test", "failed", "5.1.2"),
      },
    ),
  };
  await readBounces(t.db, deps);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
});

it("marks only the person a notice gave up on for good, of two it names", async () => {
  const w = await setup();
  await w.connect();
  const reported = vi.fn();
  const deps = {
    ...w.deps,
    errors: { captureException: reported },
    fetch: mailbox(
      w,
      { "": { messages: [{ id: "two" }, { id: "full" }] } },
      {
        two: notice(
          `Reporting-MTA: dns; mail.example.org\n\n${about("pat@example.test", "delayed", "4.4.1")}\n${about("sam@example.test", "failed", "5.1.1")}`,
        ),
        full: notice(about("admin@example.test", "failed", "5.2.2")),
      },
    ),
  };
  await readBounces(t.db, deps);
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(false);
  expect(await isEmailBouncing(t.db, w.admin.id)).toBe(false);
  // The full inbox is counted; the one still being tried isn't a failure.
  expect(reported.mock.calls.map(([, o]) => o.properties)).toEqual([
    { check: "bounces", reasons: "1 with 5.2.2" },
  ]);
});

it("reports notices it can't read once, naming nobody, and marks nobody", async () => {
  const w = await setup();
  await w.connect();
  const reported = vi.fn();
  const deps = {
    ...w.deps,
    errors: { captureException: reported },
    fetch: mailbox(
      w,
      { "": { messages: [{ id: "a" }, { id: "b" }] } },
      { a: notice("Nothing for pat@example.test"), b: notice("") },
    ),
  };
  await readBounces(t.db, deps);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(false);
  expect(reported).toHaveBeenCalledTimes(1);
  const [error, options] = reported.mock.calls[0]!;
  expect(options.properties).toEqual({ check: "bounces", notices: "2" });
  expect(String(error)).not.toContain("@");
});

it("still sends a marked address the email someone is waiting for, and nothing else", async () => {
  const w = await setup();
  await w.connect();
  await t.db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: "notifications@example.test" });
  await t.db.update(members).set({ emailBouncedAt: new Date() });
  w.google.respond(`${BASE}/send`, { status: 200, json: { id: "m" } });
  const sends = () =>
    w.google.calls.filter((c) => c.url === `${BASE}/send`).length;
  const email = (kind: string) => ({
    kind,
    to: { address: "pat@example.test" },
    subject: "s",
    text: "t",
    html: "h",
  });
  for (const kind of ["invite-email", "group-email", "weekly-events"])
    await sendEmails({ db: t.db, jobKey: kind, emails: [email(kind)] }, w.deps);
  expect(sends()).toBe(0);
  for (const kind of ["password-reset-email", "two-step-code-email"])
    await sendEmails({ db: t.db, jobKey: kind, emails: [email(kind)] }, w.deps);
  expect(sends()).toBe(2);
  // The mark stays: only a corrected address takes it off.
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
});

it("the daily read waits quietly when no sending account is connected", async () => {
  const w = await setup();
  await expect(
    createBounceCheckTask(w.deps)({ db: t.db, qstash: null }),
  ).resolves.toBeUndefined();
});

it("changing an email to another member's refuses, and the same address clears the mark", async () => {
  const w = await setup();
  await t.db.update(members).set({ emailBouncedAt: new Date() });
  const taken = await changeMemberEmail(
    t.db,
    { memberId: w.admin.id },
    { memberId: w.pat.id, email: "SAM@example.test" },
  );
  expect(taken).toMatchObject({ ok: false, error: "invalid-input" });
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
  const same = await changeMemberEmail(
    t.db,
    { memberId: w.admin.id },
    { memberId: w.pat.id, email: "pat@example.test" },
  );
  expect(same.ok).toBe(true);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(false);
});

// Mail systems write notices of every shape and size. One HQ can't read doesn't
// keep it from the rest, and it isn't read again.

type Arrived = {
  id: string;
  /** Minutes ago. */
  ago: number;
  payload?: unknown;
  /** What asking for it gets, in place of the notice. */
  fails?: () => Response | Promise<Response>;
  /** Its report's text, where it's kept apart. */
  kept?: string;
};

/** A mailbox that keeps to `after:`, newest first, and what was asked of it. */
function inbox(
  w: { google: ReturnType<typeof createFakeGoogle> },
  arrived: Arrived[],
  {
    down = () => false,
    /** Whether a search after a second includes it, which Google doesn't say. */
    includesAfter = false,
  }: { down?: () => boolean; includesAfter?: boolean } = {},
) {
  const began = Date.now();
  const at = (n: Arrived) => began - n.ago * 60_000;
  const read: string[] = [];
  const attachments: string[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body));
  const fetch = (async (url: string, init?: RequestInit) => {
    if (!url.startsWith(BASE)) return w.google.fetch(url, init);
    if (down()) return new Response("{}", { status: 503 });
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/messages")) {
      const after = Number(
        /after:(\d+)/.exec(searchParams.get("q") ?? "")?.[1] ?? 0,
      );
      const messages = arrived
        .filter(
          (n) => Math.floor(at(n) / 1000) >= after + (includesAfter ? 0 : 1),
        )
        .reverse()
        .sort((a, b) => at(b) - at(a))
        .map(({ id }) => ({ id }));
      return json({ messages });
    }
    const [id, , attachment] = pathname
      .slice(new URL(BASE).pathname.length + 1)
      .split("/");
    const n = arrived.find((m) => m.id === id)!;
    if (attachment) {
      attachments.push(id!);
      return json({ size: 1, data: encoded(n.kept ?? "") });
    }
    const internalDate = String(at(n));
    if (searchParams.get("format") === "minimal") return json({ internalDate });
    read.push(id!);
    if (!n.fails) return json({ payload: n.payload, internalDate });
    if (init?.signal) {
      return Promise.race([
        n.fails(),
        new Promise<never>((_, no) =>
          init.signal!.addEventListener("abort", () => no(init.signal!.reason)),
        ),
      ]);
    }
    return n.fails();
  }) as typeof globalThis.fetch;
  return { fetch, read, attachments };
}

const good = (address = "sam@example.test") =>
  notice(about(address, "failed", "5.1.1")).payload;
const nested = (levels: number) => {
  let part: object = { mimeType: "text/plain", body: { data: encoded("x") } };
  for (let i = 0; i < levels; i++) {
    part = { mimeType: "multipart/mixed", parts: [part] };
  }
  return part;
};

it.each([
  [
    "a field of a million letters",
    {
      payload: notice(
        `Final-Recipient: rfc822; ${"a".repeat(1_000_000)}\nAction: failed\nStatus: 5.1.1\n`,
      ).payload,
    },
  ],
  [
    "a report far too long to fetch",
    {
      payload: {
        mimeType: "message/delivery-status",
        body: { size: 20_000_000, attachmentId: "big" },
      },
      kept: about("pat@example.test", "failed", "5.1.1"),
    },
  ],
  ["parts inside parts, thousands deep", { payload: nested(3_000) }],
  ["an answer of the wrong shape", { payload: "not a message" }],
  ["an error every time", { fails: () => new Response("{}", { status: 500 }) }],
  ["no answer, ever", { fails: () => new Promise<Response>(() => {}) }],
  ["one that's gone", { fails: () => new Response("{}", { status: 404 }) }],
] as [string, Partial<Arrived>][])(
  "reads the next notice after %s, and doesn't read it again",
  async (_, bad) => {
    const w = await setup();
    await w.connect();
    const box = inbox(w, [
      { id: "bad", ago: 9, ...bad },
      { id: "good", ago: 5, payload: good() },
    ]);
    const reported = vi.fn();
    const deps = {
      ...w.deps,
      timeoutMs: 200,
      fetch: box.fetch,
      errors: { captureException: reported },
    };
    await readBounces(t.db, deps);
    expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
    expect(await isEmailBouncing(t.db, w.pat.id)).toBe(false);
    expect(box.attachments).toEqual([]);
    expect(
      reported.mock.calls.some(([, o]) => o?.properties?.notices === "1"),
    ).toBe(true);
    box.read.length = 0;
    await readBounces(t.db, deps);
    expect(box.read).toEqual([]);
  },
);

it("stops when it's Google that's down, keeps what it read, and carries on after", async () => {
  const w = await setup();
  await w.connect();
  let isDown = false;
  const box = inbox(
    w,
    [
      { id: "first", ago: 9, payload: good("pat@example.test") },
      {
        id: "second",
        ago: 7,
        payload: good("sam@example.test"),
      },
    ],
    { down: () => isDown },
  );
  const deps = {
    ...w.deps,
    errors: { captureException: () => {} },
    fetch: (async (url: string, init?: RequestInit) => {
      if (url.includes("/second")) isDown = true;
      return box.fetch(url, init);
    }) as typeof fetch,
  };
  await expect(readBounces(t.db, deps)).rejects.toThrow("503");
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(false);

  isDown = false;
  box.read.length = 0;
  await readBounces(t.db, { ...w.deps, fetch: box.fetch });
  expect(box.read).toEqual(["second"]);
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
});

it.each([
  ["leaves out", false],
  ["includes", true],
])(
  "reads every one of many, the oldest first, when Gmail's search after a second %s it",
  async (_, includesAfter) => {
    const w = await setup();
    await w.connect();
    const many = Array.from({ length: 95 }, (_, i) => ({
      id: `n${i}`,
      // More came in one second than two reads take, and one the second before.
      ago: i === 19 ? 280 + 1 / 60 : 300 - (i > 20 && i < 85 ? 20 : i),
      payload: good(i === 94 ? "pat@example.test" : "stranger@example.test"),
    }));
    const box = inbox(w, many, { includesAfter });
    const deps = { ...w.deps, fetch: box.fetch };
    await readBounces(t.db, deps);
    expect(box.read).toEqual(many.slice(0, 25).map((n) => n.id));
    const booked = (await t.db.select().from(scheduledJob)).filter(
      (j) => j.kind === "bounce-check",
    );
    expect(booked).toHaveLength(1);

    for (let reads = 1; reads < 6; reads++) await readBounces(t.db, deps);
    expect([...new Set(box.read)]).toEqual(many.map((n) => n.id));
    // Read twice only where the search lists the second before again.
    expect(box.read.length - many.length).toBeLessThanOrEqual(
      includesAfter ? 2 : 0,
    );
    expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
  },
);

it.each(["Google says too fast", "the time runs out"])(
  "loses none from one second when it stops part-way because %s",
  async (why) => {
    const w = await setup();
    await w.connect();
    const ids = ["pat", "sam", "admin"];
    const box = inbox(
      w,
      ids.map((id) => ({ id, ago: 9, payload: good(`${id}@example.test`) })),
    );
    const errors = { captureException: () => {} };
    const isTooFast = why.startsWith("Google");
    const first = readBounces(t.db, {
      ...w.deps,
      errors,
      fetch: (async (url: string, init?: RequestInit) => {
        if (!url.includes("/sam")) return box.fetch(url, init);
        if (isTooFast) return new Response("{}", { status: 429 });
        const answer = await box.fetch(url, init);
        pinClock(new Date(Date.now() + 61_000));
        return answer;
      }) as typeof fetch,
    }).finally(unpinClock);
    if (isTooFast) await expect(first).rejects.toThrow("429");
    else await first;
    expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
    expect(await isEmailBouncing(t.db, w.admin.id)).toBe(false);

    await readBounces(t.db, { ...w.deps, fetch: box.fetch });
    expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
    expect(await isEmailBouncing(t.db, w.admin.id)).toBe(true);
  },
);

it("tries a notice once more when Google failed for a moment", async () => {
  const w = await setup();
  await w.connect();
  let failures = 0;
  const box = inbox(w, [{ id: "a", ago: 9, payload: good() }]);
  await readBounces(t.db, {
    ...w.deps,
    errors: { captureException: () => {} },
    fetch: (async (url: string, init?: RequestInit) => {
      // As many as the client's own tries take.
      if (url.includes("/a?format=full") && failures++ < 5) {
        return new Response("{}", { status: 503 });
      }
      return box.fetch(url, init);
    }) as typeof fetch,
  });
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
});

it("marks only an address HQ has emailed lately, and keeps the day it first bounced", async () => {
  const w = await setup();
  await w.connect();
  const first = new Date("2026-12-01T00:00:00Z");
  await t.db.update(emailSends).set({ createdAt: first });
  await t.db.insert(emailSends).values({
    jobKey: "reset",
    kind: "password-reset-email",
    address: "pat@example.test",
  });
  await t.db.update(members).set({ emailBouncedAt: null });
  const box = inbox(w, [
    { id: "a", ago: 9, payload: good("pat@example.test") },
    { id: "b", ago: 8, payload: good("sam@example.test") },
  ]);
  const deps = { ...w.deps, fetch: box.fetch };
  await readBounces(t.db, deps);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(false);

  await t.db.update(members).set({ emailBouncedAt: first });
  await t.db.delete(mailboxReads);
  await readBounces(t.db, deps);
  const [pat] = (await t.db.select().from(members)).filter(
    (m) => m.id === w.pat.id,
  );
  expect(pat!.emailBouncedAt).toEqual(first);
});

it("reports failures of other kinds as counts, and a read that marks many", async () => {
  const w = await setup();
  await w.connect();
  const people = Array.from({ length: 6 }, (_, i) => `new${i}@example.test`);
  await t.db
    .insert(members)
    .values(people.map((email) => ({ firstName: "N", lastName: "N", email })));
  await t.db
    .insert(emailSends)
    .values(
      people.map((address) => ({ jobKey: "x", kind: "invite-email", address })),
    );
  const blocked = Array.from({ length: 40 }, (_, i) => ({
    id: `b${i}`,
    ago: 60,
    payload: notice(about(`s${i}@school.example`, "failed", "5.7.1")).payload,
  }));
  const reported = vi.fn();
  const box = inbox(w, [
    ...blocked,
    {
      id: "full",
      ago: 30,
      payload: notice(about("pat@example.test", "failed", "4.2.2")).payload,
    },
    ...people.map((address, i) => ({
      id: `g${i}`,
      ago: 20,
      payload: good(address),
    })),
  ]);
  await readBounces(t.db, {
    ...w.deps,
    fetch: box.fetch,
    errors: { captureException: reported },
  });
  expect(reported.mock.calls.map(([, o]) => o.properties)).toEqual([
    { check: "bounces", reasons: "40 with 5.7.1, 1 with 4.2.2" },
    { check: "bounces", marked: "6" },
  ]);
  expect(JSON.stringify(reported.mock.calls)).not.toContain("example");
});

it("the sweep leaves a check that kept failing to its own last task, which finishes it", async () => {
  const w = await setup();
  await w.connect();
  await t.db.insert(outbox).values({
    key: "job:bounce-check:earlier",
    kind: "bounce-check",
    payload: {},
    attempts: 5,
  });
  const order: string[] = [];
  const box = inbox(w, []);
  const res = await handleSweep(qstashRequest("/api/jobs/sweep"), {
    db: t.db,
    qstash: createFakeQstash(),
    handlers: { "bounce-check": async () => void order.push("row") },
    tasks: [
      async () => void order.push("another task"),
      createBounceCheckTask({ ...w.deps, fetch: box.fetch }),
    ],
  });
  expect(res.status).toBe(200);
  expect(order).toEqual(["another task"]);
  const [row] = await t.db.select().from(outbox);
  expect(row!.doneAt).not.toBeNull();
  const { dailyTasks } = await import("@/server/jobs/handlers.ts");
  const bounces = (await import("@/server/jobs/work/bounces.ts")).default;
  expect(dailyTasks.at(-1)).toBe(bounces.daily[0]!.task);
});
