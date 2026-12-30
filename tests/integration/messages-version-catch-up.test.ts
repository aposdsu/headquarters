// What HQ does when the messages service holds higher numbers than it counts
// with, as after HQ's database went back to an earlier day: it moves its
// numbers past them, and the state it sent arrives. The service is the
// stand-in, in place of `fetch`, and the database is PGlite.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callNamed,
  callPath,
  type CallBody,
  type CallName,
} from "@/lib/messages/contract.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { startChat } from "@/server/actions/messages.ts";
import { accounts, chats, members } from "@/server/db/schema.ts";
import { sendChat, sendMember, sendSettings } from "@/server/messages/jobs.ts";
import { loadChatState, loadMemberState } from "@/server/messages/state.ts";
import { createTestDb } from "../support/db.ts";

const SERVICE = "https://messages.test";
const AHEAD = 5_000_000;

let close: (() => Promise<void>) | undefined;

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await close?.();
  close = undefined;
});

async function world() {
  const t = await createTestDb();
  close = t.close;
  const db = t.db;
  const service = createStandIn({ start: null });
  const asked = vi.fn(service.fetch);
  vi.stubGlobal("fetch", asked);

  async function person(firstName: string, n: number) {
    const email = `member${n}@example.test`;
    const accountId = randomUUID();
    await db
      .insert(accounts)
      .values({ id: accountId, name: `${firstName} Stone`, email });
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return id;
  }
  const me = await person("Maya", 1);
  const sam = await person("Sam", 2);
  const chatId = randomUUID();
  const started = await startChat(
    db,
    { memberId: me },
    { id: chatId, memberIds: [sam], name: "Made Up Secret Plans" },
  );
  if (!started.ok) throw new Error(JSON.stringify(started));

  /** Gives the service a state of this number, as the one from before the backup. */
  async function hold<N extends CallName>(
    name: N,
    about: string | undefined,
    body: CallBody<N>,
  ) {
    const { method, key } = callNamed(name);
    const path = callPath(name, about as string);
    const text = JSON.stringify(body);
    const put = await service.fetch(SERVICE + path, {
      method,
      body: text,
      headers: await signCall(
        STAND_IN_SECRETS,
        { method, path, body: text },
        Date.now(),
        key as "call",
      ),
    });
    expect(put.status).toBe(200);
  }

  return { db, service, asked, me, sam, chatId, hold };
}

describe("HQ's numbers after its database went back", () => {
  it("Confirm a member's state arrives when the service holds a higher number", async () => {
    const w = await world();
    const old = (await loadMemberState(w.db, w.me, AHEAD))!;
    await w.hold("member", w.me, { ...old, name: "Left over" });

    await sendMember(w.db, w.me);

    expect(w.service.held.member(w.me)).toMatchObject({ name: "Maya Stone" });
    expect(w.service.held.member(w.me)!.version).toBeGreaterThan(AHEAD);
  });

  it("Confirm a member's state arrives when another send has moved the numbers past the service's meanwhile", async () => {
    const w = await world();
    const old = (await loadMemberState(w.db, w.me, AHEAD))!;
    await w.hold("member", w.me, { ...old, name: "Left over" });
    w.asked.mockImplementationOnce(async (url, init) => {
      await w.db.execute(
        sql`select setval('messages_member_version', ${AHEAD + 10}::bigint)`,
      );
      return w.service.fetch(url as string, init as RequestInit);
    });

    await sendMember(w.db, w.me);

    expect(w.service.held.member(w.me)).toMatchObject({ name: "Maya Stone" });
    expect(w.service.held.member(w.me)!.version).toBeGreaterThan(AHEAD + 10);
  });

  it("Confirm the settings arrive when the service holds a higher number", async () => {
    const w = await world();
    await w.hold("settings", undefined, {
      version: AHEAD,
      appUrl: "https://left-over.example.test",
      appName: "Left over",
      spaceBytes: 1,
    });

    await sendSettings(w.db);

    expect(w.service.held.settings!.version).toBeGreaterThan(AHEAD);
    expect(w.service.held.settings!.appName).not.toBe("Left over");
  });

  it("Confirm a chat's state arrives when the service holds a higher number", async () => {
    const w = await world();
    const state = (await loadChatState(w.db, w.chatId))!;
    await w.hold("chat", w.chatId, {
      state: { ...state, version: AHEAD, name: "Left over" },
      lines: [],
    });

    await sendChat(w.db, { chatId: w.chatId, lines: [] });

    const [{ version }] = await w.db
      .select({ version: chats.version })
      .from(chats)
      .where(eq(chats.id, w.chatId));
    expect(version).toBeGreaterThan(AHEAD);
    expect(w.service.held.chat(w.chatId)).toMatchObject({
      version,
      name: state.name,
    });
  });

  it("Confirm nothing is sent twice when the service holds a lower number", async () => {
    const w = await world();
    w.asked.mockClear();

    await sendMember(w.db, w.me);

    expect(
      w.asked.mock.calls.filter(([url]) =>
        String(url).includes("/v1/members/"),
      ),
    ).toHaveLength(1);
  });
});
