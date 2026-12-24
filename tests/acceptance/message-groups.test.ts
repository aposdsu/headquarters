// Acceptance tests for what HQ and the messages service decide about a group:
// who's in it, who runs it, its name and description, and leaving.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`.
// Each test looks at HQ's own rows, at what the service `held`, and at what a
// member's own tab is answered.
//
// The interface these assume, in `server/actions/message-groups.ts`, each an
// action called as `action(db, actor, input)`:
//   addPeople    { chatId, memberIds }
//   removePerson { chatId, memberId }
//   leave        { chatId }
//   setAdmin     { chatId, memberId, isAdmin }
//   saveDetails  { chatId, name, description }   "" takes one away
// A refusal with words is `invalid-input` under the key of those words:
//   "group-full"         A group can have 4 people, you included.
//   "cant-get-messages"  Ben Stone can't be added to this group.
//   "same-people"        You already have a chat with these people
// and the answer for "same-people" also carries the id of the chat to open,
// wherever it's put. The limit is the chapter setting "messages:group-limit".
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
import { CHAPTER_START } from "@/lib/messages/may.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import {
  addPeople,
  leave,
  removePerson,
  saveDetails,
  setAdmin,
} from "@/server/actions/message-groups.ts";
import {
  deleteAccount,
  forcePasswordReset,
  removeMember,
} from "@/server/actions/members.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { startChat } from "@/server/actions/messages.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  auditLog,
  chapterSettings,
  chatMembers,
  chats,
  featureSwitches,
  members,
  messageSendingOff,
  outbox,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { chatPeople } from "@/server/messages/chats.ts";
import { saveTwoStepSettings } from "@/server/two-step.ts";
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
  const { db } = t;
  let at = Date.now();
  pinClock(new Date(at));
  /** Time passes, so what's said next is plainly after what came before. */
  const later = () => pinClock(new Date((at += MINUTE)));

  const service = createStandIn({ start: null, now: () => now().getTime() });
  // While `holding`, calls about a chat don't reach the service. They're kept,
  // to arrive later in whatever order a test likes.
  const calls = { holding: false, kept: [] as Request[] };
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (calls.holding && request.method === "PUT") {
      calls.kept.push(request);
      return Response.json({ ok: false }, { status: 500 });
    }
    return service.fetch(request);
  });
  await db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();

  let n = 0;
  async function person(
    firstName = "Pat",
    { twoStep = false }: { twoStep?: boolean } = {},
  ): Promise<Person> {
    const email = `member${++n}@example.test`;
    const name = `${firstName} Stone`;
    const accountId = randomUUID();
    await db.insert(accounts).values({
      id: accountId,
      name,
      email,
      twoFactorEnabled: twoStep,
    });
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

  /** A group whose first member starts it, so is its only group admin. */
  async function group(
    [first, ...others]: Person[],
    name?: string,
  ): Promise<string> {
    const result = await startChat(db, first!.actor, {
      id: randomUUID(),
      memberIds: others.map((o) => o.id),
      name,
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    await deliver();
    later();
    return result.data.id;
  }

  /** Does one of the actions and expects it to work, then delivers. */
  async function done(result: Promise<{ ok: boolean }>) {
    const answer = await result;
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    await deliver();
    later();
  }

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
      return {
        ...answer,
        texts: messages.map((m) => m.text),
        messages,
        lines: answer.items.flatMap((i) => (i.kind === "line" ? [i.line] : [])),
      };
    }
    /** The chats on their list. */
    async function list() {
      const answer = await ask({ type: "list" });
      if (answer.type !== "list") throw new Error(JSON.stringify(answer));
      return answer.chats;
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
    return { events, ask, view, list, say };
  }

  const rowsOf = (chatId: string) =>
    db
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id));

  const chatRow = async (chatId: string) =>
    (await db.select().from(chats).where(eq(chats.id, chatId)))[0]!;

  /** Everything HQ keeps about a chat, to see that a refusal changed none of it. */
  const kept = async (chatId: string) => ({
    chat: await chatRow(chatId),
    people: await rowsOf(chatId),
  });

  const inIt = async (chatId: string) =>
    (await rowsOf(chatId))
      .filter((r) => !r.leftAt)
      .map((r) => r.memberId)
      .sort();

  const adminsOf = async (chatId: string) =>
    (await rowsOf(chatId))
      .filter((r) => !r.leftAt && r.isAdmin)
      .map((r) => r.memberId)
      .sort();

  const lines = (chatId: string) => service.held.lines(chatId);

  const limit = (people: number) =>
    db
      .insert(chapterSettings)
      .values({ name: "messages:group-limit", value: String(people) });

  return {
    db,
    service,
    calls,
    later,
    person,
    people,
    officer,
    queued,
    deliver,
    group,
    done,
    tab,
    rowsOf,
    chatRow,
    kept,
    inIt,
    adminsOf,
    lines,
    limit,
  };
}

const ids = (...people: Person[]) => people.map((p) => p.id).sort();

const refusedAs = (key: string, words?: string) => ({
  ok: false,
  error: "invalid-input",
  fieldErrors: { [key]: [words ?? expect.any(String)] },
});

/** Refused, however it's said. */
const expectRefused = (result: { ok: boolean }) =>
  expect(result.ok, JSON.stringify(result)).toBe(false);

describe("The switch", () => {
  it("Confirm with the messages switch off, every group change answers not found and changes nothing", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const chatId = await w.group([ana!, ben!, cal!], "Rides");
    const before = await w.kept(chatId);
    const off = await saveSwitchAsSystemAdmin(w.db, {
      name: "messages",
      state: "off",
    });
    expect(off.ok).toBe(true);
    await w.deliver();

    const answers = [
      await addPeople(w.db, ana!.actor, { chatId, memberIds: [dee!.id] }),
      await removePerson(w.db, ana!.actor, { chatId, memberId: ben!.id }),
      await leave(w.db, ana!.actor, { chatId }),
      await setAdmin(w.db, ana!.actor, {
        chatId,
        memberId: ben!.id,
        isAdmin: true,
      }),
      await saveDetails(w.db, ana!.actor, {
        chatId,
        name: "Other",
        description: "",
      }),
    ];

    for (const answer of answers) {
      expect(answer).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.kept(chatId)).toEqual(before);
    expect(await w.queued()).toEqual([]);
  });
});

describe("Who may change a group", () => {
  it("Confirm someone who isn't in a group, or has left or been removed, can change nothing in it", async () => {
    const w = await world();
    const [ana, ben, cal, dee, eve, fay] = await w.people(
      "Ana",
      "Ben",
      "Cal",
      "Dee",
      "Eve",
      "Fay",
    );
    const chatId = await w.group([ana!, ben!, cal!, dee!], "Rides");
    await w.done(leave(w.db, cal!.actor, { chatId }));
    await w.done(removePerson(w.db, ana!.actor, { chatId, memberId: dee!.id }));
    const before = await w.kept(chatId);

    for (const who of [eve!, cal!, dee!]) {
      expectRefused(
        await addPeople(w.db, who.actor, { chatId, memberIds: [fay!.id] }),
      );
      expectRefused(
        await removePerson(w.db, who.actor, { chatId, memberId: ben!.id }),
      );
      expectRefused(await leave(w.db, who.actor, { chatId }));
      expectRefused(
        await setAdmin(w.db, who.actor, {
          chatId,
          memberId: who.id,
          isAdmin: true,
        }),
      );
      expectRefused(
        await saveDetails(w.db, who.actor, {
          chatId,
          name: "Mine now",
          description: "",
        }),
      );
    }

    expect(await w.kept(chatId)).toEqual(before);
    expect(await w.queued()).toEqual([]);
  });

  it("Confirm someone whose sending is off can't add people or change the name or description, and can once it's back on", async () => {
    const w = await world();
    const [ana, ben, cal, dee, eve] = await w.people(
      "Ana",
      "Ben",
      "Cal",
      "Dee",
      "Eve",
    );
    const chatId = await w.group([ana!, ben!, cal!], "Rides");
    await w.db
      .insert(messageSendingOff)
      .values([{ memberId: ben!.id }, { memberId: eve!.id }]);
    const before = await w.kept(chatId);
    const lines = [...w.lines(chatId)];
    const add = () =>
      addPeople(w.db, ben!.actor, { chatId, memberIds: [dee!.id] });
    const save = () =>
      saveDetails(w.db, ben!.actor, {
        chatId,
        name: "Carpool",
        description: "Who's driving",
      });

    const refusal = await startChat(w.db, ben!.actor, {
      id: randomUUID(),
      memberIds: [dee!.id],
    });
    expect(refusal).toMatchObject(refusedAs("sending-off"));
    expect(await add()).toEqual(refusal);
    expect(await save()).toEqual(refusal);
    for (const answer of [
      await addPeople(w.db, eve!.actor, { chatId, memberIds: [dee!.id] }),
      await saveDetails(w.db, eve!.actor, {
        chatId,
        name: "Mine",
        description: "",
      }),
    ]) {
      expect(answer).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.kept(chatId)).toEqual(before);
    expect(w.lines(chatId)).toEqual(lines);
    expect(await w.queued()).toEqual([]);

    await w.db.delete(messageSendingOff);
    await w.done(add());
    await w.done(save());
    expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!, cal!, dee!));
    expect(await w.chatRow(chatId)).toMatchObject({
      name: "Carpool",
      description: "Who's driving",
    });
  });

  it("Confirm only a group admin can remove someone or choose group admins", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const chatId = await w.group([ana!, ben!, cal!]);
    const before = await w.kept(chatId);

    expectRefused(
      await removePerson(w.db, ben!.actor, { chatId, memberId: cal!.id }),
    );
    expectRefused(
      await setAdmin(w.db, ben!.actor, {
        chatId,
        memberId: ben!.id,
        isAdmin: true,
      }),
    );
    expectRefused(
      await setAdmin(w.db, ben!.actor, {
        chatId,
        memberId: ana!.id,
        isAdmin: false,
      }),
    );
    // Nor can a group admin make one of someone who isn't in it.
    expectRefused(
      await setAdmin(w.db, ana!.actor, {
        chatId,
        memberId: dee!.id,
        isAdmin: true,
      }),
    );
    expect(await w.kept(chatId)).toEqual(before);
  });

  it("Confirm a one-to-one and a chapter chat can't be left or changed as a group is", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const direct = await w.group([ana!, ben!]);
    const chapter = randomUUID();
    await w.db.insert(chats).values({
      id: chapter,
      kind: "chapter",
      name: "Service",
      permissions: CHAPTER_START,
    });
    await w.db.transaction(async (tx) => {
      await chatPeople(tx, chapter, { add: [ana!.id, ben!.id], by: null });
    });
    await w.deliver();

    for (const chatId of [direct, chapter]) {
      const before = await w.kept(chatId);
      expectRefused(await leave(w.db, ana!.actor, { chatId }));
      expectRefused(
        await addPeople(w.db, ana!.actor, { chatId, memberIds: [cal!.id] }),
      );
      expectRefused(
        await removePerson(w.db, ana!.actor, { chatId, memberId: ben!.id }),
      );
      expectRefused(
        await saveDetails(w.db, ana!.actor, {
          chatId,
          name: "Other",
          description: "",
        }),
      );
      expect(await w.kept(chatId)).toEqual(before);
    }
  });
});

describe("Starting a group", () => {
  it("Confirm a new group has its name if it was given one, and the others see it once someone writes", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const named = await w.group([ana!, ben!, cal!], "Spring formal");
    const [anas, bens] = [await w.tab(ana!), await w.tab(ben!)];

    expect(w.service.held.chat(named)).toMatchObject({
      kind: "group",
      name: "Spring formal",
    });
    expect((await bens.list()).map((c) => c.chatId)).not.toContain(named);

    await anas.say(named, "Who's free on the 17th?");

    expect(await bens.list()).toMatchObject([
      { chatId: named, name: "Spring formal" },
    ]);
  });
});

describe("Adding people", () => {
  it("Confirm anyone in a group can add people, the group sees one line, and they see messages from then on", async () => {
    const w = await world();
    const [ana, ben, cal, dee, eve] = await w.people(
      "Ana",
      "Ben",
      "Cal",
      "Dee",
      "Eve",
    );
    const chatId = await w.group([ana!, ben!, cal!]);
    const anas = await w.tab(ana!);
    await anas.say(chatId, "Before they were here");
    const version = (await w.chatRow(chatId)).version;

    // Ben isn't a group admin.
    await w.done(
      addPeople(w.db, ben!.actor, { chatId, memberIds: [dee!.id, eve!.id] }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!, cal!, dee!, eve!));
    expect(await w.adminsOf(chatId)).toEqual(ids(ana!));
    expect((await w.chatRow(chatId)).version).toBeGreaterThan(version);
    expect(w.lines(chatId)).toMatchObject([
      { what: "added", byMemberId: ben!.id },
    ]);
    const added = w.lines(chatId)[0] as { memberIds: string[] };
    expect([...added.memberIds].sort()).toEqual(ids(dee!, eve!));

    await anas.say(chatId, "Welcome");
    const theirs = await (await w.tab(dee!)).view(chatId);
    expect(theirs.texts).toEqual(["Welcome"]);
    // What the note about hidden earlier messages goes by.
    expect(theirs.hidden).toBe(true);
    expect(theirs.lines).toMatchObject([{ what: "added" }]);
  });

  it("Confirm a group at its limit refuses more people and says what the limit is", async () => {
    const w = await world();
    const [ana, ben, cal, dee, eve] = await w.people(
      "Ana",
      "Ben",
      "Cal",
      "Dee",
      "Eve",
    );
    await w.limit(4);
    const chatId = await w.group([ana!, ben!, cal!]);
    const before = await w.kept(chatId);
    const full = refusedAs(
      "group-full",
      "A group can have 4 people, you included.",
    );

    // Two at once would make five, so neither is added.
    expect(
      await addPeople(w.db, ben!.actor, {
        chatId,
        memberIds: [dee!.id, eve!.id],
      }),
    ).toMatchObject(full);
    expect(await w.kept(chatId)).toEqual(before);
    expect(await w.queued()).toEqual([]);

    await w.done(addPeople(w.db, ben!.actor, { chatId, memberIds: [dee!.id] }));
    expect(
      await addPeople(w.db, ana!.actor, { chatId, memberIds: [eve!.id] }),
    ).toMatchObject(full);
    expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!, cal!, dee!));
  });

  it("Confirm two people adding at the same moment can't take a group past its limit", async () => {
    const w = await world();
    const [ana, ben, cal, dee, eve] = await w.people(
      "Ana",
      "Ben",
      "Cal",
      "Dee",
      "Eve",
    );
    await w.limit(4);
    const chatId = await w.group([ana!, ben!, cal!]);

    const answers = await Promise.all([
      addPeople(w.db, ana!.actor, { chatId, memberIds: [dee!.id] }),
      addPeople(w.db, ben!.actor, { chatId, memberIds: [eve!.id] }),
    ]);
    await w.deliver();

    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.find((a) => !a.ok)).toMatchObject(refusedAs("group-full"));
    expect(await w.inIt(chatId)).toHaveLength(4);
    expect(w.lines(chatId)).toHaveLength(1);
  });

  it("Confirm someone who can't be added for any reason is refused in the same words, which give no reason", async () => {
    const w = await world();
    const officer = await w.officer();
    const ana = await w.person("Ana", { twoStep: true });
    const ben = await w.person("Ben", { twoStep: true });
    const cal = await w.person("Cal", { twoStep: true });
    const good = await w.person("Dee", { twoStep: true });
    const sam = () => w.person("Sam", { twoStep: true });
    const removed = await sam();
    const deleted = await sam();
    const forced = await sam();
    const noSwitch = await sam();
    const noAccount = await sam();
    const notSetUp = await w.person("Sam");
    const chatId = await w.group([ana, ben, cal]);
    await w.db
      .update(members)
      .set({ accountId: null })
      .where(eq(members.id, noAccount.id));
    for (const change of [
      removeMember(w.db, officer.actor, { memberId: removed.id }),
      deleteAccount(w.db, officer.actor, { memberId: deleted.id }),
      forcePasswordReset(w.db, officer.actor, { memberId: forced.id }),
    ]) {
      expect((await change).ok).toBe(true);
    }
    await saveTwoStepSettings(w.db, {
      everyone: "required",
      admins: "required",
      app: true,
      email: false,
    });
    const switched = await saveSwitchAsSystemAdmin(w.db, {
      name: "messages",
      state: "some",
      memberIds: [
        ana,
        ben,
        cal,
        good,
        removed,
        forced,
        notSetUp,
        noAccount,
      ].map((p) => p.id),
    });
    expect(switched.ok).toBe(true);
    await w.deliver();
    const before = await w.kept(chatId);
    const words = refusedAs(
      "cant-get-messages",
      "Sam Stone can't be added to this group.",
    );

    const answers = [];
    for (const target of [removed, forced, notSetUp, noSwitch, noAccount]) {
      answers.push(
        await addPeople(w.db, ana.actor, {
          chatId,
          // With someone who could be, who isn't added either.
          memberIds: [good.id, target.id],
        }),
      );
    }

    expect(answers[0]).toMatchObject(words);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    // A deleted account has no name left to say.
    expect(
      await addPeople(w.db, ana.actor, { chatId, memberIds: [deleted.id] }),
    ).toMatchObject({ ok: false });
    expect(await w.kept(chatId)).toEqual(before);
    expect(await w.queued()).toEqual([]);
  });

  it("Confirm adding people that would make a group with the same people as another is refused, naming the chat to open", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const retreat = await w.group([ana!, ben!, cal!, dee!], "Retreat");
    const rides = await w.group([ana!, ben!, cal!], "Rides");
    const before = await w.kept(rides);

    const answer = await addPeople(w.db, ben!.actor, {
      chatId: rides,
      memberIds: [dee!.id],
    });

    expect(answer).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: {
        "same-people": [
          expect.stringContaining("You already have a chat with these people"),
        ],
      },
    });
    expect(JSON.stringify(answer)).toContain(retreat);
    expect(await w.kept(rides)).toEqual(before);
    expect(await w.queued()).toEqual([]);
  });

  it("Confirm a chapter chat or a one-to-one with the same people never stops people being added", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const chapter = randomUUID();
    await w.db.insert(chats).values({
      id: chapter,
      kind: "chapter",
      name: "Service",
      permissions: CHAPTER_START,
    });
    await w.db.transaction(async (tx) => {
      await chatPeople(tx, chapter, {
        add: [ana!, ben!, cal!, dee!].map((p) => p.id),
        by: null,
      });
    });
    await w.group([ana!, ben!]);
    const rides = await w.group([ana!, ben!, cal!]);

    await w.done(
      addPeople(w.db, ana!.actor, { chatId: rides, memberIds: [dee!.id] }),
    );
    // Down to two, then back to the two who also have a one-to-one.
    await w.done(leave(w.db, dee!.actor, { chatId: rides }));
    await w.done(leave(w.db, cal!.actor, { chatId: rides }));
    await w.done(leave(w.db, ben!.actor, { chatId: rides }));
    await w.done(
      addPeople(w.db, ana!.actor, { chatId: rides, memberIds: [ben!.id] }),
    );
    expect(await w.inIt(rides)).toEqual(ids(ana!, ben!));
  });
});

describe("Removing and leaving", () => {
  it("Confirm someone removed gets nothing more and can still read what they had", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const chatId = await w.group([ana!, ben!, cal!], "Rides");
    const [anas, cals] = [await w.tab(ana!), await w.tab(cal!)];
    await anas.say(chatId, "Leaving at eight");

    await w.done(removePerson(w.db, ana!.actor, { chatId, memberId: cal!.id }));
    const told = cals.events.length;
    await anas.say(chatId, "Now at nine");
    await w.done(
      saveDetails(w.db, ana!.actor, {
        chatId,
        name: "New rides",
        description: "",
      }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!));
    expect(
      (await w.rowsOf(chatId)).find((r) => r.memberId === cal!.id),
    ).toMatchObject({ leftHow: "removed", leftAt: expect.any(Date) });
    expect(w.lines(chatId)[0]).toMatchObject({
      what: "removed",
      byMemberId: ana!.id,
      memberIds: [cal!.id],
    });
    expect(JSON.stringify(cals.events.slice(told))).not.toMatch(
      /Now at nine|New rides/,
    );
    expect(await cals.list()).toMatchObject([
      { chatId, name: "Rides", you: { inChat: false, leftHow: "removed" } },
    ]);
    expect((await cals.view(chatId)).texts).toEqual(["Leaving at eight"]);
    expect((await cals.say(chatId, "Wait")).answer.type).toBe("refused");
  });

  it("Confirm someone who leaves has it off their list, the others see a line, and anyone in the group can add them back", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const chatId = await w.group([ana!, ben!, cal!]);
    const [anas, cals] = [await w.tab(ana!), await w.tab(cal!)];
    await anas.say(chatId, "Hello");

    await w.done(leave(w.db, cal!.actor, { chatId }));

    expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!));
    expect(await cals.list()).toEqual([]);
    expect((await anas.view(chatId)).lines).toMatchObject([
      { what: "left", byMemberId: cal!.id, memberIds: [cal!.id] },
    ]);

    // Ben isn't a group admin.
    await w.done(addPeople(w.db, ben!.actor, { chatId, memberIds: [cal!.id] }));
    expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!, cal!));
    expect(await cals.list()).toMatchObject([{ chatId }]);
  });

  it.each(["left", "removed"] as const)(
    "Confirm someone added back reads what they had and what's new, and nothing said while they were out (%s)",
    async (how) => {
      const w = await world();
      const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
      const chatId = await w.group([ana!, ben!, cal!]);
      const [anas, cals] = [await w.tab(ana!), await w.tab(cal!)];
      await anas.say(chatId, "Before");

      await w.done(
        how === "left"
          ? leave(w.db, cal!.actor, { chatId })
          : removePerson(w.db, ana!.actor, { chatId, memberId: cal!.id }),
      );
      const between = await anas.say(chatId, "While Cal was out");
      await w.done(
        saveDetails(w.db, ana!.actor, {
          chatId,
          name: "Without Cal",
          description: "",
        }),
      );
      await w.done(
        addPeople(w.db, ana!.actor, { chatId, memberIds: [cal!.id] }),
      );
      await anas.say(chatId, "Replying to that", between.messageId);

      const rows = (await w.rowsOf(chatId)).filter(
        (r) => r.memberId === cal!.id,
      );
      expect(rows).toMatchObject([
        { leftHow: how },
        { leftAt: null, isAdmin: false },
      ]);
      expect(rows[1]!.seesFrom.getTime()).toBeGreaterThan(
        rows[0]!.leftAt!.getTime(),
      );
      const theirs = await cals.view(chatId);
      expect(theirs.texts).toEqual(["Before", "Replying to that"]);
      expect(theirs.messages[1]!.replyTo).toEqual({
        state: "earlier",
        messageId: between.messageId,
      });
      expect(theirs.lines.map((l) => l.what)).not.toContain("named");
      expect(JSON.stringify(await cals.list())).not.toContain(
        "While Cal was out",
      );
    },
  );

  it("Confirm when the last group admin leaves, whoever has been in longest becomes one", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const chatId = await w.group([ana!, ben!, cal!]);
    // Ben goes and comes back, so Cal has now been in longer.
    await w.done(leave(w.db, ben!.actor, { chatId }));
    await w.done(addPeople(w.db, ana!.actor, { chatId, memberIds: [ben!.id] }));

    await w.done(leave(w.db, ana!.actor, { chatId }));

    expect(await w.adminsOf(chatId)).toEqual(ids(cal!));
    expect(
      w.service.held.chat(chatId)!.people.filter((p) => p.isAdmin),
    ).toMatchObject([{ memberId: cal!.id }]);
    expect(w.lines(chatId).slice(-2)).toMatchObject([
      { what: "left", byMemberId: ana!.id, memberIds: [ana!.id] },
      { what: "made-admin", memberIds: [cal!.id] },
    ]);
  });

  it("Confirm leaving or removing someone is never refused for leaving two groups with the same people", async () => {
    const w = await world();
    const [ana, ben, cal, dee, eve] = await w.people(
      "Ana",
      "Ben",
      "Cal",
      "Dee",
      "Eve",
    );
    const older = await w.group([ana!, ben!, cal!]);
    const leaving = await w.group([ana!, ben!, cal!, dee!]);
    const removing = await w.group([ana!, ben!, cal!, eve!]);

    await w.done(leave(w.db, dee!.actor, { chatId: leaving }));
    await w.done(
      removePerson(w.db, ana!.actor, { chatId: removing, memberId: eve!.id }),
    );

    for (const chatId of [older, leaving, removing]) {
      expect(await w.inIt(chatId)).toEqual(ids(ana!, ben!, cal!));
    }
    const again = await startChat(w.db, ana!.actor, {
      id: randomUUID(),
      memberIds: [ben!.id, cal!.id],
    });
    expect(again).toMatchObject({
      ok: true,
      data: { id: older, existing: true },
    });
  });
});

describe("Group admins", () => {
  it("Confirm a group admin can make another one and then stop being one, but the only one can't stop", async () => {
    const w = await world();
    const [ana, ben, cal] = await w.people("Ana", "Ben", "Cal");
    const chatId = await w.group([ana!, ben!, cal!]);

    expectRefused(
      await setAdmin(w.db, ana!.actor, {
        chatId,
        memberId: ana!.id,
        isAdmin: false,
      }),
    );
    expect(await w.adminsOf(chatId)).toEqual(ids(ana!));

    await w.done(
      setAdmin(w.db, ana!.actor, { chatId, memberId: ben!.id, isAdmin: true }),
    );
    expect(await w.adminsOf(chatId)).toEqual(ids(ana!, ben!));
    await w.done(
      setAdmin(w.db, ana!.actor, {
        chatId,
        memberId: ana!.id,
        isAdmin: false,
      }),
    );
    expect(await w.adminsOf(chatId)).toEqual(ids(ben!));
    expect(
      w.service.held.chat(chatId)!.people.filter((p) => p.isAdmin),
    ).toMatchObject([{ memberId: ben!.id }]);
    expect(w.lines(chatId)).toMatchObject([
      { what: "made-admin", byMemberId: ana!.id, memberIds: [ben!.id] },
      { what: "stopped-admin", memberIds: [ana!.id] },
    ]);
    // The new one can do what a group admin does.
    await w.done(removePerson(w.db, ben!.actor, { chatId, memberId: cal!.id }));
  });
});

describe("Name and description", () => {
  it("Confirm anyone in a group of up to 20 can change its name and description, and everyone sees it", async () => {
    const w = await world();
    const all = await w.people(
      ...Array.from({ length: 20 }, (_, i) => `P${i}`),
    );
    const [ana, ben] = all;
    const chatId = await w.group(all, "Rides");

    await w.done(
      saveDetails(w.db, ben!.actor, {
        chatId,
        name: "Carpool",
        description: "Who's driving",
      }),
    );

    expect(await w.chatRow(chatId)).toMatchObject({
      name: "Carpool",
      description: "Who's driving",
      detailsSet: {
        name: { memberId: ben!.id },
        description: { memberId: ben!.id },
      },
    });
    expect(w.service.held.chat(chatId)).toMatchObject({
      name: "Carpool",
      description: "Who's driving",
    });
    expect((await (await w.tab(ana!)).view(chatId)).chat).toMatchObject({
      name: "Carpool",
      description: "Who's driving",
    });
    expect(w.lines(chatId)).toHaveLength(2);
    expect(w.lines(chatId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          what: "named",
          value: "Carpool",
          byMemberId: ben!.id,
        }),
        expect.objectContaining({ what: "described", byMemberId: ben!.id }),
      ]),
    );

    // Saving what's there already changes nothing anyone would see.
    await w.done(
      saveDetails(w.db, ben!.actor, {
        chatId,
        name: "Carpool",
        description: "Who's driving",
      }),
    );
    expect(w.lines(chatId)).toHaveLength(2);

    await w.done(
      saveDetails(w.db, ana!.actor, { chatId, name: "", description: "" }),
    );
    expect(await w.chatRow(chatId)).toMatchObject({
      name: null,
      description: null,
    });
    expect(w.lines(chatId)).toContainEqual(
      expect.objectContaining({ what: "named", value: null }),
    );

    for (const tooLong of [
      { name: "x".repeat(61), description: "" },
      { name: "", description: "x".repeat(141) },
    ]) {
      expect(
        await saveDetails(w.db, ana!.actor, { chatId, ...tooLong }),
      ).toMatchObject({ ok: false, error: "invalid-input" });
    }
  });

  it("Confirm in a group of more than 20 only group admins can change its name and description, by any route", async () => {
    const w = await world();
    const all = await w.people(
      ...Array.from({ length: 21 }, (_, i) => `P${i}`),
    );
    const [ana, ben] = all;
    const chatId = await w.group(all, "Rides");
    const before = await w.kept(chatId);

    expectRefused(
      await saveDetails(w.db, ben!.actor, {
        chatId,
        name: "Ben's",
        description: "",
      }),
    );
    expectRefused(
      await saveDetails(w.db, ben!.actor, {
        chatId,
        name: "Rides",
        description: "Ben's",
      }),
    );
    // Starting the chat of the same people again, with a name.
    await startChat(w.db, ben!.actor, {
      id: randomUUID(),
      memberIds: all.filter((p) => p !== ben).map((p) => p.id),
      name: "Ben's",
    });
    await w.deliver();
    expect(await w.kept(chatId)).toEqual(before);

    await w.done(
      saveDetails(w.db, ana!.actor, {
        chatId,
        name: "Everyone's rides",
        description: "All of us",
      }),
    );
    expect(w.service.held.chat(chatId)).toMatchObject({
      name: "Everyone's rides",
      description: "All of us",
    });
  });
});

describe("Lines and the audit log", () => {
  it("Confirm two changes whose calls arrive in the wrong order leave each line there once, saying who did it", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const chatId = await w.group([ana!, ben!, cal!]);

    w.calls.holding = true;
    expect(
      (await addPeople(w.db, ben!.actor, { chatId, memberIds: [dee!.id] })).ok,
    ).toBe(true);
    await settled();
    w.later();
    expect(
      (await removePerson(w.db, ana!.actor, { chatId, memberId: cal!.id })).ok,
    ).toBe(true);
    await settled();
    w.calls.holding = false;

    // The later change's calls get there first.
    expect(w.calls.kept.length).toBeGreaterThanOrEqual(2);
    for (const call of [...w.calls.kept].reverse()) {
      expect((await w.service.fetch(call.clone())).status).toBe(200);
    }
    // Then the outbox sends both again.
    await w.deliver();

    expect(w.lines(chatId)).toHaveLength(2);
    expect(w.lines(chatId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          what: "added",
          byMemberId: ben!.id,
          memberIds: [dee!.id],
        }),
        expect.objectContaining({
          what: "removed",
          byMemberId: ana!.id,
          memberIds: [cal!.id],
        }),
      ]),
    );
    expect(
      w.service.held
        .chat(chatId)!
        .people.filter((p) => p.inChat)
        .map((p) => p.memberId)
        .sort(),
    ).toEqual(ids(ana!, ben!, dee!));
  });

  it("Confirm changing a group writes nothing in the audit log", async () => {
    const w = await world();
    const [ana, ben, cal, dee] = await w.people("Ana", "Ben", "Cal", "Dee");
    const chatId = await w.group([ana!, ben!, cal!]);
    const before = await w.db.select().from(auditLog);

    await w.done(addPeople(w.db, ana!.actor, { chatId, memberIds: [dee!.id] }));
    await w.done(
      setAdmin(w.db, ana!.actor, { chatId, memberId: ben!.id, isAdmin: true }),
    );
    await w.done(
      saveDetails(w.db, ana!.actor, {
        chatId,
        name: "Rides",
        description: "",
      }),
    );
    await w.done(removePerson(w.db, ana!.actor, { chatId, memberId: cal!.id }));
    await w.done(leave(w.db, dee!.actor, { chatId }));

    expect(await w.db.select().from(auditLog)).toEqual(before);
  });
});
