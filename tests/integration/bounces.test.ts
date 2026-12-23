import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { admins, chapterSettings, members } from "@/server/db/schema.ts";
import {
  createBounceCheckTask,
  isEmailBouncing,
  readBounces,
} from "@/server/email/bounces.ts";
import { sendEmails } from "@/server/email/send.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { createFakeGoogle } from "../acceptance/fake-google.ts";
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
  expect(reported).not.toHaveBeenCalled();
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
  const said = String(reported.mock.calls[0]![0]);
  expect(said).toContain("2 delivery failure notices");
  expect(said).not.toContain("@");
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
