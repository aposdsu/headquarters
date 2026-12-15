import { randomBytes } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { changeMemberEmail } from "@/server/actions/members.ts";
import { admins, members } from "@/server/db/schema.ts";
import {
  createBounceCheckTask,
  isEmailBouncing,
  readBounces,
} from "@/server/email/bounces.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { createFakeGoogle } from "../acceptance/29-fake-google.ts";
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

const notice = (subject: string, body: string) => ({
  payload: {
    headers: [{ name: "Subject", value: subject }],
    parts: [
      {
        mimeType: "text/plain",
        body: { data: Buffer.from(body).toString("base64url") },
      },
    ],
  },
});

/** Gmail's list (pages by token) and message answers, on top of fake tokens. */
function mailbox(
  w: { google: ReturnType<typeof createFakeGoogle> },
  pages: Record<string, { messages: { id: string }[]; nextPageToken?: string }>,
  messages: Record<string, unknown>,
) {
  return (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (!url.startsWith(BASE)) return w.google.fetch(url, init);
    const body = u.pathname.endsWith("/messages")
      ? pages[u.searchParams.get("pageToken") ?? ""]
      : messages[u.pathname.split("/").pop()!];
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

it("reads every page of the list and takes the address from the body when the header is missing", async () => {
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
        a: notice(
          "Delivery Status Notification (Failure)",
          "Your message wasn't delivered to Pat@Example.test. because it bounced",
        ),
        b: notice(
          "Mail delivery failed",
          "Final-Recipient: rfc822; sam@example.test\n",
        ),
      },
    ),
  };
  await readBounces(t.db, deps);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(true);
  expect(await isEmailBouncing(t.db, w.sam.id)).toBe(true);
});

it("ignores a delay notice, which says Gmail is still trying", async () => {
  const w = await setup();
  await w.connect();
  const deps = {
    ...w.deps,
    fetch: mailbox(
      w,
      { "": { messages: [{ id: "d" }] } },
      {
        d: notice(
          "Delivery Status Notification (Delay)",
          "Delivery incomplete: pat@example.test",
        ),
      },
    ),
  };
  await readBounces(t.db, deps);
  expect(await isEmailBouncing(t.db, w.pat.id)).toBe(false);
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
