/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for delivery failures read back. No screen, so
// these are Vitest integration tests (PGlite). Fakes: Gmail (the inbox below,
// on top of fake-google.ts for tokens) and QStash (fake-qstash.ts).
//
// The public surface these tests build to:
//   server/email/bounces.ts
//     readBounces(db, deps?): Promise<void>
//       Reads the new failure notices in the sending account's mailbox, spam
//       included, without changing it, and marks a member's email as
//       bouncing when a notice from Google says the address doesn't work and
//       the email it returns is in the account's Sent mail, to that address.
//       deps are GoogleDeps. deps.errors gets counts, naming nobody, as the
//       properties "reasons", "notices", "notTrusted" and "why".
//     createBounceCheckHandler(deps?): Handler   outbox kind "bounce-check"
//     createBounceCheckTask(deps?): DailyTask    the daily sweep's last task
//     isEmailBouncing(db, memberId): Promise<boolean>
//   server/jobs/handlers.ts: handlers["bounce-check"] and a daily task, both
//     calling readBounces.
//   server/email/send.ts sendEmails: skips an address marked bouncing, but
//     for an email someone is waiting for (AT_ONCE_KINDS below), and books a
//     "bounce-check" for soon after.
//   server/actions/members.ts
//     changeMemberEmail(db, actor, { memberId, email }): ActionResult
//       permission "edit-member-details". Saves the email and clears the
//       mark.
//     markEmailWorking(db, actor, { memberId }): ActionResult<{ id, name,
//       changed }>  permission "manage-the-roster". Clears the mark for an
//       address that works again; only an email sent afterwards, by when its
//       copy in Sent was sent, can bring it back.
//   An invitation whose own email Google gives up on, for a reason that isn't
//   the address, is listed by listInvitations (server/invitations.ts) with
//   state "not-sent" and notSentReason "not-delivered". The fake's copy in
//   Sent has every header of the email HQ sent, as Gmail's does.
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
// after a two-step reset, Google sign-in connected or disconnected, and changes
// to a sign-in email.
const AT_ONCE_KINDS = [
  "password-reset-email",
  "two-step-code-email",
  "two-step-reset-email",
  "google-sign-in-email",
  "email-change-confirm",
  "email-change-notice",
  "email-changed",
];

// Notices are built in the shape the delivery report standard gives (RFC 3464):
// multipart/report holding a text for people, a message/delivery-status part
// with a block of fields for each person, and the email that failed, whose
// Message-ID finds HQ's copy of it in Sent.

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
  /**
   * Which email it returns: by default the latest one Sent to the first person
   * it names. Or one sent to another address, or at another time, or one with
   * a Message-ID that isn't in Sent.
   */
  returns?: { to?: string; at?: Date; messageId?: string };
  /** Who the notice is from, when it isn't Google. */
  from?: string;
  /** What Gmail writes on top of a notice it checked. */
  checked?: string;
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

function noticeHeaders(
  contentType: string,
  failed: string[],
  { from = "mailer-daemon@googlemail.com", checked }: NoticeOptions = {},
) {
  return [
    ...(checked ? [{ name: "Authentication-Results", value: checked }] : []),
    { name: "From", value: `Mail Delivery Subsystem <${from}>` },
    { name: "To", value: SENDING },
    { name: "Subject", value: "Delivery Status Notification (Failure)" },
    { name: "Content-Type", value: contentType },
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

/** The email that failed. Its own headers are on the part inside. */
function returnedEmail(): Part {
  return {
    mimeType: "message/rfc822",
    headers: [{ name: "Content-Type", value: "message/rfc822" }],
    body: { size: 0 },
    parts: [textPart("text/plain", "Plain words\r\n")],
  };
}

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
      options,
    ),
    body: { size: 0 },
    parts: [
      textPart(
        "text/plain",
        `There was a problem delivering your message to ${to.join(", ")}.\r\n`,
      ),
      report,
      returnedEmail(),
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
  // The account's Sent mail: a copy of everything HQ sends.
  const inSent: {
    id: string;
    messageId: string;
    to: string;
    at: number;
    headers: { name: string; value: string }[];
  }[] = [];
  // Which of them each notice returns, filled in when the notice is read.
  const returning = new Map<
    string,
    { header: { value: string }; returns: NoticeOptions["returns"] }
  >();
  const reported: { error: unknown; options?: unknown }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === SEND) {
      const raw = Buffer.from(
        JSON.parse(init!.body as string).raw,
        "base64url",
      ).toString("utf8");
      sentRaw.push(raw);
      const headers = raw.split("\r\n\r\n")[0]!.replace(/\r\n[ \t]+/g, " ");
      const header = (name: string) =>
        new RegExp(`^${name}:\\s*(.*)$`, "im").exec(headers)![1]!.trim();
      inSent.push({
        id: `sent-${inSent.length}`,
        messageId: header("Message-ID"),
        to: header("To"),
        at: clock.now().getTime(),
        headers: headers.split("\r\n").map((line) => {
          const colon = line.indexOf(":");
          return {
            name: line.slice(0, colon),
            value: line.slice(colon + 1).trim(),
          };
        }),
      });
    }
    if (!url.startsWith(BASE) || url === SEND) return google.fetch(url, init);
    mailCalls.push({ method, url });
    const u = new URL(url);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const q = u.searchParams.get("q") ?? "";
    // The search for one sent email, and reading it: not notices.
    if (q.startsWith("rfc822msgid:")) {
      const [, wanted] = /^rfc822msgid:(\S+) in:sent$/.exec(q) ?? [];
      const copy = inSent.find((m) => m.messageId === `<${wanted}>`);
      return json(
        copy
          ? { messages: [{ id: copy.id, threadId: copy.id }] }
          : { resultSizeEstimate: 0 },
      );
    }
    const copy = inSent.find((m) => u.pathname.endsWith(`/messages/${m.id}`));
    if (copy) {
      // Mail systems capitalise this header either way, so the copies take
      // turns. As Gmail does, naming headers gets only those spelled so.
      const id = inSent.indexOf(copy) % 2 ? "Message-Id" : "Message-ID";
      const asked = u.searchParams.getAll("metadataHeaders");
      return json({
        id: copy.id,
        threadId: copy.id,
        labelIds: ["SENT"],
        internalDate: String(copy.at),
        payload: {
          headers: copy.headers
            .map((h) =>
              h.name.toLowerCase() === "message-id" ? { ...h, name: id } : h,
            )
            .filter((h) => !asked.length || asked.includes(h.name)),
        },
      });
    }
    if (u.pathname.endsWith("/messages")) {
      listed.push(u);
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
    const about = returning.get(id);
    if (about) {
      const { to, at, messageId } = about.returns!;
      const latest = inSent
        .filter((m) => m.to.toLowerCase().includes(to!.toLowerCase()))
        .filter((m) => at === undefined || m.at === at.getTime())
        .sort((a, b) => a.at - b.at)
        .at(-1);
      about.header.value =
        messageId ?? latest?.messageId ?? "<never-sent@hq.example>";
    }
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
    const payload = reportNotice(people, options);
    const header = { name: "Message-ID", value: "" };
    payload.parts![2]!.parts![0]!.headers.push(header);
    returning.set(id, {
      header,
      returns: { to: people[0]!.address, ...options.returns },
    });
    post(id, at, payload, options.spam);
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
  // The Message-ID of the latest email HQ sent to this address.
  const sentId = (address: string) =>
    inSent
      .filter((m) => m.to.toLowerCase().includes(address.toLowerCase()))
      .at(-1)!.messageId;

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
    sentId,
    bouncing,
    listed,
    fetched,
    mailCalls,
    sentRaw,
    deliver: () => outbox.processOutbox(db, handlers),
    read: () => bounces.readBounces(db, deps),
  };
}

/** The one term, made the first time: terms can't overlap. */
async function thisTerm(w: Awaited<ReturnType<typeof world>>) {
  const [made] = await w.db.select().from(w.s.terms);
  if (made) return made;
  const [term] = await w.db
    .insert(w.s.terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-01",
      endsOn: "2027-12-31",
    })
    .returning();
  return term!;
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
    // More notices than one read takes.
    await w.read();
    await w.read();
    expect(w.fetched).toHaveLength(people.length);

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

  it("Confirm HQ goes only by Google's notices about an email it sent to that address, and reports how many others came, naming nobody", async () => {
    const w = await world();
    const passed = (domain: string) =>
      `mx.google.com; dkim=pass header.i=@${domain}`;
    const from = (domain: string): NoticeOptions => ({
      from: `mailer-daemon@${domain}`,
      checked: passed(domain),
    });
    const cases: { name: string; options: NoticeOptions; marks: boolean }[] = [
      {
        name: "google",
        options: { checked: passed("googlemail.com") },
        marks: true,
      },
      {
        name: "failed-check",
        options: {
          checked: "mx.google.com; dkim=fail header.i=@googlemail.com",
        },
        marks: false,
      },
      {
        name: "another-domain",
        options: from("elsewhere.example"),
        marks: false,
      },
      { name: "own-domain", options: from("example.test"), marks: false },
      {
        name: "not-in-sent",
        options: { returns: { messageId: "<another@elsewhere.example>" } },
        marks: false,
      },
      {
        name: "someone-else",
        options: { returns: { to: "google@example.test" } },
        marks: false,
      },
    ];
    const people = [];
    for (const c of cases) {
      const address = `${c.name}@example.test`;
      const { id } = await w.add(c.name, address);
      people.push({ ...c, id, address });
    }
    await w.emailed(people.map((p) => p.address));
    people.forEach((p, i) =>
      w.report(
        `n${i}`,
        "2027-02-10T20:10:00Z",
        [noSuchMailbox(p.address)],
        p.options,
      ),
    );

    await w.read();

    const got: string[] = [];
    for (const p of people) {
      got.push(`${p.name}: ${await w.bouncing(p.id)}`);
    }
    expect(got).toEqual(people.map((p) => `${p.name}: ${p.marks}`));
    expect(w.properties("notTrusted")).toEqual(["5"]);
    expect(w.properties("why")).toHaveLength(1);
    for (const who of [...cases.map((c) => `${c.name}@`), "@example"]) {
      expect(w.told()).not.toContain(who);
    }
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
    // Each notice returns that email from Sent, however long ago it went.
    const about = (address: string, id: string, at: string, days: number) =>
      w.report(id, at, [noSuchMailbox(address)], {
        returns: { at: daysBefore(days) },
      });
    about("pat.bounce@example.test", "n1", "2027-02-10T20:10:00Z", 7);
    about("sam@example.test", "n2", "2027-02-10T20:11:00Z", 9);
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

  it("Confirm one read takes only so many notices, oldest first, and another check reads the rest", async () => {
    const w = await world();
    await w.emailed(["Pat.Bounce@example.test", "sam@example.test"]);
    const atOnce = 17;
    const ids = Array.from({ length: atOnce + 1 }, (_, i) => `n${i}`);
    ids.forEach((id, i) => {
      const to =
        i === 0
          ? "pat.bounce@example.test"
          : i === atOnce
            ? "sam@example.test"
            : `stranger${i}@example.test`;
      const at = Date.parse("2027-02-10T20:10:00Z") + i * 1000;
      w.mail(to, id, new Date(at).toISOString());
    });
    const now = new Date("2027-02-10T23:00:00Z");
    w.clock.pinClock(now);
    await w.read();
    expect(w.fetched).toEqual(ids.slice(0, atOnce));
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
    // The returned email is the one HQ sent Pat, with a report inside it. Taken
    // as the notice's own, that report would mark Pat.
    const inner = reportNotice([noSuchMailbox("pat.bounce@example.test")]);
    inner.headers.push({
      name: "Message-ID",
      value: w.sentId("pat.bounce@example.test"),
    });
    const returned: Part = {
      mimeType: "message/rfc822",
      headers: [{ name: "Content-Type", value: "message/rfc822" }],
      body: { size: 0 },
      parts: [inner],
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

describe("Marking a bouncing email as working", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const HOUR = 60 * 60 * 1000;
  const after = (at: Date, ms: number) => new Date(at.getTime() + ms);
  /** When the officer says it works: two days after the email that bounced. */
  const WORKS = new Date("2027-02-12T16:00:00Z");
  const PAT = "Pat.Bounce@example.test";

  type World = Awaited<ReturnType<typeof world>>;

  /** HQ emailed these, the emails bounced, and the lists were marked. */
  async function bounced(w: World, addresses: string[]) {
    await w.emailed(addresses);
    addresses.forEach((to, i) =>
      w.mail(to.toLowerCase(), `first${i}`, "2027-02-10T20:10:00Z"),
    );
    w.clock.pinClock(new Date("2027-02-10T20:15:00Z"));
    await w.read();
  }

  const markWorking = (w: World, actorId: string, memberId: string) =>
    w.members.markEmailWorking(w.db, { memberId: actorId }, { memberId });

  async function works(w: World, memberId: string, at: Date = WORKS) {
    w.clock.pinClock(at);
    const done = await markWorking(w, w.admin.id, memberId);
    expect(done).toMatchObject({ ok: true, data: { changed: true } });
  }

  /** A notice comes and HQ reads it. */
  async function noticeArrives(
    w: World,
    id: string,
    to: string,
    at: Date,
    options: NoticeOptions = {},
  ) {
    w.report(id, at.toISOString(), [noSuchMailbox(to.toLowerCase())], options);
    w.clock.pinClock(after(at, 5 * 60 * 1000));
    await w.read();
    expect(w.fetched).toContain(id);
  }

  /** A member whose only role gives these permissions, this term. */
  async function holding(w: World, email: string, permission: string) {
    const { id } = await w.add("Officer", email);
    const term = await thisTerm(w);
    const [role] = await w.db
      .insert(w.s.roles)
      .values({ name: `Role of ${email}` })
      .returning();
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role!.id, permission });
    await w.db
      .insert(w.s.grants)
      .values({ roleId: role!.id, termId: term.id, memberId: id });
    return id;
  }

  const entriesAbout = async (w: World, memberId: string) =>
    ((await w.db.select().from(w.s.auditLog)) as any[]).filter(
      (e) => e.recordId === memberId,
    );

  it("Confirm marking a bouncing address as working clears the mark, and the next ordinary email to it goes out", async () => {
    const w = await world();
    await bounced(w, [PAT]);
    await w.sendBatch([PAT], "batch:skipped");
    expect(w.wasSentTo(PAT), "set-up: a marked address gets nothing").toBe(
      false,
    );

    w.clock.pinClock(WORKS);
    expect(await markWorking(w, w.admin.id, w.pat.id)).toMatchObject({
      ok: true,
      data: { id: w.pat.id, name: "Pat Test", changed: true },
    });
    expect(await w.bouncing(w.pat.id)).toBe(false);
    await w.sendBatch([PAT], "batch:after");
    expect(w.wasSentTo(PAT)).toBe(true);
  });

  it("Confirm a late notice about an email sent before the address was marked as working doesn't bring the mark back, even when HQ has emailed it again since", async () => {
    const w = await world();
    await bounced(w, [PAT]);
    await works(w, w.pat.id);
    await w.emailed([PAT], after(WORKS, HOUR));

    await noticeArrives(w, "late", PAT, after(WORKS, 2 * HOUR), {
      returns: { at: SENT },
    });

    expect(await w.bouncing(w.pat.id)).toBe(false);
  });

  it("Confirm a notice about an email sent after the address was marked as working brings the mark back", async () => {
    const w = await world();
    await bounced(w, [PAT]);
    await works(w, w.pat.id);
    const sent = after(WORKS, HOUR);
    await w.emailed([PAT], sent);

    await noticeArrives(w, "new", PAT, after(WORKS, 2 * HOUR), {
      returns: { at: sent },
    });

    expect(await w.bouncing(w.pat.id)).toBe(true);
  });

  it("Confirm only someone who can manage members marks an address as working, their own included", async () => {
    const w = await world();
    const own = "officer@example.test";
    const officer = await holding(w, own, "manage-the-roster");
    const editor = await holding(
      w,
      "editor@example.test",
      "edit-member-details",
    );
    await bounced(w, [PAT, own]);

    w.clock.pinClock(WORKS);
    for (const who of [w.plain.id, editor]) {
      expect(await markWorking(w, who, w.pat.id)).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.bouncing(w.pat.id)).toBe(true);
    expect(await entriesAbout(w, w.pat.id)).toEqual([]);
    await w.sendBatch([PAT], "batch:refused");
    expect(w.wasSentTo(PAT)).toBe(false);

    expect(await markWorking(w, officer, officer)).toMatchObject({
      ok: true,
      data: { changed: true },
    });
    expect(await w.bouncing(officer)).toBe(false);
    expect(await markWorking(w, officer, w.pat.id)).toMatchObject({
      ok: true,
      data: { changed: true },
    });
  });

  it("Confirm someone still invited, removed or deleted is not found, and nothing changes", async () => {
    const w = await world();
    const { eq } = await load("drizzle-orm");
    const invited = await w.add("Ina", "ina@example.test");
    await w.db.insert(w.s.invitations).values({
      memberId: invited.id,
      tokenHash: "made-up-hash",
      invitedByMemberId: w.admin.id,
      sentAt: SENT,
      expiresAt: after(SENT, 7 * DAY),
    });
    const removed = await w.add("Remy", "remy@example.test");
    const deleted = await w.add("Del", "del@example.test");
    const set = (id: string, values: Record<string, Date>) =>
      w.db.update(w.s.members).set(values).where(eq(w.s.members.id, id));
    await set(invited.id, { emailBouncedAt: SENT });
    await set(removed.id, { emailBouncedAt: SENT, removedAt: SENT });
    await set(deleted.id, { emailBouncedAt: SENT, deletedAt: SENT });

    w.clock.pinClock(WORKS);
    for (const { id } of [invited, removed, deleted]) {
      expect(await markWorking(w, w.admin.id, id)).toMatchObject({
        ok: false,
        error: "not-found",
      });
      expect(await w.bouncing(id)).toBe(true);
      expect(await entriesAbout(w, id)).toEqual([]);
    }
  });

  it("Confirm marking an address as working writes one audit entry about the member with no address in it, and doing it again changes nothing", async () => {
    const w = await world();
    await bounced(w, [PAT]);
    await works(w, w.pat.id);

    const [entry, ...more] = await entriesAbout(w, w.pat.id);
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      actorMemberId: w.admin.id,
      recordType: "member",
      recordName: "Pat Test",
    });
    expect(entry.action).toMatch(/^members\./); // listed with Members and profiles
    expect(entry.summary).toContain("Marked Pat Test's email as working");
    expect(JSON.stringify(entry)).not.toMatch(/@|example\.test|pat\.bounce/i);

    w.clock.pinClock(after(WORKS, HOUR));
    expect(await markWorking(w, w.admin.id, w.pat.id)).toMatchObject({
      ok: true,
      data: { id: w.pat.id, name: "Pat Test", changed: false },
    });
    expect(await w.bouncing(w.pat.id)).toBe(false);
    expect(await entriesAbout(w, w.pat.id)).toHaveLength(1);
  });
});

/** The world, with people invited by the real actions and their emails sent. */
async function invitationWorld() {
  const w = await world();
  // A member can only be added during a term.
  await thisTerm(w);
  const actions = await load("@root/server/actions/invitations.ts");
  const onboarding = await load("@root/server/actions/onboarding.ts");
  const lib = await load("@root/server/invitations.ts");
  const invite = await load("@root/server/email/invite.ts");
  const [type] = await w.db
    .insert(w.s.accountTypes)
    .values({ name: "Potential New Member" })
    .returning();
  const officer = { memberId: w.admin.id };
  const handlers = {
    ...w.handlers,
    "invite-email": invite.sendInvitationEmail((input: unknown) =>
      w.send.sendEmails(input, w.deps),
    ),
  };
  const tick = () =>
    w.clock.pinClock(new Date(w.clock.now().getTime() + 60_000));

  const row = async (memberId: string): Promise<any> =>
    (await lib.listInvitations(w.db)).find((r: any) => r.memberId === memberId);
  /** The token in the invitation email that's waiting to go. */
  const queuedToken = async (invitationId: string): Promise<string> =>
    ((await w.db.select().from(w.s.outbox)) as any[]).find(
      (r) =>
        r.kind === "invite-email" &&
        r.payload.invitationId === invitationId &&
        r.payload.token,
    )!.payload.token;
  /** Sends the waiting email, and says which one it was. */
  const sendWaiting = async (memberId: string, address: string) => {
    const token = await queuedToken((await row(memberId)).id);
    tick();
    await w.outbox.processOutbox(w.db, handlers);
    expect((await row(memberId)).state).toBe("waiting");
    return { token, messageId: w.sentId(address) as string };
  };
  const invited = async (firstName: string) => {
    const email = `${firstName.toLowerCase()}.invited@example.test`;
    const made = await actions.inviteMember(w.db, officer, {
      firstName,
      lastName: "Invited",
      email,
      accountTypeId: type.id,
    });
    expect(made.ok, JSON.stringify(made)).toBe(true);
    const memberId: string = (
      (await w.db.select().from(w.s.members)) as any[]
    ).find((m) => m.email === email)!.id;
    return { memberId, email, ...(await sendWaiting(memberId, email)) };
  };

  let notices = 0;
  /** A notice arrives, and the bounce job reads it. */
  const comesBack = async (
    address: string,
    person: Partial<Person> = {},
    returns?: NoticeOptions["returns"],
  ) => {
    tick();
    w.report(
      `back-${++notices}`,
      w.clock.now().toISOString(),
      [{ address, action: "failed", status: "5.7.1", ...person }],
      { returns },
    );
    tick();
    await w.handlers["bounce-check"]!({ db: w.db });
  };
  const link = async (token: string): Promise<string> =>
    (await lib.readInvitationLink(w.db, token)).state;
  const join = async (memberId: string, token: string) => {
    const joined = await onboarding.acceptInvitation(
      w.db,
      { memberId },
      { token, password: "a made-up password" },
    );
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
  };

  return {
    ...w,
    actions,
    officer,
    tick,
    row,
    invited,
    sendWaiting,
    comesBack,
    link,
    join,
  };
}

const notDelivered = { state: "not-sent", notSentReason: "not-delivered" };

describe("An invitation's email that comes back for a reason that isn't the address", () => {
  it("Confirm an invitation reads Not sent, keeping the day it was sent, when Google gives up on its email over a limit, a block or too many tries, and the address isn't marked bouncing", async () => {
    const w = await invitationWorld();
    const people = [];
    for (const [name, status] of [
      ["Limit", "5.4.5"],
      ["Block", "5.7.1"],
      ["Tries", "4.4.7"],
    ] as const) {
      const person = await w.invited(name);
      const { sentAt } = await w.row(person.memberId);
      people.push({ ...person, status, sentAt });
    }
    for (const p of people) {
      w.report(`n-${p.status}`, w.clock.now().toISOString(), [
        { address: p.email, action: "failed", status: p.status },
      ]);
    }
    // The check the sends booked.
    w.clock.pinClock(SLOT);
    await w.deliver();

    for (const p of people) {
      expect(await w.row(p.memberId), p.status).toMatchObject({
        ...notDelivered,
        sentAt: p.sentAt,
        bouncedAt: null,
      });
      expect(await w.bouncing(p.memberId)).toBe(false);
      expect(await w.link(p.token)).toBe("open");
    }
  });

  it("Confirm an invitation changes only for a notice that gave up on exactly the email HQ sent for it, so one with no Message-ID or another, a delay, or one about another email changes nothing and is at most counted", async () => {
    const w = await invitationWorld();
    const liam = await w.invited("Liam");
    const nora = await w.invited("Nora");
    // Another email to the same address, which isn't an invitation.
    w.tick();
    await w.sendBatch([liam.email]);
    const otherEmail = w.sentId(liam.email);
    const before = [await w.row(liam.memberId), await w.row(nora.memberId)];
    const unchanged = async (what: string) =>
      expect(
        [await w.row(liam.memberId), await w.row(nora.memberId)],
        what,
      ).toEqual(before);

    for (const [what, messageId] of [
      ["no Message-ID", ""],
      ["a Message-ID HQ never sent", "<never-sent@elsewhere.example>"],
      ["another email's", otherEmail],
    ] as const) {
      const told = w.reported.length;
      await w.comesBack(liam.email, {}, { messageId });
      await unchanged(what);
      expect(w.reported.length, `${what} is counted`).toBeGreaterThan(told);
    }
    await w.comesBack(liam.email, {}, { messageId: nora.messageId });
    await unchanged("the invitation sent to someone else");
    await w.comesBack(
      liam.email,
      { action: "delayed", status: "4.4.1" },
      { messageId: liam.messageId },
    );
    await unchanged("Google is still trying");
    w.tick();
    w.post(
      "words",
      w.clock.now().toISOString(),
      wordsOnlyNotice(liam.email, "Your message was blocked."),
    );
    w.tick();
    await w.read();
    await unchanged("only words");
    expect(w.told()).not.toContain(liam.email);

    await w.comesBack(liam.email, {}, { messageId: liam.messageId });
    expect(await w.row(liam.memberId)).toMatchObject(notDelivered);
    expect(await w.row(nora.memberId)).toEqual(before[1]);
  });

  it("Confirm the link in an email that came back still works, and someone who joins with it, before or after the notice, is Accepted", async () => {
    const w = await invitationWorld();
    const early = await w.invited("Early");
    const late = await w.invited("Late");

    await w.join(early.memberId, early.token);
    await w.comesBack(early.email, {}, { messageId: early.messageId });
    expect(await w.row(early.memberId)).toMatchObject({
      state: "accepted",
      notSentReason: null,
    });

    await w.comesBack(late.email, {}, { messageId: late.messageId });
    expect(await w.row(late.memberId)).toMatchObject(notDelivered);
    expect(await w.link(late.token)).toBe("open");
    await w.join(late.memberId, late.token);
    expect(await w.row(late.memberId)).toMatchObject({
      state: "accepted",
      notSentReason: null,
    });
  });

  it("Confirm Resend sends a new invitation that stops the old link and no longer reads Not sent, and a notice about an older email, resent or sent to a corrected address, changes nothing", async () => {
    const w = await invitationWorld();
    const resent = await w.invited("Resent");
    const moved = await w.invited("Moved");

    await w.comesBack(resent.email, {}, { messageId: resent.messageId });
    expect(await w.row(resent.memberId)).toMatchObject(notDelivered);
    const again = await w.actions.resendInvitation(w.db, w.officer, {
      invitationId: (await w.row(resent.memberId)).id,
    });
    expect(again.ok, JSON.stringify(again)).toBe(true);
    expect(await w.link(resent.token)).not.toBe("open");
    const second = await w.sendWaiting(resent.memberId, resent.email);
    expect(await w.link(second.token)).toBe("open");

    const corrected = "moved.corrected@example.org";
    const changed = await w.actions.changeInvitationEmail(w.db, w.officer, {
      memberId: moved.memberId,
      email: corrected,
    });
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    await w.sendWaiting(moved.memberId, corrected);

    for (const old of [resent, moved]) {
      const before = await w.row(old.memberId);
      expect(before).toMatchObject({ state: "waiting", notSentReason: null });
      await w.comesBack(old.email, {}, { messageId: old.messageId });
      expect(await w.row(old.memberId)).toEqual(before);
    }
  });
});
