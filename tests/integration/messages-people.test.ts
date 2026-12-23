import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { startChat } from "@/server/actions/messages.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { savePreference } from "@/server/actions/preferences.ts";
import { subscribePush, unsubscribePush } from "@/server/actions/push.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  accountTypes,
  admins,
  chatMembers,
  chats,
  featureSwitchAudience,
  featureSwitches,
  groups,
  memberAccountTypes,
  members,
  outbox,
  positionHolders,
  positions,
  positionTransitions,
  pushSubscriptions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import {
  clearSwitchCache,
  isOn,
  listReach,
  whoHas,
} from "@/server/features/check.ts";
import { changeSwitch } from "@/server/features/command.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import messagesWork from "@/server/jobs/work/messages.ts";
import {
  processOutbox,
  queueSideEffect,
  stopIfOutOfTime,
  transactionThenDeliver,
} from "@/server/jobs/outbox.ts";
import {
  followNewDay,
  tellEveryone,
  whoMayUse,
} from "@/server/messages/access.ts";
import {
  chatPeople,
  findChat,
  leaveChats,
  makeChat,
} from "@/server/messages/chats.ts";
import {
  messagesService,
  ServiceUnavailable,
} from "@/server/messages/service.ts";
import { loadChatState, loadMemberState } from "@/server/messages/state.ts";
import { messagesToken } from "@/server/messages/token.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// Who is in each chat and who may use Messages, around the edges: groups that
// end up with the same people, coming back, positions handed over early, the
// days a term begins, devices that change hands, and switches changed from the
// command line.

const TODAY = new Date("2027-02-10T20:00:00Z");
const URL_ = "https://messages.example.test";

let t: Awaited<ReturnType<typeof createTestDb>>;
let service: ReturnType<typeof createStandIn>;
let n = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", URL_);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  clearSwitchCache();
  pinClock(TODAY);
  service = createStandIn({ start: null, now: () => TODAY.getTime() });
  vi.stubGlobal("fetch", service.fetch);
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

async function person(firstName = "Pat") {
  const id = `account-${++n}`;
  const email = `${id}@example.test`;
  await t.db.insert(accounts).values({ id, name: firstName, email });
  const [member] = await t.db
    .insert(members)
    .values({ firstName, lastName: `Rivera${n}`, email, accountId: id })
    .returning({ id: members.id });
  return member!.id;
}

const emailOf = async (id: string) =>
  (
    await t.db
      .select({ email: members.email })
      .from(members)
      .where(eq(members.id, id))
  )[0]!.email!;

async function switchTo(
  state: "off" | "some" | "everyone",
  audience: Partial<typeof featureSwitchAudience.$inferInsert>[] = [],
  name = "messages",
) {
  await t.db
    .insert(featureSwitches)
    .values({ name, state })
    .onConflictDoUpdate({ target: featureSwitches.name, set: { state } });
  for (const who of audience) {
    await t.db
      .insert(featureSwitchAudience)
      .values({ switchName: name, ...who });
  }
  clearSwitchCache();
}

const group = (memberIds: string[], startedBy = memberIds[0]!) =>
  t.db.transaction((tx) =>
    makeChat(tx, {
      id: crypto.randomUUID(),
      kind: "group",
      name: null,
      startedBy,
      memberIds,
    }),
  );
const change = (
  chatId: string,
  what: Parameters<typeof chatPeople>[2],
): ReturnType<typeof chatPeople> =>
  t.db.transaction((tx) => chatPeople(tx, chatId, what));
const deliver = async () => {
  const done = await processOutbox(t.db, handlers);
  expect(done.failed).toBe(0);
};
const queued = async (kind: string) =>
  (
    await t.db
      .select({ payload: outbox.payload })
      .from(outbox)
      .where(and(eq(outbox.kind, kind), isNull(outbox.doneAt)))
  ).map((r) => r.payload as { memberIds: string[] });

/** A term, a group with two positions, and an account type. */
async function chapter() {
  const [spring] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [fall] = await t.db
    .insert(terms)
    .values({ name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" })
    .returning();
  const [board] = await t.db
    .insert(groups)
    .values({ name: "Board" })
    .returning();
  const [chair] = await t.db
    .insert(positions)
    .values({ groupId: board!.id, name: "Chair" })
    .returning();
  const [active] = await t.db
    .insert(accountTypes)
    .values({ name: "Kind A" })
    .returning();
  return {
    spring: spring!.id,
    fall: fall!.id,
    board: board!.id,
    chair: chair!.id,
    active: active!.id,
  };
}

it("says whom a switch reaches by the same rules as asking for one member", async () => {
  const c = await chapter();
  const [holds, handedOver, tookOver, next, typed, named, nobody] =
    await Promise.all(Array.from({ length: 7 }, () => person()));
  const [other] = await t.db
    .insert(positions)
    .values({ groupId: c.board, name: "Treasurer" })
    .returning();
  await t.db.insert(positionHolders).values([
    { memberId: holds!, positionId: c.chair, termId: c.spring },
    { memberId: next!, positionId: c.chair, termId: c.fall },
    { memberId: handedOver!, positionId: other!.id, termId: c.spring },
    { memberId: tookOver!, positionId: other!.id, termId: c.fall },
  ]);
  // Handed over before the term ended, so it's next term's holder who has it.
  const [task] = await t.db
    .insert(tasks)
    .values({
      title: "Hand over Treasurer",
      termId: c.spring,
      dueOn: "2027-05-14",
      how: "transition",
    })
    .returning();
  await t.db.insert(positionTransitions).values({
    taskId: task!.id,
    positionId: other!.id,
    fromTermId: c.spring,
    toTermId: c.fall,
    completedAt: TODAY,
  });
  await t.db.insert(memberAccountTypes).values({
    memberId: typed!,
    termId: c.spring,
    accountTypeId: c.active,
  });
  await switchTo("some", [
    { groupId: c.board },
    { accountTypeId: c.active },
    { memberId: named! },
  ]);

  const has = (await whoHas(t.db, "messages"))!;
  const everyone = [holds, handedOver, tookOver, next, typed, named, nobody];
  for (const id of everyone) {
    const one = await isOn(t.db, "messages", await loadAccess(t.db, id!));
    expect(has(id!), `member ${everyone.indexOf(id)}`).toBe(one);
  }
  const reached = [holds, tookOver, typed, named].sort();
  expect((await listReach(t.db, "messages")).sort()).toEqual(reached);
  expect(everyone.filter((id) => has(id!)).sort()).toEqual(reached);

  // In the next term, only its own holders.
  const later = (await whoHas(t.db, "messages", "2027-09-01"))!;
  expect(everyone.filter((id) => later(id!)).sort()).toEqual(
    [tookOver, next, named].sort(),
  );
  await switchTo("off");
  expect(await whoHas(t.db, "messages")).toBeNull();
});

it("needs an account and a way to sign in as well as the switch", async () => {
  await switchTo("everyone");
  const [fine, forced, removed] = [
    await person(),
    await person(),
    await person(),
  ];
  const [noAccount] = await t.db
    .insert(members)
    .values({ firstName: "No", lastName: "Account" })
    .returning({ id: members.id });
  const [{ accountId }] = (await t.db
    .select({ accountId: members.accountId })
    .from(members)
    .where(eq(members.id, forced))) as [{ accountId: string }];
  await t.db
    .update(accounts)
    .set({ passwordResetForcedAt: TODAY })
    .where(eq(accounts.id, accountId));
  await t.db
    .update(members)
    .set({ removedAt: TODAY })
    .where(eq(members.id, removed));
  expect([...(await whoMayUse(t.db))]).toEqual([fine]);
  expect(
    await whoMayUse(t.db, { memberIds: [forced, removed, noAccount!.id] }),
  ).toEqual(new Set());
  expect(await whoMayUse(t.db, { memberIds: [] })).toEqual(new Set());
});

it("keeps both groups that end up with the same people, and opens the older one", async () => {
  await switchTo("everyone");
  const [a, b, c, d] = [
    await person(),
    await person(),
    await person(),
    await person(),
  ];
  const older = await group([a, b, c]);
  pinClock(new Date(TODAY.getTime() + 60_000));
  const newer = await group([a, b, c, d]);
  await change(newer.id, { remove: { memberIds: [d], how: "left" }, by: d });
  expect((await findChat(t.db, "group", [c, b, a]))?.id).toBe(older.id);

  // Once the older one has other people, the newer one takes its place.
  await change(older.id, { add: [d], by: a });
  expect((await findChat(t.db, "group", [a, b, c]))?.id).toBe(newer.id);
  expect((await findChat(t.db, "group", [a, b, c, d]))?.id).toBe(older.id);
  // And the other way round: the older one is back.
  await change(older.id, { remove: { memberIds: [d], how: "left" }, by: d });
  expect((await findChat(t.db, "group", [a, b, c]))?.id).toBe(older.id);
  expect(await t.db.$count(chats)).toBe(2);
});

it("hands a group over to whoever has been in it longest, and notes when it's empty", async () => {
  await switchTo("everyone");
  const [a, b, c] = [await person(), await person(), await person()];
  const chat = await group([a, b]);
  pinClock(new Date(TODAY.getTime() + 60_000));
  await change(chat.id, { add: [c], by: a });
  await change(chat.id, { remove: { memberIds: [a], how: "left" }, by: a });
  const admins = await t.db
    .select({ id: chatMembers.memberId })
    .from(chatMembers)
    .where(and(eq(chatMembers.isAdmin, true), isNull(chatMembers.leftAt)));
  expect(admins).toEqual([{ id: b }]);

  const empty = await change(chat.id, {
    remove: { memberIds: [b, c], how: "left" },
    by: null,
  });
  expect(empty.emptiedAt).not.toBeNull();
  const version = empty.version;
  // Nobody to take out, so nothing changes.
  const same = await change(chat.id, {
    remove: { memberIds: [b], how: "left" },
    by: null,
  });
  expect(same.version).toBe(version);
});

it("says how someone last left, and nothing while they're in the chat", async () => {
  await switchTo("everyone");
  const [a, b, c] = [await person(), await person(), await person()];
  const chat = await group([a, b, c]);
  const how = async () =>
    (await loadChatState(t.db, chat.id))!.people.find((p) => p.memberId === c)!
      .leftHow;
  expect(await how()).toBeNull();
  await change(chat.id, { remove: { memberIds: [c], how: "left" }, by: c });
  expect(await how()).toBe("left");
  pinClock(new Date(TODAY.getTime() + 60_000));
  await change(chat.id, { add: [c], by: a });
  expect(await how()).toBeNull();
  pinClock(new Date(TODAY.getTime() + 120_000));
  await change(chat.id, { remove: { memberIds: [c], how: "removed" }, by: a });
  expect(await how()).toBe("removed");
});

it("leaves everyone's place alone in a chat that can only be read", async () => {
  await switchTo("everyone");
  const [a, b] = [await person(), await person()];
  const [chat] = await t.db
    .insert(chats)
    .values({
      kind: "chapter",
      name: "Service",
      permissions: {
        write: "everyone",
        react: "everyone",
        add: "everyone",
        pin: "admins",
        remove: "admins",
        edit: "admins",
      },
      readOnlyUntil: new Date(TODAY.getTime() + 24 * 60 * 60_000),
      readOnlyWhy: "deleted",
    })
    .returning();
  await t.db.insert(chatMembers).values(
    [a, b].map((memberId) => ({
      chatId: chat!.id,
      memberId,
      seesFrom: TODAY,
    })),
  );
  await t.db.transaction((tx) => leaveChats(tx, a));
  expect(await t.db.$count(chatMembers, isNull(chatMembers.leftAt))).toBe(2);
});

it("tells the service about a device's old owner when it changes hands", async () => {
  await switchTo("everyone");
  await switchTo("everyone", [], "push-notifications");
  const [a, b] = [await person(), await person()];
  const device = {
    endpoint: "https://fcm.googleapis.com/shared",
    keys: { p256dh: "key", auth: "auth" },
  };
  const held = (id: string) =>
    service.held.member(id)?.devices.map((d) => d.endpoint);
  expect((await subscribePush(t.db, { memberId: a }, device)).ok).toBe(true);
  await deliver();
  expect(held(a)).toEqual([device.endpoint]);
  expect((await subscribePush(t.db, { memberId: b }, device)).ok).toBe(true);
  await deliver();
  expect(held(a)).toEqual([]);
  expect(held(b)).toEqual([device.endpoint]);
  await unsubscribePush(t.db, { memberId: b }, { endpoint: device.endpoint });
  await deliver();
  expect(held(b)).toEqual([]);

  const saved = await savePreference(
    t.db,
    { memberId: b },
    {
      name: "messages",
      value: {
        showSeen: false,
        showOnline: true,
        showBar: true,
        joinEventChats: false,
      },
    },
  );
  expect(saved.ok).toBe(true);
  await deliver();
  expect(service.held.member(b)).toMatchObject({
    showSeen: false,
    showOnline: true,
  });
});

it("says nothing about devices while Messages is off, and nothing at all without a service", async () => {
  await switchTo("off");
  await switchTo("everyone", [], "push-notifications");
  const a = await person();
  const subscribe = () =>
    subscribePush(
      t.db,
      { memberId: a },
      {
        endpoint: `https://fcm.googleapis.com/${++n}`,
        keys: { p256dh: "key", auth: "auth" },
      },
    );
  await subscribe();
  expect(await queued("messages-member")).toEqual([]);

  await switchTo("everyone");
  vi.stubEnv("MESSAGES_URL", undefined);
  await subscribe();
  await group([a, await person(), await person()]);
  expect(await t.db.$count(outbox)).toBe(0);
});

it("tells the service who someone is before giving them a token, and gives none when it can't", async () => {
  await switchTo("everyone");
  const a = await person("Ana");
  const actor = { memberId: a };
  expect(service.held.member(a)).toBeNull();
  expect(await messagesToken(t.db, actor)).not.toBeNull();
  const first = service.held.member(a)!;
  expect(first).toMatchObject({ mayUse: true });
  expect(first.name).toContain("Ana");

  await t.db
    .update(members)
    .set({ preferredFirstName: "Annie" })
    .where(eq(members.id, a));
  await messagesToken(t.db, actor);
  const second = service.held.member(a)!;
  expect(second.name).toContain("Annie");
  expect(second.version).toBeGreaterThan(first.version);
  // Called at once each time, with no job for any of them.
  expect(await t.db.$count(outbox)).toBe(0);

  service.answerCalls("fail");
  await expect(messagesToken(t.db, actor)).rejects.toThrow(ServiceUnavailable);
});

it("sends everyone who may use Messages once a day, so the switch can go on before there's a service", async () => {
  vi.stubEnv("MESSAGES_URL", undefined);
  await switchTo("off");
  const [a, b, c] = [await person(), await person(), await person()];
  await changeSwitch(t.db, "messages", "some", [
    "member:" + (await emailOf(a)),
    "member:" + (await emailOf(b)),
  ]);
  await t.db.delete(outbox);
  await tellEveryone(t.db);
  expect(await t.db.$count(outbox)).toBe(0);

  vi.stubEnv("MESSAGES_URL", URL_);
  clearSwitchCache();
  await tellEveryone(t.db);
  await tellEveryone(t.db);
  expect(await t.db.$count(outbox)).toBe(1);
  await deliver();
  for (const id of [a, b]) {
    expect(service.held.member(id)?.mayUse).toBe(true);
  }
  expect(service.held.member(c)).toBeNull();
});

it("calls someone whose account was deleted a former member, in their chats and when one can't be started", async () => {
  await switchTo("everyone");
  const [a, b, c] = [await person("Ana"), await person("Ben"), await person()];
  const chat = await group([a, b, c]);
  await t.db
    .update(members)
    .set({ accountId: null, removedAt: TODAY, deletedAt: TODAY })
    .where(eq(members.id, b));
  const state = (await loadChatState(t.db, chat.id))!;
  expect(state.people.find((p) => p.memberId === b)).toMatchObject({
    name: "Former member",
    gone: "account-deleted",
  });
  const start = (memberIds: string[]) =>
    startChat(t.db, { memberId: a }, { id: crypto.randomUUID(), memberIds });
  expect(await start([b])).toMatchObject({
    fieldErrors: {
      "cant-get-messages": ["Former member can't get messages right now."],
    },
  });
  expect(await start([c, b])).toMatchObject({
    fieldErrors: {
      "cant-get-messages": ["Former member can't be added to this group."],
    },
  });
});

it("says who started a one-to-one or a group, and not who made any other chat", async () => {
  await switchTo("everyone");
  const [a, b, c] = [await person(), await person(), await person()];
  const start = async (memberIds: string[]) => {
    const id = crypto.randomUUID();
    const started = await startChat(t.db, { memberId: b }, { id, memberIds });
    expect(started.ok).toBe(true);
    return service.held.chat(id);
  };
  expect(await start([a])).toMatchObject({ kind: "direct", startedBy: b });
  expect(await start([a, c])).toMatchObject({ kind: "group", startedBy: b });

  const [event] = await t.db
    .insert(chats)
    .values({ kind: "event", name: "Beach cleanup", startedByMemberId: b })
    .returning();
  expect((await loadChatState(t.db, event!.id))?.startedBy).toBeUndefined();
});

it("sends nothing of a row in the officer table that's refused, and what a saved one changed only once it's saved", async () => {
  const c = await chapter();
  const [officer, a, b] = [await person(), await person(), await person()];
  await t.db.insert(admins).values({ memberId: officer });
  const [other] = await t.db
    .insert(accountTypes)
    .values({ name: "Kind B" })
    .returning();
  await t.db.insert(memberAccountTypes).values(
    [a, b].map((memberId) => ({
      memberId,
      termId: c.spring,
      accountTypeId: c.active,
    })),
  );
  await t.db
    .insert(positionHolders)
    .values({ memberId: b, positionId: c.chair, termId: c.spring });
  for (const name of ["roster", "groups-and-positions"]) {
    await switchTo("everyone", [], name);
  }
  await switchTo("some", [{ accountTypeId: c.active }]);
  const calls = vi.fn(service.fetch);
  vi.stubGlobal("fetch", calls);
  const save = (rows: object[]) =>
    saveMemberRows(t.db, { memberId: officer }, rows);

  // The status saves, then the position doesn't exist, so the row is undone.
  const refused = await save([
    { memberId: a, status: other!.id, positionIds: [crypto.randomUUID()] },
  ]);
  expect(refused).toMatchObject({ saved: [], failed: [{ memberId: a }] });
  expect(await t.db.$count(outbox)).toBe(0);
  expect(calls).not.toHaveBeenCalled();
  expect(await whoMayUse(t.db)).toEqual(new Set([a, b]));

  // Beside one that's refused, a saved row is told, with nothing delivering it.
  const mixed = await save([
    { memberId: a, status: other!.id },
    { memberId: b, status: other!.id, positionIds: [crypto.randomUUID()] },
  ]);
  expect(mixed).toMatchObject({ saved: [a], failed: [{ memberId: b }] });
  await vi.waitFor(async () => {
    expect(service.held.member(a)?.mayUse).toBe(false);
    expect(await queued("messages-access")).toEqual([]);
  });
  expect(service.held.member(b)).toBeNull();

  // And when only positions change.
  await t.db.delete(featureSwitchAudience);
  await switchTo("some", [{ positionId: c.chair }]);
  expect(await save([{ memberId: b, positionIds: [] }])).toMatchObject({
    saved: [b],
  });
  await vi.waitFor(() => expect(service.held.member(b)?.mayUse).toBe(false));
});

it("keeps the name and devices of someone who can't use Messages, but for a name others still read", async () => {
  await switchTo("everyone");
  const [a, b, c] = [await person("Ana"), await person("Ben"), await person()];
  await t.db.insert(pushSubscriptions).values(
    [a, b].map((memberId) => ({
      memberId,
      endpoint: `https://fcm.googleapis.com/${memberId}`,
      p256dh: "key",
      auth: "auth",
    })),
  );
  const state = (id: string) => loadMemberState(t.db, id, 1);
  expect(await state(a)).toMatchObject({ devices: [{ auth: "auth" }] });
  // One set up with another key than the app's would refuse every push.
  vi.stubEnv("VAPID_PUBLIC_KEY", "the-app's");
  await t.db.update(pushSubscriptions).set({ publicKey: "another" });
  expect(await state(a)).toMatchObject({ devices: [] });
  await t.db.update(pushSubscriptions).set({ publicKey: "the-app's" });
  expect(await state(a)).toMatchObject({ devices: [{ auth: "auth" }] });
  await switchTo("some", [{ memberId: c }]);
  expect(await state(a)).toMatchObject({
    mayUse: false,
    name: "",
    devices: [],
  });
  await switchTo("everyone");
  await group([a, b, c]);
  await switchTo("some");
  const kept = (await state(a))!;
  expect(kept).toMatchObject({ mayUse: false, devices: [] });
  expect(kept.name).toContain("Ana");
});

it("asks for a delivery each day only when there's something to deliver", async () => {
  const publish = vi.fn(async () => {});
  const daily = () =>
    messagesWork.daily[0]!.task({
      db: t.db,
      qstash: { publish, verify: async () => true },
    });
  await person();
  vi.stubEnv("MESSAGES_URL", undefined);
  await switchTo("everyone");
  await daily();
  expect(publish).not.toHaveBeenCalled();
  vi.stubEnv("MESSAGES_URL", URL_);
  await switchTo("off");
  await daily();
  expect(publish).not.toHaveBeenCalled();
  await switchTo("everyone");
  await daily();
  expect(publish).toHaveBeenCalledTimes(1);
});

it.each(["messages.example.test", "https//messages", "ftp://messages.test"])(
  "counts a messages address that can't be read as none: %s",
  async (address) => {
    vi.stubEnv("MESSAGES_URL", address);
    expect(messagesService()).toBeNull();
    vi.resetModules();
    const csp = await import("@/server/csp.ts");
    expect(csp.contentSecurityPolicy()).not.toContain("messages");
    vi.stubEnv("MESSAGES_URL", URL_);
    vi.resetModules();
    const set = await import("@/server/csp.ts");
    expect(set.contentSecurityPolicy()).toContain(
      `${URL_} wss://messages.example.test`,
    );
  },
);

it("tells the service about everyone when the command line sets a switch nobody had", async () => {
  vi.stubEnv("MESSAGES_URL", undefined);
  const [a, b] = [await person("Ana"), await person("Ben")];
  const { waits } = await changeSwitch(t.db, "messages", "some", [
    `member:${await emailOf(a)}`,
  ]);
  // No QStash here, so the command says it has to wait.
  expect(waits).toBe(true);
  expect(await changeSwitch(t.db, "roster", "everyone", [])).toEqual({
    waits: false,
  });
  vi.stubEnv("MESSAGES_URL", URL_);
  clearSwitchCache();
  await deliver();
  await deliver();
  expect(service.held.member(a)).toMatchObject({ mayUse: true });
  expect(service.held.member(a)?.name).toContain("Ana");
  expect(service.held.member(b)).toMatchObject({ mayUse: false, name: "" });
});

it("follows a switch changed from the command line, where there's no service to ask", async () => {
  await switchTo("everyone");
  const [a, b] = [await person("Ana"), await person("Ben")];
  vi.stubEnv("MESSAGES_URL", undefined);
  await changeSwitch(t.db, "messages", "off", []);
  expect(await queued("messages-access")).toEqual([]);
  vi.stubEnv("MESSAGES_URL", URL_);
  clearSwitchCache();
  // The first carries out what the command left; the second, what that queued.
  await deliver();
  await deliver();
  for (const id of [a, b]) {
    expect(service.held.member(id)?.mayUse).toBe(false);
  }
});

it("tells the service as soon as a change is saved, with nothing to deliver it, and leaves the job when that fails", async () => {
  await switchTo("everyone");
  await switchTo("everyone", [], "push-notifications");
  const a = await person();
  const actor = { memberId: a };
  const device = (name: string) => ({
    endpoint: `https://fcm.googleapis.com/${name}`,
    keys: { p256dh: "key", auth: "auth" },
  });
  const held = () => service.held.member(a)?.devices.length;
  await subscribePush(t.db, actor, device("one"));
  await vi.waitFor(async () => {
    expect(held()).toBe(1);
    expect(await queued("messages-member")).toEqual([]);
  });

  service.answerCalls("fail");
  expect((await subscribePush(t.db, actor, device("two"))).ok).toBe(true);
  expect(await queued("messages-member")).toHaveLength(1);
  service.answerCalls("answer");
  await deliver();
  expect(held()).toBe(2);
});

it("carries on past a call that's refused, and leaves the rest to a delivery when nothing works", async () => {
  const save = (calls: { key: string; works: boolean }[]) => {
    const tried: string[] = [];
    return transactionThenDeliver(t.db, async (tx) => {
      for (const { key, works } of calls) {
        await queueSideEffect(tx, { key, kind: "made-up", payload: {} }, () => {
          tried.push(key);
          return works ? Promise.resolve() : Promise.reject(new Error("no"));
        });
      }
      return tried;
    });
  };
  const waiting = async () =>
    (
      await t.db
        .select({ key: outbox.key })
        .from(outbox)
        .where(isNull(outbox.doneAt))
        .orderBy(outbox.key)
    ).map((r) => r.key);

  await save([
    { key: "a", works: false },
    { key: "b", works: true },
  ]);
  await vi.waitFor(async () => expect(await waiting()).toEqual(["a"]));

  const tried = await save(
    ["c", "d", "e", "f"].map((key) => ({ key, works: false })),
  );
  await vi.waitFor(() => expect(tried).toEqual(["c", "d", "e"]));
  expect(await waiting()).toEqual(["a", "c", "d", "e", "f"]);
});

it("tries what a job queued even when that job's own delivery has run out of time", async () => {
  let tried = false;
  await t.db
    .insert(outbox)
    .values({ key: "late", kind: "made-up", payload: {} });
  const done = await processOutbox(
    t.db,
    {
      "made-up": async ({ db }) => {
        pinClock(new Date(TODAY.getTime() + 60_000));
        const work = { key: "next", kind: "made-up", payload: {} };
        await transactionThenDeliver(db, (tx) =>
          queueSideEffect(tx, work, async () => {
            stopIfOutOfTime();
            tried = true;
          }),
        );
      },
    },
    { limitMs: 1_000 },
  );
  expect(done).toMatchObject({ processed: 1, failed: 0 });
  await vi.waitFor(() => expect(tried).toBe(true));
});

it("follows the day a term begins or ends by its dates alone", async () => {
  const c = await chapter();
  const [spring, fall] = [await person(), await person()];
  await t.db.insert(positionHolders).values([
    { memberId: spring, positionId: c.chair, termId: c.spring },
    { memberId: fall, positionId: c.chair, termId: c.fall },
  ]);
  await switchTo("some", [{ positionId: c.chair }]);

  await followNewDay(t.db);
  expect(await t.db.$count(outbox)).toBe(0);

  pinClock(new Date("2027-05-15T13:00:00Z"));
  await followNewDay(t.db);
  await followNewDay(t.db);
  expect(await queued("messages-access")).toMatchObject([
    { memberIds: [spring] },
  ]);
  pinClock(new Date("2027-08-23T13:00:00Z"));
  await followNewDay(t.db);
  expect(await queued("messages-access")).toHaveLength(1);
  expect((await queued("messages-member")).map((p) => p.memberIds)).toEqual([
    [spring],
    [fall],
  ]);
});
