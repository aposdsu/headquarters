// Acceptance tests for the bell and the notifications page, the
// server side (Vitest, PGlite). The screens are in notifications-*.spec.ts.
//
// The interface these tests build to:
//   server/features/list.ts            a `notifications` switch, paths ["/notifications"]
//   server/db/schema.ts                tables `notifications` (member_id, read_at, created_at...)
//                                      and `notification_seen` (member_id, seen_at)
//   server/notifications/send.ts       sendNotification(tx, NewNotification): { id, created }
//   server/notifications/email.ts      createNotificationEmailHandler(deps?: GoogleDeps),
//                                      registered as "notification-email" in server/jobs/handlers.ts
//   server/actions/notifications.ts    markNotificationsRead({ ids }), actOnNotification({ id, action })
//   server/notifications/retention.ts  deleteOldNotifications(db), one of `dailyTasks`
//
// Choosing push and email. A member chooses them per setting kind (the ids in
// SETTINGS below), each of which covers one or more notification `kind`s:
//   server/notifications/preferences.ts  loadChoices(db, memberId)
//       -> Record<settingKindId, { push: boolean; email: boolean }>, defaults applied
//   server/actions/notification-settings.ts
//       setNotificationChoice(db, actor, { kind: settingKindId, channel: "push" | "email", on })
//         (any member, behind `notifications`)
//       unsubscribeEmails(db, { token }) and resubscribeEmails(db, { token })
//         -> { ok: true, data: { kind: settingKindId } } | { ok: false, error }
//         (no actor, and they work whatever the switch says)
//   server/notifications/unsubscribe.ts  unsubscribeToken(memberId, settingKindId,
//       issuedAt?: Date) -> string, signed with BETTER_AUTH_SECRET, valid 12 months
//   The email: List-Unsubscribe is <BETTER_AUTH_URL>/unsubscribe/<token>/one-click,
//   and the footer's "Turn off these emails" goes to <BETTER_AUTH_URL>/unsubscribe/<token>.
// An email is queued only when the member has that kind's email on, and the
// choice is checked again when it's sent.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { jobWorkSource } from "./job-work-source.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { accountSetting } from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
const realUrl = process.env.BETTER_AUTH_URL;
const realSecret = process.env.BETTER_AUTH_SECRET;
const SECRET = "test-secret-0123456789-abcdefghijklmnop";
afterEach(async () => {
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  if (realUrl === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = realUrl;
  if (realSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = realSecret;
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
  process.env.BETTER_AUTH_SECRET = SECRET;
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
    await acceptInvitation(db, m);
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
      kind: "event-moved",
      icon: "clock",
      text: [
        { text: "A spot opened for you at " },
        { text: "Trivia night", bold: true },
        { text: "." },
      ],
      href: "/events",
      ...extra,
    } satisfies Sent) as Promise<{ id: string; created: boolean }>;

  const turnOff = async () => {
    await db
      .insert(s.featureSwitches)
      .values({ name: "notifications", state: "off" })
      .onConflictDoUpdate({
        target: s.featureSwitches.name,
        set: { state: "off" },
      });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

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
    turnOff,
    rows,
    seen,
    outboxRows,
    audits,
  };
}

describe("The feature switch", () => {
  it("Confirm there is a notifications switch for /notifications, and the email and the daily clean-up are registered", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const entry = FEATURES.find(
      (f: { name: string }) => f.name === "notifications",
    );
    expect(entry, "a `notifications` entry in FEATURES").toBeTruthy();
    expect(entry.paths).toContain("/notifications");

    const handlers = jobWorkSource();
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
          kind: "task-due",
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
      senderName: null,
    },
  );
  expect(changed.ok).toBe(true);
  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    BETTER_AUTH_URL: APP_URL,
    BETTER_AUTH_SECRET: SECRET,
  };
  const setting = accountSetting(
    "sending",
    "notifications@example.test",
    "1//0g-refresh-token",
  );
  Object.assign(env, setting);
  // Pages and actions read the server's own environment.
  for (const [name, value] of Object.entries(setting)) vi.stubEnv(name, value);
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
  it("Confirm the email has the given subject, the In HQ text as one paragraph, an Open in APO App link to the open address, and a plain text part", async () => {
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
    expect(html.text).toContain("Open in APO App");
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

describe("markNotificationsRead", () => {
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

    const off = await world();
    const n = await off.sendTo(off.ana.memberId);
    await off.turnOff();
    expect(
      await markNotificationsRead(off.db, off.ana, { ids: [n.id] }),
    ).toEqual({ ok: false, error: "not-found" });
    expect((await off.rows())[0].read_at).toBeNull();
    expect(await off.seen(off.ana.memberId)).toHaveLength(0);
  });
});

describe("actOnNotification", () => {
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

    for (const action of ["decline-spot", "accept-spot"] as const) {
      const again = await actOnNotification(w.db, w.ana, { id: n.id, action });
      expect(again.ok, action).toBe(false);
      expect(["invalid-input", "not-found"]).toContain(again.error);
      expect(await w.audits()).toBe(before + 1);
    }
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

    const off = await world();
    const m = await off.sendTo(off.ana.memberId, { actions: ["mark-done"] });
    await off.turnOff();
    expect(
      await actOnNotification(off.db, off.ana, {
        id: m.id,
        action: "mark-done",
      }),
    ).toEqual({ ok: false, error: "not-found" });
    expect((await off.rows())[0].read_at).toBeNull();
  });
});

describe("Keeping 12 months", () => {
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

// --- choosing push and email -------------------------------------------------------

// Each setting kind: what push and email start as, and the notification kinds it covers.
const SETTINGS: Record<
  string,
  { push: boolean; email: boolean; kinds: string[] }
> = Object.fromEntries(
  (
    [
      ["event-changed", true, true, ["event-moved"]],
      ["event-cancelled", true, true, ["event-cancelled"]],
      ["event-deleted", true, true, ["event-deleted"]],
      ["sign-up", true, false, ["sign-up-confirmed", "spot-opened"]],
      ["event-reminder", true, true, ["event-reminder"]],
      [
        "suggestion-answered",
        true,
        true,
        ["suggestion-approved", "suggestion-declined"],
      ],
      [
        "credit",
        false,
        false,
        [
          "attendance-approved",
          "attendance-rejected",
          "attendance-excused",
          "credit-added",
          "credit-removed",
        ],
      ],
      ["behind", true, true, ["falling-behind"]],
      ["task-added", true, false, ["task-added"]],
      ["task-due", true, true, ["task-due", "task-overdue"]],
      [
        "form-answered",
        true,
        false,
        ["form-approved", "form-sent-back", "form-reopened"],
      ],
      ["dues", true, true, ["dues", "late-fee"]],
      ["store-order", false, true, ["store-order-paid"]],
      ["announcement", false, false, ["announcement"]],
      ["minutes", false, false, ["minutes-posted", "minutes-updated"]],
      ["file-added", false, false, ["file-added"]],
      ["file-broken", true, true, ["file-stopped-opening"]],
      ["event-to-close", true, false, ["event-to-close"]],
      ["form-to-approve", true, false, ["form-to-approve"]],
      ["event-suggested", true, false, ["event-suggested"]],
      ["message-reported", true, true, ["message-reported"]],
      ["paid-more-than-owed", true, true, ["paid-more-than-owed"]],
    ] as [string, boolean, boolean, string[]][]
  ).map(([id, push, email, kinds]) => [id, { push, email, kinds }]),
);
const CHANNELS = ["push", "email"] as const;

type Choices = Record<string, { push: boolean; email: boolean }>;
type World = Awaited<ReturnType<typeof world>>;

const choices = async (w: World, memberId: string): Promise<Choices> =>
  (await load("@root/server/notifications/preferences.ts")).loadChoices(
    w.db,
    memberId,
  );

async function choose(
  w: World,
  actor: { memberId: string } | null,
  kind: string,
  channel: string,
  on: unknown,
) {
  const { setNotificationChoice } = await load(
    "@root/server/actions/notification-settings.ts",
  );
  return setNotificationChoice(w.db, actor, { kind, channel, on });
}

/** Sends one notification of this kind that asks for an email, and says whether one was queued. */
async function emailQueuedFor(w: World, memberId: string, kind: string) {
  const { id } = await w.sendTo(memberId, {
    kind,
    email: { subject: "Something happened" },
  });
  return (await w.outboxRows()).some(
    (r: { key: string }) => r.key === `notification-email:${id}`,
  );
}

describe("Choosing push and email for each kind", () => {
  it("Confirm the last row, under For officers, is a member paying more than they owe, shown with the dues feature to people with Manage dues and fees", async () => {
    const { SETTING_KINDS } = await load("@root/server/notifications/kinds.ts");
    expect(SETTING_KINDS.at(-1)).toMatchObject({
      id: "paid-more-than-owed",
      group: "officers",
      label: "A member has paid more than they owe",
      push: true,
      email: true,
      feature: "dues",
      permission: "manage-dues-and-fees",
    });
  });

  it("Confirm a member who has chosen nothing has every kind's starting push and email", async () => {
    const w = await world();
    const mine = await choices(w, w.ana.memberId);
    for (const [id, { push, email }] of Object.entries(SETTINGS))
      expect(mine[id], id).toEqual({ push, email });
  });

  it("Confirm every kind, cancellations and money included, can have push and email turned off and on again, saved for that member alone", async () => {
    const w = await world();
    for (const [id, start] of Object.entries(SETTINGS)) {
      for (const channel of CHANNELS) {
        const other = channel === "push" ? "email" : "push";
        for (const on of [false, true]) {
          expect(
            await choose(w, w.ana, id, channel, on),
            `${id} ${channel} ${on}`,
          ).toMatchObject({ ok: true });
          const saved = (await choices(w, w.ana.memberId))[id];
          expect(saved[channel], `${id} ${channel}`).toBe(on);
          // Push was switched off and on again before email is touched.
          expect(saved[other], `${id} ${other} is left alone`).toBe(
            channel === "push" ? start.email : true,
          );
        }
      }
    }
    const his = await choices(w, w.ben.memberId);
    for (const [id, { push, email }] of Object.entries(SETTINGS))
      expect(his[id], id).toEqual({ push, email });
  });

  it("Confirm saving a choice writes one audit entry, and is refused for an unknown kind or channel, when signed out and while notifications are off", async () => {
    const w = await world();
    const before = await w.audits();
    expect(await choose(w, w.ana, "dues", "email", false)).toMatchObject({
      ok: true,
    });
    expect(await w.audits()).toBe(before + 1);

    for (const [kind, channel, on] of [
      ["no-such-kind", "email", false],
      ["dues", "sms", false],
      ["dues", "email", "no"],
    ] as const)
      expect(await choose(w, w.ana, kind, channel, on)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
    expect(await choose(w, null, "dues", "email", true)).toEqual({
      ok: false,
      error: "not-signed-in",
    });
    expect(await w.audits()).toBe(before + 1);
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(false);

    const off = await world({ switchOff: true });
    expect(await choose(off, off.ana, "dues", "email", false)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect((await choices(off, off.ana.memberId)).dues.email).toBe(true);
  });
});

describe("A kind turned off for email", () => {
  it("Confirm with email off everything still shows in HQ and nothing is emailed, and turning one kind on emails everything it covers", async () => {
    const w = await world();
    for (const id of Object.keys(SETTINGS))
      await choose(w, w.ana, id, "email", false);
    const all = Object.values(SETTINGS).flatMap((s) => s.kinds);
    for (const kind of all)
      expect(await emailQueuedFor(w, w.ana.memberId, kind), kind).toBe(false);
    expect(await w.rows()).toHaveLength(all.length);

    // Only one kind is on at a time, so a notification filed under the wrong
    // setting shows up.
    for (const [id, { kinds }] of Object.entries(SETTINGS)) {
      await choose(w, w.ana, id, "email", true);
      for (const kind of kinds)
        expect(await emailQueuedFor(w, w.ana.memberId, kind), kind).toBe(true);
      await choose(w, w.ana, id, "email", false);
    }
  });

  it("Confirm with nothing chosen, only the kinds that start with email on are emailed", async () => {
    const w = await world();
    for (const { email, kinds } of Object.values(SETTINGS))
      for (const kind of kinds)
        expect(await emailQueuedFor(w, w.ana.memberId, kind), kind).toBe(email);
  });

  it("Confirm an email queued before the member turned that kind off is not sent", async () => {
    const w = await emailWorld();
    await w.sendTo(w.ana.memberId, {
      kind: "event-cancelled",
      email: { subject: "Cancelled" },
    });
    expect(await w.outboxRows()).toHaveLength(1);
    await choose(w, w.ana, "event-cancelled", "email", false);

    expect(await w.deliver()).toMatchObject({ failed: 0 });
    expect(w.accepted()).toHaveLength(0);
    expect((await w.outboxRows())[0].done_at).not.toBeNull();
    expect(await w.rows()).toHaveLength(1);
  });
});

// --- unsubscribing -----------------------------------------------------------------

async function unsubscribing() {
  const actions = await load("@root/server/actions/notification-settings.ts");
  const { unsubscribeToken } = await load(
    "@root/server/notifications/unsubscribe.ts",
  );
  return {
    unsubscribe: (w: World, token: string) =>
      actions.unsubscribeEmails(w.db, { token }),
    resubscribe: (w: World, token: string) =>
      actions.resubscribeEmails(w.db, { token }),
    token: unsubscribeToken as (
      memberId: string,
      kind: string,
      issuedAt?: Date,
    ) => string,
  };
}

/** The token with one character changed, well inside it (negative counts from the end). */
function changed(token: string, at: number) {
  const i = at < 0 ? token.length + at : at;
  return (
    token.slice(0, i) + (token[i] === "A" ? "B" : "A") + token.slice(i + 1)
  );
}

describe("The unsubscribe link in a notification email", () => {
  it("Confirm the link in an email turns that kind's email off, and only that, and undoing it turns it back on", async () => {
    const w = await emailWorld();
    const u = await unsubscribing();
    await w.sendTo(w.ana.memberId, {
      kind: "event-cancelled",
      email: { subject: "Cancelled: Trivia night" },
    });
    await w.deliver();

    const [message] = w.accepted();
    const base = `${APP_URL}/unsubscribe/`;
    expect(message.h["list-unsubscribe-post"]).toBe(
      "List-Unsubscribe=One-Click",
    );
    const header = /<([^>]+)>/.exec(message.h["list-unsubscribe"] ?? "")?.[1];
    expect(header, "the List-Unsubscribe header").toBeTruthy();
    expect(header!.startsWith(base), header).toBe(true);
    expect(header!.endsWith("/one-click"), header).toBe(true);
    const oneClick = header!.slice(base.length, -"/one-click".length);

    const part = (type: string) =>
      message.parts.find((p: { type: string }) => p.type === type)!
        .text as string;
    const html = part("text/html");
    const page =
      /<a\s[^>]*href="([^"]+)"[^>]*>\s*Turn off these emails\s*<\/a>/.exec(
        html,
      )?.[1];
    expect(page, 'the "Turn off these emails" link').toBeTruthy();
    expect(page!.startsWith(base), page).toBe(true);
    const token = page!.slice(base.length);
    expect(token).not.toContain("/");
    expect(part("text/plain")).toContain(page!);
    expect(html).toMatch(
      /<a\s[^>]*href="https:\/\/hq\.example\.test\/settings\/notifications(\?[^"]*)?"/,
    );

    expect(await u.unsubscribe(w, token)).toMatchObject({
      ok: true,
      data: { kind: "event-cancelled" },
    });
    const mine = await choices(w, w.ana.memberId);
    expect(mine["event-cancelled"]).toEqual({ push: true, email: false });
    expect(mine["event-changed"]).toEqual({ push: true, email: true });
    expect((await choices(w, w.ben.memberId))["event-cancelled"].email).toBe(
      true,
    );
    expect(await emailQueuedFor(w, w.ana.memberId, "event-cancelled")).toBe(
      false,
    );

    expect(await u.resubscribe(w, oneClick)).toMatchObject({
      ok: true,
      data: { kind: "event-cancelled" },
    });
    expect((await choices(w, w.ana.memberId))["event-cancelled"].email).toBe(
      true,
    );
  });

  it("Confirm an unsubscribe link works for 12 months and not after", async () => {
    const w = await world();
    const u = await unsubscribing();
    const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

    const old = u.token(w.ana.memberId, "dues", ago(400));
    expect((await u.unsubscribe(w, old)).ok).toBe(false);
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(true);

    const recent = u.token(w.ana.memberId, "dues", ago(330));
    expect((await u.unsubscribe(w, recent)).ok).toBe(true);
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(false);
    expect((await u.resubscribe(w, old)).ok).toBe(false);
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(false);
  });

  it("Confirm a changed or made-up unsubscribe link is refused and changes nothing", async () => {
    const w = await world();
    const u = await unsubscribing();
    const real = u.token(w.ana.memberId, "dues");
    process.env.BETTER_AUTH_SECRET = "another-secret-0123456789-abcdefghij";
    const forged = u.token(w.ana.memberId, "dues");
    process.env.BETTER_AUTH_SECRET = SECRET;
    const bad = [
      changed(real, 0),
      changed(real, -10),
      real.slice(0, -10),
      forged,
      "not-a-link",
      "",
    ];

    for (const token of bad)
      expect((await u.unsubscribe(w, token)).ok, token).toBe(false);
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(true);

    expect((await u.unsubscribe(w, real)).ok).toBe(true);
    for (const token of bad)
      expect((await u.resubscribe(w, token)).ok, token).toBe(false);
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(false);
  });

  it("Confirm an unsubscribe link still works while notifications are switched off", async () => {
    const w = await world({ switchOff: true });
    const u = await unsubscribing();
    const token = u.token(w.ana.memberId, "dues");
    expect(await u.unsubscribe(w, token)).toMatchObject({
      ok: true,
      data: { kind: "dues" },
    });
    expect((await choices(w, w.ana.memberId)).dues.email).toBe(false);
  });
});
