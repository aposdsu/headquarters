// Acceptance tests for app email through Gmail. No screen, so these
// are Vitest integration tests (PGlite) with a fake Google (fake-google.ts)
// as the only fake. Project modules are loaded with load() so a missing module
// fails only the test that needs it.
//
// The interface these tests build to:
//   server/email/send.ts
//     type Email = { kind, to: { memberId?, name?, address }, subject, text,
//                    html, replyTo?, unsubscribe?: { url } }
//     buildMessage(db, email): Promise<Buffer>   the RFC 822 message. From is
//       "<senderName ?? appName>" <sendingEmail>; Reply-To is email.replyTo, or
//       the chapter's contactEmail; text + html alternatives; with `unsubscribe`
//       a List-Unsubscribe: <url> header, List-Unsubscribe-Post:
//       List-Unsubscribe=One-Click, and a link to /settings/notifications in
//       both bodies.
//     sendEmails({ db, step, jobKey, emails }, deps?: GoogleDeps)
//       the one send function. A record per (jobKey, address) is written before
//       sending and marked sent after; recipients already sent for the job are
//       skipped. Gmail: POST .../gmail/v1/users/me/messages/send, { raw }
//       (base64url). Throws when Gmail can't take the message, so the outbox
//       row stays pending. With no sending address set or no connection the
//       email waits: no record of it, and no failed attempt.
//     emailsSentToday(db): Promise<number>   sent today, in the chapter's zone.
// After a daily-limit refusal (403 dailyLimitExceeded, or 429 "Daily user
// sending limit exceeded") every email waits, with no failed attempt, and Gmail
// is asked again at a later quarter hour: 15 minutes on when it gave no time.
// A password reset not tried yet still gets one try at once, and once an email
// goes through everything waiting is sent.
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeGoogle, type FakeGoogle } from "./fake-google.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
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

const NOW = new Date("2027-02-10T20:00:00Z");
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const CONTACT = "contact@example.test";
const OFFICER = "officer@example.test";
const OK = {
  status: 200,
  json: { id: "msg-1", threadId: "thread-1" },
} as const;

type Email = {
  kind: string;
  to: { address: string; name?: string };
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  unsubscribe?: { url: string };
};

const email = (address: string, extra: Partial<Email> = {}): Email => ({
  kind: "test",
  to: { address, name: "Pat Member" },
  subject: `Hello ${address}`,
  text: `Plain words for ${address}`,
  html: `<p>Simple <b>words</b> for ${address}</p>`,
  ...extra,
});

// --- reading a built message -------------------------------------------------

function unquote(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
  if (e === "quoted-printable") {
    return body
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_, h) =>
        String.fromCharCode(parseInt(h, 16)),
      );
  }
  return body;
}

function splitHead(raw: string): { head: string; body: string } {
  const i = raw.search(/\r?\n\r?\n/);
  return {
    head: raw.slice(0, i).replace(/\r?\n[ \t]+/g, " "),
    body: raw.slice(i).replace(/^\r?\n\r?\n/, ""),
  };
}

function headers(head: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}

/** Top-level headers, plus each leaf part's content type and decoded text. */
function parse(raw: string) {
  const top = splitHead(raw);
  const h = headers(top.head);
  const parts: { type: string; text: string }[] = [];
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headers(p.head), p.body);
      }
    } else {
      parts.push({
        type: type.split(";")[0].trim(),
        text: unquote(body, head["content-transfer-encoding"] ?? ""),
      });
    }
  };
  walk(h, top.body);
  return { h, parts, raw };
}

const addrs = (value: string | undefined) =>
  [...(value ?? "").matchAll(/<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/g)].map(
    (m) => m[1] ?? m[2],
  );

const decodeRaw = (body: string | null) =>
  Buffer.from(
    (JSON.parse(body ?? "{}") as { raw: string }).raw,
    "base64url",
  ).toString("utf8");

// --- the world ---------------------------------------------------------------

async function world(settings: Record<string, unknown> = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const send = await load("@root/server/email/send.ts");
  const { changeChapterSettings } = await load(
    "@root/server/actions/chapter-settings.ts",
  );
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  const member = (
    await db
      .insert(s.members)
      .values({ firstName: "Ad", lastName: "Min", email: "admin@example.test" })
      .returning()
  )[0] as { id: string };
  await db.insert(s.admins).values({ memberId: member.id });
  const changed = await changeChapterSettings(
    db,
    { memberId: member.id },
    {
      name: "Delta Chapter",
      contactEmail: CONTACT,
      sendingEmail: SENDING,
      senderName: null,
      ...settings,
    },
  );
  expect(changed.ok).toBe(true);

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
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );

  const google: FakeGoogle = createFakeGoogle();
  google.respond(SEND, OK);
  // Gmail refuses any message addressed to a recipient in `refuse`.
  const refuse = new Set<string>();
  // The bodies Gmail accepted: a refused try is not a sent email.
  const accepted: string[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    if (url === SEND && typeof init?.body === "string") {
      const to = addrs(parse(decodeRaw(init.body)).h.to);
      if (to.some((a) => refuse.has(a))) {
        return new Response("{}", { status: 503 });
      }
    }
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) accepted.push(init!.body as string);
    return response;
  }) as typeof globalThis.fetch;
  const deps = { fetch, sleep: async () => {}, env };

  const { retryHeldEmails } = await load("@root/server/email/limit.ts");
  const handlers = {
    // Booked when emails are held, for the time to ask Gmail again.
    "email-limit-retry": retryHeldEmails,
    "test-email": ({
      payload,
      step,
      db: d,
    }: {
      payload: { jobKey: string; emails: Email[] };
      step: unknown;
      db: unknown;
    }) =>
      send.sendEmails(
        { db: d, step, jobKey: payload.jobKey, emails: payload.emails },
        deps,
      ),
  };
  const queue = async (key: string, emails: Email[], jobKey = key) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.transaction(async (tx: any) => {
      await outbox.queueSideEffect(tx, {
        key,
        kind: "test-email",
        payload: { jobKey, emails },
      });
    });
  };
  const deliver = () => outbox.processOutbox(db, handlers);
  const outboxRows = async () =>
    (await db.select().from(s.outbox)) as {
      key: string;
      doneAt: Date | null;
    }[];
  const sent = () => accepted.map((body) => parse(decodeRaw(body)));
  const sentTo = () => sent().map((m) => addrs(m.h.to)[0]);
  const build = async (e: Email) =>
    parse((await send.buildMessage(db, e)).toString("utf8"));

  return {
    db,
    s,
    send,
    google,
    deps,
    refuse,
    queue,
    deliver,
    outboxRows,
    sent,
    sentTo,
    build,
    clock,
  };
}

describe("Delivering a queued email", () => {
  it("Confirm the outbox delivers an email as one message from the app's name at the sending address, with a plain text part and an HTML part", async () => {
    const w = await world();
    await w.queue("email-1", [email("pat@example.test")]);

    const result = await w.deliver();
    expect(result).toMatchObject({ processed: 1, failed: 0 });

    expect(w.google.calls.filter((c) => c.url === SEND)).toHaveLength(1);
    expect(w.sent()).toHaveLength(1);
    const [message] = w.sent();
    const send = w.google.calls.find((c) => c.url === SEND)!;
    expect(send.headers.authorization).toMatch(/^Bearer fake-access-token/);

    expect(message.h.from).toMatch(
      /^"?Delta Chapter App"? <notifications@example\.test>$/,
    );
    expect(addrs(message.h.to)).toEqual(["pat@example.test"]);
    expect(message.h.subject).toBe("Hello pat@example.test");
    const plain = message.parts.find((p) => p.type === "text/plain");
    const html = message.parts.find((p) => p.type === "text/html");
    expect(plain?.text).toContain("Plain words for pat@example.test");
    expect(html?.text).toContain("<b>words</b>");
    expect(html?.text).toContain("pat@example.test");

    expect((await w.outboxRows())[0].doneAt).not.toBeNull();
    expect(await w.send.emailsSentToday(w.db)).toBe(1);
  });

  it("Confirm the sender name setting replaces the app's name when it is set", async () => {
    const w = await world({ senderName: "Delta Officers" });
    await w.queue("email-1", [email("pat@example.test")]);
    await w.deliver();
    expect(w.sent()[0].h.from).toMatch(
      /^"?Delta Officers"? <notifications@example\.test>$/,
    );
  });

  it("Confirm the count of emails sent today covers today in the chapter's zone and no other day", async () => {
    const w = await world();
    expect(await w.send.emailsSentToday(w.db)).toBe(0);
    await w.queue("email-1", [
      email("a@example.test"),
      email("b@example.test"),
    ]);
    await w.deliver();
    expect(await w.send.emailsSentToday(w.db)).toBe(2);
    w.clock.pinClock(new Date(NOW.getTime() + 3 * 24 * 60 * 60 * 1000));
    expect(await w.send.emailsSentToday(w.db)).toBe(0);
  });
});

describe("The reply address", () => {
  it("Confirm an automatic email replies to the chapter's contact address", async () => {
    const w = await world();
    const message = await w.build(email("pat@example.test"));
    expect(addrs(message.h["reply-to"])).toEqual([CONTACT]);
    expect(message.h.from).toMatch(/<notifications@example\.test>/);
  });

  it("Confirm a group email an officer sends replies to that officer's contact email", async () => {
    const w = await world();
    const message = await w.build(
      email("pat@example.test", { replyTo: OFFICER }),
    );
    expect(addrs(message.h["reply-to"])).toEqual([OFFICER]);
  });

  it("Confirm the reply address follows a change to the contact address", async () => {
    const w = await world({ contactEmail: "new-contact@example.test" });
    const message = await w.build(email("pat@example.test"));
    expect(addrs(message.h["reply-to"])).toEqual(["new-contact@example.test"]);
  });
});

describe("Emails a member can turn off", () => {
  const URL = "https://hq.example.test/unsubscribe/abc123";

  it("Confirm the email carries a one-click unsubscribe header and a link to notification settings in both the text and the HTML", async () => {
    const w = await world();
    const message = await w.build(
      email("pat@example.test", { unsubscribe: { url: URL } }),
    );
    expect(message.h["list-unsubscribe"]).toContain(`<${URL}>`);
    expect(message.h["list-unsubscribe-post"]).toBe(
      "List-Unsubscribe=One-Click",
    );
    const plain = message.parts.find((p) => p.type === "text/plain")!;
    const html = message.parts.find((p) => p.type === "text/html")!;
    expect(plain.text).toMatch(/https?:\/\/\S*\/settings\/notifications/);
    expect(html.text).toMatch(
      /href="https?:\/\/[^"]*\/settings\/notifications"/,
    );
  });

  it("Confirm an email that can't be turned off has no unsubscribe header and no settings link", async () => {
    const w = await world();
    const message = await w.build(email("pat@example.test"));
    expect(message.h["list-unsubscribe"]).toBeUndefined();
    expect(message.h["list-unsubscribe-post"]).toBeUndefined();
    expect(message.raw).not.toContain("/settings/notifications");
    const html = message.parts.find((p) => p.type === "text/html")!;
    expect(html.text).not.toContain("/settings/notifications");
  });
});

describe("Retrying a job", () => {
  const three = () => [
    email("a@example.test"),
    email("b@example.test"),
    email("c@example.test"),
  ];

  it("Confirm a job for 3 people where the first was already sent sends only the other two when retried", async () => {
    const w = await world();
    // The first run sends to the first person; the second person's send fails,
    // so the job stops there and is retried.
    w.refuse.add("b@example.test");
    await w.queue("job-1", three());
    const first = await w.deliver();
    expect(first.failed).toBe(1);
    expect(w.sentTo()).toContain("a@example.test");
    expect(w.sentTo()).not.toContain("b@example.test");

    w.refuse.clear();
    await w.deliver();
    expect(w.sentTo().sort()).toEqual([
      "a@example.test",
      "b@example.test",
      "c@example.test",
    ]);
    expect((await w.outboxRows())[0].doneAt).not.toBeNull();
    expect(await w.send.emailsSentToday(w.db)).toBe(3);
  });

  it("Confirm calling the send function again for the same job skips the people already sent", async () => {
    const w = await world();
    const step = async (_: string, fn: () => Promise<void>) => fn();
    const work = { db: w.db, step, jobKey: "job-2", emails: three() };
    await w.send.sendEmails({ ...work, emails: [work.emails[0]] }, w.deps);
    expect(w.sentTo()).toEqual(["a@example.test"]);

    await w.send.sendEmails(work, w.deps);
    expect(w.sentTo().sort()).toEqual([
      "a@example.test",
      "b@example.test",
      "c@example.test",
    ]);
  });

  it("Confirm the same person still gets an email from a different job", async () => {
    const w = await world();
    await w.queue("job-1", [email("a@example.test")]);
    await w.queue("job-2", [email("a@example.test")]);
    await w.deliver();
    expect(w.sentTo()).toEqual(["a@example.test", "a@example.test"]);
  });
});

describe("Gmail's daily limit", () => {
  const refusals = {
    "403 dailyLimitExceeded": {
      status: 403,
      json: {
        error: {
          code: 403,
          message: "Daily Limit Exceeded",
          errors: [{ reason: "dailyLimitExceeded" }],
          status: "RESOURCE_EXHAUSTED",
        },
      },
    },
    "429 daily user sending limit": {
      status: 429,
      json: {
        error: {
          code: 429,
          message: "Daily user sending limit exceeded.",
          status: "RESOURCE_EXHAUSTED",
        },
      },
    },
  } as const;

  it.each(Object.entries(refusals))(
    "Confirm a message Gmail refuses for the daily limit (%s) waits for the next try, a password reset still gets its own, and everything goes once one is accepted",
    async (_name, refusal) => {
      const w = await world();
      const asked = () => w.google.calls.filter((c) => c.url === SEND).length;
      w.google.respond(SEND, refusal);
      await w.queue("email-1", [email("pat@example.test")]);

      expect(await w.deliver()).toMatchObject({ failed: 0 });
      expect(asked()).toBe(1);
      expect(await w.send.emailsSentToday(w.db)).toBe(0);

      // Before the next try Gmail isn't asked again.
      w.clock.pinClock(new Date("2027-02-10T20:14:00Z"));
      await w.deliver();
      expect(asked()).toBe(1);

      // At the next quarter hour it is, and is refused once more.
      w.clock.pinClock(new Date("2027-02-10T20:15:00Z"));
      expect(await w.deliver()).toMatchObject({ failed: 0 });
      expect(asked()).toBe(2);
      const rows = await w.outboxRows();
      expect(rows.find((r) => r.key === "email-1")).toMatchObject({
        doneAt: null,
        attempts: 0,
      });

      // While emails wait, a password reset is tried at once. It goes
      // through, so the one that waited goes too, ahead of its next try.
      w.google.respond(SEND, OK);
      w.clock.pinClock(new Date("2027-02-10T20:16:00Z"));
      await w.queue("reset-1", [
        email("sam@example.test", { kind: "password-reset-email" }),
      ]);
      await w.deliver();
      expect(w.sentTo()).toContain("sam@example.test");
      await w.deliver();
      expect(w.sentTo().sort()).toEqual([
        "pat@example.test",
        "sam@example.test",
      ]);
      expect((await w.outboxRows()).every((r) => r.doneAt !== null)).toBe(true);
    },
  );
});

describe("A Gmail outage", () => {
  it("Confirm the email stays in the outbox when Gmail is down and goes out on a later delivery", async () => {
    const w = await world();
    w.google.respond(SEND, { status: 503, json: { error: { code: 503 } } });
    await w.queue("email-1", [email("pat@example.test")]);

    const down = await w.deliver();
    expect(down).toMatchObject({ processed: 0, failed: 1 });
    const rows = await w.outboxRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].doneAt).toBeNull();
    expect(await w.send.emailsSentToday(w.db)).toBe(0);

    w.google.respond(SEND, OK);
    const up = await w.deliver();
    expect(up).toMatchObject({ processed: 1, failed: 0 });
    expect(w.sentTo()).toEqual(["pat@example.test"]);
    expect((await w.outboxRows())[0].doneAt).not.toBeNull();
    expect(await w.send.emailsSentToday(w.db)).toBe(1);
  });
});
