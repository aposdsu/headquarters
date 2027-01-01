// Acceptance tests for the server's side of "Message yourself": a chat with only
// yourself in it, who can see it, and that it's kept and deleted like any other
// chat. Vitest with PGlite and the stand-in messages service.
//
// The interface these assume: startChat with only the asker's own id in
// memberIds (Message yourself) makes a "direct" chat with that one member and
// no one else, answers { ok: true } with existing false, and answers the same
// chat with existing true when asked again. Choosing yourself together with
// others still means a chat with the others.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { deleteAccount, removeMember } from "@/server/actions/members.ts";
import { startChat } from "@/server/actions/messages.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  chatMembers,
  chats,
  featureSwitches,
  members,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { dailyTasks, handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { loadChatState } from "@/server/messages/state.ts";
import { createTestDb } from "../support/db.ts";

// What HQ does after it has answered, such as trying a call to the service at
// once. A test waits for all of it to finish.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

vi.setConfig({ testTimeout: 120_000 });

const START = new Date("2027-02-10T14:00:00Z");
const DAY = 24 * 60 * 60_000;
const SERVICE = "https://messages.example.test";

let t: Awaited<ReturnType<typeof createTestDb>>;
let service: ReturnType<typeof createStandIn>;
let n = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
  pinClock(START);
  clearSwitchCache();
  t = await createTestDb();
  for (const name of ["messages", "remove-members"]) {
    await t.db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  service = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (new URL(url).origin !== SERVICE) throw new TypeError("offline");
    return service.fetch(url, init);
  });
});
afterEach(async () => {
  await settled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

// ---- The world ----

type Person = { id: string; name: string };

async function person(firstName = "Pat"): Promise<Person> {
  const accountId = `account-${++n}`;
  const email = `${accountId}@example.test`;
  const lastName = `Stone${n}`;
  const name = `${firstName} ${lastName}`;
  await t.db.insert(accounts).values({ id: accountId, name, email });
  await t.db.insert(signInMethods).values({
    id: accountId,
    accountId,
    providerId: "credential",
    userId: accountId,
    password: "never-signs-in",
    createdAt: START,
    updatedAt: START,
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName, lastName, email, accountId })
    .returning({ id: members.id });
  return { id: member!.id, name };
}

async function officer() {
  const who = await person("Olive");
  await t.db.insert(admins).values({ memberId: who.id });
  return { memberId: who.id };
}

async function deliver() {
  await settled();
  await processOutbox(t.db, handlers);
  await settled();
}

async function dailyCheck() {
  for (const task of dailyTasks) {
    await task({
      db: t.db,
      qstash: { publish: vi.fn(async () => {}), verify: async () => true },
    }).catch(() => {});
  }
  await settled();
  await deliver();
}

const later = (ms: number) => pinClock(new Date(now().getTime() + ms));

const begin = (from: Person, others: Person[]) =>
  startChat(
    t.db,
    { memberId: from.id },
    { id: crypto.randomUUID(), memberIds: others.map((o) => o.id) },
  );

async function ownChat(who: Person) {
  const started = await begin(who, [who]);
  expect(started.ok, JSON.stringify(started)).toBe(true);
  if (!started.ok) throw new Error("not started");
  await deliver();
  return started.data.id;
}

const hqChat = async (id: string) =>
  (await t.db.select().from(chats).where(eq(chats.id, id)))[0];

describe("Message yourself", () => {
  it("Confirm choosing yourself makes a chat with only you in it, and choosing yourself again opens that one", async () => {
    const me = await person("Ada");
    const first = await begin(me, [me]);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    if (!first.ok) return;
    expect(first.data.existing).toBe(false);
    expect(first.data.kind).toBe("direct");
    await deliver();

    const people = await t.db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, first.data.id));
    expect(people.map((p) => p.memberId)).toEqual([me.id]);

    const again = await begin(me, [me]);
    expect(again.ok, JSON.stringify(again)).toBe(true);
    if (!again.ok) return;
    expect(again.data).toMatchObject({ id: first.data.id, existing: true });
    expect(await t.db.select().from(chats)).toHaveLength(1);
  });

  it("Confirm your chat with yourself is apart from your chats with other people, and each member has their own", async () => {
    const [me, ben] = [await person("Ada"), await person("Ben")];
    const mine = await ownChat(me);
    const bens = await ownChat(ben);
    const together = await begin(me, [ben]);
    expect(together.ok, JSON.stringify(together)).toBe(true);
    if (!together.ok) return;
    expect(new Set([mine, bens, together.data.id]).size).toBe(3);
    expect(together.data.existing).toBe(false);
    const theirs = await t.db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, together.data.id));
    expect(theirs.map((p) => p.memberId).sort()).toEqual(
      [me.id, ben.id].sort(),
    );
  });

  it("Confirm only you can see it: the messages service holds it with you alone, and it's not in anyone else's state", async () => {
    const [me, ben] = [await person("Ada"), await person("Ben")];
    const mine = await ownChat(me);
    await ownChat(ben);
    const state = await loadChatState(t.db, mine);
    expect(state!.people.map((p) => p.memberId)).toEqual([me.id]);
    const held = service.held.chat(mine);
    expect(held).not.toBeNull();
    expect(JSON.stringify(held)).not.toContain(ben.id);
  });

  it("Confirm the chat with yourself is kept while your account exists, and deleted 12 months after your account is deleted", async () => {
    const by = await officer();
    const [me, other] = [await person("Ada"), await person("Cal")];
    const mine = await ownChat(me);
    const others = await ownChat(other);

    await dailyCheck();
    later(400 * DAY);
    await dailyCheck();
    expect(await hqChat(mine), "kept while the account exists").toBeDefined();

    expect((await deleteAccount(t.db, by, { memberId: me.id })).ok).toBe(true);
    await deliver();
    // The daily check runs once a day, so the next one is tomorrow's.
    later(DAY);
    const found = now().getTime();
    await dailyCheck();
    expect((await hqChat(mine))!.emptiedAt?.getTime()).toBe(found);
    expect((await hqChat(others))!.emptiedAt).toBeNull();

    later(330 * DAY);
    await dailyCheck();
    expect(await hqChat(mine), "11 months after").toBeDefined();

    later(67 * DAY);
    await dailyCheck();
    await deliver();
    expect(await hqChat(mine), "over 12 months after, in HQ").toBeUndefined();
    expect(service.held.chat(mine), "in the service").toBeNull();
    expect(await hqChat(others), "someone else's stays").toBeDefined();
  });

  it("Confirm the chat with yourself of a member who was only removed from the chapter is not marked empty", async () => {
    const by = await officer();
    const me = await person("Ada");
    const mine = await ownChat(me);
    expect((await removeMember(t.db, by, { memberId: me.id })).ok).toBe(true);
    await deliver();
    await dailyCheck();
    expect((await hqChat(mine))!.emptiedAt).toBeNull();
  });
});
