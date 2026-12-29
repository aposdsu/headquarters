// The messages switch turned off for everyone and back on, against the
// stand-in for the messages service (HQ's side, no screen): everyone connected
// is cut off within a minute, nothing of messages answers, and turned back on
// nothing sent before is missing and every chat has the same people and group
// admins.
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Command,
  Connection,
  MessagesEvent,
} from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { createAccount } from "@/server/accounts.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { setAdmin } from "@/server/actions/message-groups.ts";
import { startChat } from "@/server/actions/messages.ts";
import { createAuth } from "@/server/auth.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  chatMembers,
  featureSwitches,
  members,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { POST as postToken } from "@/app/api/messages/token/route";
import { GET as getPeople } from "@/app/api/messages/people/route";
import { createTestDb } from "../support/db.ts";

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

vi.setConfig({ testTimeout: 120_000 });

const ORIGIN = "http://localhost:3000";
const SERVICE = "https://messages.test";
const PASSWORD = "a-long-made-up-password-for-tests";
const MINUTE = 60_000;

beforeEach(() => {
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

type Person = { id: string; email: string; actor: { memberId: string } };

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  const service = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", service.fetch);
  const auth = createAuth(db);
  app.db = db;
  app.auth = auth;
  await db.insert(featureSwitches).values({ name: "messages", state: "off" });
  clearSwitchCache();

  let n = 0;
  async function person(
    firstName: string,
    { signsIn = false } = {},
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
    }
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return { id, email, actor: { memberId: id } };
  }

  /** Carries out the outbox, and expects every call to the service to have worked. */
  async function deliver() {
    await processOutbox(db, handlers);
  }

  const switchMessages = async (state: "off" | "everyone") => {
    const result = await saveSwitchAsSystemAdmin(db, {
      name: "messages",
      state,
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
  };

  async function start(who: Person, others: Person[], name?: string) {
    const result = await startChat(db, who.actor, {
      id: randomUUID(),
      memberIds: others.map((o) => o.id),
      name,
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.data;
  }

  const rowsOf = (chatId: string) =>
    db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.id));

  const browser = new Map<string, string>();
  async function signIn(who: Person) {
    const res = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          "x-forwarded-for": "203.0.113.7",
        },
        body: JSON.stringify({ email: who.email, password: PASSWORD }),
      }),
    );
    expect(res.status).toBe(200);
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(";") as [string];
      const at = pair.indexOf("=");
      browser.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }
  const cookie = () =>
    [...browser].map(([name, value]) => `${name}=${value}`).join("; ");
  const askForToken = () =>
    postToken(
      new Request(`${ORIGIN}/api/messages/token`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "x-forwarded-host": new URL(ORIGIN).host,
          cookie: cookie(),
        },
      }),
    );
  const askForPeople = () =>
    getPeople(
      new Request(`${ORIGIN}/api/messages/people`, {
        headers: { cookie: cookie() },
      }),
    );

  return {
    db,
    service,
    person,
    deliver,
    switchMessages,
    start,
    rowsOf,
    signIn,
    askForToken,
    askForPeople,
  };
}

/** A tab: its connection, with what it has been sent and a way to ask. */
function screenOf(connection: Connection) {
  const events: MessagesEvent[] = [];
  connection.onEvent((event) => events.push(event));
  const ask = async (command: Record<string, unknown>) => {
    const requestId = randomUUID();
    const result = connection.send({ ...command, requestId } as Command);
    if (result !== "sent") return null;
    await vi.waitFor(() =>
      expect(
        events.some((e) => "requestId" in e && e.requestId === requestId),
      ).toBe(true),
    );
    return events.find(
      (e) => "requestId" in e && e.requestId === requestId,
    ) as MessagesEvent;
  };
  return { connection, events, ask };
}
type Screen = ReturnType<typeof screenOf>;

/** What a member sees: the list with its unread counts, and every chat's messages and people. */
async function seen(screen: Screen) {
  const list = await screen.ask({ type: "list" });
  if (list?.type !== "list") return null;
  const chats = [];
  for (const chat of [...list.chats].sort((a, b) =>
    a.chatId.localeCompare(b.chatId),
  )) {
    const opened = await screen.ask({ type: "open", chatId: chat.chatId });
    if (opened?.type !== "chat") throw new Error("a chat in the list opens");
    chats.push({
      chatId: chat.chatId,
      unread: chat.you.unread,
      messages: opened.items.flatMap((item) =>
        item.kind === "message"
          ? [
              {
                id: item.id,
                n: item.n,
                from: item.from,
                text: item.text,
                reactions: item.reactions,
              },
            ]
          : [],
      ),
      people: opened.people
        .map((p) => ({ memberId: p.memberId, isAdmin: p.isAdmin }))
        .sort((a, b) => a.memberId.localeCompare(b.memberId)),
    });
  }
  await screen.ask({ type: "leave" });
  return { unread: list.unread, chats };
}

describe("The messages switch turned off for everyone and on again", () => {
  it("Confirm turning the switch off for everyone closes every open connection within a minute and shows nothing of messages, and turning it on brings back every message once and in order, the unread counts and the same people and group admins", async () => {
    const w = await world();
    const [pat, ana, ben] = [
      await w.person("Pat", { signsIn: true }),
      await w.person("Ana"),
      await w.person("Ben"),
    ];
    await w.signIn(pat);
    // Turning the switch on is how the service hears of these members.
    await w.switchMessages("everyone");
    await w.deliver();

    const direct = await w.start(ana, [pat]);
    const group = await w.start(pat, [ana, ben], "Study group");
    await w.deliver();
    expect(
      await setAdmin(w.db, pat.actor, {
        chatId: group.id,
        memberId: ben.id,
        isAdmin: true,
      }),
    ).toMatchObject({ ok: true });
    await w.deliver();

    const connect = async (who: Person) => {
      const connection = w.service.connect(who.id);
      open.push(connection);
      await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));
      return screenOf(connection);
    };
    const [pats, anas, bens] = [
      await connect(pat),
      await connect(ana),
      await connect(ben),
    ];

    // Messages in a one-to-one and a group, with reactions and unread ones.
    const sayAs = async (who: Screen, chatId: string, text: string) => {
      const messageId = randomUUID();
      const answer = await who.ask({ type: "send", chatId, messageId, text });
      expect(answer).toMatchObject({ type: "sent" });
      return messageId;
    };
    const d1 = await sayAs(anas, direct.id, "Are you coming tonight?");
    await sayAs(anas, direct.id, "Bring the banner");
    const g1 = await sayAs(bens, group.id, "Room 204 at seven");
    await sayAs(bens, group.id, "Bring snacks");
    await sayAs(pats, group.id, "See you there");
    expect(
      w.service.change(pat.id, {
        type: "react",
        chatId: direct.id,
        messageId: d1,
        emoji: "👍",
      }),
    ).toBeNull();
    expect(
      w.service.change(ana.id, {
        type: "react",
        chatId: group.id,
        messageId: g1,
        emoji: "🎉",
      }),
    ).toBeNull();

    // The lists, taken first: looking at a chat doesn't change them.
    const listsOf = async (screens: Screen[]) =>
      Promise.all(
        screens.map(async (s) => {
          const list = await s.ask({ type: "list" });
          if (list?.type !== "list") throw new Error("a list");
          return {
            unread: list.unread,
            chats: list.chats.map((c) => [c.chatId, c.you.unread]).sort(),
          };
        }),
      );
    const unreadBefore = await listsOf([pats, anas, bens]);
    expect(unreadBefore[0]!.unread, "Pat has unread chats").toBe(2);
    const [patSaw, anaSaw, benSaw] = [
      await seen(pats),
      await seen(anas),
      await seen(bens),
    ];
    expect(patSaw!.chats).toHaveLength(2);
    const places = async () => [
      await w.rowsOf(direct.id),
      await w.rowsOf(group.id),
    ];
    const placesBefore = await places();
    const groupAdmins = (saw: typeof patSaw) =>
      saw!.chats
        .find((c) => c.chatId === group.id)!
        .people.filter((p) => p.isAdmin)
        .map((p) => p.memberId)
        .sort();
    expect(groupAdmins(patSaw)).toEqual([ben.id, pat.id].sort());
    const signedIn = await w.askForToken();
    expect(signedIn.status).toBe(200);

    // Off for everyone, saved at t0. Nothing is delivering the outbox but the
    // attempt HQ makes at once, and one pass of it a minute less a second later.
    const t0 = Date.now();
    pinClock(new Date(t0));
    await w.switchMessages("off");
    await settled();
    pinClock(new Date(t0 + MINUTE - 1_000));
    await w.deliver();

    for (const s of [pats, anas, bens])
      expect(s.connection.state, "closed within a minute").toEqual({
        is: "stopped",
      });
    expect((await w.askForToken()).status).toBe(404);
    expect((await w.askForPeople()).status).toBe(404);
    // Somebody opening a new tab gets nothing: no list, no chat.
    for (const who of [pat, ana, ben]) {
      const late = screenOf(w.service.connect(who.id));
      open.push(late.connection);
      await vi.waitFor(() =>
        expect(late.connection.state).toEqual({ is: "stopped" }),
      );
      expect(await late.ask({ type: "list" })).toBeNull();
      expect(late.events).toEqual([]);
    }
    // Nothing of who is in a chat, or who runs a group, was lost by it.
    expect(await places()).toEqual(placesBefore);

    // On again.
    pinClock(new Date(t0 + 3 * MINUTE));
    await w.switchMessages("everyone");
    await w.deliver();
    expect((await w.askForToken()).status).toBe(200);
    expect((await w.askForPeople()).status).toBe(200);
    for (const s of [pats, anas, bens]) {
      s.connection.retry();
      await vi.waitFor(() =>
        expect(s.connection.state).toEqual({ is: "open" }),
      );
    }

    expect(await listsOf([pats, anas, bens])).toEqual(unreadBefore);
    expect(await seen(pats)).toEqual(patSaw);
    expect(await seen(anas)).toEqual(anaSaw);
    expect(await seen(bens)).toEqual(benSaw);
    expect(await places()).toEqual(placesBefore);
    expect(groupAdmins(await seen(pats))).toEqual([ben.id, pat.id].sort());

    // And a message sent after works, for both chats.
    const after = await sayAs(pats, direct.id, "Back again");
    await vi.waitFor(async () => {
      const saw = await seen(anas);
      const messages = saw!.chats.find((c) => c.chatId === direct.id)!.messages;
      expect(messages.map((m) => m.id).at(-1)).toBe(after);
    });
  });
});
