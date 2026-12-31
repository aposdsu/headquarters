// Acceptance tests for the chapter's chats: making one for account types,
// groups and positions, keeping its people in step with them, what each person
// can read, deleting one, and what "Manage chapter chats" opens to someone who
// isn't in a chat. The "Manage chapter chats" permission itself is tested in
// chapter-chats.test.ts, and the screens in chapter-chats-people.spec.ts and
// messages-live.spec.ts.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`.
// It doesn't erase chats yet, so the call that does is answered here.
//
// The interface these assume:
//
//   server/db/schema.ts   chatAudiences { chatId, accountTypeId, groupId,
//     positionId }, one of the last three in each row. None for the whole
//     chapter's chat, which has `chats.everyone`. `chats.waiting` holds how
//     many who could be in a full chat don't fit.
//   server/actions/chapter-chats.ts, each called as action(db, actor, input):
//     createChapterChat      { id, name, accountTypeIds, groupIds,
//                              positionIds, adminMemberId? }  data { id }
//                            `adminMemberId` is for a maker who isn't one of
//                            its people. Choosing every account type but the
//                            one called Alumni (by name or plural name), which
//                            is how former members are told apart, makes it
//                            the whole chapter's. With no such type nobody is
//                            told apart, so then no choice does.
//     setChapterChatPeople   { chatId, accountTypeIds, groupIds, positionIds }
//     setChapterChatEarlier  { chatId, on }
//     deleteChapterChat      { chatId }
//     undoDeleteChapterChat  { chatId }
//     saveChapterChatDetails { chatId, name?, description? }, where one left
//                            out stays as it is
//   Their audit entries are "chapter-chats.create", ".set-people",
//   ".set-earlier", ".delete", ".undo-delete" and ".save-details", with the
//   chat's name as the record's name. A refusal with words is `invalid-input`
//   with those words among its field errors.
//   server/messages/chapter-chats.ts
//     chatSettings(db, access, chatId)  what "Chat permissions" shows: at least
//       { name, size, waiting }. Null, or a refusal, for someone who is
//       neither a group admin of it nor holds "Manage chapter chats".
//     listChapterChats(db, access)  every one, each with at least
//       { id, waiting }.
//   HQ logs "chapter-chats.full", with the chat's name, when `waiting` goes
//   up.
//   server/messages/chats.ts  `chatPeople` and `makeChat` throw rather than
//     put more than 500 in any chat.
//   The daily sweep's part for this is a daily task in a file of
//   server/jobs/work/ named messages*.ts or chapter-chats*.ts.
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callNamed,
  callPath,
  COMMANDS,
  type Command,
  type Connection,
  type MessagesEvent,
} from "@/lib/messages/contract.ts";
import { CHAPTER_START } from "@/lib/messages/may.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import {
  createAccountType,
  editAccountType,
} from "@/server/actions/account-types.ts";
import {
  createChapterChat,
  deleteChapterChat,
  saveChapterChatDetails,
  setChapterChatEarlier,
  setChapterChatPeople,
  undoDeleteChapterChat,
} from "@/server/actions/chapter-chats.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import {
  addHolders,
  deleteGroup,
  removeHolder,
  setPositionHolders,
} from "@/server/actions/groups.ts";
import { disablePosition } from "@/server/actions/position-changes.ts";
import { importPeople } from "@/server/actions/import-people.ts";
import { updateMembers } from "@/server/actions/member-update.ts";
import {
  deleteAccount,
  forcePasswordReset,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import {
  addPeople,
  leave,
  removePerson,
  saveDetails,
  setAdmin,
} from "@/server/actions/message-groups.ts";
import {
  saveMemberRows,
  setMemberPositions,
  setMemberStatus,
} from "@/server/actions/officer-table.ts";
import { startChat } from "@/server/actions/messages.ts";
import { acceptInvitation } from "@/server/actions/onboarding.ts";
import { completeTransition } from "@/server/actions/transitions.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  accountTypes,
  admins,
  auditLog,
  chapterSettings,
  chatAudiences,
  chatMembers,
  chats,
  featureSwitches,
  grants,
  groups,
  invitations,
  memberAccountTypes,
  members,
  outbox,
  messageSendingOff,
  positionHolders,
  positions,
  positionTransitions,
  rolePermissions,
  roles,
  signInMethods,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { changeSwitch } from "@/server/features/command.ts";
import { newInvitationToken } from "@/server/invitations.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import {
  chatSettings,
  listChapterChats,
} from "@/server/messages/chapter-chats.ts";
import { chatPeople, makeChat, whoIsIn } from "@/server/messages/chats.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { startDueTerms } from "@/server/term-start.ts";
import { createTestDb } from "../support/db.ts";
import { createFakeQstash } from "./fake-qstash";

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

vi.setConfig({ testTimeout: 60_000, hookTimeout: 90_000 });

const SERVICE = "https://messages.test";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.parse("2027-02-10T20:00:00Z");
const CANARY = "zzsecretzz";

type DailyWork = {
  default: {
    daily?: { order: number; task: (ctx: never) => Promise<unknown> }[];
  };
};
/** The daily sweep's files for messages and chapter chats, as they are now. */
const dailyWork = () =>
  Promise.all(
    readdirSync(path.resolve("server/jobs/work"))
      .filter((file) => /^(messages|chapter-chats).*\.ts$/.test(file))
      .map(
        (file) =>
          import(
            /* @vite-ignore */ `../../server/jobs/work/${file}`
          ) as Promise<DailyWork>,
      ),
  );

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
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
type Chosen = {
  accountTypeIds?: string[];
  groupIds?: string[];
  positionIds?: string[];
};

const chosen = (c: Chosen) => ({
  accountTypeIds: c.accountTypeIds ?? [],
  groupIds: c.groupIds ?? [],
  positionIds: c.positionIds ?? [],
});
const ids = (...people: Person[]) => people.map((p) => p.id).sort();

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  let at = START;
  pinClock(new Date(at));
  /** Time passes, so what's said next is plainly after what came before. */
  const later = (by = MINUTE) => pinClock(new Date((at += by)));
  const goTo = (when: string) => pinClock(new Date((at = Date.parse(when))));

  const service = createStandIn({ start: null, now: () => now().getTime() });
  /** Every call HQ made to the service, as "PUT /v1/chats/<id>". */
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const { pathname, origin } = new URL(request.url);
    if (origin === SERVICE) calls.push(`${request.method} ${pathname}`);
    if (request.method === "DELETE" && pathname.startsWith("/v1/chats/")) {
      return Response.json({ ok: true });
    }
    return service.fetch(request);
  });

  await db
    .insert(featureSwitches)
    .values(
      [
        "messages",
        "roster",
        "remove-members",
        "groups-and-positions",
        "chapter-setup",
        "invitations",
        "apoonline-import",
        "force-password-reset",
        "transitions",
      ].map((name) => ({ name, state: "everyone" as const })),
    );
  await db.insert(featureSwitches).values({
    name: "start-a-term",
    state: "off",
  });
  clearSwitchCache();
  await db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });

  const one = async <T>(rows: Promise<T[]>) => (await rows)[0]!;
  const spring = await one(
    db
      .insert(terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      })
      .returning(),
  );
  const fall = await one(
    db
      .insert(terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-17",
      })
      .returning(),
  );

  const accountType = (name: string) =>
    one(
      db
        .insert(accountTypes)
        .values({ name, pluralName: `${name} members` })
        .returning(),
    );
  const group = (name: string) =>
    one(db.insert(groups).values({ name }).returning());
  const position = (groupId: string, name: string) =>
    one(db.insert(positions).values({ groupId, name }).returning());

  const rookie = await accountType("Rookie");
  const regular = await accountType("Regular");
  // Called Alumni (or Alum), so its members are former ones.
  const alum = await accountType("Alum");
  const service_ = await group("Service Committee");
  const socials = await group("Socials Committee");
  const chair = await position(service_.id, "Service Chair");
  const scribe = await position(service_.id, "Scribe");
  const host = await position(socials.id, "Host");

  let n = 0;
  async function person(
    firstName = "Pat",
    {
      type,
      holds = [],
      account = true,
    }: { type?: string; holds?: string[]; account?: boolean } = {},
  ): Promise<Person> {
    const email = `member${++n}@example.test`;
    const name = `${firstName} Stone`;
    const accountId = randomUUID();
    if (account) {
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
    const { id } = await one(
      db
        .insert(members)
        .values({
          firstName,
          lastName: "Stone",
          email,
          accountId: account ? accountId : null,
        })
        .returning({ id: members.id }),
    );
    if (type) {
      await db
        .insert(memberAccountTypes)
        .values({ memberId: id, termId: spring.id, accountTypeId: type });
    }
    for (const positionId of holds) {
      await db
        .insert(positionHolders)
        .values({ memberId: id, positionId, termId: spring.id });
    }
    return { id, name, actor: { memberId: id } };
  }

  /** Many members of one type, written straight in. */
  async function crowd(
    size: number,
    type: string,
    { account = true }: { account?: boolean } = {},
  ): Promise<Person[]> {
    const rows = Array.from({ length: size }, () => {
      const i = ++n;
      return {
        i,
        accountId: randomUUID(),
        email: `member${i}@example.test`,
      };
    });
    if (account) {
      await db.insert(accounts).values(
        rows.map((r) => ({
          id: r.accountId,
          name: `Crowd ${r.i}`,
          email: r.email,
        })),
      );
    }
    const made = await db
      .insert(members)
      .values(
        rows.map((r) => ({
          firstName: "Crowd",
          lastName: `${r.i}`,
          email: r.email,
          accountId: account ? r.accountId : null,
        })),
      )
      .returning({ id: members.id });
    await db.insert(memberAccountTypes).values(
      made.map((m) => ({
        memberId: m.id,
        termId: spring.id,
        accountTypeId: type,
      })),
    );
    return made.map((m) => ({
      id: m.id,
      name: "Crowd",
      actor: { memberId: m.id },
    }));
  }

  /** An admin, who holds every permission. */
  const officer = await person("Olive");
  await db.insert(admins).values({ memberId: officer.id });

  async function withPermission(who: Person, permission: string) {
    const role = await one(
      db
        .insert(roles)
        .values({ name: `Made role ${++n}` })
        .returning(),
    );
    await db.insert(rolePermissions).values({ roleId: role.id, permission });
    await db
      .insert(grants)
      .values({ roleId: role.id, termId: spring.id, memberId: who.id });
    return who;
  }
  /** Someone whose only permission is "Manage chapter chats". */
  const holder = async (firstName = "Harper") =>
    withPermission(await person(firstName), "manage-chapter-chats");

  const queued = () =>
    db
      .select()
      .from(outbox)
      .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt)))
      .orderBy(asc(outbox.createdAt));

  /** Delivers until nothing is queued: some jobs queue more. */
  async function deliver() {
    await settled();
    for (let pass = 0; pass < 5; pass++) {
      await processOutbox(db, handlers);
      if ((await queued()).length === 0) return;
    }
    expect(await queued()).toEqual([]);
  }

  /** Does something that should work, then delivers. */
  async function done<T extends { ok: boolean }>(result: Promise<T>) {
    const answer = await result;
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    await deliver();
    later();
    return answer;
  }

  /** Makes a chapter chat and answers with its id. */
  async function make(
    by: Person,
    what: Chosen,
    { name = "Committee chat", admin }: { name?: string; admin?: Person } = {},
  ) {
    const id = randomUUID();
    await done(
      createChapterChat(db, by.actor, {
        id,
        name,
        ...chosen(what),
        adminMemberId: admin?.id,
      }),
    );
    return id;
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

  /** A tab of this member's. */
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
    async function view(chatId: string) {
      const answer = await ask({ type: "open", chatId });
      if (answer.type !== "chat") throw new Error(JSON.stringify(answer));
      const messages = answer.items.flatMap((i) =>
        i.kind === "message" ? [i] : [],
      );
      return {
        ...answer,
        messages,
        texts: messages.map((m) => m.text),
        lines: answer.items.flatMap((i) => (i.kind === "line" ? [i.line] : [])),
      };
    }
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
  const chatRow = async (chatId: string) =>
    (await db.select().from(chats).where(eq(chats.id, chatId)))[0]!;
  const kept = async (chatId: string) => ({
    chat: await chatRow(chatId),
    people: await rowsOf(chatId),
  });
  const entries = async () =>
    (await db.select().from(auditLog).orderBy(asc(auditLog.at))).filter((e) =>
      e.action.startsWith("chapter-chats."),
    );
  const lines = (chatId: string) => service.held.lines(chatId);

  /** The daily sweep's work for messages and chapter chats, nothing delivered. */
  async function sweepTasks() {
    const tasks = (await dailyWork()).flatMap((w) => w.default.daily ?? []);
    for (const { task } of tasks.sort((a, b) => a.order - b.order)) {
      await task({ db, qstash: createFakeQstash() } as never);
    }
  }

  /** The daily sweep's work, and what it queued delivered. */
  async function sweep() {
    await sweepTasks();
    await deliver();
  }

  const switchMessages = (
    state: "off" | "some" | "everyone",
    memberIds?: string[],
  ) =>
    saveSwitchAsSystemAdmin(db, {
      name: "messages",
      state,
      ...(memberIds && { memberIds }),
    });

  return {
    db,
    service,
    calls,
    later,
    goTo,
    spring: spring.id,
    fall: fall.id,
    rookie: rookie.id,
    regular: regular.id,
    alum: alum.id,
    serviceGroup: service_.id,
    socialsGroup: socials.id,
    chair: chair.id,
    scribe: scribe.id,
    host: host.id,
    accountType,
    person,
    crowd,
    officer,
    holder,
    withPermission,
    queued,
    deliver,
    done,
    make,
    tab,
    rowsOf,
    inIt,
    adminsOf,
    chatRow,
    kept,
    entries,
    lines,
    sweepTasks,
    sweep,
    switchMessages,
  };
}
type World = Awaited<ReturnType<typeof world>>;

const expectRefused = (result: { ok: boolean }) =>
  expect(result.ok, JSON.stringify(result)).toBe(false);
const refusedSaying = (result: unknown, words: string) => {
  expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  expect(JSON.stringify(result)).toContain(words);
};
const expectOk = (result: { ok: boolean }) =>
  expect(result.ok, JSON.stringify(result)).toBe(true);

/** What "Chat permissions" gives this person, or null when it gives nothing. */
async function settingsFor(w: World, who: Person, chatId: string) {
  try {
    return await chatSettings(w.db, await loadAccess(w.db, who.id), chatId);
  } catch {
    return null;
  }
}

describe("The switch", () => {
  it("Confirm with the messages switch off, every chapter chat action answers not found, its settings give nothing and nothing changes", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair] },
      {
        admin: ana,
      },
    );
    const before = await w.kept(chatId);
    await w.done(w.switchMessages("off"));

    const answers = [
      await createChapterChat(w.db, w.officer.actor, {
        id: randomUUID(),
        name: "Another",
        ...chosen({ positionIds: [w.chair] }),
        adminMemberId: ana.id,
      }),
      await setChapterChatPeople(w.db, ana.actor, {
        chatId,
        ...chosen({ positionIds: [w.host] }),
      }),
      await setChapterChatEarlier(w.db, ana.actor, { chatId, on: true }),
      await saveChapterChatDetails(w.db, ana.actor, {
        chatId,
        name: "Renamed",
        description: "",
      }),
      await deleteChapterChat(w.db, ana.actor, { chatId }),
      await undoDeleteChapterChat(w.db, ana.actor, { chatId }),
    ];

    for (const answer of answers) {
      expect(answer).toEqual({ ok: false, error: "not-found" });
    }
    expect(await settingsFor(w, w.officer, chatId)).toBeNull();
    expect(await w.kept(chatId)).toEqual(before);
    expect(await w.db.$count(chats)).toBe(1);
  });
});

describe("Making a chapter chat", () => {
  it("Confirm only someone with Manage chapter chats can make one, not someone with only Manage groups and positions", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const groupsOnly = await w.withPermission(
      await w.person("Gale"),
      "manage-groups-and-positions",
    );
    const nobody = await w.person("Noa");

    for (const who of [groupsOnly, nobody, ana]) {
      const answer = await createChapterChat(w.db, who.actor, {
        id: randomUUID(),
        name: "Service Committee",
        ...chosen({ positionIds: [w.chair] }),
        adminMemberId: ana.id,
      });
      expect(answer).toMatchObject({ ok: false, error: "forbidden" });
    }
    expect(await w.db.$count(chats)).toBe(0);
    expect(await w.queued()).toEqual([]);

    const chatId = await w.make(
      await w.holder(),
      { positionIds: [w.chair] },
      {
        admin: ana,
      },
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana));
  });

  it("Confirm any mix of account types, groups and positions makes a chat that everyone it reaches has at once", async () => {
    const w = await world();
    const byType = await w.person("Tia", { type: w.rookie });
    const byGroup = await w.person("Gus", { holds: [w.scribe] });
    const byPosition = await w.person("Pia", { holds: [w.host] });
    const twice = await w.person("Dee", { type: w.rookie, holds: [w.host] });
    await w.person("Out", { type: w.regular });
    const maker = await w.holder();

    const chatId = await w.make(
      maker,
      {
        accountTypeIds: [w.rookie],
        groupIds: [w.serviceGroup],
        positionIds: [w.host],
      },
      { name: "Weekend crew", admin: twice },
    );

    const all = ids(byType, byGroup, byPosition, twice);
    expect(await w.inIt(chatId)).toEqual(all);
    expect(await w.chatRow(chatId)).toMatchObject({
      kind: "chapter",
      name: "Weekend crew",
      everyone: false,
      permissions: CHAPTER_START,
      earlierVisibleSince: null,
    });
    const held = w.service.held.chat(chatId)!;
    expect(held).toMatchObject({ kind: "chapter", name: "Weekend crew" });
    expect(
      held.people
        .filter((p) => p.inChat)
        .map((p) => p.memberId)
        .sort(),
    ).toEqual(all);
    const theirs = await (await w.tab(byType)).list();
    expect(theirs.map((c) => c.chatId)).toContain(chatId);
    expect(await w.entries()).toMatchObject([
      {
        action: "chapter-chats.create",
        actorMemberId: maker.id,
        recordName: "Weekend crew",
      },
    ]);
  });

  it("Confirm a maker who isn't one of its people doesn't join it and chooses a group admin from them", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const outsider = await w.person("Uma");
    const maker = await w.holder();
    const create = (adminMemberId?: string) =>
      createChapterChat(w.db, maker.actor, {
        id: randomUUID(),
        name: "Service Committee",
        ...chosen({ positionIds: [w.chair] }),
        adminMemberId,
      });

    refusedSaying(await create(), "Choose a group admin.");
    expectRefused(await create(outsider.id));
    expectRefused(await create(maker.id));
    expect(await w.db.$count(chats)).toBe(0);

    const answer = await w.done(create(ana.id));
    const chatId = (answer as { data: { id: string } }).data.id;
    expect(await w.inIt(chatId)).toEqual(ids(ana));
    expect(await w.adminsOf(chatId)).toEqual(ids(ana));
    expect(await (await w.tab(maker)).list()).toEqual([]);
  });

  it("Confirm a maker who is one of its people is its group admin", async () => {
    const w = await world();
    const maker = await w.withPermission(
      await w.person("Ana", { holds: [w.chair] }),
      "manage-chapter-chats",
    );
    const ben = await w.person("Ben", { holds: [w.chair] });

    const chatId = await w.make(maker, { positionIds: [w.chair] });

    expect(await w.inIt(chatId)).toEqual(ids(maker, ben));
    expect(await w.adminsOf(chatId)).toEqual(ids(maker));
  });

  it("Confirm a chapter chat sent twice with the same id is one chat, answered the same way and logged once", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const input = {
      id: randomUUID(),
      name: "Service Committee",
      ...chosen({ groupIds: [w.serviceGroup] }),
      adminMemberId: ana.id,
    };
    const create = () => createChapterChat(w.db, w.officer.actor, input);

    const first = await w.done(create());
    const saved = await w.kept(input.id);
    const queued = await w.queued();

    expect(await w.done(create())).toEqual(first);
    expect(await w.kept(input.id)).toEqual(saved);
    expect(await w.queued()).toEqual(queued);
    expect(await w.db.$count(chats)).toBe(1);
    expect(await w.entries()).toHaveLength(1);

    await w.done(
      deleteGroup(w.db, w.officer.actor, { groupId: w.serviceGroup }),
    );
    const since = await w.kept(input.id);

    expect(await w.done(create())).toEqual(first);
    expect(await w.kept(input.id)).toEqual(since);
    expect(await w.db.$count(chats)).toBe(1);
    expect(await w.entries()).toHaveLength(1);
  });

  it("Confirm a chapter chat needs a name and at least one choice", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const create = (name: string, what: Chosen) =>
      createChapterChat(w.db, w.officer.actor, {
        id: randomUUID(),
        name,
        ...chosen(what),
        adminMemberId: ana.id,
      });

    refusedSaying(
      await create("  ", { positionIds: [w.chair] }),
      "Enter a name.",
    );
    refusedSaying(await create("Service", {}), "Choose at least one.");
    expectRefused(await create("n".repeat(61), { positionIds: [w.chair] }));
    await w.person("Nev", { holds: [w.host], account: false });
    refusedSaying(
      await create("Hosts", { positionIds: [w.host] }),
      "None of these people can use Messages yet.",
    );
    expect(await w.db.$count(chats)).toBe(0);
  });

  it("Confirm 615 people are refused with how many a chat can have, whatever the limit for groups is", async () => {
    const w = await world();
    const many = await w.crowd(615, w.rookie);
    const create = () =>
      createChapterChat(w.db, w.officer.actor, {
        id: randomUUID(),
        name: "Too many",
        ...chosen({ accountTypeIds: [w.rookie] }),
        adminMemberId: many[0]!.id,
      });
    await w.db
      .insert(chapterSettings)
      .values({ name: "messages:group-limit", value: "4" });

    refusedSaying(await create(), "A chat can have 500 people. This is 615.");
    expect(await w.db.$count(chats)).toBe(0);

    // The limit for the groups members make doesn't hold a chapter chat.
    const ana = await w.person("Ana", { type: w.regular });
    const rest = await w.crowd(5, w.regular);
    const chatId = await w.make(
      w.officer,
      { accountTypeIds: [w.regular] },
      { admin: ana },
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, ...rest));
  });
});

describe("How many a chat is for", () => {
  /** 614 Rookies, of whom 495 have no account, so one more makes 615. */
  async function mostlyWithout() {
    const w = await world();
    await w.crowd(119, w.rookie);
    await w.crowd(495, w.rookie, { account: false });
    return w;
  }

  it("Confirm making a chat counts everyone it's for, with an account or not", async () => {
    const w = await mostlyWithout();
    const ana = await w.person("Ana", { type: w.rookie });

    refusedSaying(
      await createChapterChat(w.db, w.officer.actor, {
        id: randomUUID(),
        name: "Too many",
        ...chosen({ accountTypeIds: [w.rookie] }),
        adminMemberId: ana.id,
      }),
      "A chat can have 500 people. This is 615, counting 495 who can't use Messages yet.",
    );
    expect(await w.db.$count(chats)).toBe(0);
  });

  it("Confirm changing who a chat is for counts everyone it would be for, with an account or not", async () => {
    const w = await mostlyWithout();
    const ana = await w.person("Ana", { holds: [w.host] });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { admin: ana },
    );
    const before = await w.kept(chatId);

    refusedSaying(
      await setChapterChatPeople(w.db, w.officer.actor, {
        chatId,
        ...chosen({ accountTypeIds: [w.rookie], positionIds: [w.host] }),
      }),
      "A chat can have 500 people. This is 615, counting 495 who can't use Messages yet.",
    );
    expect(await w.kept(chatId)).toEqual(before);
  });
});

describe("No chat passes 500", () => {
  const groupOf = (w: World, id: string, people: Person[]) =>
    w.db.transaction((tx) =>
      makeChat(tx, {
        id,
        kind: "group",
        name: null,
        startedBy: people[0]!.id,
        memberIds: people.map((p) => p.id),
      }),
    );
  const change = (
    w: World,
    chatId: string,
    what: Parameters<typeof chatPeople>[2],
  ) => w.db.transaction((tx) => chatPeople(tx, chatId, what));

  it("Confirm no chat can be made with more than 500, or have someone added past it", async () => {
    const w = await world();
    const many = await w.crowd(501, w.rookie);
    const last = many[500]!;

    await expect(groupOf(w, randomUUID(), many)).rejects.toThrow();
    expect(await w.db.$count(chats)).toBe(0);

    const group = randomUUID();
    await groupOf(w, group, many.slice(0, 500));
    const chapter = randomUUID();
    await w.db.insert(chats).values({
      id: chapter,
      kind: "chapter",
      name: "Full",
      permissions: CHAPTER_START,
    });
    await change(w, chapter, {
      add: many.slice(0, 500).map((p) => p.id),
      by: null,
    });

    for (const chatId of [group, chapter]) {
      await expect(
        change(w, chatId, { add: [last.id], by: null }),
      ).rejects.toThrow();
      expect(await w.inIt(chatId)).toHaveLength(500);
    }
  });

  it("Confirm taking people out of a chat is never stopped by the limit", async () => {
    const w = await world();
    const many = await w.crowd(502, w.rookie);
    const chatId = randomUUID();
    await groupOf(w, chatId, many.slice(0, 500));
    // Put past the limit by hand, as nothing else can.
    await w.db.insert(chatMembers).values(
      many.slice(500).map((p) => ({
        chatId,
        memberId: p.id,
        joinedAt: now(),
        seesFrom: now(),
      })),
    );

    await change(w, chatId, {
      remove: { memberIds: [many[1]!.id], how: "removed" },
      by: null,
    });

    expect(await w.inIt(chatId)).toHaveLength(501);
  });
});

describe("A full chat", () => {
  async function full() {
    const w = await world();
    const many = await w.crowd(500, w.rookie);
    const chatId = await w.make(
      w.officer,
      { accountTypeIds: [w.rookie], positionIds: [w.host] },
      { admin: many[0] },
    );
    const newcomer = await w.person("New");
    expectOk(
      await addHolders(w.db, w.officer.actor, {
        positionId: w.host,
        termId: w.spring,
        memberIds: [newcomer.id],
      }),
    );
    return { w, many, chatId, newcomer };
  }

  it("Confirm a full chat saves the change that would add someone, keeps everyone, and adds them once there's room", async () => {
    const { w, many, chatId, newcomer } = await full();

    expect(await w.db.$count(positionHolders)).toBe(1);
    expect(await w.inIt(chatId)).toEqual(ids(...many));
    await w.deliver();

    expectOk(
      await setMemberStatus(w.db, w.officer.actor, {
        memberId: many[1]!.id,
        accountTypeId: w.regular,
      }),
    );

    expect(await w.inIt(chatId)).toEqual(
      ids(...many.filter((_, i) => i !== 1), newcomer),
    );
  });

  it("Confirm a full chat's settings say how many are waiting for room", async () => {
    const { w, chatId } = await full();
    expect(await settingsFor(w, w.officer, chatId)).toMatchObject({
      size: 500,
      waiting: 1,
    });
  });

  it("Confirm current members get the room in a full chat before alumni", async () => {
    const w = await world();
    const many = await w.crowd(499, w.rookie);
    // The alum is in HQ the longer of the two.
    const former = await w.person("Al", { type: w.alum });
    const current = await w.person("Cur", { type: w.regular });
    const chatId = await w.make(
      w.officer,
      { accountTypeIds: [w.rookie], positionIds: [w.host] },
      { admin: many[0] },
    );

    await w.done(
      addHolders(w.db, w.officer.actor, {
        positionId: w.host,
        termId: w.spring,
        memberIds: [former.id, current.id],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(...many, current));

    await w.done(
      setMemberStatus(w.db, w.officer.actor, {
        memberId: many[1]!.id,
        accountTypeId: w.regular,
      }),
    );
    expect(await w.inIt(chatId)).toEqual(
      ids(...many.filter((_, i) => i !== 1), current, former),
    );
  });

  it("Confirm how many don't fit is kept, shown in the list and the settings, and logged each time it goes up and only then", async () => {
    const { w, many, chatId, newcomer } = await full();
    await w.deliver();
    const logged = async () =>
      (await w.entries()).filter((e) => e.action === "chapter-chats.full");
    const waiting = async () => {
      const list = await listChapterChats(
        w.db,
        await loadAccess(w.db, w.officer.id),
      );
      const kept = (await w.chatRow(chatId)).waiting;
      expect(list!.find((c) => c.id === chatId)).toMatchObject({
        waiting: kept,
      });
      expect(await settingsFor(w, w.officer, chatId)).toMatchObject({
        waiting: kept,
      });
      return kept;
    };
    // Each entry counts only who didn't fit that time.
    const entry = {
      actorKind: "hq",
      actorMemberId: null,
      recordName: "Committee chat",
      summary: "Couldn't add 1 person to a full chapter chat",
    };

    expect(await waiting()).toBe(1);
    expect(await logged()).toMatchObject([entry]);

    await w.sweep();
    expect(await waiting()).toBe(1);
    expect(await logged()).toHaveLength(1);

    const another = await w.person("Two");
    await w.done(
      addHolders(w.db, w.officer.actor, {
        positionId: w.host,
        termId: w.spring,
        memberIds: [another.id],
      }),
    );
    expect(await waiting()).toBe(2);
    expect(await logged()).toMatchObject([entry, entry]);

    // Nobody new arrived, so turning Messages off and on logs nothing.
    await w.done(w.switchMessages("off"));
    await w.done(w.switchMessages("everyone"));
    expect(await waiting()).toBe(2);
    expect(await logged()).toHaveLength(2);

    for (const leaver of [many[1]!, many[2]!]) {
      await w.done(
        setMemberStatus(w.db, w.officer.actor, {
          memberId: leaver.id,
          accountTypeId: w.regular,
        }),
      );
    }
    expect(await w.inIt(chatId)).toEqual(
      expect.arrayContaining(ids(newcomer, another)),
    );
    expect(await waiting()).toBe(0);
    expect(await logged()).toHaveLength(2);
  });

  it("Confirm someone with no account yet isn't counted as waiting for room", async () => {
    const w = await world();
    const many = await w.crowd(500, w.rookie);
    const chatId = await w.make(
      w.officer,
      { accountTypeIds: [w.rookie], positionIds: [w.host] },
      { admin: many[0] },
    );
    const without = await w.person("Nev", { account: false });

    await w.done(
      addHolders(w.db, w.officer.actor, {
        positionId: w.host,
        termId: w.spring,
        memberIds: [without.id],
      }),
    );

    expect((await w.chatRow(chatId)).waiting).toBe(0);
    expect(
      (await w.entries()).filter((e) => e.action === "chapter-chats.full"),
    ).toEqual([]);
  });
});

describe("Keeping a chat in step, in the same save", () => {
  /** A chat for the Service Committee, run by someone who stays in it. */
  async function committee() {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.scribe] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const cal = await w.person("Cal", { type: w.rookie });
    const chatId = await w.make(
      w.officer,
      { groupIds: [w.serviceGroup] },
      { admin: ana },
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben));
    return { w, ana, ben, cal, chatId };
  }
  /** A chat for the Rookies. */
  async function rookies() {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { type: w.rookie });
    const cal = await w.person("Cal", { type: w.regular });
    const chatId = await w.make(
      w.officer,
      { accountTypeIds: [w.rookie] },
      { admin: ana },
    );
    return { w, ana, ben, cal, chatId };
  }

  it("Confirm assigning positions adds and takes out, in the same save", async () => {
    const { w, ana, cal, chatId } = await committee();
    expectOk(
      await setPositionHolders(w.db, w.officer.actor, {
        termId: w.spring,
        positions: [{ positionId: w.chair, memberIds: [cal.id] }],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, cal));
  });

  it("Confirm adding a holder to a position and removing one add and take out, in the same save", async () => {
    const { w, ana, ben, cal, chatId } = await committee();
    const holding = { positionId: w.chair, termId: w.spring };

    expectOk(
      await addHolders(w.db, w.officer.actor, {
        ...holding,
        memberIds: [cal.id],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben, cal));

    expectOk(
      await removeHolder(w.db, w.officer.actor, {
        ...holding,
        memberId: ben.id,
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, cal));
    expect(
      (await w.rowsOf(chatId)).find((r) => r.memberId === ben.id),
    ).toMatchObject({ leftHow: "followed" });
  });

  it("Confirm setting a member's positions adds them and takes them out, in the same save", async () => {
    const { w, ana, ben, cal, chatId } = await committee();
    expectOk(
      await setMemberPositions(w.db, w.officer.actor, {
        memberId: cal.id,
        positionIds: [w.chair],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben, cal));
    expectOk(
      await setMemberPositions(w.db, w.officer.actor, {
        memberId: cal.id,
        positionIds: [],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben));
  });

  it("Confirm saving positions and statuses in the member table keeps chats in step, in the same save", async () => {
    const { w, ana, ben, cal, chatId } = await committee();
    const saved = await saveMemberRows(w.db, w.officer.actor, [
      { memberId: cal.id, positionIds: [w.chair] },
    ]);
    expect(saved?.saved).toEqual([cal.id]);
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben, cal));

    const dee = await w.person("Dee", { type: w.rookie });
    const rookies = await w.make(
      w.officer,
      { accountTypeIds: [w.rookie] },
      { name: "Rookies", admin: dee },
    );
    const again = await saveMemberRows(w.db, w.officer.actor, [
      { memberId: cal.id, status: w.regular },
    ]);
    expect(again?.saved).toEqual([cal.id]);
    expect(await w.inIt(rookies)).toEqual(ids(dee));
  });

  it("Confirm disabling a position takes out whoever the chat reached only through it, in the same save", async () => {
    const { w, ana, ben, chatId } = await committee();
    expectOk(
      await disablePosition(w.db, w.officer.actor, {
        positionId: w.chair,
        holderIds: [ben.id],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana));
  });

  it("Confirm changing a member's account type adds them and takes them out, in the same save", async () => {
    const { w, ana, ben, cal, chatId } = await rookies();
    expectOk(
      await setMemberStatus(w.db, w.officer.actor, {
        memberId: cal.id,
        accountTypeId: w.rookie,
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben, cal));
    expectOk(
      await setMemberStatus(w.db, w.officer.actor, {
        memberId: ben.id,
        accountTypeId: w.regular,
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana, cal));
  });

  it("Confirm updating members from a list keeps chats in step, in the same save", async () => {
    const { w, ana, ben, cal, chatId } = await rookies();
    expect(
      await updateMembers(w.db, w.officer.actor, {
        id: randomUUID(),
        columns: ["App ID", "Status"],
        rows: [
          [cal.id, "Rookie"],
          [ben.id, "Regular"],
        ],
      }),
    ).toMatchObject({ ok: true, data: { updated: 2 } });
    expect(await w.inIt(chatId)).toEqual(ids(ana, cal));
  });

  it("Confirm changing several members' statuses at once keeps chats in step, in the same save", async () => {
    const { w, ana, ben, chatId } = await rookies();
    const saved = await saveMemberRows(w.db, w.officer.actor, [
      { memberId: ben.id, status: w.regular },
    ]);
    expect(saved).toMatchObject({ saved: [ben.id], failed: [] });
    expect(await w.inIt(chatId)).toEqual(ids(ana));
  });

  it("Confirm an import that gives a member their account type adds them, in the same save", async () => {
    const { w, ana, ben, chatId } = await rookies();

    expectOk(
      await importPeople(w.db, w.officer.actor, {
        id: randomUUID(),
        rows: [
          {
            id: randomUUID(),
            name: "",
            email: "",
            apoonline: {
              "First Name": "Eve",
              "Last Name": "Fox",
              "Login Email": "eve.fox@example.test",
              "Account Type": "Active",
            },
          },
        ],
        kinds: { Active: w.rookie },
      }),
    );

    const [eve] = await w.db
      .select({ id: members.id })
      .from(members)
      .where(eq(members.email, "eve.fox@example.test"));
    if (!eve) throw new Error("the imported member was not saved");
    expect(await w.inIt(chatId)).toEqual([...ids(ana, ben), eve.id].sort());
  });

  it("Confirm changing what an account type builds on adds and takes out, in the same save", async () => {
    const { w, ana, ben, cal, chatId } = await rookies();
    const change = (buildsOnId: string | null) =>
      editAccountType(w.db, w.officer.actor, {
        id: w.regular,
        name: "Regular",
        pluralName: "Regular members",
        buildsOnId,
      });

    expectOk(await change(w.rookie));
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben, cal));
    expectOk(await change(null));
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben));
  });

  it("Confirm finishing a hand-over moves the chat from the old holder to the new one, in the same save", async () => {
    const w = await world();
    const old = await w.person("Old", { holds: [w.chair] });
    const next = await w.person("Nex");
    const stays = await w.person("Sol", { holds: [w.host] });
    await w.db
      .insert(positionHolders)
      .values({ memberId: next.id, positionId: w.chair, termId: w.fall });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair, w.host] },
      { admin: stays },
    );
    expect(await w.inIt(chatId)).toEqual(ids(old, stays));
    const [task] = await w.db
      .insert(tasks)
      .values({
        title: "Hand over Service Chair",
        termId: w.spring,
        dueOn: "2027-05-14",
        how: "transition",
      })
      .returning();
    const [hand] = await w.db
      .insert(positionTransitions)
      .values({
        taskId: task!.id,
        positionId: w.chair,
        fromTermId: w.spring,
        toTermId: w.fall,
      })
      .returning();

    expectOk(
      await completeTransition(w.db, w.officer.actor, {
        transitionId: hand!.id,
      }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(next, stays));
  });

  it("Confirm removing a member takes them out, and restoring them puts them back, in the same save", async () => {
    const { w, ana, ben, chatId } = await rookies();
    expectOk(await removeMember(w.db, w.officer.actor, { memberId: ben.id }));
    expect(await w.inIt(chatId)).toEqual(ids(ana));
    w.later();
    expectOk(await restoreMember(w.db, w.officer.actor, { memberId: ben.id }));
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben));
  });

  it("Confirm deleting a member's account takes them out, in the same save", async () => {
    const { w, ana, ben, chatId } = await committee();
    expectOk(await deleteAccount(w.db, w.officer.actor, { memberId: ben.id }));
    expect(await w.inIt(chatId)).toEqual(ids(ana));
  });

  it("Confirm getting an account adds someone to every chat that reaches them, in the same save", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const newly = await w.person("New", { holds: [w.chair], account: false });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair] },
      { admin: ana },
    );
    expect(await w.inIt(chatId)).toEqual(ids(ana));
    const { token, tokenHash } = newInvitationToken();
    await w.db.insert(invitations).values({
      memberId: newly.id,
      tokenHash,
      sentAt: now(),
      expiresAt: new Date(now().getTime() + 7 * DAY),
      invitedByMemberId: w.officer.id,
    });

    expectOk(
      await acceptInvitation(w.db, newly.actor, {
        token,
        password: "a-long-enough-password",
      }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(ana, newly));
  });

  it("Confirm getting the messages switch adds someone, in the same save, and someone without it is in no chat", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const maker = await w.holder();
    await w.done(w.switchMessages("some", [ana.id, maker.id]));
    const chatId = await w.make(
      maker,
      { positionIds: [w.chair] },
      { admin: ana },
    );
    await w.sweep();
    expect(await w.inIt(chatId)).toEqual(ids(ana));

    expectOk(await w.switchMessages("some", [ana.id, maker.id, ben.id]));

    expect(await w.inIt(chatId)).toEqual(ids(ana, ben));
  });

  it("Confirm the switch turned on for everyone from the command line adds everyone the chats reach", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const maker = await w.holder();
    await w.done(w.switchMessages("some", [ana.id, maker.id]));
    const chatId = await w.make(
      maker,
      { positionIds: [w.chair] },
      { admin: ana },
    );

    await changeSwitch(w.db, "messages", "everyone", []);
    clearSwitchCache();
    await w.deliver();

    expect(await w.inIt(chatId)).toEqual(ids(ana, ben));
  });

  it("Confirm someone who never had an account is in no chat, whatever changes", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const never = await w.person("Nev", { holds: [w.chair], account: false });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair] },
      { admin: ana },
    );
    await w.sweep();
    expect(
      (await w.rowsOf(chatId)).filter((r) => r.memberId === never.id),
    ).toEqual([]);
  });
});

describe("Losing the switch or sign-in", () => {
  async function running() {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const maker = await w.holder();
    const chatId = await w.make(
      maker,
      { positionIds: [w.chair, w.host] },
      { admin: ana },
    );
    return { w, ana, ben, maker, chatId };
  }

  it("Confirm the switch turned off for everyone and on again, with the sweep in between, leaves the same people and group admins", async () => {
    const { w, chatId } = await running();
    const before = await w.rowsOf(chatId);

    await w.done(w.switchMessages("off"));
    w.later(DAY);
    await w.sweep();
    expect(await w.rowsOf(chatId)).toEqual(before);
    await w.done(w.switchMessages("everyone"));
    await w.sweep();

    expect(await w.rowsOf(chatId)).toEqual(before);
  });

  it("Confirm one person losing the switch keeps their place and group admin through later changes", async () => {
    const { w, ana, ben, maker, chatId } = await running();
    const before = await w.rowsOf(chatId);
    await w.done(w.switchMessages("some", [ben.id, maker.id]));
    const cal = await w.person("Cal");

    // A change that brings every chat in step, while Ana is without it.
    await w.done(
      addHolders(w.db, w.officer.actor, {
        positionId: w.host,
        termId: w.spring,
        memberIds: [cal.id],
      }),
    );
    await w.sweep();

    expect(await w.rowsOf(chatId)).toEqual(before);
    expect(await w.adminsOf(chatId)).toEqual(ids(ana));
    await w.done(w.switchMessages("everyone"));
    expect(await w.inIt(chatId)).toEqual(ids(ana, ben, cal));
  });

  it("Confirm someone who can't sign in for a while keeps their place and group admin", async () => {
    const { w, ana, ben, chatId } = await running();
    const before = await w.rowsOf(chatId);
    await w.done(
      forcePasswordReset(w.db, w.officer.actor, { memberId: ana.id }),
    );
    await w.done(
      removeHolder(w.db, w.officer.actor, {
        positionId: w.chair,
        termId: w.spring,
        memberId: ben.id,
      }),
    );
    await w.sweep();

    expect((await w.rowsOf(chatId)).find((r) => r.memberId === ana.id)).toEqual(
      before.find((r) => r.memberId === ana.id),
    );
    expect(await w.adminsOf(chatId)).toEqual(ids(ana));
  });
});

describe("A new term", () => {
  it("Confirm a term that begins by its dates alone is followed by the next daily sweep", async () => {
    const w = await world();
    const old = await w.person("Old", { holds: [w.chair] });
    const next = await w.person("Nex");
    const stays = await w.person("Sol", { holds: [w.host] });
    await w.db.insert(positionHolders).values([
      { memberId: next.id, positionId: w.chair, termId: w.fall },
      { memberId: stays.id, positionId: w.host, termId: w.fall },
    ]);
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair, w.host] },
      { admin: stays },
    );

    w.goTo("2027-08-23T16:00:00Z");
    expect(await w.inIt(chatId)).toEqual(ids(old, stays));
    await w.sweep();

    expect(await w.inIt(chatId)).toEqual(ids(next, stays));
  });

  it("Confirm when HQ carries positions into a new term, the chats follow in the same save", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const stays = await w.person("Sol", { holds: [w.host] });
    await w.db
      .insert(positionHolders)
      .values({ memberId: stays.id, positionId: w.host, termId: w.fall });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair, w.host] },
      { admin: stays },
    );
    expectOk(
      await saveSwitchAsSystemAdmin(w.db, {
        name: "start-a-term",
        state: "everyone",
        terms: { carry: [w.fall], leave: [] },
      }),
    );

    // The first morning, before HQ has carried anything: Ana holds nothing.
    // Nothing is delivered yet, since a delivery would start the due term.
    w.goTo("2027-08-23T16:00:00Z");
    await w.sweepTasks();
    expect(await w.inIt(chatId)).toEqual(ids(stays));

    await startDueTerms({ db: w.db, qstash: createFakeQstash() } as never);

    // Nothing has run since but the start itself.
    expect(await w.inIt(chatId)).toEqual(ids(ana, stays));
    await w.deliver();
  });
});

describe("The whole chapter's chat", () => {
  async function everyType(w: World) {
    return (
      await w.db
        .select({ id: accountTypes.id })
        .from(accountTypes)
        .where(isNull(accountTypes.deletedAt))
    ).map((t) => t.id);
  }
  /** Every account type but the alumni one. */
  const currentTypes = async (w: World) =>
    (await everyType(w)).filter((id) => id !== w.alum);
  const createFor = (
    w: World,
    admin: Person,
    accountTypeIds: string[],
    name = "Whole chapter",
  ) =>
    createChapterChat(w.db, w.officer.actor, {
      id: randomUUID(),
      name,
      ...chosen({ accountTypeIds }),
      adminMemberId: admin.id,
    });
  const create = async (w: World, admin: Person, name?: string) =>
    createFor(w, admin, await currentTypes(w), name);
  const idOf = (answer: unknown) =>
    (answer as { data: { id: string } }).data.id;
  const audienceRows = (w: World, chatId: string) =>
    w.db.select().from(chatAudiences).where(eq(chatAudiences.chatId, chatId));
  const rename = (w: World, id: string, name: string) =>
    w.done(
      editAccountType(w.db, w.officer.actor, {
        id,
        name,
        pluralName: `${name} members`,
        buildsOnId: null,
      }),
    );

  it("Confirm choosing every account type but Alumni makes the whole chapter's chat, for current members and those of no type", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { type: w.regular });
    const untyped = await w.person("Uma");
    const former = await w.person("Al", { type: w.alum });
    const chatId = idOf(await w.done(create(w, ana)));

    expect((await w.chatRow(chatId)).everyone).toBe(true);
    expect(await audienceRows(w, chatId)).toEqual([]);
    expect(w.service.held.chat(chatId)!.everyone).toBe(true);
    const inIt = await w.inIt(chatId);
    expect(inIt).toEqual(expect.arrayContaining(ids(ana, ben, untyped)));
    expect(inIt).not.toContain(former.id);

    const added = await w.done(
      createAccountType(w.db, w.officer.actor, {
        name: "Advisor",
        pluralName: "Advisors",
      }),
    );
    const cal = await w.person("Cal");
    expectOk(
      await setMemberStatus(w.db, w.officer.actor, {
        memberId: cal.id,
        accountTypeId: idOf(added),
      }),
    );
    expect(await w.inIt(chatId)).toContain(cal.id);
  });

  it("Confirm someone made an alum leaves the whole chapter's chat, in the same save", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { type: w.regular });
    const chatId = idOf(await w.done(create(w, ana)));
    expect(await w.inIt(chatId)).toContain(ben.id);

    expectOk(
      await setMemberStatus(w.db, w.officer.actor, {
        memberId: ben.id,
        accountTypeId: w.alum,
      }),
    );

    expect(await w.inIt(chatId)).not.toContain(ben.id);
    expect(
      (await w.rowsOf(chatId)).find((r) => r.memberId === ben.id),
    ).toMatchObject({ leftHow: "followed" });
  });

  it("Confirm an alum stays out of the whole chapter's chat when a new term begins with no statuses recorded, and current members stay in", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { type: w.regular });
    const former = await w.person("Al", { type: w.alum });
    const chatId = idOf(await w.done(create(w, ana)));
    // Written straight in, so only the sweep can add her.
    const late = await w.person("Lea", { type: w.rookie });

    w.goTo("2027-08-23T16:00:00Z");
    expect(
      await w.db.$count(
        memberAccountTypes,
        eq(memberAccountTypes.termId, w.fall),
      ),
    ).toBe(0);
    await w.sweep();

    const inIt = await w.inIt(chatId);
    expect(inIt).toEqual(expect.arrayContaining(ids(ana, ben, late)));
    expect(inIt).not.toContain(former.id);
  });

  it("Confirm an alum with no status in the new term isn't added to the whole chapter's chat when a current member's status is saved, or by the sweep", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { type: w.regular });
    const former = await w.person("Al", { type: w.alum });
    const chatId = idOf(await w.done(create(w, ana)));

    w.goTo("2027-08-23T16:00:00Z");
    await w.done(
      setMemberStatus(w.db, w.officer.actor, {
        memberId: ana.id,
        accountTypeId: w.regular,
      }),
    );
    // Hers is the only status in the new term.
    expect(
      await w.db
        .select({ memberId: memberAccountTypes.memberId })
        .from(memberAccountTypes)
        .where(eq(memberAccountTypes.termId, w.fall)),
    ).toEqual([{ memberId: ana.id }]);
    expect(await w.inIt(chatId)).toEqual(expect.arrayContaining(ids(ana, ben)));
    expect(await w.inIt(chatId)).not.toContain(former.id);

    // Written straight in, so only the sweep can add her.
    const late = await w.person("Lea", { type: w.rookie });
    await w.sweep();

    const inIt = await w.inIt(chatId);
    expect(inIt).toEqual(expect.arrayContaining(ids(ana, ben, late)));
    expect(inIt).not.toContain(former.id);
  });

  it("Confirm between terms, the latest status decides who is an alum, also one from a later term that has ended", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const gone = await w.person("Gia", { type: w.rookie });
    const back = await w.person("Bo", { type: w.alum });
    await w.db.insert(memberAccountTypes).values([
      { memberId: gone.id, termId: w.fall, accountTypeId: w.alum },
      { memberId: back.id, termId: w.fall, accountTypeId: w.rookie },
    ]);
    const chatId = idOf(await w.done(create(w, ana)));
    // Fall hasn't begun, so its statuses don't count yet.
    expect(await w.inIt(chatId)).toEqual(expect.arrayContaining(ids(gone)));
    expect(await w.inIt(chatId)).not.toContain(back.id);

    // After Fall has ended, with Spring still the term marked current.
    w.goTo("2027-12-20T20:00:00Z");
    expect(
      await w.db
        .select({ id: terms.id })
        .from(terms)
        .where(eq(terms.isCurrent, true)),
    ).toEqual([{ id: w.spring }]);
    await w.sweep();

    const inIt = await w.inIt(chatId);
    expect(inIt).toEqual(expect.arrayContaining(ids(ana, back)));
    expect(inIt).not.toContain(gone.id);
  });

  it("Confirm choosing Alumni as well makes an ordinary mix, not the whole chapter's chat", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const untyped = await w.person("Uma");
    const former = await w.person("Al", { type: w.alum });
    const types = await everyType(w);

    const chatId = idOf(await w.done(createFor(w, ana, types, "With alumni")));

    expect((await w.chatRow(chatId)).everyone).toBe(false);
    expect(await audienceRows(w, chatId)).toHaveLength(types.length);
    expect(await w.inIt(chatId)).toEqual(ids(ana, former));
    expect(await w.inIt(chatId)).not.toContain(untyped.id);
    // So the whole chapter can still have its own.
    await w.done(create(w, ana));
  });

  it("Confirm with no account type called Alumni, choosing every account type makes an ordinary mix that's refused past 500", async () => {
    const w = await world();
    await rename(w, w.alum, "Emeritus");
    const ana = await w.person("Ana", { type: w.rookie });
    const types = await everyType(w);

    const chatId = idOf(await w.done(createFor(w, ana, types)));

    expect((await w.chatRow(chatId)).everyone).toBe(false);
    expect(await audienceRows(w, chatId)).toHaveLength(types.length);
    expect(await w.inIt(chatId)).toEqual(ids(ana));
    await w.crowd(500, w.rookie);
    refusedSaying(
      await createFor(w, ana, types, "Too many"),
      "A chat can have 500 people. This is 501",
    );
    expect(await w.db.$count(chats)).toBe(1);
  });

  it("Confirm renaming Alumni away leaves the whole chapter's chat its people, through the sweep, until a type is called Alumni again", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { type: w.regular });
    await w.person("Al", { type: w.alum });
    const chatId = idOf(await w.done(create(w, ana)));
    const before = await w.rowsOf(chatId);

    await rename(w, w.alum, "Emeritus");
    await w.done(
      setMemberStatus(w.db, w.officer.actor, {
        memberId: ben.id,
        accountTypeId: w.alum,
      }),
    );
    await w.sweep();
    expect(await w.rowsOf(chatId)).toEqual(before);
    expect((await w.chatRow(chatId)).everyone).toBe(true);

    await rename(w, w.alum, "Alumni");
    await w.sweep();
    const inIt = await w.inIt(chatId);
    expect(inIt).toContain(ana.id);
    expect(inIt).not.toContain(ben.id);
  });

  it("Confirm a second chat for the whole chapter can't be made until the first is deleted, and then the old one can't be brought back", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const first = idOf(await w.done(create(w, ana)));

    refusedSaying(
      await create(w, ana, "Another"),
      "There's already a chat for all current members: Whole chapter.",
    );
    expect(await w.db.$count(chats)).toBe(1);

    await w.done(deleteChapterChat(w.db, w.officer.actor, { chatId: first }));
    await w.done(create(w, ana, "The new one"));

    refusedSaying(
      await undoDeleteChapterChat(w.db, w.officer.actor, { chatId: first }),
      "There's a new chat for all current members, so this one stays deleted.",
    );
    expect((await w.chatRow(first)).readOnlyUntil).not.toBeNull();
  });
});

describe("What people can read", () => {
  /** A chat for the Host position, run by Ana. */
  async function hosts() {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben", { holds: [w.host] });
    const cal = await w.person("Cal");
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { admin: ana },
    );
    const holding = (who: Person) => ({
      positionId: w.host,
      termId: w.spring,
      memberIds: [who.id],
    });
    const join = (who: Person) =>
      w.done(addHolders(w.db, w.officer.actor, holding(who)));
    const goOut = (who: Person) =>
      w.done(
        removeHolder(w.db, w.officer.actor, {
          positionId: w.host,
          termId: w.spring,
          memberId: who.id,
        }),
      );
    const earlier = (on: boolean) =>
      w.done(setChapterChatEarlier(w.db, ana.actor, { chatId, on }));
    return { w, ana, ben, cal, chatId, join, goOut, earlier };
  }

  /** Asks for one message by every way there is to load it, and finds nothing. */
  async function expectNeverSent(
    tab: Awaited<ReturnType<World["tab"]>>,
    chatId: string,
    messageId: string,
    text: string,
  ) {
    const view = await tab.view(chatId);
    expect(view.texts).not.toContain(text);
    const around = await tab.ask({
      type: "open",
      chatId,
      around: messageId,
    });
    expect(JSON.stringify(around)).not.toContain(text);
    if (view.items[0]) {
      const older = await tab.ask({
        type: "older",
        chatId,
        before: view.items[0].id,
      });
      expect(JSON.stringify(older)).not.toContain(text);
    }
    expect(JSON.stringify(await tab.list())).not.toContain(text);
    expect(JSON.stringify(tab.events)).not.toContain(text);
  }

  it("Confirm someone who joins while New people see earlier messages is off sees the note and nothing from before", async () => {
    const { w, ana, cal, chatId, join } = await hosts();
    const anas = await w.tab(ana);
    const old = await anas.say(chatId, "Before Cal");
    await join(cal);
    await anas.say(chatId, "Welcome");

    const cals = await w.tab(cal);
    const view = await cals.view(chatId);
    expect(view.texts).toEqual(["Welcome"]);
    // What the note about hidden earlier messages goes by.
    expect(view.hidden).toBe(true);
    await expectNeverSent(cals, chatId, old.messageId, "Before Cal");
  });

  it("Confirm someone who joins after it was turned on sees messages from then on, and nothing older by loading or a quote", async () => {
    const { w, ana, ben, cal, chatId, join, earlier } = await hosts();
    const anas = await w.tab(ana);
    const old = await anas.say(chatId, "Too old to see");
    w.later();
    await earlier(true);
    await anas.say(chatId, "Since it was on");
    await anas.say(chatId, "A reply to the old one", old.messageId);
    w.later(60 * MINUTE);
    await join(cal);

    const cals = await w.tab(cal);
    const view = await cals.view(chatId);
    expect(view.texts).toEqual(["Since it was on", "A reply to the old one"]);
    expect(view.messages[1]!.replyTo).toEqual({
      state: "earlier",
      messageId: old.messageId,
    });
    await expectNeverSent(cals, chatId, old.messageId, "Too old to see");
    // Someone who was already in it sees what they did before.
    expect((await (await w.tab(ben)).view(chatId)).texts).toEqual([
      "Too old to see",
      "Since it was on",
      "A reply to the old one",
    ]);
  });

  it("Confirm turning New people see earlier messages off again hides earlier ones from the next person, and each turn leaves a line and an audit entry", async () => {
    const { w, ana, cal, chatId, join, earlier } = await hosts();
    const anas = await w.tab(ana);
    await earlier(true);
    expect((await w.chatRow(chatId)).earlierVisibleSince).not.toBeNull();
    await anas.say(chatId, "While it was on");
    await earlier(false);
    expect((await w.chatRow(chatId)).earlierVisibleSince).toBeNull();
    await join(cal);

    expect((await (await w.tab(cal)).view(chatId)).texts).toEqual([]);
    expect(w.lines(chatId)).toMatchObject([
      { what: "earlier-on", byMemberId: ana.id },
      { what: "earlier-off", byMemberId: ana.id },
    ]);
    expect(
      (await w.entries()).filter(
        (e) => e.action === "chapter-chats.set-earlier",
      ),
    ).toMatchObject([
      { actorMemberId: ana.id, recordName: "Committee chat" },
      { actorMemberId: ana.id, recordName: "Committee chat" },
    ]);
  });

  it("Confirm someone taken out can read what they had and nothing after, and stops being a group admin in the same save", async () => {
    const { w, ana, ben, chatId, goOut } = await hosts();
    const anas = await w.tab(ana);
    const bens = await w.tab(ben);
    await anas.say(chatId, "While Ana was in it");

    await goOut(ana);

    const row = (await w.rowsOf(chatId)).find((r) => r.memberId === ana.id)!;
    expect(row).toMatchObject({ leftHow: "followed" });
    expect(await w.adminsOf(chatId)).toEqual([]);
    expect(w.service.held.chat(chatId)!.people).toContainEqual(
      expect.objectContaining({
        memberId: ana.id,
        inChat: false,
        isAdmin: false,
      }),
    );
    await bens.say(chatId, "After she went");

    const view = await (await w.tab(ana)).view(chatId);
    expect(view.texts).toEqual(["While Ana was in it"]);
    expect(view.chat.you.inChat).toBe(false);
    expect((await anas.say(chatId, "Still here?")).answer.type).toBe("refused");
  });

  it("Confirm someone put back reads what they had and what's sent from then on, never what was said while they were out, even with earlier messages on", async () => {
    const { w, ana, ben, chatId, join, goOut, earlier } = await hosts();
    await earlier(true);
    const anas = await w.tab(ana);
    await anas.say(chatId, "Ben saw this");
    await goOut(ben);
    const missed = await anas.say(chatId, "Said while Ben was out");
    await join(ben);
    await anas.say(chatId, "Back again", missed.messageId);

    const bens = await w.tab(ben);
    const view = await bens.view(chatId);
    expect(view.texts).toEqual(["Ben saw this", "Back again"]);
    expect(view.messages[1]!.replyTo).toEqual({
      state: "earlier",
      messageId: missed.messageId,
    });
    await expectNeverSent(
      bens,
      chatId,
      missed.messageId,
      "Said while Ben was out",
    );
  });
});

describe("Leaving", () => {
  it("Confirm nobody can leave a chapter chat, not even its group admin", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben", { holds: [w.host] });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { admin: ana },
    );
    const before = await w.kept(chatId);

    for (const who of [ana, ben]) {
      expectRefused(await leave(w.db, who.actor, { chatId }));
    }
    expect(await w.kept(chatId)).toEqual(before);
  });
});

describe("Who can change a chat", () => {
  it("Confirm only a group admin in it now or someone with Manage chapter chats can change who it's for, what new people see, or delete it", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben", { holds: [w.host] });
    const groupsOnly = await w.withPermission(
      await w.person("Gale"),
      "manage-groups-and-positions",
    );
    const outsider = await w.person("Uma");
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { admin: ana },
    );
    const before = await w.kept(chatId);

    for (const who of [ben, groupsOnly, outsider]) {
      expectRefused(
        await setChapterChatPeople(w.db, who.actor, {
          chatId,
          ...chosen({ positionIds: [w.chair] }),
        }),
      );
      expectRefused(
        await setChapterChatEarlier(w.db, who.actor, { chatId, on: true }),
      );
      expectRefused(await deleteChapterChat(w.db, who.actor, { chatId }));
      expectRefused(
        await saveChapterChatDetails(w.db, who.actor, {
          chatId,
          name: "Mine",
          description: "",
        }),
      );
    }
    expect(await w.kept(chatId)).toEqual(before);

    await w.done(
      saveChapterChatDetails(w.db, ana.actor, {
        chatId,
        name: "Hosts",
        description: "Who's bringing what",
      }),
    );
    expect(await w.chatRow(chatId)).toMatchObject({
      name: "Hosts",
      description: "Who's bringing what",
    });
    // Either can be saved alone, and the other stays as it is.
    await w.done(
      saveChapterChatDetails(w.db, ana.actor, { chatId, name: "Party hosts" }),
    );
    expect(await w.chatRow(chatId)).toMatchObject({
      name: "Party hosts",
      description: "Who's bringing what",
    });
    await w.done(
      saveChapterChatDetails(w.db, ana.actor, {
        chatId,
        description: "Snacks and music",
      }),
    );
    expect(await w.chatRow(chatId)).toMatchObject({
      name: "Party hosts",
      description: "Snacks and music",
    });
    await w.done(setChapterChatEarlier(w.db, ana.actor, { chatId, on: true }));
  });

  it("Confirm a chat admin whose sending is off can't change its name or description, and can once it's back on", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben");
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { name: "Hosts", admin: ana },
    );
    await w.db
      .insert(messageSendingOff)
      .values([{ memberId: ana.id }, { memberId: ben.id }]);
    const before = {
      chat: await w.kept(chatId),
      lines: [...w.lines(chatId)],
      entries: await w.entries(),
    };
    const change = { chatId, name: "Party hosts", description: "Snacks" };

    const refusal = await startChat(w.db, ana.actor, {
      id: randomUUID(),
      memberIds: [ben.id],
    });
    expect(refusal).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { "sending-off": [expect.any(String)] },
    });
    expect(await saveChapterChatDetails(w.db, ana.actor, change)).toEqual(
      refusal,
    );
    expect(await saveChapterChatDetails(w.db, ben.actor, change)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect({
      chat: await w.kept(chatId),
      lines: w.lines(chatId),
      entries: await w.entries(),
    }).toEqual(before);

    await w.db.delete(messageSendingOff);
    await w.done(saveChapterChatDetails(w.db, ana.actor, change));
    expect(await w.chatRow(chatId)).toMatchObject({
      name: "Party hosts",
      description: "Snacks",
    });
  });

  it("Confirm an officer whose sending is off can't make a chapter chat, and can once it's back on", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const maker = await w.holder();
    await w.db.insert(messageSendingOff).values({ memberId: maker.id });
    const before = await w.db.$count(auditLog);
    const input = {
      id: randomUUID(),
      name: "Service Committee",
      ...chosen({ positionIds: [w.chair] }),
      adminMemberId: ana.id,
    };

    const refusal = await startChat(w.db, maker.actor, {
      id: randomUUID(),
      memberIds: [ana.id],
    });
    expect(refusal).toMatchObject({
      ok: false,
      error: "invalid-input",
      fieldErrors: { "sending-off": [expect.any(String)] },
    });
    expect(await createChapterChat(w.db, maker.actor, input)).toEqual(refusal);
    expect(await w.db.$count(chats, eq(chats.id, input.id))).toBe(0);
    expect(await w.db.$count(auditLog)).toBe(before);

    await w.db.delete(messageSendingOff);
    await w.done(createChapterChat(w.db, maker.actor, input));
    expect(await w.chatRow(input.id)).toMatchObject({
      name: "Service Committee",
    });
  });

  it("Confirm changing who it's for leaves a line everyone sees and an audit entry with the chat's name", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const maker = await w.holder();
    const chatId = await w.make(
      maker,
      { positionIds: [w.host] },
      { name: "Hosts", admin: ana },
    );

    await w.done(
      setChapterChatPeople(w.db, maker.actor, {
        chatId,
        ...chosen({ groupIds: [w.serviceGroup] }),
      }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(ben));
    expect(await w.adminsOf(chatId)).toEqual([]);
    const lines = w.lines(chatId);
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          what: "audience-added",
          byMemberId: maker.id,
          value: expect.stringContaining("Service Committee"),
        }),
        expect.objectContaining({
          what: "audience-removed",
          byMemberId: maker.id,
          value: expect.stringContaining("Host"),
        }),
      ]),
    );
    expect((await w.entries()).at(-1)).toMatchObject({
      action: "chapter-chats.set-people",
      actorMemberId: maker.id,
      recordName: "Hosts",
    });
  });

  it("Confirm someone with Manage chapter chats who isn't in a chat gets its settings and nothing of what's said there, by any action, read, route or command", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben", { holds: [w.host] });
    const outside = await w.holder();
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { name: "Hosts", admin: ana },
    );
    const anas = await w.tab(ana);
    const secret = await anas.say(chatId, `${CANARY} plans`);

    const before = w.calls.length;
    const settings = await settingsFor(w, outside, chatId);
    expect(w.calls).toHaveLength(before);
    expect(settings).toMatchObject({ name: "Hosts", size: 2 });
    expect(JSON.stringify(settings)).not.toContain(CANARY);
    expect(await settingsFor(w, ben, chatId)).toBeNull();

    // The other routes go by who's in the chat.
    expect(await whoIsIn(w.db, chatId, outside.id)).toBeNull();
    const kept = await w.rowsOf(chatId);
    for (const answer of [
      await leave(w.db, outside.actor, { chatId }),
      await addPeople(w.db, outside.actor, {
        chatId,
        memberIds: [outside.id],
      }),
      await removePerson(w.db, outside.actor, { chatId, memberId: ben.id }),
      await setAdmin(w.db, outside.actor, {
        chatId,
        memberId: outside.id,
        isAdmin: true,
      }),
      await saveDetails(w.db, outside.actor, {
        chatId,
        name: "Mine",
        description: "",
      }),
      await saveChapterChatDetails(w.db, outside.actor, {
        chatId,
        name: "Mine",
        description: "",
      }),
    ]) {
      expectRefused(answer);
    }

    const theirs = await w.tab(outside);
    const inChat = { chatId, messageId: secret.messageId };
    const samples: Partial<Record<Command["type"], Record<string, unknown>>> = {
      open: { chatId, around: secret.messageId },
      older: { chatId, before: secret.messageId },
      newer: { chatId, after: secret.messageId },
      send: { ...inChat, messageId: randomUUID(), text: "Let me in" },
      read: { chatId, upTo: secret.messageId },
      "pin-chat": { chatId, pinned: true },
      mute: { chatId, until: "for-good", mentions: true },
      archive: { chatId, archived: true },
      "delete-chat": { chatId },
      edit: { ...inChat, text: "Changed" },
      delete: inChat,
      attach: {
        chatId,
        files: [
          {
            kind: "file",
            id: randomUUID(),
            name: "plan.pdf",
            type: "application/pdf",
            size: 1_000,
          },
        ],
      },
      links: { chatId, fileIds: [randomUUID()] },
      "remove-card": { ...inChat, removed: true },
      media: { chatId, kind: "photos", before: null },
      pin: inChat,
      vote: { ...inChat, options: [0] },
      "end-poll": { ...inChat, ended: true },
      voters: inChat,
      typing: { chatId },
      react: { ...inChat, emoji: "👍" },
      remove: inChat,
      search: { chatId, text: CANARY },
    };
    // These aren't about one chat, or are about many at once.
    const elsewhere = ["list", "leave", "visible", "read-link", "mark"];
    expect(
      COMMANDS.filter((c) => !(c in samples) && !elsewhere.includes(c)),
    ).toEqual([]);
    for (const [type, command] of Object.entries(samples)) {
      const answer = await theirs.ask({ type, ...command } as never);
      expect(answer, type).toMatchObject({
        type: "refused",
        why: "not-found",
      });
    }
    expect(await theirs.list()).toEqual([]);
    expect(JSON.stringify(theirs.events)).not.toContain(CANARY);
    expect(await w.rowsOf(chatId)).toEqual(kept);
  });

  it("Confirm changing who a chat is for so that it includes you puts you in like anyone else, with a line, an audit entry, and nothing from before", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const outside = await w.withPermission(
      await w.person("Harper", { holds: [w.chair] }),
      "manage-chapter-chats",
    );
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { admin: ana },
    );
    const anas = await w.tab(ana);
    await anas.say(chatId, "Before you came");

    await w.done(
      setChapterChatPeople(w.db, outside.actor, {
        chatId,
        ...chosen({ positionIds: [w.host, w.chair] }),
      }),
    );
    await anas.say(chatId, "After you came");

    expect(await w.inIt(chatId)).toEqual(ids(ana, outside));
    expect(await w.adminsOf(chatId)).toEqual(ids(ana));
    const view = await (await w.tab(outside)).view(chatId);
    expect(view.texts).toEqual(["After you came"]);
    expect(view.lines).toMatchObject([
      { what: "audience-added", byMemberId: outside.id },
    ]);
    expect((await w.entries()).at(-1)).toMatchObject({
      action: "chapter-chats.set-people",
      actorMemberId: outside.id,
    });
  });

  it("Confirm letting yourself in with earlier messages on reads back only to when it was turned on, and never what was said while you were out", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const holding = async (firstName: string, holds: string[]) =>
      w.withPermission(
        await w.person(firstName, { holds }),
        "manage-chapter-chats",
      );
    const fresh = await holding("Fern", [w.chair]);
    const again = await holding("Ada", [w.scribe]);
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host, w.scribe] },
      { admin: ana },
    );
    const forWhom = (by: Person, ...positionIds: string[]) =>
      w.done(
        setChapterChatPeople(w.db, by.actor, {
          chatId,
          ...chosen({ positionIds }),
        }),
      );
    const anas = await w.tab(ana);
    await anas.say(chatId, "Before it was on");
    await w.done(setChapterChatEarlier(w.db, ana.actor, { chatId, on: true }));
    await anas.say(chatId, "While Ada was in it");
    await forWhom(ana, w.host);
    await anas.say(chatId, "While Ada was out");

    await forWhom(fresh, w.host, w.chair);
    await forWhom(again, w.host, w.chair, w.scribe);

    expect((await (await w.tab(fresh)).view(chatId)).texts).toEqual([
      "While Ada was in it",
      "While Ada was out",
    ]);
    expect((await (await w.tab(again)).view(chatId)).texts).toEqual([
      "Before it was on",
      "While Ada was in it",
    ]);
  });
});

describe("A deleted group", () => {
  it("Confirm a deleted group's chat goes on for the others still in it", async () => {
    const w = await world();
    const ana = await w.person("Ana", { type: w.rookie });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const chatId = await w.make(
      w.officer,
      { accountTypeIds: [w.rookie], groupIds: [w.serviceGroup] },
      { admin: ana },
    );

    expectOk(
      await deleteGroup(w.db, w.officer.actor, { groupId: w.serviceGroup }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(ana));
    expect(await w.chatRow(chatId)).toMatchObject({ readOnlyUntil: null });
    expect(
      (await w.rowsOf(chatId)).find((r) => r.memberId === ben.id)!.leftAt,
    ).not.toBeNull();
  });

  it("Confirm a chat left with nobody by deleting its group can be read by its people for 30 days, then is deleted from HQ and the service", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.scribe] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const chatId = await w.make(
      w.officer,
      { groupIds: [w.serviceGroup] },
      { admin: ana },
    );
    const anas = await w.tab(ana);
    await anas.say(chatId, "Last words");
    const people = await w.rowsOf(chatId);
    const at = now().getTime();

    await w.done(
      deleteGroup(w.db, w.officer.actor, { groupId: w.serviceGroup }),
    );

    const chat = await w.chatRow(chatId);
    expect(chat.readOnlyWhy).toBe("group-deleted");
    expect(chat.readOnlyUntil!.getTime()).toBeGreaterThanOrEqual(at + 30 * DAY);
    expect(chat.readOnlyUntil!.getTime()).toBeLessThan(at + 31 * DAY);
    expect(await w.rowsOf(chatId)).toEqual(people);
    expect(w.service.held.chat(chatId)!.readOnly).toEqual({
      until: chat.readOnlyUntil!.getTime(),
      why: "group-deleted",
    });
    const bens = await w.tab(ben);
    expect((await bens.view(chatId)).texts).toEqual(["Last words"]);
    expect((await bens.say(chatId, "Too late")).answer.type).toBe("refused");

    w.later(29 * DAY);
    await w.sweep();
    expect(await w.db.$count(chats, eq(chats.id, chatId))).toBe(1);
    w.later(2 * DAY);
    await w.sweep();
    expect(await w.db.$count(chats, eq(chats.id, chatId))).toBe(0);
    expect(w.calls).toContain(`DELETE /v1/chats/${chatId}`);
  });

  it("Confirm a chat left with nobody by disabling its position keeps its people, who can still read it", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair] },
      { admin: ana },
    );

    expectOk(
      await disablePosition(w.db, w.officer.actor, {
        positionId: w.chair,
        holderIds: [ana.id],
      }),
    );

    expect(await w.inIt(chatId)).toEqual(ids(ana));
    expect((await w.chatRow(chatId)).readOnlyUntil).not.toBeNull();
  });

  it("Confirm a position nobody holds for now deletes nothing", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben");
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.chair] },
      { admin: ana },
    );

    await w.done(
      removeHolder(w.db, w.officer.actor, {
        positionId: w.chair,
        termId: w.spring,
        memberId: ana.id,
      }),
    );
    await w.sweep();
    expect(await w.chatRow(chatId)).toMatchObject({ readOnlyUntil: null });

    await w.done(
      addHolders(w.db, w.officer.actor, {
        positionId: w.chair,
        termId: w.spring,
        memberIds: [ben.id],
      }),
    );
    expect(await w.inIt(chatId)).toEqual(ids(ben));
  });
});

describe("Deleting a chat for everyone", () => {
  async function hosts() {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.host] });
    const ben = await w.person("Ben", { holds: [w.host] });
    const chatId = await w.make(
      w.officer,
      { positionIds: [w.host] },
      { name: "Hosts", admin: ana },
    );
    return { w, ana, ben, chatId };
  }
  const remove = (w: World, who: Person, chatId: string) =>
    w.done(deleteChapterChat(w.db, who.actor, { chatId }));

  it("Confirm a deleted chat takes no messages or reactions, can be read for 30 days and is then deleted from HQ and the service", async () => {
    const { w, ana, ben, chatId } = await hosts();
    const anas = await w.tab(ana);
    const said = await anas.say(chatId, "Before it went");
    const at = now().getTime();

    await remove(w, ana, chatId);

    const chat = await w.chatRow(chatId);
    expect(chat.readOnlyWhy).toBe("deleted");
    expect(chat.readOnlyUntil!.getTime()).toBeGreaterThanOrEqual(at + 30 * DAY);
    expect(chat.readOnlyUntil!.getTime()).toBeLessThan(at + 31 * DAY);
    const bens = await w.tab(ben);
    expect((await bens.view(chatId)).texts).toEqual(["Before it went"]);
    expect((await bens.say(chatId, "No")).answer.type).toBe("refused");
    const reaction = await bens.ask({
      type: "react",
      chatId,
      messageId: said.messageId,
      emoji: "👍",
    } as never);
    expect(reaction.type).toBe("refused");

    w.later(31 * DAY);
    await w.sweep();
    expect(await w.db.$count(chats, eq(chats.id, chatId))).toBe(0);
    expect(w.calls).toContain(`DELETE /v1/chats/${chatId}`);
  });

  it("Confirm Undo, by whoever deleted it within 10 minutes, brings it back with the people it should have now, and both are in the audit log", async () => {
    const { w, ana, ben, chatId } = await hosts();
    const cal = await w.person("Cal");
    await remove(w, w.officer, chatId);
    await w.done(
      setPositionHolders(w.db, w.officer.actor, {
        termId: w.spring,
        positions: [{ positionId: w.host, memberIds: [ana.id, cal.id] }],
      }),
    );
    w.later(5 * MINUTE);

    await w.done(undoDeleteChapterChat(w.db, w.officer.actor, { chatId }));

    expect(await w.chatRow(chatId)).toMatchObject({
      readOnlyUntil: null,
      readOnlyWhy: null,
    });
    expect(await w.inIt(chatId)).toEqual(ids(ana, cal));
    expect(w.service.held.chat(chatId)!.readOnly).toBeNull();
    expect((await (await w.tab(ben)).view(chatId)).chat.you.inChat).toBe(false);
    expect((await w.entries()).slice(-2)).toMatchObject([
      {
        action: "chapter-chats.delete",
        actorMemberId: w.officer.id,
        recordName: "Hosts",
      },
      {
        action: "chapter-chats.undo-delete",
        actorMemberId: w.officer.id,
        recordName: "Hosts",
      },
    ]);
  });

  it("Confirm nobody else can undo it, and nobody can after 10 minutes", async () => {
    const { w, ana, ben, chatId } = await hosts();
    const other = await w.holder();
    await remove(w, ana, chatId);

    for (const who of [ben, other, w.officer]) {
      expectRefused(await undoDeleteChapterChat(w.db, who.actor, { chatId }));
    }
    w.later(11 * MINUTE);
    // Deleted on Feb 10, so readable for 30 days from then.
    refusedSaying(
      await undoDeleteChapterChat(w.db, ana.actor, { chatId }),
      "It's too late to undo. People can read the chat until Mar 12, then it's deleted.",
    );
    expect((await w.chatRow(chatId)).readOnlyUntil).not.toBeNull();
  });

  it("Confirm someone with Manage chapter chats who isn't in it can delete it", async () => {
    const { w, chatId } = await hosts();
    await remove(w, await w.holder(), chatId);
    expect((await w.chatRow(chatId)).readOnlyWhy).toBe("deleted");
  });

  it("Confirm nobody is added to or taken out of a deleted chat, whatever changes", async () => {
    const { w, ana, ben, chatId } = await hosts();
    const cal = await w.person("Cal");
    await remove(w, ana, chatId);
    const before = await w.rowsOf(chatId);

    await w.done(
      setPositionHolders(w.db, w.officer.actor, {
        termId: w.spring,
        positions: [{ positionId: w.host, memberIds: [cal.id] }],
      }),
    );
    await w.done(removeMember(w.db, w.officer.actor, { memberId: ben.id }));
    await w.sweep();

    expect(await w.rowsOf(chatId)).toEqual(before);
  });
});

describe("Telling the service", () => {
  it("Confirm when one officer changes among 150 people in 5 chapter chats, only the chats that changed are sent", async () => {
    const w = await world();
    const many = await w.crowd(150, w.rookie);
    const chatIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      chatIds.push(
        await w.make(
          w.officer,
          {
            accountTypeIds: [w.rookie],
            ...(i < 2 && { positionIds: [w.host] }),
          },
          { name: `Chat ${i + 1}`, admin: many[0] },
        ),
      );
    }
    const incoming = await w.person("New");
    const versions = async () =>
      Promise.all(chatIds.map(async (id) => (await w.chatRow(id)).version));
    const before = await versions();
    const sent = w.calls.length;

    await w.done(
      addHolders(w.db, w.officer.actor, {
        positionId: w.host,
        termId: w.spring,
        memberIds: [incoming.id],
      }),
    );

    const chatsSent = w.calls
      .slice(sent)
      .flatMap((c) => c.match(/^PUT \/v1\/chats\/([^/]+)$/)?.[1] ?? []);
    expect([...new Set(chatsSent)].sort()).toEqual(chatIds.slice(0, 2).sort());
    expect((await versions()).slice(2)).toEqual(before.slice(2));
  });
});
