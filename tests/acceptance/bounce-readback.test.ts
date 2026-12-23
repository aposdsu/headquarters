/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for delivery failures read back. No screen, so
// these are Vitest integration tests (PGlite). Fakes: Gmail (the inbox below,
// on top of fake-google.ts for tokens) and QStash (fake-qstash.ts).
//
// The public surface these tests build to:
//   server/email/bounces.ts (new)
//     readBounces(db, deps?: GoogleDeps): Promise<void>
//       Reads failure notices that arrived in the "sending" account's mailbox
//       since the last read, spam included, and marks the matching member's
//       email as bouncing (address match ignores letter case; unknown
//       addresses are ignored). Gmail, read-only, through googleRequest:
//         GET https://gmail.googleapis.com/gmail/v1/users/me/messages
//             ?q=...after:<epoch seconds>...  and includeSpamTrash=true
//             (or "in:anywhere" in q)
//         GET .../users/me/messages/<id>  (format full or metadata)
//       Notices are read from the X-Failed-Recipients header or the body.
//       "After" is epoch seconds in q; a notice already read is never fetched
//       again. The last-read time is kept in the database.
//     createBounceCheckHandler(deps?): Handler   outbox kind "bounce-check"
//     createBounceCheckTask(deps?): DailyTask    the daily sweep's task
//     isEmailBouncing(db, memberId): Promise<boolean>
//   server/jobs/handlers.ts: handlers["bounce-check"] and one more dailyTasks
//     entry, both calling readBounces.
//   server/email/send.ts sendEmails: (a) skips any recipient whose address is
//     a member's email marked bouncing (the rest still go; no throw);
//     (b) after sending, schedules a job of kind "bounce-check" with
//     scheduleJob, timing "deadline", due 30 minutes after the send (so it
//     runs at the first 15-minute slot at or after that). Everything sent for
//     the same slot shares one job.
//   server/actions/members.ts (new)
//     changeMemberEmail(db, actor, { memberId, email }): ActionResult
//       permission "edit-member-details". Saves the email and clears the
//       bouncing mark.
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SENT = new Date("2027-02-10T20:07:00Z");
const SLOT = new Date("2027-02-10T20:45:00Z"); // first slot at/after 20:37
const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/messages";
const SEND = `${BASE}/send`;
const SENDING = "notifications@example.test";

type Notice = { id: string; to: string; at: string; spam?: boolean };

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(SENT);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const send = await load("@root/server/email/send.ts");
  const bounces = await load("@root/server/email/bounces.ts");
  const members = await load("@root/server/actions/members.ts");
  const { changeChapterSettings } = await load(
    "@root/server/actions/chapter-settings.ts",
  );
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  const add = async (firstName: string, email: string) =>
    (
      await db
        .insert(s.members)
        .values({ firstName, lastName: "Test", email })
        .returning()
    )[0] as { id: string };
  const admin = await add("Ad", "admin@example.test");
  await db.insert(s.admins).values({ memberId: admin.id });
  const plain = await add("Plain", "plain@example.test");
  const pat = await add("Pat", "Pat.Bounce@example.test");
  const sam = await add("Sam", "sam@example.test");
  const lee = await add("Lee", "lee@example.test");
  const ok = await changeChapterSettings(
    db,
    { memberId: admin.id },
    { name: "Delta Chapter", sendingEmail: SENDING },
  );
  expect(ok.ok).toBe(true);

  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  await tokens.saveGoogleConnection(
    db,
    {
      account: "sending",
      email: SENDING,
      refreshToken: "1//0g-refresh-token",
      scopes: [
        "https://www.googleapis.com/auth/gmail.send",
        "https://www.googleapis.com/auth/gmail.readonly",
      ],
    },
    env,
  );

  // The sending account's mailbox.
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m", threadId: "t" } });
  const mailbox: Notice[] = [];
  const listed: URL[] = [];
  const fetched: string[] = [];
  const mailCalls: { method: string; url: string }[] = [];
  const sentRaw: string[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === SEND) {
      sentRaw.push(
        Buffer.from(JSON.parse(init!.body as string).raw, "base64url").toString(
          "utf8",
        ),
      );
    }
    if (!url.startsWith(BASE) || url === SEND) return google.fetch(url, init);
    mailCalls.push({ method, url });
    const u = new URL(url);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (u.pathname.endsWith("/messages")) {
      listed.push(u);
      const q = u.searchParams.get("q") ?? "";
      const withSpam =
        u.searchParams.get("includeSpamTrash") === "true" ||
        q.includes("in:anywhere");
      const after = Number(/after:(\d+)/.exec(q)?.[1] ?? 0);
      const messages = mailbox
        .filter((n) => withSpam || !n.spam)
        .filter((n) => new Date(n.at).getTime() / 1000 > after)
        .map((n) => ({ id: n.id, threadId: n.id }));
      return json(messages.length ? { messages } : { resultSizeEstimate: 0 });
    }
    const id = u.pathname.split("/").pop()!;
    const n = mailbox.find((m) => m.id === id);
    if (!n) return new Response("{}", { status: 404 });
    fetched.push(id);
    const text = `Address not found\n\nYour message wasn't delivered to ${n.to} because the address couldn't be found.\n`;
    return json({
      id,
      threadId: id,
      labelIds: [n.spam ? "SPAM" : "INBOX"],
      internalDate: String(new Date(n.at).getTime()),
      snippet: text.slice(0, 80),
      payload: {
        mimeType: "text/plain",
        headers: [
          {
            name: "From",
            value: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
          },
          { name: "Subject", value: "Delivery Status Notification (Failure)" },
          { name: "X-Failed-Recipients", value: n.to },
        ],
        body: {
          size: text.length,
          data: Buffer.from(text).toString("base64url"),
        },
      },
    });
  }) as typeof globalThis.fetch;
  const deps = { fetch, sleep: async () => {}, env };

  const handlers = {
    "bounce-check": bounces.createBounceCheckHandler(deps),
  };
  const mail = (to: string, id: string, at: string, spam = false) =>
    mailbox.push({ id, to, at, spam });
  const mailTo = (address: string, id = `s-${sentRaw.length}`) =>
    ({
      kind: "test",
      to: { address, name: "Someone" },
      subject: `Hello ${id}`,
      text: "Plain words",
      html: "<p>Words</p>",
    }) as const;
  const sendBatch = (addresses: string[], jobKey = "batch:1") =>
    send.sendEmails(
      { db, jobKey, emails: addresses.map((a) => mailTo(a)) },
      deps,
    );
  const wasSentTo = (address: string) =>
    sentRaw.some((raw) =>
      raw
        .replace(/\r?\n[ \t]+/g, " ")
        .split(/\r?\n/)
        .some(
          (line) =>
            line.toLowerCase().startsWith("to:") &&
            line.toLowerCase().includes(address.toLowerCase()),
        ),
    );
  const bouncing = (id: string): Promise<boolean> =>
    bounces.isEmailBouncing(db, id);

  return {
    db,
    s,
    clock,
    outbox,
    send,
    bounces,
    members,
    deps,
    handlers,
    admin,
    plain,
    pat,
    sam,
    lee,
    mail,
    sendBatch,
    wasSentTo,
    bouncing,
    listed,
    fetched,
    mailCalls,
    sentRaw,
    deliver: () => outbox.processOutbox(db, handlers),
    read: () => bounces.readBounces(db, deps),
  };
}

describe("Delivery failures read back", () => {
  it("Confirm a job reads new failure notices, spam included, once 30 minutes have passed after a batch is sent", async () => {
    const w = await world();
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    w.mail("lee@example.test", "n2", "2027-02-10T20:20:00Z", true);
    await w.sendBatch(["Pat.Bounce@example.test", "lee@example.test"]);

    const jobs = (await w.db.select().from(w.s.scheduledJob)) as any[];
    const job = jobs.find((j) => j.kind === "bounce-check");
    expect(job, "a bounce-check job is scheduled by the send").toBeTruthy();
    expect(new Date(job.runAt)).toEqual(SLOT);

    // Not before its slot: nothing is read.
    w.clock.pinClock(new Date(SLOT.getTime() - 60_000));
    await w.deliver();
    expect(w.listed).toHaveLength(0);

    w.clock.pinClock(SLOT);
    const result = await w.deliver();
    expect(result.failed).toBe(0);
    expect(w.listed.length).toBeGreaterThan(0);
    const q = w.listed[0];
    expect(
      q.searchParams.get("includeSpamTrash") === "true" ||
        (q.searchParams.get("q") ?? "").includes("in:anywhere"),
      "the list asks for spam too",
    ).toBe(true);
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(await w.bouncing(w.lee.id)).toBe(true); // the notice was in spam
    // Read-only: HQ only ever reads the mailbox.
    expect(w.mailCalls.every((c) => c.method === "GET")).toBe(true);

    // The real job list carries out this kind of work.
    const real = await load("@root/server/jobs/handlers.ts");
    expect(typeof real.handlers["bounce-check"]).toBe("function");
  });

  it("Confirm a failure notice for a member's address marks that member's email as bouncing", async () => {
    const w = await world();
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    w.mail("stranger@example.test", "n2", "2027-02-10T20:11:00Z");
    expect(await w.bouncing(w.pat.id)).toBe(false);
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true); // letter case ignored
    expect(await w.bouncing(w.sam.id)).toBe(false);
    expect(await w.bouncing(w.lee.id)).toBe(false);
  });

  it("Confirm an email queued to a bouncing address isn't sent, and the others still are", async () => {
    const w = await world();
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    await w.read();
    await w.sendBatch(["Pat.Bounce@example.test", "sam@example.test"]);
    expect(w.wasSentTo("sam@example.test")).toBe(true);
    expect(w.wasSentTo("pat.bounce@example.test")).toBe(false);
    // Only bouncing recipients: nothing to send, and no failure.
    const before = w.sentRaw.length;
    await w.sendBatch(["Pat.Bounce@example.test"], "batch:2");
    expect(w.sentRaw).toHaveLength(before);
  });

  it("Confirm saving a corrected address clears the bouncing mark and email to it resumes", async () => {
    const w = await world();
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true);

    // Someone without the permission can't correct it.
    const refused = await w.members.changeMemberEmail(
      w.db,
      { memberId: w.plain.id },
      { memberId: w.pat.id, email: "pat.fixed@example.test" },
    );
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });
    expect(await w.bouncing(w.pat.id)).toBe(true);

    const bad = await w.members.changeMemberEmail(
      w.db,
      { memberId: w.admin.id },
      { memberId: w.pat.id, email: "not an email" },
    );
    expect(bad).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.bouncing(w.pat.id)).toBe(true);

    const saved = await w.members.changeMemberEmail(
      w.db,
      { memberId: w.admin.id },
      { memberId: w.pat.id, email: "pat.fixed@example.test" },
    );
    expect(saved.ok).toBe(true);
    expect(await w.bouncing(w.pat.id)).toBe(false);
    await w.sendBatch(["pat.fixed@example.test"], "batch:3");
    expect(w.wasSentTo("pat.fixed@example.test")).toBe(true);
  });

  it("Confirm the daily sweep reads only the notices that arrived since the last check", async () => {
    const w = await world();
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    w.mail("pat.bounce@example.test", "old", "2027-02-10T20:10:00Z");
    w.clock.pinClock(SLOT);
    await w.read();
    expect(w.fetched).toEqual(["old"]);

    // A new notice arrives; the next check is the daily sweep.
    w.mail("sam@example.test", "new", "2027-02-10T22:00:00Z");
    w.fetched.length = 0;
    w.clock.pinClock(new Date("2027-02-11T14:00:00Z"));
    const res: Response = await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: w.db,
      qstash: createFakeQstash(),
      handlers: {},
      tasks: [w.bounces.createBounceCheckTask(w.deps)],
    });
    expect(res.status).toBe(200);
    expect(w.fetched).toEqual(["new"]);
    expect(await w.bouncing(w.sam.id)).toBe(true);

    // The real daily list has the check too (three tasks existed before the bounce check).
    const real = await load("@root/server/jobs/handlers.ts");
    expect(real.dailyTasks.length).toBeGreaterThanOrEqual(4);
  });
});
