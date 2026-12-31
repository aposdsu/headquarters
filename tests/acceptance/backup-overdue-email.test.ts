// Acceptance tests for the overdue-backup email. Vitest integration tests
// (PGlite) with Gmail faked (fake-google.ts). Only the database is used: no
// backup secrets, bucket or tools. Project modules are loaded with load() so a
// missing module fails only the test that needs it. The email wording is the
// Designer's, so tests look only at who is emailed and that the text names the
// newest backup's date, or says there is no backup.
//
// The email ships behind the feature switch "backup-overdue-email" (state in the
// feature_switch table; with no row it is off in production and on elsewhere).
// Error tracking is reported either way.
//
// The interface these tests build to:
//   server/backups.ts
//     checkBackupAge(errors)({ db, qstash }): unchanged signature. Still
//       reports an overdue backup to error tracking, and now also queues
//       outbox work (never calling Gmail itself) for one email to each of:
//       every system admin, and the chapter setting
//       `advisorEmail` (skipped when unset). Overdue means the newest backup
//       finished more than 48 hours ago, or there is none. At most one email
//       per recipient per chapter-local day while overdue; a new day while
//       still overdue sends again.
//     backupOverdueHandlers({ google?: GoogleDeps }): Handlers
//       The outbox handlers for that work, handed to processOutbox(). They
//       send through server/email/send.ts sendEmails(), passing `google`.
//   server/jobs/handlers.ts wires `...backupOverdueHandlers()` into `handlers`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { featureSource, jobWorkSource } from "./job-work-source.ts";
import { accountSetting } from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
const savedEnv = {
  VERCEL_ENV: process.env.VERCEL_ENV,
  APP_SWITCHES: process.env.APP_SWITCHES,
};
afterEach(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const ADMIN = "sysadmin@example.test";
const ADVISOR = "advisor@example.test";
const OTHER = "someone-else@example.test";
const NOW = new Date("2027-02-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const BOTH = [ADMIN, ADVISOR].sort();

// --- reading what Gmail got --------------------------------------------------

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
function splitHead(raw: string) {
  const i = raw.search(/\r?\n\r?\n/);
  return {
    head: raw.slice(0, i).replace(/\r?\n[ \t]+/g, " "),
    body: raw.slice(i).replace(/^\r?\n\r?\n/, ""),
  };
}
function headers(head: string) {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
function decodeWords(v: string) {
  return v.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, k, t) =>
    k.toLowerCase() === "b"
      ? Buffer.from(t, "base64").toString("utf8")
      : unquote(t.replace(/_/g, " "), "quoted-printable"),
  );
}
/** To address, and the subject and every text part joined as one string. */
function readMessage(rawJson: string) {
  const raw = Buffer.from(
    (JSON.parse(rawJson) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const top = splitHead(raw);
  const h = headers(top.head);
  const texts: string[] = [decodeWords(h.subject ?? "")];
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
      texts.push(unquote(body, head["content-transfer-encoding"] ?? ""));
    }
  };
  walk(h, top.body);
  const to = /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/.exec(h.to ?? "");
  return {
    to: (to?.[1] ?? to?.[2] ?? "").toLowerCase(),
    text: texts.join("\n"),
  };
}

// --- the world ---------------------------------------------------------------

async function world(
  backupAges: number[],
  opts: {
    advisor?: string | null;
    switchState?: "off" | "some" | "everyone" | null;
  } = {},
) {
  // Tests pick the switch themselves, never through the test-only override.
  delete process.env.APP_SWITCHES;
  const clock = await load("@root/server/clock.ts");
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const mod = await load("@root/server/backups.ts");
  clock.pinClock(NOW);
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  for (const [i, h] of backupAges.entries()) {
    await t.client.query(
      "insert into backups (object_key, finished_at) values ($1, $2)",
      [`nightly-${i}.sql.gpg`, hoursAgo(h).toISOString()],
    );
  }
  // Default: the switch is on for everyone; null means no row at all.
  const switchState =
    opts.switchState === undefined ? "everyone" : opts.switchState;
  if (switchState)
    await db
      .insert(s.featureSwitches)
      .values({ name: "backup-overdue-email", state: switchState });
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
    .insert(s.accounts)
    .values({ id: "a2", name: "a2", email: OTHER, emailVerified: true });
  await db
    .insert(s.chapterSettings)
    .values([
      { name: "contactEmail", value: "contact@example.test" },
      ...(opts.advisor === null
        ? []
        : [{ name: "advisorEmail", value: opts.advisor ?? ADVISOR }]),
    ]);

  // Deliberately no backup secrets: only Google's own are present.
  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  const setting = accountSetting("sending", SENDING, "1//0g-refresh-token");
  Object.assign(env, setting);
  // Pages and actions read the server's own environment.
  for (const [name, value] of Object.entries(setting)) vi.stubEnv(name, value);

  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const accepted: string[] = [];
  const gmailFetch = (async (url: string, init?: RequestInit) => {
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) accepted.push(init!.body as string);
    return response;
  }) as typeof globalThis.fetch;

  const reported: unknown[] = [];
  const errors = { captureException: (e: unknown) => void reported.push(e) };
  const handlers = mod.backupOverdueHandlers({
    google: { fetch: gmailFetch, sleep: async () => {}, env },
  });

  return {
    db,
    s,
    reported,
    /** The sweep's backup check at `at`, then the outbox delivers its work. */
    async sweep(at: string = NOW.toISOString()) {
      clock.pinClock(new Date(at));
      await mod.checkBackupAge(errors)({ db, qstash: null });
      await outbox.processOutbox(db, handlers);
    },
    /** The check alone, without delivering. */
    async check() {
      await mod.checkBackupAge(errors)({ db, qstash: null });
    },
    outboxRows: async () => (await db.select().from(s.outbox)).length,
    sent: () => accepted.map(readMessage),
    sentTo: () => accepted.map((b) => readMessage(b).to).sort(),
  };
}

// The newest backup in these tests finished Feb 8 01:00 UTC (59 hours before NOW).
const FEB_8 = /Feb(ruary)?\.?\s+8\b|\b8\s+Feb|2027-02-08|02\/08\/2027/i;

describe("Overdue backup email", () => {
  it("Confirm a switch set to off queues nothing but the overdue backup is still reported", async () => {
    const w = await world([59], { switchState: "off" });
    await w.sweep();
    expect(w.sent()).toHaveLength(0);
    expect(await w.outboxRows()).toBe(0);
    expect(w.reported).toHaveLength(1);
  });

  it("Confirm a switch set to everyone emails the system admin and the advisor", async () => {
    const w = await world([59], { switchState: "everyone" });
    await w.sweep();
    expect(w.sentTo()).toEqual(BOTH);
  });

  it("Confirm the email calls the app by its name, in its subject and its words", async () => {
    const w = await world([59], { switchState: "everyone" });
    await w.sweep();
    expect(w.sent()).toHaveLength(2);
    // The text read here starts with the subject.
    for (const m of w.sent()) {
      const text = m.text.replace(/&#39;|&#x27;|&apos;/gi, "'");
      expect(text).toContain(
        "Chapter App's nightly database backup is overdue",
      );
      expect(text).toContain(
        "Chapter App's newest database backup finished on",
      );
    }
  });

  it("Confirm with no switch row nothing is queued in production, and the email goes out elsewhere", async () => {
    process.env.VERCEL_ENV = "production";
    const prod = await world([59], { switchState: null });
    await prod.sweep();
    expect(prod.sent()).toHaveLength(0);
    expect(await prod.outboxRows()).toBe(0);
    expect(prod.reported).toHaveLength(1);

    process.env.VERCEL_ENV = "preview";
    const other = await world([59], { switchState: null });
    await other.sweep();
    expect(other.sentTo()).toEqual(BOTH);
  });

  it("Confirm the feature list names the backup-overdue-email switch", async () => {
    const src = featureSource("backup-overdue-email");
    expect(src).toMatch(/backup-overdue-email/);
  });

  it("Confirm a newest backup older than 48 hours emails the system admin and the advisor with its date", async () => {
    const w = await world([59, 100]);
    await w.sweep();
    expect(w.sentTo()).toEqual(BOTH);
    for (const m of w.sent()) expect(m.text).toMatch(FEB_8);
  });

  it("Confirm the overdue backup is still reported to error tracking once", async () => {
    const w = await world([59]);
    await w.sweep();
    expect(w.reported).toHaveLength(1);
  });

  it("Confirm nobody who isn't the system admin or the advisor is emailed", async () => {
    const w = await world([59]);
    await w.sweep();
    expect(w.sentTo()).not.toContain(OTHER);
  });

  it("Confirm no backup at all emails the system admin and the advisor saying there is no backup", async () => {
    const w = await world([]);
    await w.sweep();
    expect(w.sentTo()).toEqual(BOTH);
    for (const m of w.sent()) expect(m.text).toMatch(/no backup/i);
  });

  it("Confirm only the system admin is emailed when no advisor email is set", async () => {
    const w = await world([59], { advisor: null });
    await w.sweep();
    expect(w.sentTo()).toEqual([ADMIN]);
  });

  it("Confirm a newest backup under 48 hours old emails nobody and queues nothing", async () => {
    const w = await world([47, 200]);
    await w.sweep();
    expect(w.sent()).toHaveLength(0);
    expect(await w.outboxRows()).toBe(0);
  });

  it("Confirm a newest backup exactly 48 hours old emails nobody and queues nothing", async () => {
    const w = await world([48]);
    await w.sweep();
    expect(w.sent()).toHaveLength(0);
    expect(await w.outboxRows()).toBe(0);
  });

  it("Confirm an old backup does not matter when a newer one is recent", async () => {
    const w = await world([200, 2]);
    await w.sweep();
    expect(w.sent()).toHaveLength(0);
  });

  it("Confirm the check only queues work and sends nothing itself", async () => {
    const w = await world([59]);
    await w.check();
    expect(w.sent()).toHaveLength(0);
    expect(await w.outboxRows()).toBeGreaterThan(0);
  });

  it("Confirm a repeated sweep on the same day does not email again", async () => {
    const w = await world([59]);
    await w.sweep("2027-02-10T06:00:00Z");
    expect(w.sent()).toHaveLength(2);
    await w.sweep("2027-02-10T06:00:00Z");
    await w.sweep("2027-02-10T18:00:00Z");
    expect(w.sent()).toHaveLength(2);
  });

  it("Confirm a new day while the backup is still overdue emails again", async () => {
    const w = await world([59]);
    await w.sweep("2027-02-10T12:00:00Z");
    expect(w.sent()).toHaveLength(2);
    await w.sweep("2027-02-11T12:00:00Z");
    expect(w.sentTo()).toEqual([...BOTH, ...BOTH].sort());
  });

  it("Confirm the real daily sweep is wired to the overdue email's handlers", async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    expect(Object.keys(handlers).length).toBeGreaterThan(0);
    const src = jobWorkSource();
    expect(src).toMatch(/backupOverdueHandlers\s*\(/);
  });
});
