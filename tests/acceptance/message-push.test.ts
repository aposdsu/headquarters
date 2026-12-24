// HQ's side of message pushes and the morning email: the route the messages
// service calls, what the service worker shows, the setting, and the email.
// Vitest with PGlite. `web-push`, Google and the messages service are all faked.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";
import { callPath } from "@/lib/messages/contract.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { setNotificationChoice } from "@/server/actions/notification-settings.ts";
import { subscribePush, unsubscribePush } from "@/server/actions/push.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  chapterSettings,
  featureSwitches,
  members,
  pushSubscriptions,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { dailyTasks, handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { sendMember } from "@/server/messages/jobs.ts";
import { SETTING_GROUPS, SETTING_KINDS } from "@/server/notifications/kinds.ts";
import { loadChoices, shownKinds } from "@/server/notifications/preferences.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";
import { createFakeGoogle } from "./fake-google.ts";
import { readMessage } from "./mail-reading.ts";

// A route that must not touch the database finds none.
const app = vi.hoisted(() => ({ db: undefined as unknown, asked: 0 }));
vi.mock("@/server/db/index.ts", () => ({
  getDb: () => {
    app.asked += 1;
    if (!app.db) throw new Error("No database connection here.");
    return app.db;
  },
}));

const sendPush = vi.hoisted(() => vi.fn());
vi.mock("web-push", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    default: { ...(real.default as object), sendNotification: sendPush },
    sendNotification: sendPush,
  };
});

const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

vi.setConfig({ testTimeout: 120_000 });

const ORIGIN = "http://localhost:3000";
const SERVICE = "https://messages.test";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
// 6:00 AM in the chapter's time zone.
const MORNING = new Date("2027-02-10T14:00:00.000Z");
const DAY = 24 * 60 * 60_000;

beforeEach(() => {
  const keys = generateVAPIDKeys();
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("CHAPTER_CONTACT_EMAIL", "contact@example.test");
  vi.stubEnv(
    "GOOGLE_TOKEN_ENCRYPTION_KEY",
    Buffer.alloc(32, 7).toString("base64"),
  );
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_ID", "internal-client-id");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_SECRET", "internal-client-secret");
  sendPush.mockReset();
  sendPush.mockResolvedValue({ statusCode: 201 });
  app.db = undefined;
  app.asked = 0;
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await settled();
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

const endpoint = () => `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
const device = () => ({
  endpoint: endpoint(),
  p256dh: "made-up-key",
  auth: "made-up-auth",
});

describe("The push route", () => {
  async function call(body: string, signature: "good" | "bad" | "none") {
    const path = "/api/messages/push";
    const signed =
      signature === "none"
        ? {}
        : await signCall(
            signature === "good"
              ? STAND_IN_SECRETS
              : { current: "another-made-up-secret-altogether" },
            { method: "POST", path, body },
            now().getTime(),
          );
    const at = "../../app/api/messages/push/route.ts";
    const { POST } = (await import(/* @vite-ignore */ at)) as {
      POST: (request: Request) => Promise<Response>;
    };
    return POST(
      new Request(ORIGIN + path, {
        method: "POST",
        headers: signed as Record<string, string>,
        body,
      }),
    );
  }
  const push = (devices: ReturnType<typeof device>[], chatId: string) => ({
    devices,
    title: "APO App",
    body: "Jordan Lee sent you a message.",
    chatId,
  });

  it("Confirm an unsigned or badly signed call is refused, and a bad body too", async () => {
    const good = JSON.stringify({ pushes: [push([device()], randomUUID())] });
    expect((await call(good, "none")).status).toBe(401);
    expect((await call(good, "bad")).status).toBe(401);
    expect((await call("not json", "good")).status).toBe(400);
    expect((await call('{"pushes":[]}', "good")).status).toBe(400);
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("Confirm every device is pushed without opening the database, and the gone ones are answered", async () => {
    const chatId = randomUUID();
    const devices = Array.from({ length: 4 }, device);
    const [fine, missing, ended, failing] = devices;
    const status = new Map([
      [missing!.endpoint, 404],
      [ended!.endpoint, 410],
      [failing!.endpoint, 500],
    ]);
    sendPush.mockImplementation(async (to: { endpoint: string }) => {
      const statusCode = status.get(to.endpoint);
      if (statusCode)
        throw Object.assign(new Error("refused"), { statusCode, headers: {} });
      return { statusCode: 201 };
    });

    const response = await call(
      JSON.stringify({
        pushes: [push([failing!, missing!, ended!, fine!], chatId)],
      }),
      "good",
    );
    expect(response.status).toBe(200);
    const { gone } = (await response.json()) as { gone: string[] };
    expect(gone.sort()).toEqual([missing!.endpoint, ended!.endpoint].sort());
    expect(app.asked).toBe(0);

    expect(sendPush).toHaveBeenCalledTimes(4);
    const [subscription, payload, options] = sendPush.mock.calls.find(
      (c) => (c[0] as { endpoint: string }).endpoint === fine!.endpoint,
    )!;
    expect(subscription).toEqual({
      endpoint: fine!.endpoint,
      keys: { p256dh: fine!.p256dh, auth: fine!.auth },
    });
    expect(JSON.parse(payload as string)).toEqual({
      title: "APO App",
      body: "Jordan Lee sent you a message.",
      url: `/messages/${chatId}`,
      tag: chatId,
      renotify: true,
    });
    expect(options).toMatchObject({ topic: chatId.replaceAll("-", "") });
    expect((options as { TTL: number }).TTL).toBeGreaterThan(0);
  });
});

describe("The service worker", () => {
  it("Confirm a push that asks to buzz again does, and another is left as it was", async () => {
    const shown: Record<string, unknown>[] = [];
    let listener: ((event: unknown) => void) | undefined;
    const scope: Record<string, unknown> = {
      URL,
      location: new URL("https://hq.example.test/sw.js?v=test"),
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        if (type === "push") listener = fn;
      },
      registration: {
        showNotification: async (_: string, o: Record<string, unknown>) =>
          void shown.push(o),
      },
    };
    scope.self = scope;
    runInContext(readFileSync("public/sw.js", "utf8"), createContext(scope));
    const base = { title: "APO App", body: "Hello", url: "/x", tag: "x" };
    for (const payload of [{ ...base, renotify: true }, base]) {
      let waited: Promise<unknown> | undefined;
      listener!({
        data: { json: () => payload },
        waitUntil: (work: Promise<unknown>) => (waited = work),
      });
      await waited;
    }
    expect(shown[0]).toMatchObject({ tag: "x", renotify: true });
    expect(shown[1]).not.toHaveProperty("renotify");
  });
});

type Unread = {
  memberId: string;
  chats: number;
  from: string[];
  upTo: number;
};

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  app.db = db;
  pinClock(MORNING);
  await db.insert(featureSwitches).values(
    ["messages", "notifications", "push-notifications"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  clearSwitchCache();
  await db.insert(chapterSettings).values([
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  await saveGoogleConnection(db, {
    account: "sending",
    email: "notifications@example.test",
    refreshToken: "1//0g-refresh-token",
    scopes: ["https://www.googleapis.com/auth/gmail.send"],
  });

  /** What the service would answer, and what HQ asked and told it. */
  const service = {
    unread: [] as Unread[],
    down: false,
    asked: [] as string[][],
    gone: new Map<string, string[]>(),
    emailed: new Map<string, number>(),
  };
  const standIn = createStandIn({ start: null, now: () => now().getTime() });
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const mails: ReturnType<typeof readMessage>[] = [];
  vi.stubGlobal("fetch", (async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (new URL(url).origin !== SERVICE) {
      if (url === SEND) mails.push(readMessage(init!.body as string));
      return google.fetch(url, init);
    }
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === callPath("unread")) {
      if (service.down) return new Response("down", { status: 500 });
      service.asked.push(body.memberIds);
      return Response.json({
        members: service.unread.filter(
          (u) =>
            body.memberIds.includes(u.memberId) &&
            u.upTo > (service.emailed.get(u.memberId) ?? 0),
        ),
      });
    }
    if (path === callPath("unread-emailed")) {
      for (const one of body.members)
        service.emailed.set(one.memberId, one.upTo);
      return Response.json({ ok: true });
    }
    for (const [id, gone] of service.gone) {
      if (path === callPath("member", id)) {
        await standIn.fetch(input, init);
        return Response.json({ version: body.version, gone });
      }
    }
    return standIn.fetch(input, init);
  }) as typeof fetch);

  async function person(firstName: string, lastName = "Stone") {
    const accountId = randomUUID();
    const email = `${firstName.toLowerCase()}.${randomUUID().slice(0, 8)}@example.test`;
    await db
      .insert(accounts)
      .values({ id: accountId, name: `${firstName} ${lastName}`, email });
    await db.insert(signInMethods).values({
      id: randomUUID(),
      accountId,
      providerId: "credential",
      userId: accountId,
      password: "never-signs-in",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName, email, accountId })
      .returning({ id: members.id });
    return { id, email, actor: { memberId: id } };
  }
  type Person = Awaited<ReturnType<typeof person>>;

  async function choose(who: Person, channel: "push" | "email", on: boolean) {
    const result = await setNotificationChoice(db, who.actor, {
      kind: "message",
      channel,
      on,
    } as never);
    expect(result.ok, JSON.stringify(result)).toBe(true);
  }

  /** The daily sweep, this many days on, and everything it queued. */
  async function sweep(day = 0) {
    pinClock(new Date(MORNING.getTime() + day * DAY));
    const qstash = { publish: async () => {}, verify: async () => true };
    for (const task of dailyTasks) {
      // Other features' daily work isn't set up here and may fail.
      await task({ db, qstash } as never).catch(() => {});
    }
    await settled();
    await processOutbox(db, handlers);
    await settled();
  }

  async function deliver() {
    await settled();
    await processOutbox(db, handlers);
  }

  return { db, service, standIn, mails, person, choose, sweep, deliver };
}

describe("The setting", () => {
  it("Confirm Someone messages you is in Messages, push on and email off, only while Messages is on", async () => {
    const w = await world();
    const me = await w.person("Maya");
    expect(SETTING_GROUPS).toContainEqual(
      expect.objectContaining({ id: "messages", label: "Messages" }),
    );
    expect(
      SETTING_KINDS.find((k) => (k.id as string) === "message"),
    ).toMatchObject({
      group: "messages",
      label: "Someone messages you",
      detail:
        "The email comes at most once a day, in the morning, if you haven't opened it by then.",
    });
    expect(
      ((await loadChoices(w.db, me.id)) as Record<string, unknown>).message,
    ).toEqual({ push: true, email: false });
    const shown = async () =>
      (await shownKinds(w.db, await loadAccess(w.db, me.id))) as string[];
    expect(await shown()).toContain("message");
    await w.db
      .update(featureSwitches)
      .set({ state: "off" })
      .where(eq(featureSwitches.name, "messages"));
    clearSwitchCache();
    expect(await shown()).not.toContain("message");
  });
});

describe("The member's devices", () => {
  it("Confirm the service only hears of a device while it's theirs and their push is on", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    const held = (who: { id: string }) => w.standIn.held.member(who.id)!;
    const phone = { endpoint: endpoint(), keys: { p256dh: "key", auth: "a" } };
    const on = async (who: typeof ana) => {
      const result = await subscribePush(w.db, who.actor, phone);
      expect(result.ok, JSON.stringify(result)).toBe(true);
      await w.deliver();
    };

    await on(ana);
    expect(held(ana)).toMatchObject({
      push: true,
      devices: [{ endpoint: phone.endpoint, p256dh: "key", auth: "a" }],
    });
    await w.choose(ana, "push", false);
    await w.deliver();
    expect(held(ana).push).toBe(false);

    await on(ben);
    expect(held(ana).devices).toEqual([]);
    expect(held(ben).devices).toHaveLength(1);

    await unsubscribePush(w.db, ben.actor, { endpoint: phone.endpoint });
    await w.deliver();
    expect(held(ben).devices).toEqual([]);
  });

  it("Confirm devices the service says are gone are deleted, for that member only", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    const [dead, alive, other] = [device(), device(), device()];
    await w.db.insert(pushSubscriptions).values([
      { memberId: ana.id, ...dead },
      { memberId: ana.id, ...alive },
      { memberId: ben.id, ...other },
    ]);
    w.service.gone.set(ana.id, [dead.endpoint, other.endpoint]);

    await sendMember(w.db, ana.id);
    await settled();

    const left = await w.db.select().from(pushSubscriptions);
    expect(left.map((d) => d.endpoint).sort()).toEqual(
      [alive.endpoint, other.endpoint].sort(),
    );
  });
});

describe("The morning email", () => {
  const unread = (who: { id: string }, from: { id: string }[], upTo = 1) => ({
    memberId: who.id,
    chats: from.length,
    from: from.map((f) => f.id),
    upTo: MORNING.getTime() - 60_000 + upTo,
  });

  it("Confirm it names who wrote and never what, links to Messages, and comes once", async () => {
    const w = await world();
    const me = await w.person("Maya");
    const many = await w.person("Nia");
    const off = await w.person("Omar");
    const jordan = await w.person("Jordan", "Lee");
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    const lots = await w.person("Pia");
    const crowd = [];
    for (let i = 10; i < 24; i += 1) {
      crowd.push(await w.person("Sender", `Number${i}`));
    }
    for (const who of [me, many, lots]) await w.choose(who, "email", true);
    w.service.unread = [
      unread(lots, crowd),
      unread(me, [jordan]),
      unread(many, [jordan, ana, ben]),
      unread(off, [jordan]),
    ];

    await w.sweep();
    await w.sweep();

    expect(w.service.asked.flat()).not.toContain(off.id);
    expect(w.mails.map((m) => m.to).sort()).toEqual(
      [me.email, many.email, lots.email].sort(),
    );
    const mail = w.mails.find((m) => m.to === me.email)!;
    expect(mail.subject).toBe("Jordan Lee sent you a message");
    expect(mail.text).toContain(
      "Jordan Lee wrote to you, and you haven't opened it yet.",
    );
    // The app is called this until the chapter gives it a name.
    expect(mail.text).toContain("Open in Chapter App");
    expect(mail.text).toContain(`${ORIGIN}/messages`);
    expect(mail.text.toLowerCase()).toContain("unsubscribe");
    const three = w.mails.find((m) => m.to === many.email)!;
    expect(three.subject).toBe("You have messages from 3 people");
    // A name on each line, in the order the service gave them.
    const intro =
      "These people wrote to you, and you haven't opened it yet:\\s+";
    expect(three.text).toMatch(
      new RegExp(`${intro}Jordan Lee\\s*\\nAna Stone\\s*\\nBen Stone`),
    );
    expect(three.text).toContain("Open in Chapter App");
    expect(three.text).not.toMatch(/and \d+ more/);
    // Ten names at most, then how many are left.
    const long = w.mails.find((m) => m.to === lots.email)!;
    const first = Array.from(
      { length: 10 },
      (_, i) => `Sender Number${i + 10}`,
    );
    expect(long.text).toMatch(
      new RegExp(`${intro}${first.join("\\s*\\n")}\\s*\\nand 4 more`),
    );
    expect(long.text).not.toContain("Sender Number20");
    expect(w.service.emailed.get(me.id)).toBe(w.service.unread[1]!.upTo);
  });

  it("Confirm a sweep that fails sends it the next day, once", async () => {
    const w = await world();
    const me = await w.person("Maya");
    const jordan = await w.person("Jordan", "Lee");
    await w.choose(me, "email", true);
    w.service.unread = [unread(me, [jordan])];

    w.service.down = true;
    await w.sweep();
    expect(w.mails).toEqual([]);
    w.service.down = false;
    await w.sweep(1);
    await w.sweep(2);
    expect(w.mails.map((m) => m.to)).toEqual([me.email]);
  });

  it("Confirm the service is asked about 40 members at a time", async () => {
    const w = await world();
    const ids: string[] = [];
    for (let i = 0; i < 41; i += 1) {
      const who = await w.person("Maya");
      await w.choose(who, "email", true);
      ids.push(who.id);
    }
    await w.sweep();
    expect(w.service.asked.map((a) => a.length)).toEqual([40, 1]);
    expect(w.service.asked.flat().sort()).toEqual(ids.sort());
  });
});
