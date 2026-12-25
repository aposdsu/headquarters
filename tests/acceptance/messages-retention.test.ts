// Acceptance tests for HQ's side of erasing messages: deleting an account, and
// the daily check that keeps the messages service the same as HQ and deletes
// the chats nobody needs. There is no screen, so these are Vitest tests with
// PGlite. The service is the stand-in: HQ's signed calls go to it in place of
// `fetch`, through a wrapper that notes each one.
import { and, asc, eq, inArray, isNull, like, not } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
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
import { DELIVERY_MAX_ATTEMPTS, processOutbox } from "@/server/jobs/outbox.ts";
import { sendChat } from "@/server/messages/jobs.ts";
import { callMessages, messagesService } from "@/server/messages/service.ts";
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

type Call = {
  method: string;
  path: string;
  body: { chats?: { id: string; version: number }[] } | null;
  /** What the service answered, when it did. */
  answer?: unknown;
};

let t: Awaited<ReturnType<typeof createTestDb>>;
let service: ReturnType<typeof createStandIn>;
/** HQ's calls to the service, in order. */
let calls: Call[];
/** Runs as a call arrives. What it answers is given instead of the service's. */
let meanwhile: ((call: Call) => Promise<Response | void>) | undefined;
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
  calls = [];
  meanwhile = undefined;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { origin, pathname } = new URL(url);
    // Anything else, such as an email that's queued too, goes nowhere.
    if (origin !== SERVICE) throw new TypeError("offline");
    const call: Call = {
      method: init?.method ?? "GET",
      path: pathname,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const instead = await meanwhile?.(call);
    const response = instead ?? (await service.fetch(url, init));
    if (response.ok) call.answer = await response.clone().json();
    return response;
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

/** Carries out what's queued, as a delivery does. */
async function deliver() {
  await settled();
  await processOutbox(t.db, handlers);
  await settled();
}

const publish = vi.fn(async () => {});
/** The daily work of the 6:00 am sweep. */
async function sweep() {
  for (const task of dailyTasks) {
    // Another feature's daily work failing here isn't this test's business.
    await task({
      db: t.db,
      qstash: { publish, verify: async () => true },
    }).catch(() => {});
  }
  await settled();
}

/** The sweep, and the delivery of what it queued. */
async function dailyCheck() {
  await sweep();
  await deliver();
}

const later = (ms: number) => pinClock(new Date(now().getTime() + ms));

async function chatOf(from: Person, others: Person[]) {
  const id = crypto.randomUUID();
  const started = await startChat(
    t.db,
    { memberId: from.id },
    { id, memberIds: others.map((other) => other.id) },
  );
  expect(started.ok, JSON.stringify(started)).toBe(true);
  await settled();
  return id;
}

/** A group saved straight into HQ, with no job to tell the service. */
async function savedGroup(
  people: Person[],
  over: Partial<typeof chats.$inferInsert> = {},
) {
  const [chat] = await t.db
    .insert(chats)
    .values({
      kind: "group",
      name: "Made Up Group",
      peopleKey: `made-up-${++n}`,
      startedByMemberId: people[0]!.id,
      ...over,
    })
    .returning({ id: chats.id });
  await t.db.insert(chatMembers).values(
    people.map((one) => ({
      chatId: chat!.id,
      memberId: one.id,
      joinedAt: START,
      seesFrom: START,
    })),
  );
  return chat!.id;
}

/** A chapter chat that can only be read until then. */
function closingChapterChat(people: Person[], until: Date) {
  return savedGroup(people, {
    kind: "chapter",
    name: "Made Up Chapter Chat",
    peopleKey: null,
    startedByMemberId: null,
    permissions: {
      write: "everyone",
      react: "everyone",
      add: "admins",
      pin: "admins",
      remove: "admins",
      edit: "admins",
    },
    readOnlyUntil: until,
    readOnlyWhy: "deleted",
  });
}

/** A group everyone has left, as long ago as this. */
async function emptiedGroup(people: Person[], ago: number) {
  const chatId = await chatOf(people[0]!, people.slice(1));
  const at = new Date(now().getTime() - ago);
  await t.db
    .update(chatMembers)
    .set({ leftAt: at, leftHow: "left" })
    .where(eq(chatMembers.chatId, chatId));
  await t.db.update(chats).set({ emptiedAt: at }).where(eq(chats.id, chatId));
  return chatId;
}

const hqChat = async (id: string) =>
  (await t.db.select().from(chats).where(eq(chats.id, id)))[0];

async function expectDeleted(chatId: string, what: string) {
  expect(await hqChat(chatId), `${what}, in HQ`).toBeUndefined();
  expect(service.held.chat(chatId), `${what}, in the service`).toBeNull();
}

async function expectKept(chatId: string, what: string) {
  expect(await hqChat(chatId), `${what}, in HQ`).toBeDefined();
  expect(service.held.chat(chatId), `${what}, in the service`).not.toBeNull();
}

const jobs = (kind: string) =>
  t.db
    .select()
    .from(outbox)
    .where(eq(outbox.kind, kind))
    .orderBy(asc(outbox.createdAt));

const waiting = () =>
  t.db
    .select({ kind: outbox.kind, lastError: outbox.lastError })
    .from(outbox)
    .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt)));

const erasing = (who: Person) =>
  calls.filter(
    (call) => call.method === "DELETE" && call.path === `/v1/members/${who.id}`,
  );

/**
 * No name or device of theirs: what HQ may still say of them is that a former
 * member was there.
 */
function expectNothingOf(who: Person, chatIds: string[]) {
  const member = service.held.member(who.id);
  if (member) expect(member).toMatchObject({ mayUse: false, devices: [] });
  expect(JSON.stringify(member)).not.toContain(who.name);
  for (const chatId of chatIds) {
    const chat = service.held.chat(chatId);
    expect(JSON.stringify(chat)).not.toContain(who.name);
  }
}

/** An officer, and someone in a group and a one-to-one the service holds. */
async function aboutToGo() {
  const by = await officer();
  const [pat, ana, ben] = [
    await person("Quentin"),
    await person("Ana"),
    await person("Ben"),
  ];
  const theirs = [await chatOf(ana, [pat, ben]), await chatOf(ana, [pat])];
  await dailyCheck();
  expect(service.held.member(pat.id)).not.toBeNull();
  const remove = async () => {
    const result = await deleteAccount(t.db, by, { memberId: pat.id });
    expect(result.ok, JSON.stringify(result)).toBe(true);
  };
  return { pat, ana, ben, theirs, remove };
}

/** HQ's calls to delete a chat from the service. */
const deleting = () =>
  calls.filter(
    (call) => call.method === "DELETE" && call.path.startsWith("/v1/chats/"),
  );

/** HQ's record of the chats it deleted: a job for each, to tell the service. */
async function expectDeletionJobs(chatIds: string[]) {
  const rows = await jobs("messages-chat-deleted");
  expect(rows).toHaveLength(chatIds.length);
  for (const chatId of chatIds) {
    expect(
      rows.filter((row) => JSON.stringify(row.payload).includes(chatId)),
    ).toHaveLength(1);
  }
}

const lastCheck = async () => (await jobs("messages-check")).at(-1)!;

async function expectCheckDone() {
  const check = await lastCheck();
  expect(check.lastError).toBeNull();
  expect(check.doneAt).not.toBeNull();
}

/**
 * The check failed, saying how many chats HQ can't explain and not which, and
 * is left to the daily sweep.
 */
async function expectCheckRefused(chatIds: string[]) {
  const check = await lastCheck();
  expect(check.doneAt).toBeNull();
  expect(check.attempts).toBeGreaterThanOrEqual(DELIVERY_MAX_ATTEMPTS);
  const [said] = (check.lastError ?? "").split("\n");
  expect(said).toMatch(new RegExp(`\\b${chatIds.length}\\b`));
  for (const chatId of chatIds) {
    expect(check.lastError).not.toContain(chatId);
  }
}

function expectStillHeld(chatIds: string[]) {
  expect(deleting()).toEqual([]);
  for (const chatId of chatIds) {
    expect(service.held.chat(chatId), "still in the service").not.toBeNull();
  }
}

/**
 * Takes chats out of HQ with no record of it, as a wrong list would, and
 * answers with what puts them back.
 */
async function mislay(chatIds: string[]) {
  const rows = await t.db
    .select()
    .from(chats)
    .where(inArray(chats.id, chatIds));
  const people = await t.db
    .select()
    .from(chatMembers)
    .where(inArray(chatMembers.chatId, chatIds));
  await t.db.delete(chats).where(inArray(chats.id, chatIds));
  return async () => {
    await t.db.insert(chats).values(rows);
    await t.db.insert(chatMembers).values(people);
  };
}

// ---- A deleted account ----

describe("Deleting an account", () => {
  it("Confirm deleting an account queues one job for it, and once delivered the service has erased them", async () => {
    const { pat, ana, theirs, remove } = await aboutToGo();

    await remove();
    await remove();

    const queued = await jobs("messages-account-deleted");
    expect(queued).toHaveLength(1);
    expect(JSON.stringify(queued[0]!.payload)).toContain(pat.id);

    await deliver();

    expect(erasing(pat).at(-1)?.answer).toEqual({ done: true });
    expect(erasing(ana)).toEqual([]);
    expectNothingOf(pat, theirs);
    expect((await jobs("messages-account-deleted"))[0]!.doneAt).not.toBeNull();
    expect(await waiting()).toEqual([]);
  });

  it("Confirm once the account job has run, the others in a chat with the deleted member see Former member and none of their name", async () => {
    const { pat, ana, ben, theirs, remove } = await aboutToGo();
    const [group, direct] = theirs as [string, string];
    expect(
      service.held.chat(group)?.people.find((one) => one.memberId === pat.id)
        ?.name,
      "named while they have an account",
    ).toBe(pat.name);

    await remove();
    await deliver();

    for (const chatId of [group, direct]) {
      const chat = service.held.chat(chatId)!;
      const them = chat.people.find((one) => one.memberId === pat.id);
      expect(them?.name, "what the others see").toBe("Former member");
      expect(JSON.stringify(chat)).not.toContain(pat.name);
      expect(JSON.stringify(chat)).not.toContain("Quentin");
    }
    const others = service.held
      .chat(group)!
      .people.filter((one) => one.memberId !== pat.id)
      .map((one) => one.name)
      .sort();
    expect(others).toEqual([ana.name, ben.name].sort());
  });

  it("Confirm HQ keeps asking the service to erase an account while there's more to erase, and stops once it's done", async () => {
    const { pat, remove } = await aboutToGo();
    let more = 3;
    meanwhile = async (call) => {
      if (call.path !== `/v1/members/${pat.id}` || call.method !== "DELETE")
        return;
      if (more > 0) {
        more -= 1;
        return Response.json({ done: false });
      }
    };

    await remove();
    for (let i = 0; i < 10; i += 1) {
      await deliver();
      later(60 * 60_000);
    }

    expect(erasing(pat).map((call) => call.answer)).toEqual([
      { done: false },
      { done: false },
      { done: false },
      { done: true },
    ]);
    expect((await jobs("messages-account-deleted"))[0]!.doneAt).not.toBeNull();
  });

  it("Confirm erasing an account that fails is tried again, and finishes once the service is back", async () => {
    const { pat, theirs, remove } = await aboutToGo();
    service.answerCalls("fail");

    await remove();
    await deliver();

    expect((await jobs("messages-account-deleted"))[0]!.doneAt).toBeNull();
    expect(JSON.stringify(service.held.member(pat.id))).toContain(pat.name);

    service.answerCalls("answer");
    later(60 * 60_000);
    await deliver();

    expect(erasing(pat).at(-1)?.answer).toEqual({ done: true });
    expectNothingOf(pat, theirs);
    expect((await jobs("messages-account-deleted"))[0]!.doneAt).not.toBeNull();
  });

  it("Confirm erasing an account that never succeeds stays among HQ's jobs as failed, never marked done", async () => {
    const { pat, remove } = await aboutToGo();
    service.answerCalls("fail");

    await remove();
    for (let day = 0; day < DELIVERY_MAX_ATTEMPTS + 2; day += 1) {
      await deliver();
      later(DAY);
    }

    const failed = await jobs("messages-account-deleted");
    expect(failed).toHaveLength(1);
    const [job] = failed;
    expect(job!.doneAt).toBeNull();
    expect(job!.attempts).toBeGreaterThanOrEqual(DELIVERY_MAX_ATTEMPTS);
    expect(job!.lastError).toBeTruthy();
    expect(erasing(pat).length).toBeGreaterThanOrEqual(DELIVERY_MAX_ATTEMPTS);
  });

  it("Confirm with the messages switch off, the daily work asks nothing about versions or deleting, and a deleted account is still erased", async () => {
    const { pat, theirs, remove } = await aboutToGo();
    const off = await saveSwitchAsSystemAdmin(t.db, {
      name: "messages",
      state: "off",
    });
    expect(off.ok, JSON.stringify(off)).toBe(true);
    await deliver();
    calls = [];

    for (let day = 0; day < 3; day += 1) {
      later(DAY);
      await dailyCheck();
    }

    expect(
      calls.filter(
        (call) => call.method === "DELETE" || call.path === "/v1/versions",
      ),
    ).toEqual([]);

    await remove();
    await deliver();

    expect(erasing(pat).at(-1)?.answer).toEqual({ done: true });
    expectNothingOf(pat, theirs);
  });

  it("Confirm an account deleted while HQ has no address for the messages service is erased by the daily check once it has, once only", async () => {
    const { pat, remove } = await aboutToGo();
    const by = await officer();
    const neverInAChat = await person("Lee");
    vi.stubEnv("MESSAGES_URL", undefined);

    await remove();
    const gone = await deleteAccount(t.db, by, { memberId: neverInAChat.id });
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    later(DAY);
    await dailyCheck();
    expect(await jobs("messages-account-deleted")).toEqual([]);
    expect(erasing(pat)).toEqual([]);

    vi.stubEnv("MESSAGES_URL", SERVICE);
    later(DAY);
    await dailyCheck();
    await deliver();

    const queued = await jobs("messages-account-deleted");
    expect(queued).toHaveLength(1);
    expect(JSON.stringify(queued[0]!.payload)).toContain(pat.id);
    expect(queued[0]!.doneAt).not.toBeNull();
    expect(erasing(pat).at(-1)?.answer).toEqual({ done: true });
    expect(service.held.member(pat.id)).toBeNull();

    const asked = erasing(pat).length;
    later(DAY);
    await dailyCheck();
    await deliver();
    expect(await jobs("messages-account-deleted")).toHaveLength(1);
    expect(erasing(pat)).toHaveLength(asked);
  });

  it("Confirm erasing an account with a very long history stops for the day and carries on with the next daily sweep, with no failure reported", async () => {
    const { pat, remove } = await aboutToGo();
    let tooLong = true;
    let asked = 0;
    meanwhile = async (call) => {
      if (call.path !== `/v1/members/${pat.id}` || call.method !== "DELETE")
        return;
      asked += 1;
      // It gives in at last, so asking without end can't hang the test.
      if (tooLong && asked < 200) return Response.json({ done: false });
    };
    /** A delivery, which leaves to the sweep what has been put off. */
    const delivery = async () => {
      await settled();
      const result = await processOutbox(t.db, handlers, {
        maxAttempts: DELIVERY_MAX_ATTEMPTS,
      });
      await settled();
      return result;
    };
    /** The sweep: everything waiting, then the daily work. */
    const nightly = async () => {
      const result = await processOutbox(t.db, handlers);
      await sweep();
      await delivery();
      return result;
    };

    await remove();
    await settled();
    // Other features' jobs aren't this test's business.
    await t.db.delete(outbox).where(not(like(outbox.kind, "messages-%")));
    expect((await delivery()).failed).toBe(0);

    // The try right after the deletion and the first delivery: 20 each at most.
    const first = erasing(pat).length;
    expect(first).toBeGreaterThanOrEqual(20);
    expect(first).toBeLessThanOrEqual(40);
    for (let hour = 0; hour < 3; hour += 1) {
      later(60 * 60_000);
      await delivery();
    }
    expect(erasing(pat), "no more that day").toHaveLength(first);

    later(DAY);
    expect((await nightly()).failed).toBe(0);
    expect(erasing(pat), "20 more the next day").toHaveLength(first + 20);
    expect((await jobs("messages-account-deleted"))[0]!.doneAt).toBeNull();

    tooLong = false;
    later(DAY);
    await nightly();
    expect(erasing(pat).at(-1)?.answer).toEqual({ done: true });
    expect((await jobs("messages-account-deleted"))[0]!.doneAt).not.toBeNull();
  });
});

// ---- The daily check ----

describe("The daily check", () => {
  it("Confirm the daily sweep queues the check once a day, however often it runs", async () => {
    await person();

    await sweep();
    await sweep();
    expect(await jobs("messages-check")).toHaveLength(1);
    await deliver();
    await sweep();
    expect(await jobs("messages-check")).toHaveLength(1);

    later(DAY);
    await sweep();
    expect(await jobs("messages-check")).toHaveLength(2);
  });

  it("Confirm the daily check compares every chat in one call, and sends HQ's state only for those that differ", async () => {
    const people = [await person("Ana"), await person("Ben")];
    const ids: string[] = [];
    for (let i = 0; i < 120; i += 1) ids.push(await savedGroup(people));
    const [changed, missing] = ids as [string, string];
    for (const chatId of ids) {
      if (chatId !== missing) await sendChat(t.db, { chatId, lines: [] });
    }
    await t.db
      .update(chats)
      .set({ name: "Renamed Made Up Group", version: 2 })
      .where(eq(chats.id, changed));
    calls = [];

    await dailyCheck();

    const compared = calls.filter((call) => call.path === "/v1/versions");
    expect(compared).toHaveLength(1);
    expect(compared[0]!.body!.chats!.map((chat) => chat.id).sort()).toEqual(
      [...ids].sort(),
    );
    expect(
      calls
        .filter((call) => call.path.startsWith("/v1/chats/"))
        .map((call) => `${call.method} ${call.path}`)
        .sort(),
    ).toEqual([`PUT /v1/chats/${changed}`, `PUT /v1/chats/${missing}`].sort());
    expect(service.held.chat(changed)).toMatchObject({
      version: 2,
      name: "Renamed Made Up Group",
    });
    expect(service.held.chat(missing)).toMatchObject({ version: 1 });
  });

  it("Confirm the daily check erases no chat HQ has no record of deleting, and fails saying how many there are, after sending those that differ", async () => {
    const [ana, ben, cal] = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
    ];
    const unknown = [await chatOf(ana, [ben]), await chatOf(ana, [cal])];
    const differs = await chatOf(ben, [cal]);
    for (const chatId of unknown) {
      await t.db.delete(chats).where(eq(chats.id, chatId));
    }
    await t.db
      .update(chats)
      .set({ name: "Renamed Made Up Group", version: 2 })
      .where(eq(chats.id, differs));
    calls = [];

    await dailyCheck();
    await deliver();

    expectStillHeld(unknown);
    expect(service.held.chat(differs)).toMatchObject({ version: 2 });
    await expectCheckRefused(unknown);
    expect(await jobs("messages-chat-deleted")).toEqual([]);
  });

  it("Confirm a chat made while the daily check is asking is neither erased nor an error", async () => {
    const [ana, ben] = [await person("Ana"), await person("Ben")];
    let made: string | undefined;
    meanwhile = async (call) => {
      if (call.path !== "/v1/versions" || made) return;
      made = crypto.randomUUID();
      // Not waiting for what runs after an answer: this call may be part of it.
      const started = await startChat(
        t.db,
        { memberId: ana.id },
        { id: made, memberIds: [ben.id] },
      );
      expect(started.ok, JSON.stringify(started)).toBe(true);
    };

    await dailyCheck();
    await deliver();

    expect(made, "a chat was made during the call").toBeDefined();
    expect(
      calls.find((call) => call.path === "/v1/versions")?.answer,
    ).toMatchObject({ unknown: [made!] });
    expect(deleting()).toEqual([]);
    await expectKept(made!, "the chat made meanwhile");
    await expectCheckDone();
  });

  it("Confirm with HQ's database empty, the daily check erases nothing and fails", async () => {
    const [ana, ben, cal] = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
    ];
    const held = [
      await chatOf(ana, [ben]),
      await chatOf(ana, [cal]),
      await chatOf(ana, [ben, cal]),
    ];
    await t.db.delete(chats);
    await t.db.delete(outbox);
    calls = [];

    await dailyCheck();
    await deliver();

    expectStillHeld(held);
    await expectCheckRefused(held);

    later(DAY);
    await dailyCheck();
    await deliver();
    expectStillHeld(held);
    await expectCheckRefused(held);
  });

  it("Confirm with HQ's database put back to an earlier day, the daily check erases none of the chats made since, and still sends the state of those HQ has", async () => {
    const [ana, ben, cal] = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
    ];
    const before = [await chatOf(ana, [ben]), await chatOf(ana, [cal])];
    await dailyCheck();
    later(DAY);
    const since = [await chatOf(ben, [cal]), await chatOf(ana, [ben, cal])];
    // Back to before these were made: neither they nor their jobs are there.
    for (const chatId of since) {
      await t.db.delete(chats).where(eq(chats.id, chatId));
      await t.db.delete(outbox).where(like(outbox.key, `%${chatId}%`));
    }
    const [differs] = before as [string, string];
    await t.db
      .update(chats)
      .set({ name: "Renamed Made Up Group", version: 2 })
      .where(eq(chats.id, differs));
    calls = [];

    await dailyCheck();
    await deliver();

    expectStillHeld([...before, ...since]);
    expect(service.held.chat(differs)).toMatchObject({ version: 2 });
    await expectCheckRefused(since);
  });

  it("Confirm a chat HQ deleted that a late state brings back in the service is erased at the next check", async () => {
    const people = [await person("Ana"), await person("Ben")];
    const chatId = await emptiedGroup(
      [...people, await person("Cal")],
      397 * DAY,
    );
    await deliver();
    const late = structuredClone(service.held.chat(chatId))!;
    await dailyCheck();
    await deliver();
    await expectDeleted(chatId, "the empty chat");

    await callMessages(messagesService()!, "chat", {
      about: chatId,
      body: { state: late, lines: [] },
    });
    expect(service.held.chat(chatId)).not.toBeNull();
    calls = [];
    later(DAY);
    await dailyCheck();
    await deliver();

    await expectDeleted(chatId, "the chat that came back");
    expect(deleting().map((call) => call.path)).toContain(
      `/v1/chats/${chatId}`,
    );
    await expectCheckDone();
  });

  it("Confirm on a day the service has a chat HQ can't explain, nothing at all is erased, and once HQ has it back the next check erases what's due", async () => {
    const [ana, ben, cal, dee] = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
      await person("Dee"),
    ];
    // One HQ really deleted, which a late state then brings back.
    const gone = await emptiedGroup([ana, ben, cal], 397 * DAY);
    await deliver();
    const late = structuredClone(service.held.chat(gone))!;
    await dailyCheck();
    await deliver();
    await expectDeleted(gone, "the empty chat");

    const listed = [await chatOf(ana, [ben]), await chatOf(ana, [cal])];
    const missing = [await chatOf(ben, [cal]), await chatOf(cal, [dee])];
    const due = await emptiedGroup([ana, ben, dee], 397 * DAY);
    await deliver();
    await callMessages(messagesService()!, "chat", {
      about: gone,
      body: { state: late, lines: [] },
    });
    // Half of the service's chats aren't on HQ's list.
    const putBack = await mislay(missing);
    calls = [];

    later(DAY);
    await dailyCheck();
    await deliver();

    expectStillHeld([gone, due, ...listed, ...missing]);
    expect(await hqChat(due), "the chat due to be deleted").toBeDefined();
    await expectDeletionJobs([gone]);
    // Two of the three it doesn't have: the third it deleted itself.
    await expectCheckRefused(missing);

    await putBack();
    later(DAY);
    await dailyCheck();
    await deliver();

    await expectDeleted(gone, "the chat that came back");
    await expectDeleted(due, "the chat that was due");
    for (const chatId of [...listed, ...missing]) {
      await expectKept(chatId, "a chat that isn't over");
    }
    await expectDeletionJobs([gone, due]);
    await expectCheckDone();
  });

  it("Confirm a chat nobody has been in for 12 months is deleted from HQ and the service, and one emptied 11 months ago stays", async () => {
    const people = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
    ];
    const long = await emptiedGroup(people, 397 * DAY);
    const recent = await emptiedGroup(
      [...people, await person("Dee")],
      330 * DAY,
    );
    await deliver();

    await dailyCheck();
    await deliver();

    await expectDeleted(long, "the chat empty for over 12 months");
    await expectKept(recent, "the chat empty for 11 months");
    await expectDeletionJobs([long]);
    await expectCheckDone();
  });

  it("Confirm a chapter chat whose 30 days are up is deleted from HQ and the service, and one with days left stays", async () => {
    const people = [await person("Ana"), await person("Ben")];
    const due = await closingChapterChat(
      people,
      new Date(now().getTime() - DAY),
    );
    const open = await closingChapterChat(
      people,
      new Date(now().getTime() + 5 * DAY),
    );
    for (const chatId of [due, open]) {
      await sendChat(t.db, { chatId, lines: [] });
    }

    await dailyCheck();
    await deliver();

    await expectDeleted(due, "the chapter chat whose time is up");
    await expectKept(open, "the chapter chat with days left");
    await expectDeletionJobs([due]);
    await expectCheckDone();
  });

  it("Confirm a chat due to be deleted while the service is down is gone from both sides after the next day's check", async () => {
    const people = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
    ];
    const empty = await emptiedGroup(people, 397 * DAY);
    const closed = await closingChapterChat(
      people,
      new Date(now().getTime() - DAY),
    );
    await sendChat(t.db, { chatId: closed, lines: [] });
    await deliver();
    service.answerCalls("fail");
    await dailyCheck();

    // The chats couldn't be compared, so nothing is deleted on either side.
    await expectKept(empty, "the empty chat");
    await expectKept(closed, "the chapter chat");
    expect(await jobs("messages-chat-deleted")).toEqual([]);

    service.answerCalls("answer");
    later(DAY);
    await dailyCheck();
    await deliver();

    await expectDeleted(empty, "the empty chat");
    await expectDeleted(closed, "the chapter chat");
    await expectDeletionJobs([empty, closed]);
    for (const job of await jobs("messages-chat-deleted")) {
      expect(job.doneAt).not.toBeNull();
    }
  });

  it("Confirm a one-to-one of two deleted accounts is marked empty by the first check and deleted 12 months later, and one with a removed person isn't", async () => {
    const by = await officer();
    const [ana, ben, cal, dee] = [
      await person("Ana"),
      await person("Ben"),
      await person("Cal"),
      await person("Dee"),
    ];
    const both = await chatOf(ana, [ben]);
    const one = await chatOf(cal, [dee]);
    for (const memberId of [ana.id, ben.id, dee.id]) {
      expect((await deleteAccount(t.db, by, { memberId })).ok).toBe(true);
    }
    expect((await removeMember(t.db, by, { memberId: cal.id })).ok).toBe(true);
    await deliver();

    const found = now().getTime();
    await dailyCheck();

    const emptiedAt = (await hqChat(both))!.emptiedAt;
    expect(emptiedAt?.getTime()).toBe(found);
    expect((await hqChat(one))!.emptiedAt).toBeNull();

    later(330 * DAY);
    await dailyCheck();
    expect((await hqChat(both))?.emptiedAt, "not marked again").toEqual(
      emptiedAt,
    );
    await expectKept(both, "11 months after it was found empty");

    later(67 * DAY);
    await dailyCheck();
    await deliver();

    await expectDeleted(both, "over 12 months after it was found empty");
    await expectDeletionJobs([both]);
    await expectKept(one, "the one-to-one with someone only removed");
    expect((await hqChat(one))!.emptiedAt).toBeNull();
  });
});
