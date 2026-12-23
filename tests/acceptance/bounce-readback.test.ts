/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for delivery failures read back. No screen, so
// these are Vitest integration tests (PGlite). Fakes: Gmail (the inbox below,
// on top of fake-google.ts for tokens) and QStash (fake-qstash.ts).
//
// The public surface these tests build to:
//   server/email/bounces.ts (new)
//     readBounces(db, deps?: GoogleDeps): Promise<void>
//       Reads failure notices that arrived in the "sending" account's mailbox
//       since the last read, spam included, oldest first and at most 100 at a
//       time; with more waiting it books another "bounce-check". It marks a
//       member's email as bouncing only when a notice gave up on them
//       ("Action: failed") with status 5.1.1, 5.1.2, 5.1.3, 5.1.6 or 5.1.10
//       (no other code), and HQ emailed that address in the last 8 days (a row
//       in email_sends). An address already marked keeps the day it was first
//       marked. A notice that is only words, naming one person and quoting
//       such a code, marks them too. Each person in a notice is judged by
//       their own fields, and a report inside the returned email isn't the
//       notice's own. deps.errors gets the other failures as counts by code
//       ("40 with 5.7.1", property "reasons") and the notices with no readable
//       reason (property "notices"), naming nobody. A notice that can't be
//       read doesn't stop the ones after it and isn't read again. The address
//       match ignores letter case and unknown addresses are ignored. Gmail,
//       read-only, through googleRequest:
//         GET https://gmail.googleapis.com/gmail/v1/users/me/messages
//             ?q=...after:<epoch seconds>...  and includeSpamTrash=true
//             (or "in:anywhere" in q)
//         GET .../users/me/messages/<id>  (format full; a date alone may be
//             asked for with format=minimal)
//         GET .../users/me/messages/<id>/attachments/<attachmentId>  (when
//             Gmail keeps the delivery report apart from the message)
//       Who and why come from the notice's message/delivery-status part.
//       "After" is epoch seconds in q; a notice already read is never fetched
//       again. The last-read time is kept in the database.
//     createBounceCheckHandler(deps?): Handler   outbox kind "bounce-check"
//     createBounceCheckTask(deps?): DailyTask    the daily sweep's last task.
//       The sweep leaves "bounce-check" outbox rows to it: it reads the
//       mailbox and marks them done.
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

type Mail = {
  id: string;
  at: string;
  spam: boolean;
  payload: Part;
  /** Listed, but Gmail answers 404 when it's read. */
  gone?: boolean;
};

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
      // Gmail lists the newest first, 100 to a page unless asked for more.
      const found = mailbox
        .filter((n) => withSpam || !n.spam)
        .filter((n) => new Date(n.at).getTime() / 1000 > after)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .map((n) => ({ id: n.id, threadId: n.id }));
      const from = Number(u.searchParams.get("pageToken") ?? 0);
      const to = from + Number(u.searchParams.get("maxResults") ?? 100);
      const messages = found.slice(from, to);
      return json(
        messages.length
          ? {
              messages,
              ...(to < found.length ? { nextPageToken: String(to) } : {}),
            }
          : { resultSizeEstimate: 0 },
      );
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
    const internalDate = String(new Date(n.at).getTime());
    if (u.searchParams.get("format") === "minimal") {
      return json({ id, threadId: id, internalDate });
    }
    if (n.gone) return new Response("{}", { status: 404 });
    fetched.push(id);
    return json({
      id,
      threadId: id,
      labelIds: [n.spam ? "SPAM" : "INBOX"],
      internalDate,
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
  // HQ has emailed these lately: each send leaves its row in email_sends and
  // books a check. What went out isn't counted by the test that follows.
  let earlier = 0;
  const emailed = async (addresses: string[], at: Date = SENT) => {
    const before = clock.now();
    clock.pinClock(at);
    await sendBatch(addresses, `earlier:${++earlier}`);
    clock.pinClock(before);
    sentRaw.length = 0;
  };
  // Everything that reached error tracking, as text.
  const told = () =>
    reported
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
  const properties = (name: string): string[] =>
    reported.flatMap(({ options }) => {
      const value = (options as any)?.properties?.[name];
      return value === undefined ? [] : [String(value)];
    });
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
    told,
    properties,
    emailed,
    mailbox,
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
    await w.emailed([
      "Pat.Bounce@example.test",
      "sam@example.test",
      "lee@example.test",
    ]);
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    w.mail("stranger@example.test", "n2", "2027-02-10T20:11:00Z");
    expect(await w.bouncing(w.pat.id)).toBe(false);
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true); // letter case ignored
    expect(await w.bouncing(w.sam.id)).toBe(false);
    expect(await w.bouncing(w.lee.id)).toBe(false);
  });

  it("Confirm only a notice that gave up with a code saying nobody will ever get mail there marks an address, so a full inbox, a block, a mailbox turned off, network trouble, a temporary failure and a bare 5.0.0 mark nobody", async () => {
    const w = await world();
    const cases = [
      ...["5.1.1", "5.1.2", "5.1.3", "5.1.6", "5.1.10"].map((status) => ({
        status,
        action: "failed" as const,
        marks: true,
      })),
      ...[
        "5.1.0", // about an address, without saying what
        "5.1.4",
        "5.1.5", // the address was fine
        "5.1.7", // the sender's own address
        "5.1.8",
        "5.1.9",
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
    await w.emailed(people.map((p) => p.address));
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
    await w.emailed(["sam@example.test"]);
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
    await w.emailed([
      "Pat.Bounce@example.test",
      "sam@example.test",
      "lee@example.test",
    ]);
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
    // The full inbox is counted. Every reason could be read, and whoever is
    // still being tried hasn't failed.
    expect(w.properties("reasons")).toEqual(["1 with 5.2.2"]);
    expect(w.properties("notices")).toEqual([]);
  });

  it("Confirm a report is read without the header that names who failed, and when Gmail keeps it apart from the message", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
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
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
    const namesNobody = () => {
      for (const who of ["pat.bounce", "sam@", "@example"]) {
        expect(w.told()).not.toContain(who);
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
    expect(w.properties("notices")).toEqual(["1"]);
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
    expect(w.properties("notices")).toEqual(["1"]);
    namesNobody();
  });

  it("Confirm a marked address still gets the emails someone is waiting for and no others, and stays marked", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test"]);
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
    await w.emailed(["Pat.Bounce@example.test"]);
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
    await w.emailed(["Pat.Bounce@example.test"]);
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

  it("Confirm a notice naming a member HQ hasn't emailed in the last 8 days doesn't mark them", async () => {
    const w = await world();
    const daysBefore = (days: number) =>
      new Date(SENT.getTime() - days * 24 * 60 * 60 * 1000);
    await w.emailed(["Pat.Bounce@example.test"], daysBefore(7));
    await w.emailed(["sam@example.test"], daysBefore(9));
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    w.mail("sam@example.test", "n2", "2027-02-10T20:11:00Z");
    w.mail("lee@example.test", "n3", "2027-02-10T20:12:00Z"); // never emailed
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(await w.bouncing(w.sam.id)).toBe(false);
    expect(await w.bouncing(w.lee.id)).toBe(false);
  });

  it("Confirm an address that bounces again keeps the day it first bounced", async () => {
    const w = await world();
    const markedAt = async () => {
      const rows = (await w.db.select().from(w.s.members)) as any[];
      return rows.find((m) => m.id === w.pat.id).emailBouncedAt as Date;
    };
    await w.emailed(["Pat.Bounce@example.test"]);
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    w.clock.pinClock(new Date("2027-02-10T20:15:00Z"));
    await w.read();
    const first = await markedAt();
    expect(first).toBeTruthy();

    w.clock.pinClock(new Date("2027-02-12T16:00:00Z"));
    await w.sendBatch(
      ["Pat.Bounce@example.test"],
      "reset:1",
      "password-reset-email",
    );
    w.mail("pat.bounce@example.test", "n2", "2027-02-12T16:05:00Z");
    w.clock.pinClock(new Date("2027-02-12T16:45:00Z"));
    await w.read();
    expect(w.fetched).toEqual(["n1", "n2"]);
    expect(await markedAt()).toEqual(first);
  });

  it("Confirm failures that aren't a bad address are reported as counts by code, naming nobody", async () => {
    const w = await world();
    await w.emailed([
      "Pat.Bounce@example.test",
      "sam@example.test",
      "lee@example.test",
      "plain@example.test",
      "admin@example.test",
    ]);
    const failed = (address: string, status: string): Person => ({
      address,
      action: "failed",
      status,
    });
    w.report("n1", "2027-02-10T20:10:00Z", [
      failed("sam@example.test", "5.7.1"),
    ]);
    w.report("n2", "2027-02-10T20:11:00Z", [
      failed("lee@example.test", "5.7.1"),
      failed("plain@example.test", "5.2.2"),
      { address: "admin@example.test", action: "delayed", status: "4.4.1" },
    ]);
    w.mail("pat.bounce@example.test", "n3", "2027-02-10T20:12:00Z");
    await w.read();

    const reasons = w.properties("reasons");
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain("2 with 5.7.1");
    expect(reasons[0]).toContain("1 with 5.2.2");
    expect(reasons[0]).not.toContain("5.1.1"); // a bad address, so marked
    expect(reasons[0]).not.toContain("4.4.1"); // still being tried
    for (const who of ["pat.bounce", "sam@", "lee@", "plain@", "@example"]) {
      expect(w.told()).not.toContain(who);
    }
  });

  it("Confirm one read takes the 100 oldest notices and another check reads the rest", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
    const ids = Array.from({ length: 101 }, (_, i) => `n${i}`);
    ids.forEach((id, i) => {
      const to =
        i === 0
          ? "pat.bounce@example.test"
          : i === 100
            ? "sam@example.test"
            : `stranger${i}@example.test`;
      const at = Date.parse("2027-02-10T20:10:00Z") + i * 1000;
      w.mail(to, id, new Date(at).toISOString());
    });
    const now = new Date("2027-02-10T23:00:00Z");
    w.clock.pinClock(now);
    await w.read();
    expect(w.fetched).toEqual(ids.slice(0, 100));
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(await w.bouncing(w.sam.id)).toBe(false);

    const jobs = (await w.db.select().from(w.s.scheduledJob)) as any[];
    const next = jobs.find(
      (j) => j.kind === "bounce-check" && new Date(j.runAt) > now,
    );
    expect(next, "another check is booked").toBeTruthy();
    w.clock.pinClock(new Date(next.runAt));
    expect((await w.deliver()).failed).toBe(0);
    expect(w.fetched).toEqual(ids);
    expect(await w.bouncing(w.sam.id)).toBe(true);
  });

  it("Confirm a notice that can't be read doesn't stop the ones after it, and isn't read again", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
    w.mail("sam@example.test", "broken", "2027-02-10T20:10:00Z");
    w.mailbox[0]!.gone = true;
    w.mail("pat.bounce@example.test", "next", "2027-02-10T20:11:00Z");
    const asked = () =>
      w.mailCalls.filter((c) => c.url.includes("/messages/broken")).length;
    w.clock.pinClock(new Date("2027-02-10T20:15:00Z"));
    await w.read();
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(w.properties("notices")).toEqual(["1"]);
    const once = asked();
    expect(once).toBeGreaterThan(0);

    w.clock.pinClock(new Date("2027-02-10T20:45:00Z"));
    await w.read();
    expect(asked()).toBe(once);
  });

  it("Confirm a report inside the returned email isn't taken for the notice's own", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
    const returned: Part = {
      mimeType: "message/rfc822",
      headers: [{ name: "Content-Type", value: "message/rfc822" }],
      body: { size: 0 },
      parts: [reportNotice([noSuchMailbox("pat.bounce@example.test")])],
    };
    const own = reportNotice([
      { address: "sam@example.test", action: "delayed", status: "4.4.1" },
    ]);
    own.parts![2] = returned;
    w.post("n1", "2027-02-10T20:10:00Z", own);
    w.post("n2", "2027-02-10T20:11:00Z", {
      mimeType: "multipart/mixed",
      headers: noticeHeaders("multipart/mixed", []),
      body: { size: 0 },
      parts: [textPart("text/plain", "Your message is attached."), returned],
    });
    await w.read();
    expect(w.fetched).toHaveLength(2);
    expect(await w.bouncing(w.pat.id)).toBe(false);
    expect(await w.bouncing(w.sam.id)).toBe(false);
  });

  it("Confirm the daily sweep leaves a waiting check to its own read of the mailbox, which finishes it", async () => {
    const w = await world();
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    await w.emailed(["Pat.Bounce@example.test"]);
    w.mail("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z");
    w.clock.pinClock(new Date("2027-02-11T14:00:00Z"));
    let ran = 0;
    const res: Response = await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: w.db,
      qstash: createFakeQstash(),
      handlers: { "bounce-check": async () => void ran++ },
      tasks: [w.bounces.createBounceCheckTask(w.deps)],
    });
    expect(res.status).toBe(200);
    expect(ran).toBe(0);
    expect(w.listed).toHaveLength(1);
    expect(await w.bouncing(w.pat.id)).toBe(true);
    const rows = (await w.db.select().from(w.s.outbox)) as any[];
    const checks = rows.filter((r) => r.kind === "bounce-check");
    expect(checks).toHaveLength(1);
    expect(checks[0].doneAt).toBeTruthy();
  });

  it("Confirm the daily sweep also finishes a check that an earlier run started and never finished", async () => {
    const w = await world();
    const { handleSweep } = await load("@root/app/api/jobs/sweep/route.ts");
    await w.db.insert(w.s.outbox).values({
      key: "bounce-check:2027-02-10T20:45:00.000Z",
      kind: "bounce-check",
      payload: {},
      attempts: 5,
      // The run that held it stopped without letting go, and its hold is over.
      claimedUntil: new Date("2027-02-10T20:52:00Z"),
    });
    w.clock.pinClock(new Date("2027-02-11T14:00:00Z"));
    const res: Response = await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: w.db,
      qstash: createFakeQstash(),
      handlers: {},
      tasks: [w.bounces.createBounceCheckTask(w.deps)],
    });
    expect(res.status).toBe(200);
    expect(w.listed).toHaveLength(1);
    const rows = (await w.db.select().from(w.s.outbox)) as any[];
    const check = rows.find((r) => r.kind === "bounce-check");
    expect(check.doneAt).toBeTruthy();
  });

  it("Confirm the daily sweep reads only the notices that arrived since the last check", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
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
