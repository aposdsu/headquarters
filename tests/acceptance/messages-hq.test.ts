// Acceptance tests for HQ's side of private messages: who's in a chat, the
// switch, signing in, and what HQ tells the messages service. There is no
// screen, so these are Vitest tests with PGlite.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`,
// and `held` says what it was told. Most tests carry out the outbox first, as a
// delivery would, and then look at what the service holds.
import { createHmac, randomUUID } from "node:crypto";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callNamed,
  callPath,
  type Connection,
  type MessagesEvent,
} from "@/lib/messages/contract.ts";
import { checkToken, signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { createAccount } from "@/server/accounts.ts";
import { getActor } from "@/server/actions/actor.ts";
import { changeChapterSettings } from "@/server/actions/chapter-settings.ts";
import { confirmEmailChange } from "@/server/actions/email-change.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { deleteGroup, removeHolder } from "@/server/actions/groups.ts";
import {
  changeMemberEmail,
  deleteAccount,
  forcePasswordReset,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import { startChat } from "@/server/actions/messages.ts";
import { setMemberStatus } from "@/server/actions/officer-table.ts";
import { resetTwoStep } from "@/server/actions/two-step.ts";
import { auditTypesFor } from "@/server/audit-log.ts";
import { createAuth } from "@/server/auth.ts";
import { appName, getChapterSettings } from "@/server/chapter-settings.ts";
import { chapterToday } from "@/server/chapter-time.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { sendPasswordResetEmail } from "@/server/email/password-reset.ts";
import type { Database } from "@/server/db/index.ts";
import {
  accounts,
  accountTypes,
  admins,
  auditLog,
  chatMembers,
  chats,
  featureSwitches,
  groups,
  memberAccountTypes,
  members,
  outbox,
  positionHolders,
  positions,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { CONFIRM_KIND } from "@/server/email-change.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import messagesWork from "@/server/jobs/work/messages.ts";
import { chatPeople } from "@/server/messages/chats.ts";
import { messagesToken } from "@/server/messages/token.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { getSignedInTwoStep } from "@/server/session.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
import { POST as postToken } from "@/app/api/messages/token/route";
import { GET as getPeople } from "@/app/api/messages/people/route";
import { wordsOf } from "@/app/(app)/(shell)/messages/answers.ts";
import { createTestDb } from "../support/db.ts";

// The routes find the database and the sign-in the way the app does; both are
// this test's own.
const app = vi.hoisted(() => ({
  db: undefined as unknown,
  auth: undefined as unknown,
}));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => app.db }));
vi.mock("@/server/session.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/session.ts")>();
  return {
    ...real,
    getSignedInTwoStep: (
      headers: Headers,
      auth = app.auth as Parameters<typeof real.getSignedInTwoStep>[1],
    ) => real.getSignedInTwoStep(headers, auth),
  };
});

// What HQ does after it has answered, such as trying a call to the service at
// once. A test can wait for all of it to finish.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

// Some tests make real password hashes and sign in, which is slow on purpose.
vi.setConfig({ testTimeout: 120_000 });

const ORIGIN = "http://localhost:3000";
const SERVICE = "https://messages.test";
const PASSWORD = "a-long-made-up-password-for-tests";
const NEW_PASSWORD = "another-long-made-up-password";
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

let close: (() => Promise<void>) | undefined;
const open: Connection[] = [];
afterEach(async () => {
  await settled();
  for (const connection of open.splice(0)) connection.close();
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

// ---- The world ----

type Person = {
  id: string;
  accountId: string;
  email: string;
  actor: { memberId: string };
};

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db, client } = t;
  const service = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", service.fetch);
  const auth = createAuth(db);
  app.db = db;
  app.auth = auth;
  await db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();

  let n = 0;
  /**
   * A member with an account. Only `signsIn` gives it a password that works,
   * because making one is slow.
   */
  async function person(
    firstName = "Pat",
    {
      signsIn = false,
      twoStep = false,
    }: { signsIn?: boolean; twoStep?: boolean } = {},
  ): Promise<Person> {
    const email = `member${++n}@example.test`;
    const name = `${firstName} Stone`;
    let accountId: string;
    if (signsIn) {
      accountId = (await createAccount(db, { email, password: PASSWORD, name }))
        .id;
    } else {
      accountId = randomUUID();
      await db.insert(accounts).values({ id: accountId, name, email });
      await db.insert(signInMethods).values({
        id: randomUUID(),
        accountId,
        providerId: "credential",
        userId: accountId,
        password: "never-signs-in",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    if (twoStep) {
      await db
        .update(accounts)
        .set({ twoFactorEnabled: true })
        .where(eq(accounts.id, accountId));
    }
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return { id, accountId, email, actor: { memberId: id } };
  }

  async function officer() {
    const m = await person("Olive");
    await db.insert(admins).values({ memberId: m.id });
    return m;
  }

  /** Carries out the outbox, and expects every call to the service to have worked. */
  async function deliver() {
    await processOutbox(db, handlers);
    expect(await queued()).toEqual([]);
  }

  /** The messages jobs still to be done, oldest first. */
  const queued = () =>
    db
      .select()
      .from(outbox)
      .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt)))
      .orderBy(asc(outbox.createdAt));

  async function start(who: Person, others: Person[], name?: string) {
    const result = await startChat(db, who.actor, {
      id: randomUUID(),
      memberIds: others.map((o) => o.id),
      name,
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.data;
  }

  const change = (chatId: string, what: Parameters<typeof chatPeople>[2]) =>
    db.transaction(async (tx) => {
      await chatPeople(tx, chatId, what);
    });

  /** HQ's own rows for who is or was in a chat. */
  const rowsOf = (chatId: string) =>
    db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.id));

  const versionOf = async (chatId: string) =>
    (
      await db
        .select({ version: chats.version })
        .from(chats)
        .where(eq(chats.id, chatId))
    )[0]!.version;

  /**
   * The service learns of a member with the lowest version there is, so
   * whatever HQ has said, or says later, wins.
   */
  async function introduce(memberId: string) {
    if (service.held.member(memberId)) return;
    const { method, key } = callNamed("member");
    const path = callPath("member", memberId);
    const body = JSON.stringify({
      version: 0,
      name: "Made Up",
      mayUse: true,
      maySend: true,
      showSeen: true,
      showOnline: true,
      blocked: [],
      devices: [],
      push: true,
    });
    const headers = await signCall(
      STAND_IN_SECRETS,
      { method, path, body },
      now().getTime(),
      key,
    );
    const res = await service.fetch(SERVICE + path, { method, headers, body });
    expect(res.status).toBe(200);
  }

  /** A tab of this member's with an open connection to the service. */
  async function tab(who: Person) {
    await introduce(who.id);
    const connection = service.connect(who.id);
    open.push(connection);
    await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));
    return connection;
  }

  const switchMessages = async (
    state: "off" | "some" | "everyone",
    audience: {
      memberIds?: string[];
      groupIds?: string[];
      positionIds?: string[];
      accountTypeIds?: string[];
    } = {},
  ) => {
    const result = await saveSwitchAsSystemAdmin(db, {
      name: "messages",
      state,
      ...audience,
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
  };

  // ---- Real sign-ins, through Better Auth ----

  let ip = 0;
  async function post(browser: Browser, path: string, body: unknown) {
    const res = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          // A new address each time, so no rate limit answers instead.
          "x-forwarded-for": `203.0.113.${++ip}`,
          cookie: cookieHeader(browser),
        },
        body: JSON.stringify(body),
      }),
    );
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(";") as [string];
      const at = pair.indexOf("=");
      const [key, value] = [pair.slice(0, at), pair.slice(at + 1)];
      if (!value || /max-age=0(;|$)/i.test(cookie)) browser.delete(key);
      else browser.set(key, value);
    }
    return res;
  }

  async function signIn(who: Person) {
    const browser: Browser = new Map();
    const res = await post(browser, "/sign-in/email", {
      email: who.email,
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    return browser;
  }

  /** The token route, as this browser's tab calls it. */
  const askForToken = (browser: Browser) =>
    postToken(
      new Request(`${ORIGIN}/api/messages/token`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "x-forwarded-host": new URL(ORIGIN).host,
          cookie: cookieHeader(browser),
        },
      }),
    );

  const askForPeople = (browser: Browser) =>
    getPeople(
      new Request(`${ORIGIN}/api/messages/people`, {
        headers: { cookie: cookieHeader(browser) },
      }),
    );

  const actorFor = (browser: Browser) =>
    getActor(new Headers({ cookie: cookieHeader(browser) }), db, (h) =>
      getSignedInTwoStep(h, auth),
    );

  return {
    db,
    client,
    service,
    person,
    officer,
    deliver,
    queued,
    start,
    change,
    rowsOf,
    versionOf,
    tab,
    switchMessages,
    post,
    signIn,
    askForToken,
    askForPeople,
    actorFor,
  };
}

type World = Awaited<ReturnType<typeof world>>;
type Browser = Map<string, string>;

const cookieHeader = (browser: Browser) =>
  [...browser].map(([name, value]) => `${name}=${value}`).join("; ");

/** The path's last part: the token in a link HQ emailed. */
const linkToken = (url: string) => new URL(url).pathname.split("/").pop()!;

/** The link in the password email that's queued. */
async function resetToken(db: Database) {
  const rows = await db.select().from(outbox);
  const url = rows
    .map((r) => (r.payload as { url?: string }).url)
    .find((u) => u?.includes("reset-password"));
  expect(url, "a queued password link").toBeDefined();
  return linkToken(url!);
}

/** RFC 6238's 6-digit code for a base32 key, now. */
function totp(base32: string) {
  const bits = [...base32.replace(/=+$/, "").toUpperCase()]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1]! & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(
    6,
    "0",
  );
}

/** A person as the service holds them in a chat. */
const inHeld = (w: World, chatId: string, who: Person) =>
  w.service.held.chat(chatId)?.people.find((p) => p.memberId === who.id);

const inChatNow = (w: World, chatId: string) =>
  (w.service.held.chat(chatId)?.people ?? [])
    .filter((p) => p.inChat)
    .map((p) => p.memberId)
    .sort();

const ids = (...people: Person[]) => people.map((p) => p.id).sort();

const stopped = (connection: Connection) =>
  vi.waitFor(() => expect(connection.state).toEqual({ is: "stopped" }));

// ---- The switch and the token ----

describe("The switch is off", () => {
  it("Confirm with the messages switch off, starting a chat answers not found, and saves and sends nothing", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    await w.switchMessages("off");
    await w.deliver();

    const result = await startChat(w.db, ana.actor, {
      id: randomUUID(),
      memberIds: [ben.id],
    });

    expect(result).toEqual({ ok: false, error: "not-found" });
    expect(await w.db.select().from(chats)).toEqual([]);
    expect(await w.queued()).toEqual([]);
    expect(await messagesToken(w.db, ana.actor)).toBeNull();
  });

  it("Confirm with the messages switch off, the token and people routes answer not found to a signed-in member", async () => {
    const w = await world();
    const ana = await w.person("Ana", { signsIn: true });
    const browser = await w.signIn(ana);
    await w.switchMessages("off");

    const token = await w.askForToken(browser);
    expect(token.status).toBe(404);
    expect(await token.json()).not.toHaveProperty("token");

    const people = await w.askForPeople(browser);
    expect(people.status).toBe(404);
    expect(await people.json()).not.toHaveProperty("people");
  });
});

describe("Tokens", () => {
  it("Confirm a member with the switch gets a token that works for 60 seconds and no longer", async () => {
    const w = await world();
    const ana = await w.person("Ana", { signsIn: true });
    await w.switchMessages("some", { memberIds: [ana.id] });
    const browser = await w.signIn(ana);

    const before = Date.now();
    const res = await w.askForToken(browser);
    const after = Date.now();
    expect(res.status).toBe(200);
    const { address, token } = (await res.json()) as {
      address: string;
      token: string;
    };

    expect(address).toBe(SERVICE);
    const who = await checkToken(STAND_IN_SECRETS, token, before + 59_000);
    expect(who).toMatchObject({ memberId: ana.id, origin: ORIGIN });
    expect(who!.name).toContain("Ana");
    expect(
      await checkToken(STAND_IN_SECRETS, token, after + 60_001),
    ).toBeNull();
  });

  it("Confirm someone signed out or removed gets no token", async () => {
    const w = await world();
    const officer = await w.officer();
    const ana = await w.person("Ana", { signsIn: true });
    const ben = await w.person("Ben", { signsIn: true });
    const anas = await w.signIn(ana);
    const bens = await w.signIn(ben);

    expect((await w.askForToken(new Map())).status).toBe(401);
    const kept: Browser = new Map(anas);
    await w.post(anas, "/sign-out", {});
    const signedOut = await w.askForToken(kept);
    expect(signedOut.status).toBe(401);
    expect(await signedOut.json()).not.toHaveProperty("token");

    expect((await w.askForToken(bens)).status).toBe(200);
    expect(
      await removeMember(w.db, officer.actor, { memberId: ben.id }),
    ).toMatchObject({ ok: true });
    const removed = await w.askForToken(bens);
    expect(removed.status).toBe(401);
    expect(await removed.json()).not.toHaveProperty("token");
    expect(await messagesToken(w.db, ben.actor)).toBeNull();
  });

  it("Confirm a member without the switch gets no token", async () => {
    const w = await world();
    const ana = await w.person("Ana");
    const ben = await w.person("Ben", { signsIn: true });
    await w.switchMessages("some", { memberIds: [ana.id] });
    const browser = await w.signIn(ben);

    const res = await w.askForToken(browser);

    expect(res.status).toBe(404);
    expect(await res.json()).not.toHaveProperty("token");
    expect(await messagesToken(w.db, ben.actor)).toBeNull();
    expect(await messagesToken(w.db, ana.actor)).not.toBeNull();
  });

  it("Confirm someone who still has to set up two-step sign-in gets no token", async () => {
    const w = await world();
    const ana = await w.person("Ana", { signsIn: true });
    const browser = await w.signIn(ana);
    expect((await w.askForToken(browser)).status).toBe(200);
    await saveTwoStepSettings(w.db, {
      everyone: "required",
      admins: "required",
      app: true,
      email: false,
    });

    expect(await w.actorFor(browser)).toBeNull();
    const res = await w.askForToken(browser);
    expect(res.status).toBe(401);
    expect(await res.json()).not.toHaveProperty("token");
    expect(await messagesToken(w.db, ana.actor)).toBeNull();
  });

  it("Confirm the service holds a member's state before their first token is given, with nothing delivered", async () => {
    const w = await world();
    const ana = await w.person("Ana");
    expect(w.service.held.member(ana.id)).toBeNull();

    expect(await messagesToken(w.db, ana.actor)).not.toBeNull();

    expect(w.service.held.member(ana.id)).toMatchObject({ mayUse: true });
    const connection = w.service.connect(ana.id);
    open.push(connection);
    await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));
  });

  it("Confirm when the messages service can't be reached, the token route answers 503 with no token", async () => {
    const w = await world();
    const ana = await w.person("Ana", { signsIn: true });
    const browser = await w.signIn(ana);
    const expectUnavailable = async () => {
      const res = await w.askForToken(browser);
      expect(res.status).toBe(503);
      expect(await res.json()).not.toHaveProperty("token");
    };

    w.service.answerCalls("fail");
    await expectUnavailable();
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
    await expectUnavailable();
  });

  it("Confirm the people route lists only those with the switch, and a browser may keep it for an hour", async () => {
    const w = await world();
    const ana = await w.person("Ana", { signsIn: true });
    const ben = await w.person("Ben");
    const cal = await w.person("Cal");
    await w.switchMessages("some", { memberIds: [ana.id, ben.id] });
    const browser = await w.signIn(ana);

    const res = await w.askForPeople(browser);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    const { people } = (await res.json()) as { people: { id: string }[] };
    expect(people.map((p) => p.id).sort()).toEqual(ids(ana, ben));
    expect(people.map((p) => p.id)).not.toContain(cal.id);
  });

  it("Confirm a copy of HQ with no messages service queues nothing and gives no token", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    vi.stubEnv("MESSAGES_URL", undefined);
    vi.stubEnv("MESSAGES_SECRET", undefined);

    const chat = await w.start(ana, [ben]);

    expect(await w.queued()).toEqual([]);
    expect(w.service.held.chat(chat.id)).toBeNull();
    expect(await messagesToken(w.db, ana.actor)).toBeNull();
  });
});

// ---- Starting a chat ----

describe("The same people have one chat", () => {
  it("Confirm two members have one chat between them, whichever of them starts it", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];

    const first = await w.start(ana, [ben]);
    const second = await w.start(ben, [ana]);

    expect(first).toMatchObject({ kind: "direct", existing: false });
    expect(second).toMatchObject({ id: first.id, existing: true });
    expect(await w.db.select().from(chats)).toHaveLength(1);
    await w.deliver();
    expect(w.service.held.chat(first.id)?.kind).toBe("direct");
    expect(inChatNow(w, first.id)).toEqual(ids(ana, ben));
  });

  it("Confirm two members starting a chat with each other at the same moment get one chat", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];

    const both = await Promise.all([w.start(ana, [ben]), w.start(ben, [ana])]);

    expect(both[0].id).toBe(both[1].id);
    expect(both.map((c) => c.existing).sort()).toEqual([false, true]);
    expect(await w.db.select().from(chats)).toHaveLength(1);
    expect(await w.rowsOf(both[0].id)).toHaveLength(2);
  });

  it("Confirm starting a chat with exactly the people of a group, by any of them, answers with that group", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];

    const first = await w.start(ana, [ben, cal], "Ride share");
    const again = await w.start(cal, [ana, ben]);
    const reordered = await w.start(ben, [cal, ana], "Another name");

    expect(first).toMatchObject({ kind: "group", existing: false });
    for (const answer of [again, reordered]) {
      expect(answer).toMatchObject({
        id: first.id,
        name: "Ride share",
        existing: true,
      });
    }
    expect(await w.db.select().from(chats)).toHaveLength(1);
  });

  it("Confirm after a group of three loses someone, either of the two left gets their one-to-one and not the group", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const direct = await w.start(ana, [ben]);
    const group = await w.start(ana, [ben, cal]);
    await w.change(group.id, {
      remove: { memberIds: [cal.id], how: "left" },
      by: cal.id,
    });

    for (const [from, to] of [
      [ana, ben],
      [ben, ana],
    ] as const) {
      expect(await w.start(from, [to])).toMatchObject({
        id: direct.id,
        kind: "direct",
        existing: true,
      });
    }
  });

  it("Confirm a group that shrinks to two people who had no one-to-one doesn't become it", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const group = await w.start(ana, [ben, cal]);
    await w.change(group.id, {
      remove: { memberIds: [cal.id], how: "left" },
      by: cal.id,
    });

    const direct = await w.start(ben, [ana]);

    expect(direct).toMatchObject({ kind: "direct", existing: false });
    expect(direct.id).not.toBe(group.id);
  });
});

describe("Telling the service about a new chat", () => {
  it("Confirm the service has a new chat as soon as starting it answers, before any job runs", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];

    const chat = await w.start(ana, [ben]);

    expect(w.service.held.chat(chat.id)).not.toBeNull();
    expect(inChatNow(w, chat.id)).toEqual(ids(ana, ben));
  });

  it("Confirm when the service refuses the first call, the chat is still saved and the outbox tells it again", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    w.service.answerCalls("fail");

    const chat = await w.start(ana, [ben]);

    expect(chat.existing).toBe(false);
    expect(await w.rowsOf(chat.id)).toHaveLength(2);
    expect(w.service.held.chat(chat.id)).toBeNull();
    w.service.answerCalls("answer");
    await w.deliver();
    expect(inChatNow(w, chat.id)).toEqual(ids(ana, ben));
  });

  it("Confirm when the service never answers, starting a chat gives up after 5 seconds and the outbox tells it again", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    w.service.answerCalls("silent");

    const began = performance.now();
    const chat = await w.start(ana, [ben]);
    const took = performance.now() - began;

    expect(took).toBeGreaterThan(4_500);
    expect(took).toBeLessThan(9_000);
    expect(w.service.held.chat(chat.id)).toBeNull();
    w.service.answerCalls("answer");
    await w.deliver();
    expect(inChatNow(w, chat.id)).toEqual(ids(ana, ben));
  });
});

describe("Who a chat can't be started with", () => {
  it("Confirm someone removed, unable to sign in or without the switch is refused in the same words whatever the reason", async () => {
    const w = await world();
    const officer = await w.officer();
    const ana = await w.person("Ana", { twoStep: true });
    const ben = await w.person("Ben", { twoStep: true });
    const removed = await w.person("Sam", { twoStep: true });
    const forced = await w.person("Sam", { twoStep: true });
    const notSetUp = await w.person("Sam");
    const noSwitch = await w.person("Sam", { twoStep: true });
    const noAccount = await w.person("Sam", { twoStep: true });
    await w.db
      .update(members)
      .set({ accountId: null })
      .where(eq(members.id, noAccount.id));
    expect(
      await removeMember(w.db, officer.actor, { memberId: removed.id }),
    ).toMatchObject({ ok: true });
    expect(
      await forcePasswordReset(w.db, officer.actor, { memberId: forced.id }),
    ).toMatchObject({ ok: true });
    await saveTwoStepSettings(w.db, {
      everyone: "required",
      admins: "required",
      app: true,
      email: false,
    });
    await w.switchMessages("some", {
      memberIds: [ana, ben, removed, forced, notSetUp, noAccount].map(
        (p) => p.id,
      ),
    });
    const refused = [removed, forced, notSetUp, noSwitch, noAccount];

    const answers = [];
    for (const target of refused) {
      answers.push(
        await startChat(w.db, ana.actor, {
          id: randomUUID(),
          memberIds: [target.id],
        }),
      );
    }

    expect(answers[0]).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { "cant-get-messages": [expect.any(String)] },
    });
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    for (const target of refused) {
      const group = await startChat(w.db, ana.actor, {
        id: randomUUID(),
        memberIds: [ben.id, target.id],
      });
      expect(group).toMatchObject({
        ok: false,
        fieldErrors: { "cant-get-messages": [expect.any(String)] },
      });
    }
    expect(await w.db.select().from(chats)).toEqual([]);
    expect((await w.start(ana, [ben])).existing).toBe(false);
  });

  it("Confirm a member who has started 20 chats in an hour is refused another, and can start one once the hour has passed", async () => {
    const at = Date.now();
    pinClock(new Date(at));
    const w = await world();
    const ana = await w.person("Ana");
    const others: Person[] = [];
    for (let i = 0; i < 21; i++) others.push(await w.person(`Friend${i}`));
    for (const other of others.slice(0, 20)) await w.start(ana, [other]);
    const another = () =>
      startChat(w.db, ana.actor, {
        id: randomUUID(),
        memberIds: [others[20]!.id],
      });

    expect(await another()).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { "too-many-started": [expect.any(String)] },
    });
    expect(await w.db.select().from(chats)).toHaveLength(20);

    const line = "You've started a lot of chats. Wait an hour and try again.";
    expect(wordsOf(await another())).toBe(line);
    const group = await startChat(w.db, ana.actor, {
      id: randomUUID(),
      memberIds: [others[20]!.id, others[19]!.id],
      name: "Picnic",
    });
    expect(group.ok).toBe(false);
    expect(wordsOf(group)).toBe(line);
    expect(await w.db.select().from(chats)).toHaveLength(20);

    pinClock(new Date(at + HOUR + 60_000));
    expect((await another()).ok).toBe(true);
  });

  it("Confirm starting a chat writes nothing in the audit log", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];

    await w.start(ana, [ben]);
    await w.start(ana, [ben, cal], "Ride share");
    await w.deliver();

    expect(await w.db.select().from(auditLog)).toEqual([]);
  });
});

describe("The audit log's types", () => {
  it('Confirm "Chapter chat" is a type only for someone the switch is on for', async () => {
    const w = await world();
    const ana = await w.officer();
    const ben = await w.officer();
    const offered = async (who: Person) =>
      (await auditTypesFor(w.db, await loadAccess(w.db, who.id))).map(
        (kind: { value: string; label: string }) => kind.label,
      );

    await w.switchMessages("some", { memberIds: [ana.id] });
    expect(await offered(ana)).toContain("Chapter chat");
    expect(await offered(ben)).not.toContain("Chapter chat");
    expect(await offered(ben)).toContain("Member");

    await w.switchMessages("off");
    expect(await offered(ana)).not.toContain("Chapter chat");
  });
});

// ---- Closing connections ----

describe("Open connections are closed when access ends", () => {
  /** An officer, the member it happens to, and someone it doesn't, both connected. */
  async function scene({ signsIn = false, twoStep = false } = {}) {
    const w = await world();
    const officer = await w.officer();
    const pat = await w.person("Pat", { signsIn, twoStep });
    const bystander = await w.person("Bea");
    const theirs = await w.tab(bystander);
    return { w, officer, pat, bystander, theirs };
  }

  /** Carries out what was saved, then expects Pat's tab closed and the other open. */
  async function closes(w: World, pats: Connection, theirs: Connection) {
    await w.deliver();
    await stopped(pats);
    expect(theirs.state).toEqual({ is: "open" });
  }

  it("Confirm removing a member closes their open connections and nobody else's", async () => {
    const { w, officer, pat, theirs } = await scene();
    const pats = await w.tab(pat);

    expect(
      await removeMember(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true });

    await closes(w, pats, theirs);
  });

  it("Confirm deleting a member's account closes their open connections", async () => {
    const { w, officer, pat, theirs } = await scene();
    const pats = await w.tab(pat);

    expect(
      await deleteAccount(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true, data: { changed: true } });

    await closes(w, pats, theirs);
  });

  it("Confirm an officer forcing a password reset closes the member's open connections", async () => {
    const { w, officer, pat, theirs } = await scene();
    const pats = await w.tab(pat);

    expect(
      await forcePasswordReset(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true });

    await closes(w, pats, theirs);
  });

  it("Confirm an officer resetting two-step sign-in closes the member's open connections", async () => {
    const { w, officer, pat, theirs } = await scene({ twoStep: true });
    const pats = await w.tab(pat);

    expect(
      await resetTwoStep(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true, data: { changed: true } });

    await closes(w, pats, theirs);
  });

  it("Confirm a confirmed email change closes the member's open connections, and only asking for it doesn't", async () => {
    const { w, officer, pat, theirs } = await scene();
    const pats = await w.tab(pat);
    expect(
      await changeMemberEmail(w.db, officer.actor, {
        memberId: pat.id,
        email: "pat.new@example.test",
      }),
    ).toMatchObject({ ok: true });
    await w.deliver();
    expect(pats.state).toEqual({ is: "open" });

    const [queued] = await w.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, CONFIRM_KIND));
    const { url } = queued!.payload as { url: string };
    expect(await confirmEmailChange(w.db, linkToken(url))).toMatchObject({
      ok: true,
    });

    await closes(w, pats, theirs);
  });

  it("Confirm changing the password closes the member's open connections", async () => {
    const { w, pat, theirs } = await scene({ signsIn: true });
    const browser = await w.signIn(pat);
    const pats = await w.tab(pat);

    const changed = await w.post(browser, "/change-password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
      revokeOtherSessions: true,
    });
    expect(changed.status).toBe(200);

    await closes(w, pats, theirs);
  });

  it("Confirm setting a new password from a reset link closes the member's open connections", async () => {
    const { w, pat, theirs } = await scene({ signsIn: true });
    const pats = await w.tab(pat);
    const nobody: Browser = new Map();
    const asked = await w.post(nobody, "/request-password-reset", {
      email: pat.email,
    });
    expect(asked.status).toBe(200);

    const set = await w.post(nobody, "/reset-password", {
      newPassword: NEW_PASSWORD,
      token: await resetToken(w.db),
    });
    expect(set.status).toBe(200);

    await closes(w, pats, theirs);
  });

  it("Confirm finishing two-step setup closes the member's open connections", async () => {
    const { w, pat, theirs } = await scene({ signsIn: true });
    await saveTwoStepSettings(w.db, {
      everyone: "optional",
      admins: "optional",
      app: true,
      email: false,
    });
    const browser = await w.signIn(pat);
    const pats = await w.tab(pat);

    const started = await w.post(browser, "/two-step/setup", {
      password: PASSWORD,
    });
    expect(started.status).toBe(200);
    const { totpURI } = (await started.json()) as { totpURI: string };
    const finished = await w.post(browser, "/two-factor/verify-totp", {
      code: totp(new URL(totpURI).searchParams.get("secret")!),
    });
    expect(finished.status).toBe(200);

    await closes(w, pats, theirs);
  });

  it("Confirm turning the switch off for a member closes their open connections and nobody else's", async () => {
    const { w, officer, pat, bystander, theirs } = await scene();
    const pats = await w.tab(pat);

    await w.switchMessages("some", {
      memberIds: [officer.id, bystander.id],
    });

    await closes(w, pats, theirs);
  });

  // ---- With nothing delivering the outbox ----

  type Scene = Awaited<ReturnType<typeof scene>>;
  const ways = [
    {
      doing: "removing a member",
      save: ({ w, officer, pat }: Scene) =>
        removeMember(w.db, officer.actor, { memberId: pat.id }),
    },
    {
      doing: "turning the switch off for a member",
      save: ({ w, officer, bystander }: Scene) =>
        saveSwitchAsSystemAdmin(w.db, {
          name: "messages",
          state: "some",
          memberIds: [officer.id, bystander.id],
        }),
    },
  ];

  /** Pat connected, with a one-to-one the service holds. */
  async function chatting() {
    const s = await scene();
    const chat = await s.w.start(s.officer, [s.pat]);
    const pats = await s.w.tab(s.pat);
    expect(s.w.service.held.chat(chat.id)?.takesMessages).toBe(true);
    return { ...s, chat, pats };
  }

  /** What the service ends up with once Pat has lost access. */
  function expectClosedAndTold(s: Awaited<ReturnType<typeof chatting>>) {
    expect(s.pats.state).toEqual({ is: "stopped" });
    expect(s.theirs.state).toEqual({ is: "open" });
    expect(s.w.service.held.member(s.pat.id)?.mayUse).toBe(false);
    expect(s.w.service.held.chat(s.chat.id)?.takesMessages).toBe(false);
  }

  for (const { doing, save } of ways) {
    it(`Confirm ${doing} closes their connection and tells the service at once, with nothing delivering the outbox`, async () => {
      const s = await chatting();

      expect(await save(s)).toMatchObject({ ok: true });

      await vi.waitFor(
        async () => {
          expectClosedAndTold(s);
          expect(await s.w.queued()).toEqual([]);
        },
        { timeout: 10_000 },
      );
    });

    it(`Confirm when the service refuses the first try, ${doing} is still saved and the outbox closes their connection later`, async () => {
      const s = await chatting();
      s.w.service.answerCalls("fail");

      expect(await save(s)).toMatchObject({ ok: true });
      await settled();

      expect(await messagesToken(s.w.db, s.pat.actor)).toBeNull();
      expect(s.pats.state).toEqual({ is: "open" });
      expect((await s.w.queued()).map((job) => job.kind)).toContain(
        "messages-access",
      );

      s.w.service.answerCalls("answer");
      await s.w.deliver();
      await vi.waitFor(() => expectClosedAndTold(s));
    });
  }

  // ---- Having the switch through something, and losing that ----

  /** A group with one position, which Pat holds in a term that includes today. */
  async function holding(
    w: World,
    pat: Person,
    { endsOn }: { endsOn?: string } = {},
  ) {
    const day = (offset: number) =>
      new Date(now().getTime() + offset * DAY).toISOString().slice(0, 10);
    const [term] = await w.db
      .insert(terms)
      .values({
        name: "Made-up term",
        startsOn: day(-60),
        endsOn: endsOn ?? day(60),
        isCurrent: true,
      })
      .returning();
    const [group] = await w.db
      .insert(groups)
      .values({ name: "Made-up group" })
      .returning();
    const [position] = await w.db
      .insert(positions)
      .values({ groupId: group!.id, name: "Made-up position" })
      .returning();
    await w.db.insert(positionHolders).values({
      positionId: position!.id,
      memberId: pat.id,
      termId: term!.id,
    });
    return { termId: term!.id, groupId: group!.id, positionId: position!.id };
  }

  /** The switch is on for these only, and Pat connects with it. */
  async function connected(
    s: Awaited<ReturnType<typeof scene>>,
    audience: {
      positionIds?: string[];
      groupIds?: string[];
      accountTypeIds?: string[];
    },
  ) {
    await s.w.switchMessages("some", {
      ...audience,
      memberIds: [s.bystander.id],
    });
    await s.w.deliver();
    expect(await messagesToken(s.w.db, s.pat.actor)).not.toBeNull();
    return s.w.tab(s.pat);
  }

  it("Confirm a member who had the switch through a position has their connections closed when taken off it", async () => {
    const s = await scene();
    const held = await holding(s.w, s.pat);
    const pats = await connected(s, { positionIds: [held.positionId] });

    expect(
      await removeHolder(s.w.db, s.officer.actor, {
        positionId: held.positionId,
        termId: held.termId,
        memberId: s.pat.id,
      }),
    ).toMatchObject({ ok: true });

    await closes(s.w, pats, s.theirs);
    expect(await messagesToken(s.w.db, s.pat.actor)).toBeNull();
    expect(s.w.service.held.member(s.pat.id)?.mayUse).toBe(false);
  });

  it("Confirm a member who had the switch through a group has their connections closed when the group is deleted", async () => {
    const s = await scene();
    const held = await holding(s.w, s.pat);
    const pats = await connected(s, { groupIds: [held.groupId] });

    expect(
      await deleteGroup(s.w.db, s.officer.actor, { groupId: held.groupId }),
    ).toMatchObject({ ok: true });

    await closes(s.w, pats, s.theirs);
    expect(await messagesToken(s.w.db, s.pat.actor)).toBeNull();
  });

  it("Confirm a member who had the switch through an account type has their connections closed when theirs changes", async () => {
    const s = await scene();
    const { termId } = await holding(s.w, s.officer);
    const [had, next] = await s.w.db
      .insert(accountTypes)
      .values([{ name: "Made-up type A" }, { name: "Made-up type B" }])
      .returning();
    await s.w.db
      .insert(memberAccountTypes)
      .values({ memberId: s.pat.id, termId, accountTypeId: had!.id });
    const pats = await connected(s, { accountTypeIds: [had!.id] });

    expect(
      await setMemberStatus(s.w.db, s.officer.actor, {
        memberId: s.pat.id,
        accountTypeId: next!.id,
      }),
    ).toMatchObject({ ok: true });

    await closes(s.w, pats, s.theirs);
    expect(await messagesToken(s.w.db, s.pat.actor)).toBeNull();
  });

  it("Confirm a member whose term ends by its date alone has their connections closed by the daily work", async () => {
    pinClock(new Date("2027-02-09T20:00:00Z"));
    const s = await scene();
    const { timeZone } = await getChapterSettings(s.w.db);
    const held = await holding(s.w, s.pat, {
      endsOn: chapterToday(timeZone),
    });
    const pats = await connected(s, { positionIds: [held.positionId] });

    pinClock(new Date("2027-02-10T20:00:00Z"));
    await messagesWork.daily[0]!.task({ db: s.w.db, qstash: null });

    await closes(s.w, pats, s.theirs);
  });
});

// ---- What the service holds ----

describe("A chat's people", () => {
  it("Confirm someone who left and was added again is sent with both periods and nothing in between", async () => {
    const t0 = Date.now();
    pinClock(new Date(t0));
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    const group = await w.start(ana, [ben, cal]);

    pinClock(new Date(t0 + HOUR));
    await w.change(group.id, {
      remove: { memberIds: [cal.id], how: "left" },
      by: cal.id,
    });
    pinClock(new Date(t0 + 2 * HOUR));
    await w.change(group.id, { add: [cal.id], by: ana.id });
    await w.deliver();

    expect(inHeld(w, group.id, cal)).toMatchObject({
      inChat: true,
      periods: [
        { from: t0, until: t0 + HOUR },
        { from: t0 + 2 * HOUR, until: null },
      ],
    });
  });

  it("Confirm switching someone off leaves their place in every chat, group admin included, and stops one-to-ones until the switch is back", async () => {
    const w = await world();
    const [pat, ana, ben] = [
      await w.person("Pat"),
      await w.person("Ana"),
      await w.person("Ben"),
    ];
    const direct = await w.start(ana, [pat]);
    const group = await w.start(pat, [ana, ben]);
    await w.deliver();
    const places = async () => [
      await w.rowsOf(direct.id),
      await w.rowsOf(group.id),
    ];
    const before = await places();

    await w.switchMessages("some", { memberIds: [ana.id, ben.id] });
    await w.deliver();

    expect(await places()).toEqual(before);
    expect(w.service.held.chat(direct.id)?.takesMessages).toBe(false);
    expect(w.service.held.member(pat.id)?.mayUse).toBe(false);
    expect(inHeld(w, group.id, pat)).toMatchObject({
      inChat: true,
      isAdmin: true,
    });

    await w.switchMessages("everyone");
    await w.deliver();

    expect(await places()).toEqual(before);
    expect(w.service.held.chat(direct.id)?.takesMessages).toBe(true);
    expect(w.service.held.member(pat.id)?.mayUse).toBe(true);
    expect(inHeld(w, group.id, pat)).toMatchObject({
      inChat: true,
      isAdmin: true,
    });
  });

  it("Confirm a forced password reset leaves someone's place in every chat, and stops one-to-ones until they've set a new password", async () => {
    const w = await world();
    const officer = await w.officer();
    const pat = await w.person("Pat", { signsIn: true });
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    const direct = await w.start(ana, [pat]);
    const group = await w.start(pat, [ana, ben]);
    await w.deliver();
    const places = async () => [
      await w.rowsOf(direct.id),
      await w.rowsOf(group.id),
    ];
    const before = await places();

    expect(
      await forcePasswordReset(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true });
    // An officer's link is made as its email goes, so that's run here.
    const forced = (await w.db.select().from(outbox)).find(
      (row) => (row.payload as { byMemberId?: string }).byMemberId,
    );
    expect(forced, "a queued email after the reset").toBeDefined();
    const links: string[] = [];
    await sendPasswordResetEmail(async ({ emails }) => {
      links.push(...emails.map((e) => /https?:\/\/\S+/.exec(e.text)![0]));
    })({ db: w.db, payload: forced!.payload, step: (_, run) => run() });
    expect(links).toHaveLength(1);
    const token = linkToken(links[0]!);
    await w.deliver();

    expect(await places()).toEqual(before);
    expect(w.service.held.chat(direct.id)?.takesMessages).toBe(false);
    expect(w.service.held.member(pat.id)?.mayUse).toBe(false);
    expect(inHeld(w, group.id, pat)).toMatchObject({
      inChat: true,
      isAdmin: true,
    });

    const set = await w.post(new Map(), "/reset-password", {
      newPassword: NEW_PASSWORD,
      token,
    });
    expect(set.status).toBe(200);
    await w.deliver();

    expect(await places()).toEqual(before);
    expect(w.service.held.chat(direct.id)?.takesMessages).toBe(true);
    expect(w.service.held.member(pat.id)?.mayUse).toBe(true);
  });

  it("Confirm removing a member takes them out of their groups and stops their one-to-ones, and restoring them opens the one-to-ones again", async () => {
    const w = await world();
    const officer = await w.officer();
    const [pat, ana, ben] = [
      await w.person("Pat"),
      await w.person("Ana"),
      await w.person("Ben"),
    ];
    const direct = await w.start(ana, [pat]);
    const group = await w.start(ana, [pat, ben]);
    await w.deliver();

    expect(
      await removeMember(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true });
    await w.deliver();

    expect(inHeld(w, group.id, pat)).toMatchObject({
      inChat: false,
      leftHow: "removed",
    });
    expect(inChatNow(w, group.id)).toEqual(ids(ana, ben));
    expect(w.service.held.chat(direct.id)?.takesMessages).toBe(false);
    for (const chat of [direct, group]) {
      expect(w.service.held.chat(chat.id)?.version).toBe(
        await w.versionOf(chat.id),
      );
    }

    expect(
      await restoreMember(w.db, officer.actor, { memberId: pat.id }),
    ).toMatchObject({ ok: true });
    await w.deliver();

    expect(w.service.held.chat(direct.id)?.takesMessages).toBe(true);
    expect(inHeld(w, direct.id, pat)?.inChat).toBe(true);
    expect(inChatNow(w, group.id)).toEqual(ids(ana, ben));
  });
});

describe("Jobs that run late or in the wrong order", () => {
  /** Carries out these jobs in the order given. */
  async function run(w: World, jobs: Awaited<ReturnType<World["queued"]>>) {
    for (const job of jobs) {
      await handlers[job.kind]!({
        payload: job.payload,
        db: w.db,
        step: async (_name, work) => work(),
      });
    }
  }

  it("Confirm the service ends with the newest state of a chat when its jobs run newest first, and again", async () => {
    const w = await world();
    const [ana, ben, cal] = [
      await w.person("Ana"),
      await w.person("Ben"),
      await w.person("Cal"),
    ];
    w.service.answerCalls("fail");
    const group = await w.start(ana, [ben, cal]);
    await w.change(group.id, {
      remove: { memberIds: [cal.id], how: "removed" },
      by: ana.id,
    });
    const jobs = await w.queued();
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    w.service.answerCalls("answer");

    await run(w, [...jobs].reverse());
    await run(w, jobs);

    expect(inChatNow(w, group.id)).toEqual(ids(ana, ben));
    expect(w.service.held.chat(group.id)?.version).toBe(
      await w.versionOf(group.id),
    );
  });

  it("Confirm the service ends with a member's newest state when their jobs run newest first, and again", async () => {
    const w = await world();
    const [pat, ana] = [await w.person("Pat"), await w.person("Ana")];
    // Refused while the changes are saved, so their jobs are all still to do.
    w.service.answerCalls("fail");
    await w.switchMessages("some", { memberIds: [ana.id] });
    await settled();
    const off = await w.queued();
    await w.switchMessages("everyone");
    await settled();
    const all = await w.queued();
    w.service.answerCalls("answer");
    const on = all.filter((job) => !off.some((old) => old.id === job.id));
    expect(off.length).toBeGreaterThan(0);
    expect(on.length).toBeGreaterThan(0);

    await run(w, on);
    await run(w, [...off].reverse());

    expect(w.service.held.member(pat.id)?.mayUse).toBe(true);
    await run(w, all);
    expect(w.service.held.member(pat.id)?.mayUse).toBe(true);
  });
});

describe("The service's settings", () => {
  const daily = (w: World) =>
    messagesWork.daily[0]!.task({ db: w.db, qstash: null });

  it("Confirm the next job in production sends the app's new name and address", async () => {
    const w = await world();
    const officer = await w.officer();
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
    await daily(w);
    await w.deliver();
    const first = w.service.held.settings!;
    expect(first.appUrl).toBe("https://hq.example.test");
    expect(first.appName).toBe(appName(await getChapterSettings(w.db)));

    expect(
      await changeChapterSettings(w.db, officer.actor, {
        name: "Made Up Chapter",
      }),
    ).toMatchObject({ ok: true });
    vi.stubEnv("BETTER_AUTH_URL", "https://moved.example.test");
    await daily(w);
    await w.deliver();

    const next = w.service.held.settings!;
    expect(next.appUrl).toBe("https://moved.example.test");
    expect(next.appName).toContain("Made Up Chapter");
    expect(next.appName).not.toBe(first.appName);
    expect(next.version).toBeGreaterThan(first.version);
  });

  it("Confirm a preview sends the service no settings", async () => {
    const w = await world();
    const officer = await w.officer();
    vi.stubEnv("VERCEL_ENV", "preview");

    await changeChapterSettings(w.db, officer.actor, {
      name: "Made Up Chapter",
    });
    await daily(w);
    await w.deliver();

    expect(w.service.held.settings).toBeNull();
  });
});

describe("Reading and writing messages", () => {
  it("Confirm opening a chat and sending and reading messages makes no query to HQ's database", async () => {
    const w = await world();
    const [ana, ben] = [await w.person("Ana"), await w.person("Ben")];
    // Turning the switch on is how the service hears of these members. It's
    // off to begin with by hand, so that no connection is ended first.
    await w.db.update(featureSwitches).set({ state: "off" });
    clearSwitchCache();
    await w.switchMessages("everyone");

    let queries = 0;
    const target = w.client as unknown as Record<string, unknown>;
    for (const method of ["query", "exec", "transaction"]) {
      const original = target[method] as (...a: unknown[]) => unknown;
      target[method] = (...args: unknown[]) => {
        queries++;
        return original.apply(w.client, args);
      };
    }
    const chat = await w.start(ana, [ben]);
    await w.deliver();
    expect(w.service.held.member(ana.id)?.mayUse).toBe(true);
    expect(queries, "the count sees HQ's queries").toBeGreaterThan(0);
    // Whatever HQ is still sending from those changes isn't reading or writing.
    await settled();

    const screen = async (who: Person) => {
      const connection = w.service.connect(who.id);
      open.push(connection);
      const events: MessagesEvent[] = [];
      connection.onEvent((event) => events.push(event));
      await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));
      return { connection, events };
    };
    queries = 0;
    const anas = await screen(ana);
    const bens = await screen(ben);
    const got = (at: { events: MessagesEvent[] }, type: string) =>
      vi.waitFor(() =>
        expect(at.events.map((e) => e.type as string)).toContain(type),
      );
    const messageId = randomUUID();

    anas.connection.send({
      type: "open",
      requestId: randomUUID(),
      chatId: chat.id,
    });
    await got(anas, "chat");
    anas.connection.send({
      type: "send",
      requestId: randomUUID(),
      chatId: chat.id,
      messageId,
      text: "Where should we eat?",
    });
    await got(anas, "sent");
    await got(bens, "message");
    bens.connection.send({
      type: "read",
      requestId: randomUUID(),
      chatId: chat.id,
      upTo: messageId,
    });
    await got(bens, "done");

    expect(queries).toBe(0);
  });
});
