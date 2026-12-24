// Acceptance tests for what HQ and the messages service decide about blocking.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`.
// Each test looks at HQ's own rows, at what the service `held`, and at what a
// member's own tab is answered.
//
// The interface these assume:
//   server/actions/message-blocks.ts, each called as `action(db, actor, input)`:
//     block   { memberId }   (the action "messages.block")
//     unblock { memberId }   (the action "messages.unblock")
//   Doing either twice is a success that changes nothing.
//   A table `message_blocks` (blocker_member_id, blocked_member_id, created_at).
//   startChat and addPeople, when the one asking blocked someone they chose,
//   refuse with `invalid-input` under "you-blocked-them"; adding says
//     "You blocked Ben. Unblock them to add them."
//   and starting with just that person, with no chat yet,
//     "You blocked Ben. Unblock them to message them."
//   With a chat already, startChat answers with it.
//   When the one asking is the one blocked, they refuse exactly as for anyone
//   who can't get messages.
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callNamed,
  callPath,
  type Command,
  type Connection,
  type MessagesEvent,
} from "@/lib/messages/contract.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { removeMember, restoreMember } from "@/server/actions/members.ts";
import { block, unblock } from "@/server/actions/message-blocks.ts";
import { addPeople } from "@/server/actions/message-groups.ts";
import { startChat } from "@/server/actions/messages.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  chatMembers,
  chats,
  featureSwitches,
  members,
  notifications,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { messagesPeople } from "@/server/messages/people.ts";
import { loadMemberState } from "@/server/messages/state.ts";
import { createTestDb } from "../support/db.ts";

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

vi.setConfig({ testTimeout: 60_000 });

const SERVICE = "https://messages.test";
const MINUTE = 60_000;

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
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

type Person = { id: string; name: string; actor: { memberId: string } };
type Unasked<C> = C extends unknown ? Omit<C, "requestId"> : never;

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db, client } = t;
  let at = Date.now();
  pinClock(new Date(at));
  /** Time passes, so what's said next is plainly after what came before. */
  const later = () => pinClock(new Date((at += MINUTE)));

  const service = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", service.fetch);
  await db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();

  let n = 0;
  async function person(firstName = "Pat"): Promise<Person> {
    const email = `member${++n}@example.test`;
    const name = `${firstName} Stone`;
    const accountId = randomUUID();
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
    const [{ id }] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return { id, name, actor: { memberId: id } };
  }

  async function people(...firstNames: string[]) {
    const made: Person[] = [];
    for (const name of firstNames) made.push(await person(name));
    return made;
  }

  async function officer() {
    const m = await person("Olive");
    await db.insert(admins).values({ memberId: m.id });
    return m;
  }

  /** The messages jobs still to be done, oldest first. */
  const queued = () =>
    db
      .select()
      .from(outbox)
      .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt)))
      .orderBy(asc(outbox.createdAt));

  async function deliver() {
    await settled();
    await processOutbox(db, handlers);
    expect(await queued()).toEqual([]);
  }

  /** Does something and expects it to work, then delivers. */
  async function done<T extends { ok: boolean }>(result: Promise<T>) {
    const answer = await result;
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    await deliver();
    later();
    return answer;
  }

  const start = (who: Person, others: Person[], name?: string) =>
    startChat(db, who.actor, {
      id: randomUUID(),
      memberIds: others.map((o) => o.id),
      name,
    });

  /** A one-to-one for two, a group for more; the first starts it. */
  async function chat([first, ...others]: Person[], name?: string) {
    const result = await start(first!, others, name);
    if (!result.ok) throw new Error(JSON.stringify(result));
    await deliver();
    later();
    return result.data.id;
  }

  const blocks = (who: Person, them: Person) =>
    done(block(db, who.actor, { memberId: them.id }));
  const unblocks = (who: Person, them: Person) =>
    done(unblock(db, who.actor, { memberId: them.id }));

  /** Who blocked whom, as HQ keeps it, in a settled order. */
  const blockRows = async () =>
    (
      await client.query<{ blocker: string; blocked: string }>(
        `select blocker_member_id as blocker, blocked_member_id as blocked
           from message_blocks order by 1, 2`,
      )
    ).rows;

  async function introduce(memberId: string) {
    if (service.held.member(memberId)) return;
    const { method, key } = callNamed("member");
    const path = callPath("member", memberId);
    // The lowest version there is, so whatever HQ says wins.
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

  /** A tab of this member's, with everything the service tells it. */
  async function tab(who: Person) {
    await introduce(who.id);
    const connection = service.connect(who.id);
    open.push(connection);
    const events: MessagesEvent[] = [];
    connection.onEvent((event) => events.push(event));
    await vi.waitFor(() => expect(connection.state).toEqual({ is: "open" }));

    async function ask(command: Unasked<Command>) {
      const requestId = randomUUID();
      connection.send({ ...command, requestId } as Command);
      return vi.waitFor(() => {
        const answer = events.find(
          (e) => "requestId" in e && e.requestId === requestId,
        );
        expect(answer).toBeDefined();
        return answer!;
      });
    }
    /** What opening the chat shows them. */
    async function view(chatId: string) {
      const answer = await ask({ type: "open", chatId });
      if (answer.type !== "chat") throw new Error(JSON.stringify(answer));
      const messages = answer.items.flatMap((i) =>
        i.kind === "message" ? [i] : [],
      );
      return { ...answer, messages };
    }
    async function list() {
      const answer = await ask({ type: "list" });
      if (answer.type !== "list") throw new Error(JSON.stringify(answer));
      return answer;
    }
    async function say(chatId: string, text: string, replyTo?: string) {
      const messageId = randomUUID();
      const answer = await ask({
        type: "send",
        chatId,
        messageId,
        text,
        replyTo,
      });
      later();
      return { answer, messageId };
    }
    return { events, view, list, say };
  }

  const chatRow = async (chatId: string) =>
    (await db.select().from(chats).where(eq(chats.id, chatId)))[0]!;

  /** Everything HQ keeps about a chat. */
  const kept = async (chatId: string) => ({
    chat: await chatRow(chatId),
    people: await db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id)),
  });

  const takes = (chatId: string) => service.held.chat(chatId)!.takesMessages;

  return {
    db,
    service,
    person,
    people,
    officer,
    queued,
    deliver,
    done,
    start,
    chat,
    blocks,
    unblocks,
    blockRows,
    tab,
    chatRow,
    kept,
    takes,
  };
}

type World = Awaited<ReturnType<typeof world>>;

/**
 * Ben, and two members called Sam Stone: one who will block him and one who
 * has been removed from the chapter. With the same name, the whole of what HQ
 * answers about each can be compared.
 */
async function twoSams(w: World, { talked = false } = {}) {
  const officer = await w.officer();
  const [ben, sam, gone] = await w.people("Ben", "Sam", "Sam");
  if (talked) {
    await w.chat([ben!, sam!]);
    await w.chat([ben!, gone!]);
  }
  await w.done(removeMember(w.db, officer.actor, { memberId: gone!.id }));
  await w.blocks(sam!, ben!);
  return { ben: ben!, sam: sam!, gone: gone! };
}

const refusedAs = (key: string, words: unknown = expect.any(String)) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { [key]: [words] },
});

const youBlocked = (name: string) =>
  refusedAs("you-blocked-them", expect.stringContaining(`You blocked ${name}`));

/** A tab's answer without the number that only matches it to its question. */
const bare = (answer: MessagesEvent) => ({
  ...answer,
  requestId: undefined,
});

describe("The switch", () => {
  it("Confirm with the messages switch off, blocking and unblocking answer not found and change nothing", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    await w.blocks(ana!, ben!);
    const before = await w.blockRows();
    await w.done(
      saveSwitchAsSystemAdmin(w.db, { name: "messages", state: "off" }),
    );

    for (const answer of [
      await block(w.db, ana!.actor, { memberId: cal!.id }),
      await unblock(w.db, ana!.actor, { memberId: ben!.id }),
    ]) {
      expect(answer).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.blockRows()).toEqual(before);
    expect(await w.queued()).toEqual([]);
  });
});

describe("Blocking and unblocking", () => {
  it("Confirm blocking someone is saved and told to the messages service for whoever blocked, and unblocking takes it back", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");
    const chatId = await w.chat([ana!, ben!]);
    const version = (await w.chatRow(chatId)).version;

    await w.blocks(ana!, ben!);

    expect(await w.blockRows()).toEqual([
      { blocker: ana!.id, blocked: ben!.id },
    ]);
    const blockedAt = (await w.chatRow(chatId)).version;
    expect(blockedAt).toBeGreaterThan(version);
    expect(w.service.held.member(ana!.id)!.blocked).toEqual([ben!.id]);
    expect(w.service.held.member(ben!.id)?.blocked ?? []).toEqual([]);
    // Whenever HQ sends their state again, the block goes with it.
    expect((await loadMemberState(w.db, ana!.id, 999))!.blocked).toEqual([
      ben!.id,
    ]);
    expect((await loadMemberState(w.db, ben!.id, 999))!.blocked).toEqual([]);

    await w.unblocks(ana!, ben!);

    expect(await w.blockRows()).toEqual([]);
    expect((await w.chatRow(chatId)).version).toBeGreaterThan(blockedAt);
    expect(w.service.held.member(ana!.id)!.blocked).toEqual([]);
  });

  it("Confirm someone you've never written to can be blocked, and no chat is made", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");

    await w.blocks(ana!, ben!);

    expect(await w.blockRows()).toEqual([
      { blocker: ana!.id, blocked: ben!.id },
    ]);
    expect(await w.db.select().from(chats)).toEqual([]);
    expect(w.service.held.member(ana!.id)!.blocked).toEqual([ben!.id]);
  });

  it("Confirm blocking or unblocking twice does no harm", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");

    await w.blocks(ana!, ben!);
    await w.blocks(ana!, ben!);
    expect(await w.blockRows()).toEqual([
      { blocker: ana!.id, blocked: ben!.id },
    ]);

    await w.unblocks(ana!, ben!);
    await w.unblocks(ana!, ben!);
    expect(await w.blockRows()).toEqual([]);
    expect(w.service.held.member(ana!.id)!.blocked).toEqual([]);
  });

  it("Confirm you can't block yourself or someone who doesn't exist", async () => {
    const w = await world();
    const [ana] = await w.people("Ana");

    for (const memberId of [ana!.id, randomUUID()]) {
      const answer = await block(w.db, ana!.actor, { memberId });
      expect(answer.ok, JSON.stringify(answer)).toBe(false);
    }
    expect(await w.blockRows()).toEqual([]);
    expect(await w.queued()).toEqual([]);
  });
});

describe("Nothing tells the blocked person", () => {
  it("Confirm blocking and unblocking write no audit entry, notify nobody and queue nothing about the blocked person", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");
    await w.chat([ana!, ben!]);
    const audit = await w.db.select().from(auditLog);
    const told = await w.db.select().from(notifications);
    const before = new Set(
      (await w.db.select().from(outbox)).map((row) => row.id),
    );

    await w.blocks(ana!, ben!);
    await w.unblocks(ana!, ben!);

    expect(await w.db.select().from(auditLog)).toEqual(audit);
    expect(await w.db.select().from(notifications)).toEqual(told);
    const queued = (await w.db.select().from(outbox)).filter(
      (row) => !before.has(row.id),
    );
    for (const row of queued) expect(row.kind).toMatch(/^messages-/);
    for (const row of queued.filter((r) => r.kind === "messages-member")) {
      expect(row.payload).toEqual({ memberIds: [ana!.id] });
    }
  });

  it("Confirm the blocked person still sees whoever blocked them in the list of members, and nothing they're sent says block", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");
    const chatId = await w.chat([ana!, ben!]);
    const bens = await w.tab(ben!);
    await bens.say(chatId, "Hello");
    const listed = await messagesPeople(w.db, ben!.actor);
    const seen = bens.events.length;

    await w.blocks(ana!, ben!);
    const after = [await bens.list(), await bens.view(chatId)];

    expect(await messagesPeople(w.db, ben!.actor)).toEqual(listed);
    const sent = JSON.stringify([bens.events.slice(seen), after]);
    // The only trace of the word is their own list of blocked members, empty.
    expect(sent.replaceAll('"blocked":[]', "")).not.toMatch(/block/i);
  });
});

describe("Starting a chat", () => {
  it.each([
    ["with no chat between them yet", false],
    ["with a chat they had already", true],
  ])(
    "Confirm the blocked person can't start a chat with whoever blocked them, in the same words as for anyone who can't get messages (%s)",
    async (_, talked) => {
      const w = await world();
      const { ben, sam, gone } = await twoSams(w, { talked });
      const [cal] = await w.people("Cal");
      const before = await w.db.select().from(chats);

      for (const others of [[], [cal!]]) {
        const blocked = await w.start(ben, [sam, ...others]);
        const unable = await w.start(ben, [gone, ...others]);
        expect(blocked).toMatchObject(refusedAs("cant-get-messages"));
        expect(blocked).toEqual(unable);
      }
      expect(await w.db.select().from(chats)).toEqual(before);
    },
  );

  it("Confirm starting a chat with someone you blocked says you blocked them", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    await w.blocks(ana!, ben!);

    expect(await w.start(ana!, [ben!])).toMatchObject(
      refusedAs(
        "you-blocked-them",
        "You blocked Ben. Unblock them to message them.",
      ),
    );
    expect(await w.start(ana!, [ben!, cal!])).toMatchObject(youBlocked("Ben"));
    expect(await w.db.select().from(chats)).toEqual([]);

    await w.unblocks(ana!, ben!);
    expect((await w.start(ana!, [ben!])).ok).toBe(true);
  });

  it("Confirm asking for your chat with someone you blocked opens it and makes no other", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");
    const chatId = await w.chat([ana!, ben!]);
    await w.blocks(ana!, ben!);

    const answer = await w.start(ana!, [ben!]);

    expect(answer).toMatchObject({
      ok: true,
      data: { id: chatId, existing: true },
    });
    expect(await w.db.select().from(chats)).toHaveLength(1);
  });

  it("Confirm a block stands only between those two, so someone else can still put both in a group", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    await w.blocks(ana!, ben!);

    expect((await w.start(cal!, [ana!, ben!])).ok).toBe(true);
    const rides = await w.chat([cal!, ana!, dee!]);
    await w.done(
      addPeople(w.db, cal!.actor, { chatId: rides, memberIds: [ben!.id] }),
    );
    expect(w.service.held.chat(rides)!.people).toHaveLength(4);
  });
});

describe("Adding to a group", () => {
  it("Confirm the blocked person can't add whoever blocked them, in the same words as for anyone who can't be added", async () => {
    const w = await world();
    const { ben, sam, gone } = await twoSams(w);
    const [cal, dee, eve] = await w.people("Cal", "Dee", "Eve");
    const chatId = await w.chat([ben, cal!, dee!]);
    const before = await w.kept(chatId);
    const add = (memberIds: string[]) =>
      addPeople(w.db, ben.actor, { chatId, memberIds });

    // Alone, and beside someone who could be added, who isn't either.
    for (const others of [[], [eve!.id]]) {
      const blocked = await add([...others, sam.id]);
      expect(blocked).toMatchObject(
        refusedAs(
          "cant-get-messages",
          "Sam Stone can't be added to this group.",
        ),
      );
      expect(blocked).toEqual(await add([...others, gone.id]));
    }
    expect(await w.kept(chatId)).toEqual(before);
    expect(await w.queued()).toEqual([]);
  });

  it("Confirm adding someone you blocked says you blocked them, and works once you unblock them", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const chatId = await w.chat([ana!, cal!, dee!]);
    await w.blocks(ana!, ben!);
    const before = await w.kept(chatId);
    const add = () =>
      addPeople(w.db, ana!.actor, { chatId, memberIds: [ben!.id] });

    expect(await add()).toMatchObject(
      refusedAs(
        "you-blocked-them",
        "You blocked Ben. Unblock them to add them.",
      ),
    );
    expect(await w.kept(chatId)).toEqual(before);

    await w.unblocks(ana!, ben!);
    await w.done(add());
  });
});

describe("A one-to-one", () => {
  it("Confirm a one-to-one takes no messages from either while one of them is blocked, and both can write again after Unblock", async () => {
    const w = await world();
    const officer = await w.officer();
    const [ana, ben, gil] = await w.people("Ana", "Ben", "Gil");
    const chatId = await w.chat([ana!, ben!]);
    const withGil = await w.chat([ben!, gil!]);
    const [anas, bens] = [await w.tab(ana!), await w.tab(ben!)];
    await anas.say(chatId, "Before the block");
    await w.done(removeMember(w.db, officer.actor, { memberId: gil!.id }));

    await w.blocks(ana!, ben!);

    expect(w.takes(chatId)).toBe(false);
    const fromBen = await bens.say(chatId, "Are you there?");
    const toGil = await bens.say(withGil, "Are you there?");
    expect(fromBen.answer.type).toBe("refused");
    expect(bare(fromBen.answer)).toEqual(bare(toGil.answer));
    expect((await anas.say(chatId, "Nor me")).answer.type).toBe("refused");
    // What was said before is still there for both.
    for (const tab of [anas, bens]) {
      const view = await tab.view(chatId);
      expect(view.chat.takesMessages).toBe(false);
      expect(view.messages).toHaveLength(1);
    }

    await w.unblocks(ana!, ben!);

    expect(w.takes(chatId)).toBe(true);
    expect((await bens.say(chatId, "Hello again")).answer.type).toBe("sent");
    expect((await anas.say(chatId, "Hi")).answer.type).toBe("sent");
  });

  it("Confirm a blocked one-to-one stays closed when something else sends the chat again", async () => {
    const w = await world();
    const officer = await w.officer();
    const [ana, ben] = await w.people("Ana", "Ben");
    const chatId = await w.chat([ana!, ben!]);
    await w.blocks(ana!, ben!);

    await w.done(removeMember(w.db, officer.actor, { memberId: ben!.id }));
    await w.done(restoreMember(w.db, officer.actor, { memberId: ben!.id }));

    expect(w.takes(chatId)).toBe(false);
  });

  it("Confirm when each blocked the other, the chat stays closed until both have undone it", async () => {
    const w = await world();
    const [ana, ben] = await w.people("Ana", "Ben");
    const chatId = await w.chat([ana!, ben!]);
    await w.blocks(ana!, ben!);
    await w.blocks(ben!, ana!);
    expect(await w.blockRows()).toHaveLength(2);

    await w.unblocks(ana!, ben!);

    expect(await w.blockRows()).toEqual([
      { blocker: ben!.id, blocked: ana!.id },
    ]);
    expect(w.takes(chatId)).toBe(false);
    // Ana's own block is gone, so she's told only what anyone would be.
    expect(await w.start(ana!, [ben!])).toMatchObject(
      refusedAs("cant-get-messages"),
    );

    await w.unblocks(ben!, ana!);
    expect(w.takes(chatId)).toBe(true);
  });
});

describe("A group they're both in", () => {
  it("Confirm their messages and quotes of them are hidden from whoever blocked them and count for nothing, until Unblock", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const chatId = await w.chat([ana!, ben!, cal!], "Rides");
    const [anas, bens, cals] = [
      await w.tab(ana!),
      await w.tab(ben!),
      await w.tab(cal!),
    ];
    await w.blocks(ana!, ben!);

    const theirs = await bens.say(chatId, "From Ben");
    expect(theirs.answer.type).toBe("sent");

    expect((await anas.list()).unread).toBe(0);
    let view = await anas.view(chatId);
    expect(view.messages).toMatchObject([{ from: ben!.id, hidden: true }]);
    expect(view.chat.you.unread).toBe(0);
    expect(view.chat.last).toMatchObject({ hidden: true });
    expect((await cals.view(chatId)).messages).toMatchObject([
      { text: "From Ben", hidden: false },
    ]);
    expect((await cals.list()).unread).toBe(1);

    await cals.say(chatId, "Replying to Ben", theirs.messageId);
    view = await anas.view(chatId);
    expect(view.messages[1]).toMatchObject({
      hidden: false,
      replyTo: { state: "blocked", messageId: theirs.messageId },
    });
    expect(view.chat.you.unread).toBe(1);

    await w.unblocks(ana!, ben!);
    view = await anas.view(chatId);
    expect(view.messages.map((m) => m.hidden)).toEqual([false, false]);
  });

  it("Confirm nothing about a shared group changes for the blocked person or the others", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const chatId = await w.chat([ana!, ben!, cal!], "Rides");
    const [anas, bens, cals] = [
      await w.tab(ana!),
      await w.tab(ben!),
      await w.tab(cal!),
    ];
    await anas.say(chatId, "From Ana");
    const seenBy = async (tab: typeof bens) => {
      const { chat, people, items } = await tab.view(chatId);
      return { chat, people, items };
    };
    const before = {
      hq: await w.kept(chatId),
      lines: w.service.held.lines(chatId),
      ben: await seenBy(bens),
      cal: await seenBy(cals),
    };

    await w.blocks(ana!, ben!);

    expect({
      hq: await w.kept(chatId),
      lines: w.service.held.lines(chatId),
      ben: await seenBy(bens),
      cal: await seenBy(cals),
    }).toEqual(before);
    expect((await bens.say(chatId, "Still here")).answer.type).toBe("sent");
    expect((await anas.say(chatId, "Me too")).answer.type).toBe("sent");
  });
});
