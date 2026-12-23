/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for delivery failures read back. No screen, so
// these are Vitest integration tests (PGlite). Fakes: Gmail (the inbox below,
// on top of fake-google.ts for tokens) and QStash (fake-qstash.ts).
//
// The public surface these tests build to:
//   server/email/bounces.ts (new)
//     readBounces(db, deps?: GoogleDeps): Promise<void>
//       Reads failure notices that arrived in the "sending" account's mailbox
//       since the last read, spam included, and marks a member's email as
//       bouncing only when a notice gave up on them ("Action: failed") because
//       the address is no good (status 5.1.x, but not 5.1.5, 5.1.7 or 5.1.8,
//       which aren't about a bad recipient address). Each person in a notice
//       is judged by their own fields. A full inbox, a block, a mailbox turned
//       off, network trouble, any 4.x.x and a bare 5.0.0 mark nobody. A notice
//       with no reason HQ can read marks nobody and is reported to
//       deps.errors, naming nobody. The address match ignores letter case and
//       unknown addresses are ignored. Gmail, read-only, through googleRequest:
//         GET https://gmail.googleapis.com/gmail/v1/users/me/messages
//             ?q=...after:<epoch seconds>...  and includeSpamTrash=true
//             (or "in:anywhere" in q)
//         GET .../users/me/messages/<id>  (format full)
//         GET .../users/me/messages/<id>/attachments/<attachmentId>  (when
//             Gmail keeps the delivery report apart from the message)
//       Who and why come from the notice's message/delivery-status part.
//       "After" is epoch seconds in q; a notice already read is never fetched
//       again. The last-read time is kept in the database.
//     createBounceCheckHandler(deps?): Handler   outbox kind "bounce-check"
//     createBounceCheckTask(deps?): DailyTask    the daily sweep's task
//     isEmailBouncing(db, memberId): Promise<boolean>
//   server/jobs/handlers.ts: handlers["bounce-check"] and one more dailyTasks
//     entry, both calling readBounces.
//   server/email/send.ts sendEmails: (a) skips any recipient whose address is
//     a member's email marked bouncing (the rest still go; no throw), except
//     for an email someone is waiting for (the kinds in AT_ONCE_KINDS below),
//     which goes and leaves the mark on;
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

// Emails someone is waiting for: password resets, sign-in codes, the email
// after a two-step reset and changes to a sign-in email.
const AT_ONCE_KINDS = [
  "password-reset-email",
  "two-step-code-email",
  "two-step-reset-email",
  "email-change-confirm",
  "email-change-notice",
  "email-changed",
];

// Notices are built in the shape the delivery report standard gives (RFC 3464):
// multipart/report holding a text for people, a message/delivery-status part
// with a block of fields for each person, and the email that failed. Google
// doesn't document what Gmail's own notice looks like as a whole, nor how its
// API gives the report part, so both are believed, not confirmed.

/** One person's fields in a delivery report. */
type Person = {
  address: string;
  action?: "failed" | "delayed";
  status?: string;
  diagnostic?: string;
};

type Part = {
  mimeType: string;
  headers: { name: string; value: string }[];
  body: { size: number; data?: string; attachmentId?: string };
  parts?: Part[];
};

type Mail = { id: string; at: string; spam: boolean; payload: Part };

type NoticeOptions = {
  spam?: boolean;
  /** Without it, the notice has no X-Failed-Recipients. */
  named?: boolean;
  /** Gmail keeps the report's text apart, to be fetched on its own. */
  apart?: boolean;
};

const ATTACHMENT = "report-kept-apart";

const textBody = (text: string) => ({
  size: Buffer.byteLength(text),
  data: Buffer.from(text).toString("base64url"),
});

const textPart = (mimeType: string, text: string): Part => ({
  mimeType,
  headers: [{ name: "Content-Type", value: mimeType }],
  body: textBody(text),
});

function noticeHeaders(contentType: string, failed: string[]) {
  return [
    {
      name: "From",
      value: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
    },
    { name: "To", value: SENDING },
    { name: "Subject", value: "Delivery Status Notification (Failure)" },
    { name: "Content-Type", value: contentType },
    // Believed, not confirmed: Google doesn't document this header.
    ...(failed.length
      ? [{ name: "X-Failed-Recipients", value: failed.join(", ") }]
      : []),
  ];
}

const fieldsOf = (p: Person) =>
  [
    `Original-Recipient: rfc822;${p.address}`,
    `Final-Recipient: rfc822;${p.address}`,
    ...(p.action ? [`Action: ${p.action}`] : []),
    ...(p.status ? [`Status: ${p.status}`] : []),
    ...(p.diagnostic ? [`Diagnostic-Code: smtp; ${p.diagnostic}`] : []),
  ].join("\r\n");

const reportOf = (people: Person[]) =>
  ["Reporting-MTA: dns; mail.example.net", ...people.map(fieldsOf)].join(
    "\r\n\r\n",
  ) + "\r\n";

function reportNotice(people: Person[], options: NoticeOptions = {}): Part {
  const report = textPart("message/delivery-status", reportOf(people));
  if (options.apart) {
    report.body = { size: report.body.size, attachmentId: ATTACHMENT };
  }
  const to = people.map((p) => p.address);
  return {
    mimeType: "multipart/report",
    headers: noticeHeaders(
      'multipart/report; report-type=delivery-status; boundary="made-up"',
      options.named === false ? [] : to,
    ),
    body: { size: 0 },
    parts: [
      textPart(
        "text/plain",
        `There was a problem delivering your message to ${to.join(", ")}.\r\n`,
      ),
      report,
      {
        mimeType: "message/rfc822",
        headers: [{ name: "Content-Type", value: "message/rfc822" }],
        body: { size: 0 },
        parts: [textPart("text/plain", "Plain words\r\n")],
      },
    ],
  };
}

/** A notice that is only words, with no report and no status in it. */
function wordsOnlyNotice(address: string, words: string): Part {
  return {
    mimeType: "text/plain",
    headers: noticeHeaders("text/plain", [address]),
    body: textBody(words),
  };
}

/** It gave up: nobody has that address. */
const noSuchMailbox = (address: string): Person => ({
  address,
  action: "failed",
  status: "5.1.1",
  diagnostic: "550 5.1.1 no such mailbox",
});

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
  const mailbox: Mail[] = [];
  const listed: URL[] = [];
  const fetched: string[] = [];
  const mailCalls: { method: string; url: string }[] = [];
  const sentRaw: string[] = [];
  const reported: { error: unknown; options?: unknown }[] = [];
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
    const apart = /\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(u.pathname);
    const id = apart?.[1] ?? u.pathname.split("/").pop()!;
    const n = mailbox.find((m) => m.id === id);
    if (!n) return new Response("{}", { status: 404 });
    if (apart) {
      const kept = keptApart.get(id);
      if (apart[2] !== ATTACHMENT || kept === undefined) {
        return new Response("{}", { status: 404 });
      }
      return json(textBody(kept));
    }
    fetched.push(id);
    return json({
      id,
      threadId: id,
      labelIds: [n.spam ? "SPAM" : "INBOX"],
      internalDate: String(new Date(n.at).getTime()),
      snippet: "There was a problem delivering your message",
      payload: n.payload,
    });
  }) as typeof globalThis.fetch;
  const errors = {
    captureException: (error: unknown, options?: unknown) =>
      void reported.push({ error, options }),
  };
  const deps = { fetch, sleep: async () => {}, env, errors };

  const handlers = {
    "bounce-check": bounces.createBounceCheckHandler(deps),
  };
  const keptApart = new Map<string, string>();
  const post = (id: string, at: string, payload: Part, spam = false) =>
    mailbox.push({ id, at, spam, payload });
  // A notice with a report about these people.
  const report = (
    id: string,
    at: string,
    people: Person[],
    options: NoticeOptions = {},
  ) => {
    if (options.apart) keptApart.set(id, reportOf(people));
    post(id, at, reportNotice(people, options), options.spam);
  };
  // The plain case: it gave up on one person whose address is no good.
  const mail = (to: string, id: string, at: string, spam = false) =>
    report(id, at, [noSuchMailbox(to)], { spam });
  const mailTo = (address: string, kind: string, id = `s-${sentRaw.length}`) =>
    ({
      kind,
      to: { address, name: "Someone" },
      subject: `Hello ${id}`,
      text: "Plain words",
      html: "<p>Words</p>",
    }) as const;
  const sendBatch = (addresses: string[], jobKey = "batch:1", kind = "test") =>
    send.sendEmails(
      { db, jobKey, emails: addresses.map((a) => mailTo(a, kind)) },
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
    add,
    mail,
    report,
    post,
    reported,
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

  it("Confirm only a notice that gave up because the address is no good marks it, so a full inbox, a block, a mailbox turned off, network trouble, a temporary failure and a bare 5.0.0 mark nobody", async () => {
    const w = await world();
    const cases = [
      ...["5.1.0", "5.1.1", "5.1.2", "5.1.3", "5.1.6", "5.1.10"].map(
        (status) => ({ status, action: "failed" as const, marks: true }),
      ),
      ...[
        "5.1.5", // the address was fine
        "5.1.7", // the sender's own address
        "5.1.8",
        "5.2.1", // mailbox turned off
        "5.2.2", // inbox full
        "4.2.2",
        "5.7.1", // blocked
        "4.7.0",
        "5.4.4", // network trouble
        "4.4.7",
        "4.1.1", // temporary, whatever it's about
        "4.0.0",
        "5.0.0",
      ].map((status) => ({
        status,
        action: "failed" as const,
        marks: false,
      })),
      // Still being tried, so not given up on.
      { status: "5.1.1", action: "delayed" as const, marks: false },
    ];
    const people: ((typeof cases)[number] & { id: string; address: string })[] =
      [];
    for (const [i, c] of cases.entries()) {
      const address = `person${i}@example.test`;
      const { id } = await w.add(`Person${i}`, address);
      people.push({ ...c, id, address });
      w.report(`n${i}`, "2027-02-10T20:10:00Z", [
        { address, action: c.action, status: c.status },
      ]);
    }
    await w.read();

    const got: string[] = [];
    for (const p of people) {
      got.push(`${p.action} ${p.status}: ${await w.bouncing(p.id)}`);
    }
    expect(got).toEqual(
      people.map((p) => `${p.action} ${p.status}: ${p.marks}`),
    );
    // Someone who isn't marked still gets ordinary email.
    const full = people.find((p) => p.status === "5.2.2")!;
    await w.sendBatch([full.address]);
    expect(w.wasSentTo(full.address)).toBe(true);
  });

  it("Confirm a temporary failure marks nobody, even when the other server's answer in it reads like a bad address", async () => {
    const w = await world();
    w.report("n1", "2027-02-10T20:10:00Z", [
      {
        address: "sam@example.test",
        action: "failed",
        status: "4.0.0",
        diagnostic: "450 5.1.1 try again later",
      },
    ]);
    await w.read();
    expect(w.fetched).toEqual(["n1"]);
    expect(await w.bouncing(w.sam.id)).toBe(false);
  });

  it("Confirm each person in one notice is judged by their own fields, even when the notice's header names them all", async () => {
    const w = await world();
    w.report("n1", "2027-02-10T20:10:00Z", [
      noSuchMailbox("pat.bounce@example.test"),
      {
        address: "sam@example.test",
        action: "delayed",
        status: "4.4.1",
        diagnostic: "421 4.4.1 no answer from host",
      },
      {
        address: "lee@example.test",
        action: "failed",
        status: "5.2.2",
        diagnostic: "552 5.2.2 mailbox full",
      },
    ]);
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(await w.bouncing(w.sam.id)).toBe(false);
    expect(await w.bouncing(w.lee.id)).toBe(false);
    // Every reason could be read, so there's nothing to report.
    expect(w.reported).toEqual([]);
  });

  it("Confirm a report is read without the header that names who failed, and when Gmail keeps it apart from the message", async () => {
    const w = await world();
    w.report(
      "n1",
      "2027-02-10T20:10:00Z",
      [noSuchMailbox("pat.bounce@example.test")],
      { named: false },
    );
    w.report(
      "n2",
      "2027-02-10T20:11:00Z",
      [noSuchMailbox("sam@example.test")],
      { named: false, apart: true },
    );
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(await w.bouncing(w.sam.id)).toBe(true);
    expect(w.mailCalls.every((c) => c.method === "GET")).toBe(true);
  });

  it("Confirm a notice with no reason HQ can read marks nobody and is reported without naming anyone", async () => {
    const w = await world();
    // Everything that would reach error tracking.
    const told = () =>
      w.reported
        .map(({ error, options }) => {
          const e = error as Error;
          return [
            String(e),
            e.stack,
            JSON.stringify({ ...e, cause: String(e.cause) }),
            JSON.stringify(options),
          ].join("\n");
        })
        .join("\n")
        .toLowerCase();
    const namesNobody = () => {
      for (const who of ["pat.bounce", "sam@", "@example"]) {
        expect(told()).not.toContain(who);
      }
    };

    // Only words and a name, with no status anywhere.
    w.post(
      "n1",
      "2027-02-10T20:10:00Z",
      wordsOnlyNotice(
        "pat.bounce@example.test",
        "Your message to pat.bounce@example.test wasn't sent. You have reached a limit for sending mail.",
      ),
    );
    w.clock.pinClock(new Date("2027-02-10T20:15:00Z"));
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(false);
    expect(w.reported.length).toBeGreaterThan(0);
    namesNobody();

    // A report that says it gave up, but not why.
    w.reported.length = 0;
    w.report("n2", "2027-02-10T20:20:00Z", [
      { address: "sam@example.test", action: "failed" },
    ]);
    w.clock.pinClock(new Date("2027-02-10T20:25:00Z"));
    await w.read();
    expect(w.fetched).toEqual(["n1", "n2"]);
    expect(await w.bouncing(w.sam.id)).toBe(false);
    expect(w.reported.length).toBeGreaterThan(0);
    namesNobody();
  });

  it("Confirm a marked address still gets the emails someone is waiting for and no others, and stays marked", async () => {
    const w = await world();
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    await w.read();
    const address = "Pat.Bounce@example.test";

    for (const kind of AT_ONCE_KINDS) {
      const before = w.sentRaw.length;
      await w.sendBatch([address], `job:${kind}`, kind);
      expect(w.sentRaw.length - before, `${kind} is sent`).toBe(1);
    }
    expect(w.wasSentTo(address)).toBe(true);

    for (const kind of [
      "invite-email",
      "invitation-moved",
      "group-email",
      "notification-email",
      "weekly-events",
      "event-cancelled",
    ]) {
      const before = w.sentRaw.length;
      await w.sendBatch([address], `job:${kind}`, kind);
      expect(w.sentRaw.length - before, `${kind} is skipped`).toBe(0);
    }
    expect(await w.bouncing(w.pat.id)).toBe(true);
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
