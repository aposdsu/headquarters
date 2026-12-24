// Acceptance tests for who can do what in a chapter chat and its group admins,
// as HQ keeps them: what each setting lets each kind of person do, who may
// change them, what the audit log says, what stays closed to someone with
// "Manage chapter chats" who isn't in the chat, and the audit entry for a
// removed message. The service's own answers to writing, reacting, adding and
// removing are tested in workers/messages/tests/acceptance/permissions.test.ts,
// and the screens in messages-live-permissions.spec.ts.
//
// The service is the stand-in: HQ's signed calls go to it in place of `fetch`.
//
// The interface these assume:
//
//   server/db/schema.ts   chatPermissionAudiences { chatId, permission,
//     accountTypeId, groupId, positionId }
//   server/actions/chapter-chats.ts, each called as action(db, actor, input):
//     setChapterChatPermission { chatId, permission, allows, accountTypeIds,
//       groupIds, positionIds }. `permission` is write, react, add, pin, remove
//       or edit; `allows` is everyone, admins or some; the three lists count
//       only for "some", which with none chosen is `invalid-input`,
//       "Choose at least one." Audit "chapter-chats.set-permission".
//     setChapterChatAdmin { chatId, memberId, isAdmin }. Audit
//       "chapter-chats.set-admin", whose record is the member.
//     Saving what's already so succeeds and writes no entry. A group admin in
//     the chat or anyone with "Manage chapter chats" may; someone else in it is
//     `forbidden`, and someone outside it `not-found`.
//   server/messages/chapter-chats.ts
//     chatSettings(db, access, chatId) also has `some`: for each permission set
//     to "some", { audience, names }.
//   app/api/messages/removed/route.ts  POST, signed as the service signs:
//     200 { ok: true } and one "chapter-chats.remove-message" entry for a key.
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callNamed,
  callPath,
  type Command,
  type Connection,
  type MessagesEvent,
  type Thing,
} from "@/lib/messages/contract.ts";
import { signCall } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import {
  createChapterChat,
  readChapterChats,
  readChatChoices,
  readChatSettings,
  readWhatChatIsFor,
  saveChapterChatDetails,
  setChapterChatAdmin,
  setChapterChatPeople,
  setChapterChatPermission,
} from "@/server/actions/chapter-chats.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { addHolders, removeHolder } from "@/server/actions/groups.ts";
import { nextGroupAdmin } from "@/server/actions/message-groups.ts";
import {
  setMemberPositions,
  setMemberStatus,
} from "@/server/actions/officer-table.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  accountTypes,
  admins,
  auditLog,
  chapterSettings,
  chatMembers,
  chatPermissionAudiences,
  chats,
  featureSwitches,
  grants,
  groups,
  memberAccountTypes,
  members,
  messageSendingOff,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { chatSettings } from "@/server/messages/chapter-chats.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The routes find the database and who is signed in by themselves.
const app = vi.hoisted(() => ({ db: undefined as unknown, memberId: "" }));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => app.db }));
vi.mock("@/server/actions/actor", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getActor: async () => (app.memberId ? { memberId: app.memberId } : null),
}));
vi.mock("@/server/request", async (importOriginal) => {
  const { loadAccess } = await import("@/server/permissions/check");
  return {
    ...(await importOriginal<object>()),
    getRequestAccess: async () =>
      app.memberId
        ? loadAccess(app.db as Parameters<typeof loadAccess>[0], app.memberId)
        : null,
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

vi.setConfig({ testTimeout: 120_000, hookTimeout: 90_000 });

const ORIGIN = "http://localhost:3000";
const SERVICE = "https://messages.test";
const MINUTE = 60_000;
const START = Date.parse("2027-02-10T20:00:00Z");
const CANARY = "zzsecretzz";
const THINGS: Thing[] = ["write", "react", "add", "pin", "remove", "edit"];
const START_SETTINGS = {
  write: "everyone",
  react: "everyone",
  add: "everyone",
  pin: "admins",
  remove: "admins",
  edit: "admins",
} as const;

beforeEach(() => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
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
  app.memberId = "";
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
type Allows = "everyone" | "admins" | "some";

const chosen = (c: Chosen) => ({
  accountTypeIds: c.accountTypeIds ?? [],
  groupIds: c.groupIds ?? [],
  positionIds: c.positionIds ?? [],
});

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  app.db = db;
  let at = START;
  pinClock(new Date(at));
  const later = (by = MINUTE) => pinClock(new Date((at += by)));

  const service = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) =>
    service.fetch(new Request(input, init)),
  );

  await db
    .insert(featureSwitches)
    .values(
      [
        "messages",
        "roster",
        "groups-and-positions",
        "chapter-setup",
        "graduation-order",
      ].map((name) => ({ name, state: "everyone" as const })),
    );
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
  const accountType = (name: string, graduationPlace: number) =>
    one(
      db
        .insert(accountTypes)
        .values({ name, pluralName: `${name} members`, graduationPlace })
        .returning(),
    );
  const group = (name: string) =>
    one(db.insert(groups).values({ name }).returning());
  const position = (groupId: string, name: string) =>
    one(db.insert(positions).values({ groupId, name }).returning());

  const rookie = await accountType("Rookie", 1);
  const regular = await accountType("Regular", 2);
  // A third current type, so choosing the first two isn't the whole chapter.
  await accountType("Associate", 3);
  await accountType("Alum", 4);
  const serviceGroup = await group("Service Committee");
  const socials = await group("Socials Committee");
  const extra = await group("Extra Committee");
  const chair = await position(serviceGroup.id, "Service Chair");
  const scribe = await position(serviceGroup.id, "Scribe");
  const host = await position(socials.id, "Host");
  const helper = await position(extra.id, "Helper");

  let n = 0;
  async function person(
    firstName = "Pat",
    { type, holds = [] }: { type?: string; holds?: string[] } = {},
  ): Promise<Person> {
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
    const { id } = await one(
      db
        .insert(members)
        .values({ firstName, lastName: "Stone", email, accountId })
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

  const officer = await person("Olive");
  await db.insert(admins).values({ memberId: officer.id });

  /** Someone whose only permission is "Manage chapter chats". */
  async function holder(firstName = "Harper") {
    const who = await person(firstName);
    const role = await one(
      db
        .insert(roles)
        .values({ name: `Made role ${++n}` })
        .returning(),
    );
    await db
      .insert(rolePermissions)
      .values({ roleId: role.id, permission: "manage-chapter-chats" });
    await db
      .insert(grants)
      .values({ roleId: role.id, termId: spring.id, memberId: who.id });
    return who;
  }

  async function deliver() {
    await settled();
    for (let pass = 0; pass < 5; pass++) await processOutbox(db, handlers);
  }

  /** Does something that should work, then delivers. */
  async function done<T extends { ok: boolean }>(result: Promise<T>) {
    const answer = await result;
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    await deliver();
    later();
    return answer;
  }

  async function make(
    what: Chosen,
    admin: Person,
    name = "Committee chat",
  ): Promise<string> {
    const id = randomUUID();
    await done(
      createChapterChat(db, officer.actor, {
        id,
        name,
        ...chosen(what),
        adminMemberId: admin.id,
      }),
    );
    return id;
  }

  const set = (
    by: Person,
    chatId: string,
    permission: Thing,
    allows: Allows,
    some: Chosen = {},
  ) =>
    setChapterChatPermission(db, by.actor, {
      chatId,
      permission,
      allows,
      ...chosen(some),
    });
  const admin = (by: Person, chatId: string, who: Person, isAdmin: boolean) =>
    setChapterChatAdmin(db, by.actor, { chatId, memberId: who.id, isAdmin });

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
    async function say(chatId: string, text: string) {
      const messageId = randomUUID();
      const answer = await ask({ type: "send", chatId, messageId, text });
      later();
      return { answer, messageId };
    }
    return { events, ask, say };
  }

  /** The seat the service was last sent for someone, if they have one. */
  const seatOf = (chatId: string, who: Person) =>
    service.held.chat(chatId)!.people.find((p) => p.memberId === who.id);
  /** Whether the state the service holds lets them do this. */
  const lets = (chatId: string, who: Person, thing: Thing) => {
    const seat = seatOf(chatId, who);
    return !!seat?.inChat && seat.lets.includes(thing);
  };

  const adminsOf = async (chatId: string) =>
    (await db.select().from(chatMembers).where(eq(chatMembers.chatId, chatId)))
      .filter((r) => !r.leftAt && r.isAdmin)
      .map((r) => r.memberId)
      .sort();
  const chatRow = async (chatId: string) =>
    (await db.select().from(chats).where(eq(chats.id, chatId)))[0]!;
  const entries = async (action?: string) =>
    (await db.select().from(auditLog).orderBy(asc(auditLog.at))).filter((e) =>
      action ? e.action === action : e.action.startsWith("chapter-chats."),
    );

  return {
    db,
    service,
    later,
    spring: spring.id,
    rookie: rookie.id,
    regular: regular.id,
    serviceGroup: serviceGroup.id,
    socials: socials.id,
    extra: extra.id,
    chair: chair.id,
    scribe: scribe.id,
    host: host.id,
    helper: helper.id,
    person,
    officer,
    holder,
    deliver,
    done,
    make,
    set,
    admin,
    tab,
    seatOf,
    lets,
    adminsOf,
    chatRow,
    entries,
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** A chat for two committees and two account types, with one of each kind of person. */
async function cast(w: World) {
  const people = {
    admin: await w.person("Ada", { holds: [w.scribe] }),
    byGroup: await w.person("Gus", { holds: [w.host] }),
    byPosition: await w.person("Pia", { holds: [w.chair] }),
    byType: await w.person("Tia", { type: w.rookie }),
    // Reached by an account type that's chosen and a group that isn't.
    two: await w.person("Dee", { type: w.rookie, holds: [w.scribe] }),
    unreached: await w.person("Uma", { holds: [w.scribe] }),
    // In the chat until its people change, though a setting names their group.
    takenOut: await w.person("Tom", { type: w.regular, holds: [w.helper] }),
    sendingOff: await w.person("Sol", { holds: [w.host] }),
    neverIn: await w.person("Nell", { holds: [w.helper] }),
    manager: await w.holder(),
  };
  const audience = {
    accountTypeIds: [w.rookie],
    groupIds: [w.serviceGroup, w.socials],
  };
  const chatId = await w.make(
    { ...audience, accountTypeIds: [w.rookie, w.regular] },
    people.admin,
  );
  await w.done(
    setChapterChatPeople(w.db, w.officer.actor, {
      chatId,
      ...chosen(audience),
    }),
  );
  await w.db.insert(messageSendingOff).values({
    memberId: people.sendingOff.id,
    turnedOffByMemberId: w.officer.id,
  });
  const some: Chosen = {
    accountTypeIds: [w.rookie],
    groupIds: [w.socials, w.extra],
    positionIds: [w.chair],
  };
  return { chatId, people, some };
}
type Kind = keyof Awaited<ReturnType<typeof cast>>["people"];

const Y = true;
const N = false;
const KINDS: Kind[] = [
  "admin",
  "byGroup",
  "byPosition",
  "byType",
  "two",
  "unreached",
  "takenOut",
  "sendingOff",
  "neverIn",
  "manager",
];
const row = <T>(...cells: T[]) =>
  Object.fromEntries(KINDS.map((kind, i) => [kind, cells[i]!])) as Record<
    Kind,
    T
  >;

/** What HQ sends the service that each may do. Sending turned off is the service's to refuse. */
// prettier-ignore
const LETS: Record<Allows, Record<Kind, boolean>> = {
  //          admin group pos type two other out off never manager
  everyone: row(Y,  Y,    Y,  Y,   Y,  Y,    N,  Y,  N,    N),
  admins:   row(Y,  N,    N,  N,   N,  N,    N,  N,  N,    N),
  some:     row(Y,  Y,    Y,  Y,   Y,  N,    N,  Y,  N,    N),
};

/** What saving the name answers. */
// prettier-ignore
const EDITS: Record<Allows, Record<Kind, string>> = {
  everyone: row("yes", "yes", "yes", "yes", "yes", "yes", "not-found", "refused", "not-found", "not-found"),
  admins: row("yes", "forbidden", "forbidden", "forbidden", "forbidden", "forbidden", "not-found", "refused", "not-found", "not-found"),
  some: row("yes", "yes", "yes", "yes", "yes", "forbidden", "not-found", "refused", "not-found", "not-found"),
};

const CHOICES: Allows[] = ["everyone", "admins", "some"];

describe("The switch", () => {
  it("Confirm with the messages switch off, changing who can do what and group admins answers not found and changes nothing", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const chatId = await w.make({ positionIds: [w.chair] }, ana);
    const before = await w.chatRow(chatId);
    await w.done(
      saveSwitchAsSystemAdmin(w.db, { name: "messages", state: "off" }),
    );

    for (const answer of [
      await w.set(ana, chatId, "write", "admins"),
      await w.set(w.officer, chatId, "write", "admins"),
      await w.admin(ana, chatId, ben, true),
    ]) {
      expect(answer).toEqual({ ok: false, error: "not-found" });
    }
    expect(await w.chatRow(chatId)).toEqual(before);
    expect(await w.adminsOf(chatId)).toEqual([ana.id]);
  });
});

describe("What each setting lets each kind of person do", () => {
  it.each(THINGS)(
    "Confirm the service is told who can %s under every choice, and who is out can do none of it",
    async (thing) => {
      const w = await world();
      const c = await cast(w);
      // Back and forth, so no choice is only tried as the first one.
      for (const allows of [...CHOICES, "everyone" as const]) {
        await w.done(w.set(w.officer, c.chatId, thing, allows, c.some));
        const got = Object.fromEntries(
          KINDS.map((k) => [k, w.lets(c.chatId, c.people[k], thing)]),
        );
        expect(got, `${thing}: ${allows}`).toEqual(LETS[allows]);
      }
    },
  );

  it("Confirm writing over the connection is answered as the setting says", async () => {
    const w = await world();
    const c = await cast(w);
    for (const allows of CHOICES) {
      await w.done(w.set(w.officer, c.chatId, "write", allows, c.some));
      for (const kind of KINDS) {
        // Turned off in HQ's table only, so the stand-in wasn't told.
        if (kind === "sendingOff") continue;
        const tab = await w.tab(c.people[kind]);
        const { answer } = await tab.say(c.chatId, "Made up words");
        expect(answer.type === "sent", `${allows}: ${kind}`).toBe(
          LETS[allows][kind],
        );
      }
    }
  });

  it.each(CHOICES)(
    "Confirm when editing the name is set to %s, saving it answers each kind of person as the setting says",
    async (allows) => {
      const w = await world();
      const c = await cast(w);
      await w.done(w.set(w.officer, c.chatId, "edit", allows, c.some));
      for (const kind of KINDS) {
        const name = `Named by ${kind}`;
        const before = (await w.chatRow(c.chatId)).name;
        const answer = await saveChapterChatDetails(
          w.db,
          c.people[kind].actor,
          { chatId: c.chatId, name },
        );
        const expected = EDITS[allows][kind];
        if (expected === "yes") {
          expect(answer.ok, `${kind}: ${JSON.stringify(answer)}`).toBe(true);
        } else if (expected === "refused") {
          expect(answer.ok, kind).toBe(false);
        } else {
          expect(answer, kind).toMatchObject({ ok: false, error: expected });
        }
        expect((await w.chatRow(c.chatId)).name, kind).toBe(
          expected === "yes" ? name : before,
        );
      }
    },
  );

  it("Confirm a chat's photo is saved by whoever the setting for editing lets, with a gray line, who set it, an audit entry, and the service told", async () => {
    const w = await world();
    const c = await cast(w);
    const { admin, byGroup, manager } = c.people;
    const save = (who: typeof admin, photoFileId: string | null) =>
      saveChapterChatDetails(w.db, who.actor, {
        chatId: c.chatId,
        photoFileId,
      });
    const entries = () => w.entries("chapter-chats.save-details");
    const lines = () =>
      w.service.held
        .lines(c.chatId)
        .filter((line) => line.what === "photographed");
    const before = await w.chatRow(c.chatId);
    const photo = randomUUID();

    expect(await save(byGroup, photo)).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    expect(await save(manager, photo)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect((await save(admin, "not-a-file")).ok).toBe(false);
    expect(await w.chatRow(c.chatId)).toEqual(before);
    expect(await entries()).toEqual([]);

    await w.done(save(admin, photo));
    expect(await w.chatRow(c.chatId)).toMatchObject({
      photoFileId: photo,
      name: before.name,
      detailsSet: { photo: { memberId: admin.id, at: expect.any(String) } },
    });
    expect(w.service.held.chat(c.chatId)!.photo).toBe(photo);
    expect(lines()).toEqual([
      expect.objectContaining({ byMemberId: admin.id }),
    ]);
    expect(await entries()).toMatchObject([
      { actorMemberId: admin.id, recordId: c.chatId },
    ]);

    // Left out, it stays.
    await w.done(
      saveChapterChatDetails(w.db, admin.actor, {
        chatId: c.chatId,
        name: "Renamed",
      }),
    );
    expect((await w.chatRow(c.chatId)).photoFileId).toBe(photo);

    await w.done(w.set(w.officer, c.chatId, "edit", "everyone", c.some));
    await w.done(save(byGroup, null));
    expect((await w.chatRow(c.chatId)).photoFileId).toBeNull();
    expect(w.service.held.chat(c.chatId)!.photo).toBeNull();
    expect(lines()).toHaveLength(2);
  });

  it("Confirm each setting is kept apart, and pinning's is saved", async () => {
    const w = await world();
    const c = await cast(w);
    await w.done(w.set(w.officer, c.chatId, "pin", "some", c.some));
    expect((await w.chatRow(c.chatId)).permissions).toEqual({
      ...START_SETTINGS,
      pin: "some",
    });
    expect(w.service.held.chat(c.chatId)!.settings).toEqual({
      ...START_SETTINGS,
      pin: "some",
    });
    const rows = await w.db
      .select()
      .from(chatPermissionAudiences)
      .where(
        and(
          eq(chatPermissionAudiences.chatId, c.chatId),
          eq(chatPermissionAudiences.permission, "pin"),
        ),
      );
    expect(
      rows.map((r) => r.accountTypeId ?? r.groupId ?? r.positionId).sort(),
    ).toEqual([w.rookie, w.socials, w.extra, w.chair].sort());

    const settings = await chatSettings(
      w.db,
      await loadAccess(w.db, w.officer.id),
      c.chatId,
    );
    expect(Object.keys(settings!.some)).toEqual(["pin"]);
    expect(settings!.some.pin!.audience).toEqual({
      accountTypeIds: [w.rookie],
      groupIds: expect.arrayContaining([w.socials, w.extra]),
      positionIds: [w.chair],
    });
    expect(settings!.some.pin!.names).toHaveLength(4);
    expect(settings!.some.pin!.names).toEqual(
      expect.arrayContaining([
        "Socials Committee",
        "Extra Committee",
        "Service Chair",
      ]),
    );
  });

  it("Confirm choosing some people with nobody chosen is refused and nothing changes", async () => {
    const w = await world();
    const c = await cast(w);
    const answer = await w.set(w.officer, c.chatId, "write", "some");
    expect(answer).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(answer)).toContain("Choose at least one.");
    expect((await w.chatRow(c.chatId)).permissions).toEqual(START_SETTINGS);
    expect(await w.entries("chapter-chats.set-permission")).toEqual([]);
  });
});

describe("A change to someone's groups, positions or account type", () => {
  it("Confirm what they may do changes in the same save, open connections included, without their place in the chat changing", async () => {
    const w = await world();
    const boss = await w.person("Ada", { holds: [w.scribe] });
    const ben = await w.person("Ben", { type: w.regular, holds: [w.scribe] });
    const chatId = await w.make({ groupIds: [w.serviceGroup] }, boss);
    const tab = await w.tab(ben);
    const writes = async () =>
      (await tab.say(chatId, "Made up words")).answer.type === "sent";

    /** Saved, told to the service, and Ben may write or not. */
    async function after(
      change: () => Promise<{ ok: boolean }>,
      may: boolean,
      what: string,
    ) {
      const { version } = await w.chatRow(chatId);
      const answer = await change();
      expect(answer.ok, `${what}: ${JSON.stringify(answer)}`).toBe(true);
      expect((await w.chatRow(chatId)).version, what).toBeGreaterThan(version);
      await w.deliver();
      w.later();
      expect(w.lets(chatId, ben, "write"), what).toBe(may);
      expect(await writes(), what).toBe(may);
    }
    const holding = (positionId: string) => ({
      positionId,
      termId: w.spring,
    });

    await w.done(
      w.set(w.officer, chatId, "write", "some", { positionIds: [w.chair] }),
    );
    expect(await writes()).toBe(false);
    await after(
      () =>
        addHolders(w.db, w.officer.actor, {
          ...holding(w.chair),
          memberIds: [ben.id],
        }),
      true,
      "given the position",
    );
    await after(
      () =>
        removeHolder(w.db, w.officer.actor, {
          ...holding(w.chair),
          memberId: ben.id,
        }),
      false,
      "the position taken away",
    );
    await after(
      () =>
        setMemberPositions(w.db, w.officer.actor, {
          memberId: ben.id,
          positionIds: [w.scribe, w.chair],
        }),
      true,
      "given it on their own page",
    );

    await w.done(
      w.set(w.officer, chatId, "write", "some", { groupIds: [w.extra] }),
    );
    await after(
      () =>
        addHolders(w.db, w.officer.actor, {
          ...holding(w.helper),
          memberIds: [ben.id],
        }),
      true,
      "joined the group",
    );

    await w.done(
      w.set(w.officer, chatId, "write", "some", {
        accountTypeIds: [w.rookie],
      }),
    );
    await after(
      () =>
        setMemberStatus(w.db, w.officer.actor, {
          memberId: ben.id,
          accountTypeId: w.rookie,
        }),
      true,
      "account type changed",
    );
  });
});

describe("Who may change the settings and the group admins", () => {
  it("Confirm a group admin in the chat and anyone with Manage chapter chats can, another in it is forbidden and anyone else gets not found", async () => {
    const w = await world();
    const c = await cast(w);
    const { admin, unreached, takenOut, neverIn, manager, byGroup } = c.people;

    for (const [who, error] of [
      [unreached, "forbidden"],
      [takenOut, "not-found"],
      [neverIn, "not-found"],
    ] as const) {
      expect(await w.set(who, c.chatId, "write", "admins")).toMatchObject({
        ok: false,
        error,
      });
      expect(await w.admin(who, c.chatId, byGroup, true)).toMatchObject({
        ok: false,
        error,
      });
    }
    expect((await w.chatRow(c.chatId)).permissions).toEqual(START_SETTINGS);
    expect(await w.adminsOf(c.chatId)).toEqual([admin.id]);

    await w.done(w.set(admin, c.chatId, "write", "admins"));
    await w.done(w.set(manager, c.chatId, "react", "admins"));
    await w.done(w.admin(manager, c.chatId, byGroup, true));
    await w.done(w.admin(byGroup, c.chatId, admin, false));
    expect(await w.adminsOf(c.chatId)).toEqual([byGroup.id]);
  });

  it("Confirm the audit log says who changed what in which chat, and to what, and saving it as it is writes nothing", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const chatId = await w.make({ positionIds: [w.chair] }, ana, "Whole crew");

    await w.done(w.set(ana, chatId, "write", "everyone"));
    await w.done(w.set(ana, chatId, "pin", "admins"));
    expect(await w.entries("chapter-chats.set-permission")).toEqual([]);

    const socials = { groupIds: [w.socials] };
    await w.done(w.set(ana, chatId, "write", "admins"));
    await w.done(w.set(ana, chatId, "write", "some", socials));
    await w.done(w.set(ana, chatId, "write", "some", socials));
    await w.done(w.set(ana, chatId, "write", "everyone"));
    // The same choice with different people is a change.
    await w.done(w.set(ana, chatId, "react", "some", socials));
    await w.done(
      w.set(ana, chatId, "react", "some", { positionIds: [w.host] }),
    );

    const entries = await w.entries("chapter-chats.set-permission");
    expect(entries.map((e) => e.summary).slice(0, 3)).toEqual([
      "Changed who can write in a chapter chat: only group admins",
      "Changed who can write in a chapter chat: group admins and Socials Committee",
      "Changed who can write in a chapter chat: everyone in the chat",
    ]);
    expect(entries).toHaveLength(5);
    expect(entries[4]!.summary).toContain("group admins and Host");
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actorMemberId: ana.id,
        recordType: "chat",
        recordId: chatId,
        recordName: "Whole crew",
      });
    }
  });
});

describe("Group admins", () => {
  it("Confirm adding and removing one is audited, the last can't be removed, and only someone in the chat can be one", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const out = await w.person("Uma");
    const chatId = await w.make({ positionIds: [w.chair] }, ana, "Whole crew");

    await w.done(w.admin(ana, chatId, ana, true));
    await w.done(w.admin(ana, chatId, ben, false));
    expect(await w.entries("chapter-chats.set-admin")).toEqual([]);

    expect(await w.admin(ana, chatId, ana, false)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(await w.admin(w.officer, chatId, ana, false)).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(await w.admin(ana, chatId, out, true)).toMatchObject({
      ok: false,
      error: "not-found",
    });
    expect(await w.adminsOf(chatId)).toEqual([ana.id]);

    await w.done(w.admin(ana, chatId, ben, true));
    expect(w.seatOf(chatId, ben)!.isAdmin).toBe(true);
    expect(w.lets(chatId, ben, "remove")).toBe(true);
    await w.done(w.admin(ben, chatId, ana, false));
    expect(w.seatOf(chatId, ana)!.isAdmin).toBe(false);
    expect(w.lets(chatId, ana, "remove")).toBe(false);

    const entries = await w.entries("chapter-chats.set-admin");
    expect(entries).toMatchObject([
      {
        actorMemberId: ana.id,
        recordType: "member",
        recordId: ben.id,
        recordName: ben.name,
      },
      {
        actorMemberId: ben.id,
        recordType: "member",
        recordId: ana.id,
        recordName: ana.name,
      },
    ]);
    for (const entry of entries) expect(entry.summary).toContain("Whole crew");
  });

  it("Confirm being taken out of the chat ends being its group admin at once, and with none left someone with Manage chapter chats outside it chooses one", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.host] });
    const manager = await w.holder();
    const chatId = await w.make({ positionIds: [w.chair, w.host] }, ana);

    await w.done(
      setChapterChatPeople(w.db, manager.actor, {
        chatId,
        ...chosen({ positionIds: [w.host] }),
      }),
    );
    expect(await w.adminsOf(chatId)).toEqual([]);
    expect(w.seatOf(chatId, ana)).toMatchObject({
      inChat: false,
      isAdmin: false,
      lets: [],
    });
    expect(await w.set(ana, chatId, "write", "admins")).toMatchObject({
      ok: false,
      error: "not-found",
    });

    await w.done(w.set(manager, chatId, "write", "admins"));
    await w.done(w.admin(manager, chatId, ben, true));
    expect(await w.adminsOf(chatId)).toEqual([ben.id]);
    expect(w.lets(chatId, ben, "write")).toBe(true);

    // Coming back doesn't bring it back.
    await w.done(
      setChapterChatPeople(w.db, manager.actor, {
        chatId,
        ...chosen({ positionIds: [w.chair, w.host] }),
      }),
    );
    expect(await w.adminsOf(chatId)).toEqual([ben.id]);
  });
});

describe("Manage chapter chats, from outside the chat", () => {
  it("Confirm they can change every setting and choose an admin, and still get nothing of what was said by any route", async () => {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const manager = await w.holder();
    const chatId = await w.make({ positionIds: [w.chair] }, ana, "Whole crew");
    const theirs = await w.tab(ana);
    const { messageId } = await theirs.say(chatId, `${CANARY} at the pier`);
    const got: unknown[] = [];

    for (const thing of THINGS) {
      got.push(
        await w.done(
          w.set(manager, chatId, thing, "some", { positionIds: [w.chair] }),
        ),
      );
      got.push(await w.done(w.set(manager, chatId, thing, "everyone")));
    }
    got.push(await w.done(w.admin(manager, chatId, ben, true)));
    expect(
      (await w.entries("chapter-chats.set-permission")).length,
    ).toBeGreaterThanOrEqual(THINGS.length);

    const tab = await w.tab(manager);
    got.push(await tab.ask({ type: "list" }));
    got.push(await tab.ask({ type: "list", search: CANARY }));
    for (const command of [
      { type: "open", chatId },
      { type: "open", chatId, around: messageId },
      { type: "older", chatId, before: messageId },
      { type: "newer", chatId, after: messageId },
      { type: "read", chatId, upTo: messageId },
      { type: "react", chatId, messageId, emoji: "👍" },
      { type: "remove", chatId, messageId },
      { type: "send", chatId, messageId: randomUUID(), text: "Let me in" },
    ] as const) {
      const answer = await tab.ask(command);
      expect(answer.type, command.type).toBe("refused");
    }
    got.push(tab.events);

    for (const read of [
      await readChatSettings(w.db, manager.actor, { chatId }),
      await readChatChoices(w.db, manager.actor, { chatId }),
      await readChapterChats(w.db, manager.actor, {}),
    ]) {
      expect(read.ok, JSON.stringify(read)).toBe(true);
      got.push(read);
    }
    for (const read of [
      await readWhatChatIsFor(w.db, manager.actor, { chatId }),
      await nextGroupAdmin(w.db, manager.actor, { chatId }),
    ]) {
      expect(read.ok, JSON.stringify(read)).toBe(false);
      got.push(read);
    }

    app.memberId = manager.id;
    const people = await import("@/app/api/messages/people/route");
    const token = await import("@/app/api/messages/token/route");
    const events = await import("@/app/api/messages/events/route");
    const get = (path: string) => new Request(ORIGIN + path);
    const post = (path: string, body: unknown) =>
      new Request(ORIGIN + path, {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
          Origin: ORIGIN,
          Host: "localhost:3000",
          "Content-Type": "application/json",
        },
      });
    const about = await events.POST(
      post("/api/messages/events", { event: randomUUID(), chat: chatId }),
    );
    expect(about.status).toBe(404);
    for (const response of [
      about,
      await people.GET(get("/api/messages/people")),
      await token.POST(post("/api/messages/token", {})),
      await events.GET(get("/api/messages/events?upcoming=1")),
      await events.GET(get(`/api/messages/events?ids=${messageId}`)),
    ]) {
      got.push(await response.text());
    }

    expect(JSON.stringify(got)).not.toContain(CANARY);
    expect(w.seatOf(chatId, manager)?.inChat ?? false).toBe(false);
  });
});

describe("The audit entry for a removed message", () => {
  const PATH = "/api/messages/removed";

  async function removed(body: object, signedWith: "call" | "restore" | null) {
    const { POST } = await import("@/app/api/messages/removed/route");
    const text = JSON.stringify(body);
    const signature = signedWith
      ? await signCall(
          STAND_IN_SECRETS,
          { method: "POST", path: PATH, body: text },
          now().getTime(),
          signedWith,
        )
      : {};
    return POST(
      new Request(ORIGIN + PATH, {
        method: "POST",
        body: text,
        headers: { "Content-Type": "application/json", ...signature },
      }),
    );
  }

  async function scene() {
    const w = await world();
    const ana = await w.person("Ana", { holds: [w.chair] });
    const ben = await w.person("Ben", { holds: [w.chair] });
    const chatId = await w.make({ positionIds: [w.chair] }, ana, "Whole crew");
    await (await w.tab(ben)).say(chatId, `${CANARY} at the pier`);
    const body = {
      key: randomUUID(),
      chatId,
      byMemberId: ana.id,
      at: now().getTime(),
    };
    w.later(60 * MINUTE);
    const entries = () => w.entries("chapter-chats.remove-message");
    return { w, ana, ben, chatId, body, entries };
  }

  it("Confirm it's written once however often the service asks, saying who and when and never whose message or what it said", async () => {
    const s = await scene();
    const answers = await Promise.all([
      removed(s.body, "call"),
      removed(s.body, "call"),
    ]);
    answers.push(await removed(s.body, "call"));
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ ok: true });
    }
    const entries = await s.entries();
    expect(entries).toMatchObject([
      {
        actorMemberId: s.ana.id,
        at: new Date(s.body.at),
        recordType: "chat",
        recordId: s.chatId,
        recordName: "Whole crew",
      },
    ]);
    const text = JSON.stringify(entries);
    expect(text).not.toContain(CANARY);
    expect(text).not.toContain(s.ben.id);
    expect(text).not.toContain("Ben Stone");

    await removed({ ...s.body, key: randomUUID() }, "call");
    expect(await s.entries()).toHaveLength(2);
  });

  it("Confirm a call that isn't signed by the service is refused and writes nothing", async () => {
    const s = await scene();
    for (const signedWith of [null, "restore"] as const) {
      expect((await removed(s.body, signedWith)).status).toBe(401);
    }
    expect(await s.entries()).toEqual([]);
  });
});
