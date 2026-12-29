import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import {
  reached,
  typeChain,
  type Audience,
  type Reach,
} from "../../lib/audience.ts";
import {
  everyCurrentType,
  includedWith,
  listed,
  type OfferedType,
} from "../../lib/included-types.ts";
import { CHAPTER_START } from "../../lib/messages/may.ts";
import {
  LIMITS,
  THINGS,
  type ChapterSettings,
  type Thing,
} from "../../lib/messages/shapes.ts";
import { loadReach, typesInOrder } from "../audience.ts";
import { recordAudit } from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chatAudiences,
  chatMembers,
  chatPermissionAudiences,
  chats,
  groups,
  memberAccountTypes,
  members,
  terms,
} from "../db/schema.ts";
import { isOn, whoHas } from "../features/check.ts";
import { formerStatus } from "../former-status.ts";
import { listGroups } from "../groups.ts";
import { holdMembership } from "../members/lock.ts";
import { loadNamesOrFormer } from "../members/name.ts";
import { can, type Access } from "../permissions/check.ts";
import { loadPositionNames } from "../position-names.ts";
import { dayThatCounts } from "../terms.ts";
import {
  chatPeople,
  lockPeople,
  refuseTooLarge,
  saveChat,
  type NewLine,
} from "./chats.ts";
import { messagesPeople, type MessagesPerson } from "./people.ts";
import { chatJobKey, queueChat } from "./queue.ts";

// The chapter's chats: ones for HQ's own groups, positions and account types.
// HQ keeps who's in them. `followChapterChats` compares whom each one reaches
// with who's in it, and runs in the same transaction as whatever changed that.

type Chat = typeof chats.$inferSelect;

const DAY_MS = 24 * 60 * 60_000;
/** How long a deleted chat's people can still read it. */
export const READABLE_MS = 30 * DAY_MS;
/** How long whoever deleted a chat can undo it. */
export const UNDO_MS = 10 * 60_000;

/** The chapter chats that go on, which leaves out ones that can only be read. */
const goingOn = and(eq(chats.kind, "chapter"), isNull(chats.readOnlyUntil));

// ---- Whom a chat reaches ----

/** Whom each group, position and account type reaches now, and who can be put in a chat. */
type Reaching = {
  /** Whether Messages is on for anyone. */
  isOn: boolean;
  /** Null when the chapter has no term at all, so nobody holds anything. */
  reach: Reach | null;
  /**
   * Every current member, which leaves out the alumni. Null while there's no
   * Alumni status to tell them apart by.
   */
  everyone: Set<string> | null;
  /**
   * Those with an account whom Messages is on for: current members first, then
   * the longest in HQ, so they get the room there is.
   */
  canJoin: string[];
};

/**
 * Everyone whose latest status, up to this day, is the one former members have.
 * Not only this term's: one can begin with no statuses yet, or with only some,
 * and someone who became an alum is still one then.
 */
async function formerMembers(
  db: Database,
  last: string,
  day: string,
  buildsOn: Reach["buildsOn"],
): Promise<Set<string>> {
  const latest = await db
    .selectDistinctOn([memberAccountTypes.memberId], {
      memberId: memberAccountTypes.memberId,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(memberAccountTypes)
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .where(lte(terms.startsOn, day))
    .orderBy(memberAccountTypes.memberId, desc(terms.startsOn));
  return new Set(
    latest.flatMap((m) =>
      typeChain(buildsOn, m.accountTypeId).includes(last) ? m.memberId : [],
    ),
  );
}

async function readReaching(db: Database): Promise<Reaching> {
  const rows = await db
    .select({ id: members.id, accountId: members.accountId })
    .from(members)
    .where(isNull(members.removedAt))
    .orderBy(asc(members.createdAt), asc(members.id));
  const has = await whoHas(db, "messages");
  const counts = await dayThatCounts(db);
  const reach =
    counts && (await loadReach(db, counts.termId, { day: counts.day }));
  const last = await formerStatus(db);
  const former =
    last && counts && reach
      ? await formerMembers(
          db,
          last,
          // Between terms the day that counts can be before a later term's.
          counts.today > counts.day ? counts.today : counts.day,
          reach.buildsOn,
        )
      : null;
  const everyone = last
    ? new Set(rows.flatMap((m) => (former?.has(m.id) ? [] : m.id)))
    : null;
  const canJoin = rows.flatMap((m) => (m.accountId && has?.(m.id) ? m.id : []));
  return {
    isOn: has !== null,
    reach,
    everyone,
    canJoin: [
      ...canJoin.filter((id) => !former?.has(id)),
      ...canJoin.filter((id) => former?.has(id)),
    ],
  };
}

type Target = Pick<
  typeof chatAudiences.$inferSelect,
  "accountTypeId" | "groupId" | "positionId"
>;

const audienceOf = (rows: readonly Target[]): Audience => ({
  accountTypeIds: rows.flatMap((r) => r.accountTypeId ?? []),
  groupIds: rows.flatMap((r) => r.groupId ?? []),
  positionIds: rows.flatMap((r) => r.positionId ?? []),
});

export const targetsOf = (audience: Audience): Target[] => [
  ...audience.accountTypeIds.map((accountTypeId) => ({
    accountTypeId,
    groupId: null,
    positionId: null,
  })),
  ...audience.groupIds.map((groupId) => ({
    accountTypeId: null,
    groupId,
    positionId: null,
  })),
  ...audience.positionIds.map((positionId) => ({
    accountTypeId: null,
    groupId: null,
    positionId,
  })),
];

/** Everyone a chat reaches, whether or not they can use Messages. */
function reachedBy(
  { reach, everyone }: Reaching,
  audience: Audience | "everyone",
): Set<string> {
  if (audience === "everyone") return everyone ?? new Set();
  return reach ? reached(reach, audience) : new Set();
}

/** The groups, positions and account types there are, by id, as each is called. */
async function targetNames(db: Database) {
  const types = await typesInOrder(db);
  const all = await db
    .select({ id: groups.id, name: groups.name, deletedAt: groups.deletedAt })
    .from(groups)
    .orderBy(asc(groups.name));
  const called = await loadPositionNames(db);
  const there = await loadPositionNames(db, { deleted: false });
  const live = new Map<string, string>();
  const names = new Map<string, string>();
  const add = (one: { id: string; name: string }, deleted: boolean) => {
    names.set(one.id, one.name);
    if (!deleted) live.set(one.id, one.name);
  };
  for (const t of types) add(t, t.deleted ?? false);
  for (const g of all) add(g, g.deletedAt !== null);
  for (const [id, name] of called) add({ id, name }, !there.has(id));
  return { names, live, types };
}

const idOf = (t: Target) => (t.accountTypeId ?? t.groupId ?? t.positionId)!;

// ---- Keeping them in step ----

type Change = { add: string[]; remove: string[] };

/**
 * Whom to add and take out of a chat. Adding needs an account and Messages, and
 * room: whoever doesn't fit is added once there is some. Taking out needs the
 * chat to no longer reach them, and nothing else, so losing Messages for a
 * while costs nobody their place. `waiting` is how many don't fit, or null when
 * that can't be told, such as while Messages is off for everyone.
 */
function changeTo(
  reaching: Reaching,
  audience: Audience | "everyone",
  inIt: ReadonlySet<string>,
): Change & { waiting: number | null } {
  // With no term, or for the whole chapter no Alumni status, there's nothing
  // to go by, so everyone stays.
  if (!reaching.reach || (audience === "everyone" && !reaching.everyone))
    return { add: [], remove: [], waiting: null };
  const theirs = reachedBy(reaching, audience);
  const remove = [...inIt].filter((id) => !theirs.has(id));
  const wanted = reaching.canJoin.filter(
    (id) => theirs.has(id) && !inIt.has(id),
  );
  const room = Math.max(0, LIMITS.people - (inIt.size - remove.length));
  return {
    add: wanted.slice(0, room),
    remove,
    waiting: reaching.isOn ? Math.max(0, wanted.length - room) : null,
  };
}

const peopleIn = async (db: Database, chatIds: readonly string[]) =>
  Map.groupBy(
    chatIds.length === 0
      ? []
      : await db
          .select({
            chatId: chatMembers.chatId,
            memberId: chatMembers.memberId,
            reachedBy: chatMembers.reachedBy,
          })
          .from(chatMembers)
          .where(
            and(
              inArray(chatMembers.chatId, [...chatIds]),
              isNull(chatMembers.leftAt),
            ),
          ),
    (row) => row.chatId,
  );

// ---- Whom its settings reach ----

type SettingRow = typeof chatPermissionAudiences.$inferSelect;

/**
 * Which of a chat's settings reach each of these people, for the ones it's not
 * what's kept for. Nobody's changes while there's no term to go by.
 */
function reachedChanges(
  reaching: Reaching,
  settings: readonly SettingRow[],
  people: ReadonlyMap<string, readonly Thing[]>,
): Map<string, Thing[]> {
  const changes = new Map<string, Thing[]>();
  if (!reaching.reach) return changes;
  const reaches = THINGS.map((thing) => {
    const rows = settings.filter((r) => r.permission === thing);
    return [thing, reachedBy(reaching, audienceOf(rows))] as const;
  });
  for (const [memberId, was] of people) {
    const things = reaches.flatMap(([thing, them]) =>
      them.has(memberId) ? thing : [],
    );
    if (things.join() !== was.join()) changes.set(memberId, things);
  }
  return changes;
}

/** Keeps those, without telling the service: the caller's next `saveChat` does. */
async function saveReached(
  tx: Database,
  chatId: string,
  changes: ReadonlyMap<string, Thing[]>,
) {
  for (const same of Map.groupBy(changes, ([, things]) =>
    things.join(),
  ).values())
    await tx
      .update(chatMembers)
      .set({ reachedBy: same[0]![1] })
      .where(
        and(
          eq(chatMembers.chatId, chatId),
          inArray(
            chatMembers.memberId,
            same.map(([memberId]) => memberId),
          ),
          isNull(chatMembers.leftAt),
        ),
      );
}

const WHAT_IT_LETS: Record<Thing, string> = {
  write: "write",
  react: "react and vote",
  add: "add photos, files, events and polls",
  pin: "pin a message",
  remove: "remove other people's messages",
  edit: "edit the name, photo and description",
};

/** One setting's change, for the audit log, with everything chosen by name. */
const settingSays = (
  thing: Thing,
  allows: ChapterSettings[Thing],
  names: readonly string[],
) => {
  const who = {
    everyone: "everyone in the chat",
    admins: "only group admins",
    // British English leaves out the comma before "and", as HQ does.
    some: new Intl.ListFormat("en-GB").format(["group admins", ...names]),
  }[allows];
  return `Changed who can ${WHAT_IT_LETS[thing]} in a chapter chat: ${who}`;
};

type Plan = {
  chat: Chat;
  change: Change;
  /** How many it's for who don't fit. */
  waiting: number;
  /** Its groups, positions or account types that were deleted. */
  deleted: Target[];
  /** Deleting them left nobody in it. */
  nobodyLeft: boolean;
  /** Whom its settings reach now, for whom that changed. */
  reached: Map<string, Thing[]>;
  /** What its settings were for that was deleted. */
  deletedSettings: SettingRow[];
  /** What's left of each setting that lost something, which can be nothing. */
  settingsLeft: Map<Thing, SettingRow[]>;
};

/**
 * What has to change for every chapter chat to have the right people, or would
 * if these groups and positions were deleted.
 */
async function planChanges(
  db: Database,
  { only, without = [] }: { only?: string; without?: readonly string[] } = {},
): Promise<Plan[]> {
  const going = await db
    .select()
    .from(chats)
    .where(and(goingOn, only ? eq(chats.id, only) : undefined))
    .orderBy(asc(chats.id));
  if (going.length === 0) return [];
  const ids = going.map((c) => c.id);
  const rows = Map.groupBy(
    await db
      .select()
      .from(chatAudiences)
      .where(inArray(chatAudiences.chatId, ids)),
    (row) => row.chatId,
  );
  const settings = Map.groupBy(
    await db
      .select()
      .from(chatPermissionAudiences)
      .where(inArray(chatPermissionAudiences.chatId, ids)),
    (row) => row.chatId,
  );
  const inside = await peopleIn(db, ids);
  const { live } = await targetNames(db);
  for (const id of without) live.delete(id);
  const reaching = await readReaching(db);
  return going.flatMap((chat) => {
    const targets = rows.get(chat.id) ?? [];
    const deleted = targets.filter((t) => !live.has(idOf(t)));
    const left = targets.filter((t) => live.has(idOf(t)));
    const audience = chat.everyone ? "everyone" : audienceOf(left);
    const people = inside.get(chat.id) ?? [];
    const inIt = new Set(people.map((r) => r.memberId));
    const change = changeTo(reaching, audience, inIt);
    const { add, remove } = change;
    const waiting = change.waiting ?? chat.waiting;
    const nobodyLeft =
      deleted.length > 0 && inIt.size - remove.length + add.length === 0;
    const chosen = settings.get(chat.id) ?? [];
    const deletedSettings = chosen.filter((r) => !live.has(idOf(r)));
    const stay = chosen.filter((r) => live.has(idOf(r)));
    const settingsLeft = new Map(
      THINGS.filter((thing) =>
        deletedSettings.some((r) => r.permission === thing),
      ).map((thing) => [thing, stay.filter((r) => r.permission === thing)]),
    );
    const staying = new Map<string, Thing[]>([
      ...people.map((r): [string, Thing[]] => [r.memberId, r.reachedBy]),
      ...add.map((id): [string, Thing[]] => [id, []]),
    ]);
    for (const id of remove) staying.delete(id);
    const reached = reachedChanges(reaching, stay, staying);
    if (
      add.length + remove.length + deleted.length === 0 &&
      reached.size + deletedSettings.length === 0 &&
      waiting === chat.waiting
    )
      return [];
    return [
      {
        chat,
        change: { add, remove },
        waiting,
        deleted,
        nobodyLeft,
        reached,
        deletedSettings,
        settingsLeft,
      },
    ];
  });
}

/**
 * Brings every chapter chat in step with the groups, positions and account
 * types it's for, and that its settings are for. Call it in the transaction of
 * anything that changes them, or who has an account or Messages. It changes
 * only the chats it has to.
 */
export async function followChapterChats(
  tx: Database,
  only?: string,
): Promise<void> {
  const first = await planChanges(tx, { only });
  if (first.length === 0) return;
  // The members' rows before the lock on who's in chats, as removing a member
  // takes them. What was read before the lock is read again under it.
  const adding = new Set(first.flatMap((p) => p.change.add));
  if (adding.size > 0) await holdMembership(tx, [...adding]);
  await lockPeople(tx);
  for (const plan of await planChanges(tx, { only })) {
    const { chat, change, waiting, deleted, nobodyLeft } = plan;
    if (nobodyLeft) {
      // Its people stay as they were, and can read it for a while.
      await saveChat(tx, chat.id, {
        readOnlyUntil: new Date(now().getTime() + READABLE_MS),
        readOnlyWhy: "group-deleted",
      });
      continue;
    }
    // Someone who only came up under the lock is added by the next change.
    const add = change.add.filter((id) => adding.has(id));
    if (deleted.length > 0) {
      const { names } = await targetNames(tx);
      await tx
        .delete(chatAudiences)
        .where(
          and(
            eq(chatAudiences.chatId, chat.id),
            inArray(
              sql`coalesce(${chatAudiences.accountTypeId}, ${chatAudiences.groupId}, ${chatAudiences.positionId})`,
              deleted.map(idOf),
            ),
          ),
        );
      await saveChat(tx, chat.id, {}, [
        {
          what: "audience-removed",
          value: listed(deleted.map((t) => names.get(idOf(t))!)),
        },
      ]);
    }
    if (waiting !== chat.waiting) await noteWaiting(tx, chat, waiting);
    const peopleChanged = add.length + change.remove.length > 0;
    if (peopleChanged)
      await chatPeople(tx, chat.id, {
        add,
        remove: { memberIds: change.remove, how: "followed" },
        by: null,
      });
    // After its people, so those who just came have a row to keep it on.
    await saveReached(tx, chat.id, plan.reached);
    if (plan.deletedSettings.length > 0) await dropSettings(tx, plan);
    // Changing its people sends the service the chat as it is once this commits.
    if (!peopleChanged && plan.reached.size + plan.deletedSettings.length > 0)
      await saveChat(tx, chat.id);
  }
}

/**
 * Takes what was deleted out of a chat's settings, and leaves those with
 * nothing else to its group admins. The caller tells the service.
 */
async function dropSettings(
  tx: Database,
  { chat, deletedSettings, settingsLeft }: Plan,
) {
  await tx.delete(chatPermissionAudiences).where(
    inArray(
      chatPermissionAudiences.id,
      deletedSettings.map((r) => r.id),
    ),
  );
  const permissions = { ...(chat.permissions ?? CHAPTER_START) };
  const { names } = await targetNames(tx);
  for (const [thing, left] of settingsLeft) {
    if (left.length === 0) permissions[thing] = "admins";
    await recordAudit(tx, "hq", {
      action: "chapter-chats.set-permission",
      summary: settingSays(thing, permissions[thing], named(left, names)),
      recordType: "chat",
      recordId: chat.id,
      recordName: chat.name ?? "",
    });
  }
  await tx.update(chats).set({ permissions }).where(eq(chats.id, chat.id));
}

/**
 * Keeps how many people don't fit in a chat, for whoever looks after it, and
 * puts it in the audit log when there are more of them.
 */
async function noteWaiting(tx: Database, chat: Chat, waiting: number) {
  await tx.update(chats).set({ waiting }).where(eq(chats.id, chat.id));
  // Only those who didn't fit this time.
  const more = waiting - chat.waiting;
  if (more <= 0) return;
  await recordAudit(tx, "hq", {
    action: "chapter-chats.full",
    summary: `Couldn't add ${more} ${more === 1 ? "person" : "people"} to a full chapter chat`,
    recordType: "chat",
    recordId: chat.id,
    recordName: chat.name ?? "",
  });
}

/**
 * Holds the rows of whoever following this chat again would add. For before the
 * lock on who's in chats, as everywhere, when the chat has to be read under it.
 */
export async function holdWhoWouldFollow(tx: Database, chatId: string) {
  const [chat] = await tx
    .select({ everyone: chats.everyone })
    .from(chats)
    .where(eq(chats.id, chatId));
  if (!chat) return;
  const rows = await tx
    .select()
    .from(chatAudiences)
    .where(eq(chatAudiences.chatId, chatId));
  const { memberIds } = await whoWouldJoin(
    tx,
    chat.everyone ? "everyone" : audienceOf(rows),
  );
  if (memberIds.length > 0) await holdMembership(tx, memberIds);
}

/** Whether deleting a group, and its positions with it, leaves a chat with nobody. */
export async function endsAChat(
  db: Database,
  group: { id: string; positionIds: readonly string[] },
): Promise<boolean> {
  const plans = await planChanges(db, {
    without: [group.id, ...group.positionIds],
  });
  return plans.some((plan) => plan.nobodyLeft);
}

// ---- Making one, and changing who it's for ----

/**
 * Whom a choice of groups, positions and account types would put in a chat now,
 * and how many it's for in all. The rest have no account yet, or no Messages.
 */
export async function whoWouldJoin(
  db: Database,
  audience: Audience | "everyone",
): Promise<{ memberIds: string[]; isFor: number }> {
  const reaching = await readReaching(db);
  const theirs = reachedBy(reaching, audience);
  return {
    memberIds: reaching.canJoin.filter((id) => theirs.has(id)),
    isFor: theirs.size,
  };
}

/** Everyone, once every account type of current members was chosen, and not the former ones'. */
export async function wholeChapterOr(
  db: Database,
  audience: Audience,
): Promise<Audience | "everyone"> {
  return everyCurrentType(
    await typesInOrder(db),
    audience.accountTypeIds,
    await formerStatus(db),
  )
    ? "everyone"
    : audience;
}

/** Whether each thing chosen is still there to choose. */
export async function allThere(
  db: Database,
  audience: Audience,
): Promise<boolean> {
  const { live } = await targetNames(db);
  return targetsOf(audience).every((t) => live.has(idOf(t)));
}

/** The name of the chat all current members have already, besides this one, or null. */
export async function mainChatName(
  db: Database,
  besides?: string,
): Promise<string | null> {
  const [main] = await db
    .select({ name: chats.name })
    .from(chats)
    .where(
      and(
        goingOn,
        eq(chats.everyone, true),
        besides ? ne(chats.id, besides) : undefined,
      ),
    );
  return main ? (main.name ?? "") : null;
}

/**
 * Makes a chapter chat with these people, and answers with the key of the job
 * that tells the service. Call `holdMembership` and `lockPeople` first.
 */
export async function makeChapterChat(
  tx: Database,
  chat: {
    id: string;
    name: string;
    audience: Audience | "everyone";
    startedBy: string;
    adminId: string;
    memberIds: readonly string[];
  },
): Promise<string> {
  const at = now();
  const [made] = await tx
    .insert(chats)
    .values({
      id: chat.id,
      kind: "chapter",
      name: chat.name,
      everyone: chat.audience === "everyone",
      permissions: CHAPTER_START,
      startedByMemberId: chat.startedBy,
      createdAt: at,
      detailsSet: {
        name: { memberId: chat.startedBy, at: at.toISOString() },
      },
    })
    .returning();
  if (chat.audience !== "everyone") {
    await tx
      .insert(chatAudiences)
      .values(targetsOf(chat.audience).map((t) => ({ ...t, chatId: chat.id })));
  }
  refuseTooLarge(chat.memberIds.length);
  await tx.insert(chatMembers).values(
    chat.memberIds.map((memberId) => ({
      chatId: chat.id,
      memberId,
      joinedAt: at,
      seesFrom: at,
      addedByMemberId: chat.startedBy,
      isAdmin: memberId === chat.adminId,
    })),
  );
  // Whoever makes it waits for the service to have it, so that's sent there.
  await queueChat(tx, made!, [], { tryNow: false });
  return chatJobKey(made!);
}

/** The account types the whole chapter's chat stands for, as they're chosen and named. */
const currentTypes = (types: readonly OfferedType[], former: string | null) =>
  types.flatMap((t) => (t.deleted || t.id === former ? [] : t.id));

/** Changes whom a chat is for, with a line for what was added and one for what was taken out. */
export async function changeAudience(
  tx: Database,
  chat: Chat,
  audience: Audience | "everyone",
  by: string,
): Promise<boolean> {
  const before = await tx
    .select()
    .from(chatAudiences)
    .where(eq(chatAudiences.chatId, chat.id));
  const everyone = audience === "everyone";
  const targets = everyone ? [] : targetsOf(audience);
  const { names, types } = await targetNames(tx);
  const all = currentTypes(types, await formerStatus(tx));
  const was = chat.everyone ? all : before.map(idOf);
  const will = everyone ? all : targets.map(idOf);
  if (
    everyone === chat.everyone &&
    was.length === will.length &&
    was.every((id) => will.includes(id))
  )
    return false;

  await tx.delete(chatAudiences).where(eq(chatAudiences.chatId, chat.id));
  if (targets.length > 0) {
    await tx
      .insert(chatAudiences)
      .values(targets.map((t) => ({ ...t, chatId: chat.id })));
  }
  const lines: NewLine[] = [];
  const say = (
    what: "audience-added" | "audience-removed",
    these: readonly string[],
    others: readonly string[],
  ) => {
    // An account type that comes with another one there changes nothing.
    const changed = these.filter((id) => {
      const type = types.find((t) => t.id === id);
      return (
        !others.includes(id) &&
        !(type && includedWith(types, others, type).length > 0)
      );
    });
    const value = listed(changed.map((id) => names.get(id)!));
    if (value) lines.push({ what, byMemberId: by, value });
  };
  say("audience-added", will, was);
  say("audience-removed", was, will);
  await tx.update(chats).set({ everyone }).where(eq(chats.id, chat.id));
  await followChapterChats(tx, chat.id);
  // After its people, so whoever this lets in can read the line.
  await saveChat(tx, chat.id, {}, lines);
  return true;
}

/**
 * Changes who can do one thing in a chat, and answers with what the audit log
 * says of it, or null when that's how it was. Call `lockPeople` first.
 */
export async function changeSetting(
  tx: Database,
  chat: Chat,
  thing: Thing,
  allows: ChapterSettings[Thing],
  audience: Audience,
): Promise<string | null> {
  const before = await tx
    .select()
    .from(chatPermissionAudiences)
    .where(eq(chatPermissionAudiences.chatId, chat.id));
  const was = before.filter((r) => r.permission === thing).map(idOf);
  const targets = allows === "some" ? targetsOf(audience) : [];
  const permissions = chat.permissions ?? CHAPTER_START;
  if (
    allows === permissions[thing] &&
    was.length === targets.length &&
    targets.every((t) => was.includes(idOf(t)))
  )
    return null;

  await tx
    .delete(chatPermissionAudiences)
    .where(
      and(
        eq(chatPermissionAudiences.chatId, chat.id),
        eq(chatPermissionAudiences.permission, thing),
      ),
    );
  const made =
    targets.length > 0
      ? await tx
          .insert(chatPermissionAudiences)
          .values(
            targets.map((t) => ({ ...t, chatId: chat.id, permission: thing })),
          )
          .returning()
      : [];
  const inside = (await peopleIn(tx, [chat.id])).get(chat.id) ?? [];
  await saveReached(
    tx,
    chat.id,
    reachedChanges(
      await readReaching(tx),
      [...before.filter((r) => r.permission !== thing), ...made],
      new Map(inside.map((r) => [r.memberId, r.reachedBy])),
    ),
  );
  await saveChat(tx, chat.id, {
    permissions: { ...permissions, [thing]: allows },
  });
  return settingSays(thing, allows, named(made, (await targetNames(tx)).names));
}

// ---- What its settings show ----

export const mayManage = (access: Access) =>
  can(access, "manage-chapter-chats");

export type ChapterChatSettings = {
  id: string;
  name: string;
  everyone: boolean;
  audience: Audience;
  /** What it's for, by name; none for the whole chapter. */
  audienceNames: string[];
  /** Everyone in it now, by id. */
  memberIds: string[];
  size: number;
  /** How many it's for who don't fit. */
  waiting: number;
  /** Since when new people see what was said, or null while they don't. */
  earlierSince: number | null;
  permissions: ChapterSettings;
  /** Whom each setting that's "some" lets besides the group admins. */
  some: Partial<Record<Thing, { audience: Audience; names: string[] }>>;
  admins: { id: string; name: string }[];
  /** Whether whoever asks is in it, and so can read it. */
  inChat: boolean;
  readOnlyUntil: number | null;
};

/**
 * What "Who can do what" shows, for a group admin in the chat or anyone with
 * "Manage chapter chats", and null for everyone else. It's all that someone
 * outside the chat gets: nothing in it comes from the messages service.
 */
export async function chatSettings(
  db: Database,
  access: Access,
  chatId: string,
): Promise<ChapterChatSettings | null> {
  if (!(await isOn(db, "messages", access))) return null;
  const [chat] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.kind, "chapter")));
  if (!chat) return null;
  const inside = await db
    .select()
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, chatId), isNull(chatMembers.leftAt)));
  const me = inside.find((p) => p.memberId === access.memberId);
  if (!me?.isAdmin && !mayManage(access)) return null;

  const rows = await db
    .select()
    .from(chatAudiences)
    .where(eq(chatAudiences.chatId, chatId));
  const settings = await db
    .select()
    .from(chatPermissionAudiences)
    .where(eq(chatPermissionAudiences.chatId, chatId));
  const targets = await targetNames(db);
  const audience = chat.everyone
    ? {
        ...audienceOf([]),
        accountTypeIds: currentTypes(targets.types, await formerStatus(db)),
      }
    : audienceOf(rows);
  const inIt = new Set(inside.map((p) => p.memberId));
  const adminIds = inside.flatMap((p) => (p.isAdmin ? p.memberId : []));
  const people = await loadNamesOrFormer(db, adminIds);
  return {
    id: chat.id,
    name: chat.name ?? "",
    everyone: chat.everyone,
    audience,
    audienceNames: named(rows, targets.names),
    memberIds: [...inIt],
    size: inIt.size,
    waiting: chat.waiting,
    earlierSince: chat.earlierVisibleSince?.getTime() ?? null,
    permissions: chat.permissions ?? CHAPTER_START,
    some: Object.fromEntries(
      [...Map.groupBy(settings, (r) => r.permission)].map(([thing, those]) => [
        thing,
        { audience: audienceOf(those), names: named(those, targets.names) },
      ]),
    ),
    admins: [...people.values()]
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    inChat: me !== undefined,
    readOnlyUntil: chat.readOnlyUntil?.getTime() ?? null,
  };
}

/** What a chat is for by name, in the order they're chosen in. */
const named = (rows: readonly Target[], names: ReadonlyMap<string, string>) =>
  [...names]
    .filter(([id]) => rows.some((r) => idOf(r) === id))
    .map(([, name]) => name);

/** What a chat is for by name, for the people in it; null for anyone else. */
export async function whatChatIsFor(
  db: Database,
  access: Access,
  chatId: string,
): Promise<string[] | null> {
  if (!(await isOn(db, "messages", access))) return null;
  if (
    !(await peopleIn(db, [chatId]))
      .get(chatId)
      ?.some((p) => p.memberId === access.memberId)
  )
    return null;
  const rows = await db
    .select()
    .from(chatAudiences)
    .where(eq(chatAudiences.chatId, chatId));
  return named(rows, (await targetNames(db)).names);
}

export type ChapterChatRow = {
  id: string;
  name: string;
  size: number;
  /** How many it's for who don't fit. */
  waiting: number;
  /** Who can write in it. */
  write: ChapterSettings["write"];
  inChat: boolean;
  /** Set once it was deleted: until when it can be read. */
  readOnlyUntil: number | null;
};

/** Every chapter chat, or the ones for one group, by name, for people with "Manage chapter chats"; null for everyone else. */
export async function listChapterChats(
  db: Database,
  access: Access,
  { groupId }: { groupId?: string } = {},
): Promise<ChapterChatRow[] | null> {
  if (!mayManage(access) || !(await isOn(db, "messages", access))) return null;
  const all = await db
    .select()
    .from(chats)
    .where(
      and(
        eq(chats.kind, "chapter"),
        groupId
          ? inArray(
              chats.id,
              db
                .select({ id: chatAudiences.chatId })
                .from(chatAudiences)
                .where(eq(chatAudiences.groupId, groupId)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(chats.name), asc(chats.createdAt));
  const inside = await peopleIn(
    db,
    all.map((c) => c.id),
  );
  return all.map((chat) => {
    const people = inside.get(chat.id) ?? [];
    return {
      id: chat.id,
      name: chat.name ?? "",
      size: people.length,
      waiting: chat.waiting,
      write: (chat.permissions ?? CHAPTER_START).write,
      inChat: people.some((p) => p.memberId === access.memberId),
      readOnlyUntil: chat.readOnlyUntil?.getTime() ?? null,
    };
  });
}

export type AudienceChoice = {
  kind: "account-type" | "group" | "position";
  id: string;
  name: string;
  /** "Group · 9 members", counting whoever could be in a chat. */
  detail: string;
  /** Everyone it reaches, whether or not they could be in one. */
  memberIds: string[];
};
export type AudienceChoices = {
  /** The member asking. */
  me: string;
  offered: AudienceChoice[];
  types: (OfferedType & { count: number })[];
  /** The account type of former members, which the whole chapter's chat leaves out. */
  former: string | null;
  /** Every current member, by id. */
  everyone: string[];
  /** Everyone who could be in a chat. */
  people: MessagesPerson[];
};

/**
 * The account types, groups and positions a chat can be for, with whom each
 * brings. For someone with "Manage chapter chats" or a group admin of the chat
 * they're changing, and null for everyone else.
 */
export async function audienceChoices(
  db: Database,
  access: Access,
  chatId?: string,
): Promise<AudienceChoices | null> {
  const allowed =
    mayManage(access) || (chatId && (await chatSettings(db, access, chatId)));
  const people = allowed ? await messagesPeople(db, access) : null;
  if (!people) return null;
  const { reach, canJoin, everyone } = await readReaching(db);
  const could = new Set(canJoin);
  const reaches = (key: string) => [...(reach?.members.get(key) ?? [])];
  const count = (ids: readonly string[]) =>
    ids.filter((id) => could.has(id)).length;
  const said = (what: string, ids: readonly string[]) =>
    `${what} · ${count(ids)} ${count(ids) === 1 ? "member" : "members"}`;
  const types = (await typesInOrder(db)).filter((t) => !t.deleted);
  const all = await listGroups(db, null);
  const offer = (
    kind: AudienceChoice["kind"],
    { id, name }: { id: string; name: string },
    what: string,
  ): AudienceChoice => {
    const memberIds = reaches(`${kind}:${id}`);
    return { kind, id, name, detail: said(what, memberIds), memberIds };
  };
  return {
    me: access.memberId,
    former: await formerStatus(db),
    everyone: [...(everyone ?? [])],
    offered: [
      ...types.map((t) => offer("account-type", t, "Account type")),
      ...all.map((g) => offer("group", g, "Group")),
      ...all.flatMap((g) =>
        g.positions.map((p) => offer("position", p, g.name)),
      ),
    ],
    types: types.map((t) => ({
      ...t,
      count: count(reaches(`account-type:${t.id}`)),
    })),
    people,
  };
}

// ---- Undoing that a position was disabled ----

/** What chapter chats had chosen a position for. */
export type ChatPicks = {
  audiences: (typeof chatAudiences.$inferSelect)[];
  settings: SettingRow[];
};

/** The chats that go on that are for a position, and their settings for it. */
export async function chatPicksOf(
  db: Database,
  positionId: string,
): Promise<ChatPicks> {
  const going = db.select({ id: chats.id }).from(chats).where(goingOn);
  return {
    audiences: await db
      .select()
      .from(chatAudiences)
      .where(
        and(
          eq(chatAudiences.positionId, positionId),
          inArray(chatAudiences.chatId, going),
        ),
      ),
    settings: await db
      .select()
      .from(chatPermissionAudiences)
      .where(
        and(
          eq(chatPermissionAudiences.positionId, positionId),
          inArray(chatPermissionAudiences.chatId, going),
        ),
      ),
  };
}

/**
 * Puts a position back in the chats it was taken out of. One that ended because
 * nobody was left goes on again. What someone else chose since stays.
 */
export async function putBackChatPicks(tx: Database, picks: ChatPicks) {
  const ids = [...picks.audiences, ...picks.settings].map((r) => r.chatId);
  if (!ids.length) return;
  const found = await tx
    .select()
    .from(chats)
    .where(and(inArray(chats.id, ids), eq(chats.kind, "chapter")))
    .orderBy(asc(chats.id));
  for (const chat of found) {
    if (chat.readOnlyUntil && chat.readOnlyWhy !== "group-deleted") continue;
    const permissions = { ...(chat.permissions ?? CHAPTER_START) };
    const settings = picks.settings.filter(
      (r) => r.chatId === chat.id && permissions[r.permission] !== "everyone",
    );
    for (const r of settings) permissions[r.permission] = "some";
    if (settings.length) {
      await tx
        .insert(chatPermissionAudiences)
        .values(settings)
        .onConflictDoNothing();
    }
    const audiences = picks.audiences.filter((r) => r.chatId === chat.id);
    if (audiences.length && !chat.everyone) {
      await tx.insert(chatAudiences).values(audiences).onConflictDoNothing();
    }
    await saveChat(tx, chat.id, {
      permissions,
      readOnlyUntil: null,
      readOnlyWhy: null,
    });
  }
}
