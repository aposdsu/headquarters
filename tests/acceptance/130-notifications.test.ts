// Acceptance tests for ticket #130 (the bell and the notifications page), the
// server side (Vitest, PGlite). The screens are in 130-*.spec.ts. Words come
// from DESIGN.md > Components > Bell and notifications and Notification wording
// (2026-12-09), which is newer than the ticket's text; see the specs' headers.
//
// The interface these tests build to (decided in the hand-off):
//   server/features/list.ts            a `notifications` switch, paths ["/notifications"]
//   server/db/schema.ts                tables `notifications` (member_id, read_at, created_at...)
//                                      and `notification_seen` (member_id, seen_at)
//   server/notifications/send.ts       sendNotification(tx, NewNotification): { id, created }
//   server/notifications/email.ts      createNotificationEmailHandler(deps?: GoogleDeps),
//                                      registered as "notification-email" in server/jobs/handlers.ts
//   server/actions/notifications.ts    markNotificationsRead({ ids }), actOnNotification({ id, action })
//   server/notifications/retention.ts  deleteOldNotifications(db), one of `dailyTasks`
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeGoogle } from "./29-fake-google.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
const realUrl = process.env.BETTER_AUTH_URL;
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  if (realUrl === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = realUrl;
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-02-10T20:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const APP_URL = "https://hq.example.test";

type Row = {
  id: string;
  member_id: string;
  read_at: Date | null;
  created_at: Date;
};

type Sent = {
  key: string;
  memberId: string;
  category: string;
  kind: string;
  icon: string;
  text: { text: string; bold?: boolean }[];
  href: string | null;
  actions?: string[];
  email?: { subject: string };
  createdAt?: Date;
};

async function world(options: { switchOff?: boolean } = {}) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  process.env.BETTER_AUTH_URL = APP_URL;
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  if (options.switchOff)
    await db
      .insert(s.featureSwitches)
      .values({ name: "notifications", state: "off" });

  const makeMember = async (name: string) => {
    const [m] = await db
      .insert(s.members)
      .values({
        firstName: name,
        lastName: "Tester",
        email: `${name.toLowerCase()}@example.test`,
      })
      .returning();
    return { memberId: m.id as string };
  };
  const ana = await makeMember("Ana");
  const ben = await makeMember("Ben");

  const { sendNotification } = await load("@root/server/notifications/send.ts");
  const sendTo = (memberId: string, extra: Partial<Sent> = {}) =>
    sendNotification(db, {
      key: `k-${randomUUID()}`,
      memberId,
      category: "events",
      kind: "spot-opened",
      icon: "clock",
      text: [
        { text: "A spot opened for you at " },
        { text: "Trivia night", bold: true },
        { text: "." },
      ],
      href: "/events",
      ...extra,
    } satisfies Sent) as Promise<{ id: string; created: boolean }>;

  const rows = async () =>
    (
      await t.client.query(
        "select id, member_id, read_at, created_at from notifications order by created_at",
      )
    ).rows as {
      id: string;
      member_id: string;
      read_at: Date | null;
      created_at: Date;
    }[];
  const seen = async (memberId: string) =>
    (
      await t.client.query(
        "select seen_at from notification_seen where member_id = $1",
        [memberId],
      )
    ).rows as { seen_at: Date }[];
  const outboxRows = async () =>
    (await t.client.query("select key, kind, done_at from outbox")).rows as {
      key: string;
      kind: string;
      done_at: Date | null;
    }[];
  const audits = async () =>
    Number(
      (await t.client.query("select count(*)::int as n from audit_log")).rows[0]
        .n,
    );
  return {
    ...t,
    db,
    s,
    clock,
    ana,
    ben,
    sendTo,
    rows,
    seen,
    outboxRows,
    audits,
  };
}

describe("The feature switch (criterion 16)", () => {
  it("Confirm there is a notifications switch for /notifications, and the email and the daily clean-up are registered", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const entry = FEATURES.find(
      (f: { name: string }) => f.name === "notifications",
    );
    expect(entry, "a `notifications` entry in FEATURES").toBeTruthy();
    expect(entry.paths).toContain("/notifications");

    const handlers = await readFile(
      new URL("../../server/jobs/handlers.ts", import.meta.url),
      "utf8",
    );
    expect(handlers).toContain('"notification-email"');
    expect(handlers).toContain("deleteOldNotifications");
  });
});

describe("Sending a notification (the send function)", () => {
  it("Confirm sending a notification makes one row for the member, and sending the same key again makes no second one", async () => {
    const w = await world();
    const first = await w.sendTo(w.ana.memberId, { key: "same" });
    expect(first.created).toBe(true);
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    const again = await w.sendTo(w.ana.memberId, { key: "same" });
    expect(again).toEqual({ id: first.id, created: false });
    const rows = await w.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first.id, member_id: w.ana.memberId });
    expect(rows[0].read_at).toBeNull();
  });

  it("Confirm a notification is created now by default, and at the given time when one is given", async () => {
    const w = await world();
    const old = new Date(NOW.getTime() - 400 * DAY);
    await w.sendTo(w.ana.memberId, { createdAt: old });
    await w.sendTo(w.ana.memberId);
    const times = (await w.rows()).map((r: Row) =>
      new Date(r.created_at).getTime(),
    );
    expect(times).toEqual([old.getTime(), NOW.getTime()]);
  });

  it("Confirm an email is queued through the outbox with the notification, once, and not at all without one", async () => {
    const w = await world();
    const plain = await w.sendTo(w.ana.memberId);
    expect(await w.outboxRows()).toHaveLength(0);
    expect(plain.created).toBe(true);

    const withEmail = await w.sendTo(w.ana.memberId, {
      key: "mail",
      email: { subject: "A spot opened for you at Trivia night" },
    });
    await w.sendTo(w.ana.memberId, {
      key: "mail",
      email: { subject: "A spot opened for you at Trivia night" },
    });
    const queued = await w.outboxRows();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      kind: "notification-email",
      key: `notification-email:${withEmail.id}`,
    });
  });

  it("Confirm the notification and its email are in one transaction: undoing the transaction undoes both", async () => {
    const w = await world();
    await expect(
      w.db.transaction(async (tx: unknown) => {
        const { sendNotification } = await load(
          "@root/server/notifications/send.ts",
        );
        await sendNotification(tx, {
          key: "undone",
          memberId: w.ana.memberId,
          category: "tasks",
          kind: "task-added",
          icon: "list-checks",
          text: [{ text: "New task." }],
          href: null,
          email: { subject: "New task" },
        });
        throw new Error("undo");
      }),
    ).rejects.toThrow("undo");
    expect(await w.rows()).toHaveLength(0);
    expect(await w.outboxRows()).toHaveLength(0);
  });
});

// --- the email -------------------------------------------------------------------

function parts(raw: string) {
  const unquote = (body: string, encoding: string) => {
    const e = encoding.toLowerCase();
    if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
    if (e === "quoted-printable")
      return body
        .replace(/=\r?\n/g, "")
        .replace(/=([0-9A-F]{2})/gi, (_, h) =>
          String.fromCharCode(parseInt(h, 16)),
        );
    return body;
  };
  const split = (text: string) => {
    const i = text.search(/\r?\n\r?\n/);
    const head = text.slice(0, i).replace(/\r?\n[ \t]+/g, " ");
    const h: Record<string, string> = {};
    for (const line of head.split(/\r?\n/)) {
      const at = line.indexOf(":");
      if (at > 0)
        h[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
    }
    return { h, body: text.slice(i).replace(/^\r?\n\r?\n/, "") };
  };
  const top = split(raw);
  const out: { type: string; text: string }[] = [];
  const walk = (h: Record<string, string>, body: string) => {
    const type = (h["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(h["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = split(chunk.replace(/^\r?\n/, ""));
        walk(p.h, p.body);
      }
    } else
      out.push({
        type: type.split(";")[0].trim(),
        text: unquote(body, h["content-transfer-encoding"] ?? ""),
      });
  };
  walk(top.h, top.body);
  return { h: top.h, parts: out };
}

async function emailWorld() {
  const w = await world();
  const tokens = await load("@root/server/google/tokens.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const { changeChapterSettings } = await load(
    "@root/server/actions/chapter-settings.ts",
  );
  const [admin] = await w.db
    .insert(w.s.members)
    .values({ firstName: "Ad", lastName: "Min", email: "admin@example.test" })
    .returning();
  await w.db.insert(w.s.admins).values({ memberId: admin.id });
  const changed = await changeChapterSettings(
    w.db,
    { memberId: admin.id },
    {
      name: "APO",
      contactEmail: "contact@example.test",
      sendingEmail: "notifications@example.test",
      senderName: null,
    },
  );
  expect(changed.ok).toBe(true);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    BETTER_AUTH_URL: APP_URL,
  };
  await tokens.saveGoogleConnection(
    w.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const { createNotificationEmailHandler } = await load(
    "@root/server/notifications/email.ts",
  );
  const handler = createNotificationEmailHandler({
    fetch: google.fetch,
    sleep: async () => {},
    env,
  });
  const deliver = () =>
    outbox.processOutbox(w.db, { "notification-email": handler }) as Promise<{
      processed: number;
      failed: number;
    }>;
  const accepted = () =>
    google.calls
      .filter((c) => c.url === SEND && c.body)
      .map((c) =>
        parts(
          Buffer.from(
            (JSON.parse(c.body!) as { raw: string }).raw,
            "base64url",
          ).toString("utf8"),
        ),
      );
  return { ...w, google, deliver, accepted };
}

describe("The notification email (the send function and the email handler)", () => {
  it("Confirm the email has the given subject, the In HQ text as one paragraph, an Open in APO HQ link to the open address, and a plain text part", async () => {
    const w = await emailWorld();
    const { id } = await w.sendTo(w.ana.memberId, {
      email: { subject: "A spot opened for you at Trivia night" },
    });
    expect(await w.deliver()).toMatchObject({ processed: 1, failed: 0 });

    const [message] = w.accepted();
    expect(message.h.to).toContain("ana@example.test");
    expect(message.h.subject).toBe("A spot opened for you at Trivia night");
    const plain = message.parts.find(
      (p: { type: string }) => p.type === "text/plain",
    )!;
    const html = message.parts.find(
      (p: { type: string }) => p.type === "text/html",
    )!;
    const link = `${APP_URL}/notifications/open/${id}`;
    expect(plain.text).toContain("A spot opened for you at Trivia night.");
    expect(plain.text).toContain(link);
    expect(html.text).toContain("Open in APO HQ");
    expect(html.text).toContain(link);
    expect(html.text).toContain("A spot opened for you at");
    expect(html.text).toContain("Trivia night");
    expect((await w.outboxRows())[0].done_at).not.toBeNull();
  });

  it("Confirm a row that is delivered again (a retry after a crash) sends the email once", async () => {
    const w = await emailWorld();
    await w.sendTo(w.ana.memberId, { email: { subject: "Once" } });
    await w.deliver();
    // Forget that the row was done, as if the delivery died before saying so.
    await w.client.query("update outbox set done_at = null, done_steps = '{}'");
    await w.deliver();
    expect(w.accepted()).toHaveLength(1);
  });

  it("Confirm a Gmail that fails leaves the row pending, and it goes out once Gmail answers", async () => {
    const w = await emailWorld();
    await w.sendTo(w.ana.memberId, { email: { subject: "Retry me" } });
    w.google.respond(SEND, { status: 500, json: {} });
    expect((await w.deliver()).failed).toBe(1);
    expect((await w.outboxRows())[0].done_at).toBeNull();

    w.google.respond(SEND, { status: 200, json: { id: "m2", threadId: "t2" } });
    await w.deliver();
    expect((await w.outboxRows())[0].done_at).not.toBeNull();
    expect(w.accepted().at(-1)!.h.subject).toBe("Retry me");
  });
});

// --- the actions -------------------------------------------------------------------

describe("markNotificationsRead (criterion 3)", () => {
  it("Confirm it marks the member's own listed notifications read, ignores another member's, and records that the member has seen the page", async () => {
    const w = await world();
    const { markNotificationsRead } = await load(
      "@root/server/actions/notifications.ts",
    );
    const mine = await w.sendTo(w.ana.memberId);
    const alsoMine = await w.sendTo(w.ana.memberId);
    const his = await w.sendTo(w.ben.memberId);
    expect(await w.seen(w.ana.memberId)).toHaveLength(0);

    w.clock.pinClock(new Date(NOW.getTime() + HOUR));
    const result = await markNotificationsRead(w.db, w.ana, {
      ids: [mine.id, his.id],
    });
    expect(result).toMatchObject({ ok: true });
    const byId = new Map<string, Row>(
      (await w.rows()).map((r: Row) => [r.id, r]),
    );
    expect(byId.get(mine.id)!.read_at).not.toBeNull();
    expect(byId.get(alsoMine.id)!.read_at).toBeNull();
    expect(byId.get(his.id)!.read_at).toBeNull();
    const seen = await w.seen(w.ana.memberId);
    expect(seen).toHaveLength(1);
    expect(new Date(seen[0].seen_at).getTime()).toBe(NOW.getTime() + HOUR);
    expect(await w.seen(w.ben.memberId)).toHaveLength(0);
  });

  it("Confirm an empty list still records that the member opened the page, and a later call moves the time forward", async () => {
    const w = await world();
    const { markNotificationsRead } = await load(
      "@root/server/actions/notifications.ts",
    );
    expect(await markNotificationsRead(w.db, w.ana, { ids: [] })).toMatchObject(
      { ok: true },
    );
    expect(await w.seen(w.ana.memberId)).toHaveLength(1);
    w.clock.pinClock(new Date(NOW.getTime() + DAY));
    await markNotificationsRead(w.db, w.ana, { ids: [] });
    const seen = await w.seen(w.ana.memberId);
    expect(seen).toHaveLength(1);
    expect(new Date(seen[0].seen_at).getTime()).toBe(NOW.getTime() + DAY);
  });

  it("Confirm a notification already read keeps the time it was read, and more than 200 ids is refused", async () => {
    const w = await world();
    const { markNotificationsRead } = await load(
      "@root/server/actions/notifications.ts",
    );
    const n = await w.sendTo(w.ana.memberId);
    await markNotificationsRead(w.db, w.ana, { ids: [n.id] });
    const first = (await w.rows())[0].read_at;
    w.clock.pinClock(new Date(NOW.getTime() + DAY));
    await markNotificationsRead(w.db, w.ana, { ids: [n.id] });
    expect(new Date((await w.rows())[0].read_at!).getTime()).toBe(
      new Date(first!).getTime(),
    );
    const tooMany = Array.from({ length: 201 }, () => randomUUID());
    expect(
      await markNotificationsRead(w.db, w.ana, { ids: tooMany }),
    ).toMatchObject({ ok: false, error: "invalid-input" });
    expect(
      await markNotificationsRead(w.db, w.ana, { ids: ["not-a-uuid"] }),
    ).toMatchObject({ ok: false, error: "invalid-input" });
  });

  it("Confirm it writes one audit log entry, answers not-signed-in with no member, and not-found while the feature is off", async () => {
    const w = await world();
    const { markNotificationsRead } = await load(
      "@root/server/actions/notifications.ts",
    );
    const before = await w.audits();
    await markNotificationsRead(w.db, w.ana, { ids: [] });
    expect(await w.audits()).toBe(before + 1);
    expect(await markNotificationsRead(w.db, null, { ids: [] })).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.audits()).toBe(before + 1);

    const off = await world({ switchOff: true });
    const n = await off.sendTo(off.ana.memberId);
    expect(
      await markNotificationsRead(off.db, off.ana, { ids: [n.id] }),
    ).toEqual({ ok: false, error: "not-found" });
    expect((await off.rows())[0].read_at).toBeNull();
    expect(await off.seen(off.ana.memberId)).toHaveLength(0);
  });
});

describe("actOnNotification (criterion 6)", () => {
  const SPOT = ["accept-spot", "decline-spot"] as const;

  it("Confirm using an action marks the notification read, counts as one audit entry, and a second use changes nothing", async () => {
    const w = await world();
    const { actOnNotification } = await load(
      "@root/server/actions/notifications.ts",
    );
    const n = await w.sendTo(w.ana.memberId, { actions: [...SPOT] });
    const before = await w.audits();

    const done = await actOnNotification(w.db, w.ana, {
      id: n.id,
      action: "accept-spot",
    });
    expect(done).toMatchObject({ ok: true });
    expect((await w.rows())[0].read_at).not.toBeNull();
    expect(await w.audits()).toBe(before + 1);

    const again = await actOnNotification(w.db, w.ana, {
      id: n.id,
      action: "decline-spot",
    });
    expect(again.ok).toBe(false);
    expect(["invalid-input", "not-found"]).toContain(again.error);
    expect(await w.audits()).toBe(before + 1);
  });

  it("Confirm an action the notification doesn't list, someone else's notification and an unknown one are refused and change nothing", async () => {
    const w = await world();
    const { actOnNotification } = await load(
      "@root/server/actions/notifications.ts",
    );
    const n = await w.sendTo(w.ana.memberId, { actions: [...SPOT] });
    const before = await w.audits();
    const refusals = await Promise.all([
      actOnNotification(w.db, w.ana, { id: n.id, action: "mark-done" }),
      actOnNotification(w.db, w.ben, { id: n.id, action: "accept-spot" }),
      actOnNotification(w.db, w.ana, {
        id: randomUUID(),
        action: "accept-spot",
      }),
    ]);
    for (const r of refusals) {
      expect(r.ok).toBe(false);
      expect(["invalid-input", "not-found"]).toContain(r.error);
    }
    expect((await w.rows())[0].read_at).toBeNull();
    expect(await w.audits()).toBe(before);
  });

  it("Confirm it answers not-signed-in with no member, and not-found while the feature is off", async () => {
    const w = await world();
    const { actOnNotification } = await load(
      "@root/server/actions/notifications.ts",
    );
    const n = await w.sendTo(w.ana.memberId, { actions: ["mark-done"] });
    expect(
      await actOnNotification(w.db, null, { id: n.id, action: "mark-done" }),
    ).toEqual({ ok: false, error: "not-signed-in" });

    const off = await world({ switchOff: true });
    const m = await off.sendTo(off.ana.memberId, { actions: ["mark-done"] });
    expect(
      await actOnNotification(off.db, off.ana, {
        id: m.id,
        action: "mark-done",
      }),
    ).toEqual({ ok: false, error: "not-found" });
    expect((await off.rows())[0].read_at).toBeNull();
  });
});

describe("Keeping 12 months (criterion 7)", () => {
  it("Confirm the daily clean-up deletes notifications older than 12 months, keeps the rest, and is safe to run twice", async () => {
    const w = await world();
    const { deleteOldNotifications } = await load(
      "@root/server/notifications/retention.ts",
    );
    const keep = await w.sendTo(w.ana.memberId, {
      createdAt: new Date(NOW.getTime() - 330 * DAY),
    });
    await w.sendTo(w.ana.memberId, {
      createdAt: new Date(NOW.getTime() - 400 * DAY),
    });
    await w.sendTo(w.ben.memberId, {
      createdAt: new Date(NOW.getTime() - 500 * DAY),
    });
    const recent = await w.sendTo(w.ben.memberId);

    await deleteOldNotifications(w.db);
    await deleteOldNotifications(w.db);
    expect((await w.rows()).map((r: Row) => r.id).sort()).toEqual(
      [keep.id, recent.id].sort(),
    );
  });
});
