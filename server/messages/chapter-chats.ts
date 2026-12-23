import { and, asc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { reached, type Audience, type Reach } from "../../lib/audience.ts";
import { CHAPTER_START } from "../../lib/messages/may.ts";
import { LIMITS, type ChapterSettings } from "../../lib/messages/shapes.ts";
import { loadReach, typesInOrder } from "../audience.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  chatAudiences,
  chatMembers,
  chats,
  groups,
  members,
  positions,
  terms,
} from "../db/schema.ts";
import { isOn, whoHas } from "../features/check.ts";
import { holdMembership } from "../members/lock.ts";
import { loadMemberNames } from "../members/name.ts";
import { can, type Access } from "../permissions/check.ts";
import { loadPositionNames } from "../position-names.ts";
import { termForToday } from "../terms.ts";
import { chatPeople, lockPeople, saveChat, type NewLine } from "./chats.ts";
import { queueChat, queueDeletedChat } from "./queue.ts";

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
  /** Null when the chapter has no term at all, so nobody holds anything. */
  reach: Reach | null;
  /** Everyone in the chapter. */
  everyone: Set<string>;
  /** Of them, those with an account whom Messages is on for, the longest in HQ first. */
  canJoin: string[];
};

/**
 * The day to read positions and account types on: today, or between terms the
 * nearest day of the one still marked current, so nobody drops out of a chat
 * over a break.
 */
async function dayThatCounts(
  db: Database,
): Promise<{ day: string; termId: string } | null> {
  const term = await termForToday(db);
  if (!term) return null;
  const [dates] = await db
    .select({ startsOn: terms.startsOn, endsOn: terms.endsOn })
    .from(terms)
    .where(eq(terms.id, term.id));
  if (!dates) return null;
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const day =
    today < dates.startsOn
      ? dates.startsOn
      : today > dates.endsOn
        ? dates.endsOn
        : today;
  return { day, termId: term.id };
}

async function readReaching(db: Database): Promise<Reaching> {
  const rows = await db
    .select({ id: members.id, accountId: members.accountId })
    .from(members)
    .where(isNull(members.removedAt))
    .orderBy(asc(members.createdAt), asc(members.id));
  const has = await whoHas(db, "messages");
  const counts = await dayThatCounts(db);
  return {
    reach: counts && (await loadReach(db, counts.termId, { day: counts.day })),
    everyone: new Set(rows.map((m) => m.id)),
    canJoin: rows.flatMap((m) => (m.accountId && has?.(m.id) ? m.id : [])),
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
  if (audience === "everyone") return everyone;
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
  for (const t of types) add(t, t.deleted);
  for (const g of all) add(g, g.deletedAt !== null);
  for (const [id, name] of called) add({ id, name }, !there.has(id));
  const typeIds = types.flatMap((t) => (t.deleted ? [] : t.id));
  return { names, live, typeIds };
}

const idOf = (t: Target) => (t.accountTypeId ?? t.groupId ?? t.positionId)!;

/** "Executive Board, Rookie and Host", or as many as fit in a line. */
export function namesOf(
  ids: readonly string[],
  names: ReadonlyMap<string, string>,
): string {
  const all = ids.map((id) => names.get(id) ?? "").filter(Boolean);
  const shown = all.length > 4 ? all.slice(0, 3) : all;
  const rest = all.length - shown.length;
  const parts = rest > 0 ? [...shown, `${rest} others`] : shown;
  return parts.length < 2
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** What a line calls the whole chapter. */
export const EVERYONE = "everyone in the chapter";

// ---- Keeping them in step ----

type Change = { add: string[]; remove: string[] };

/**
 * Whom to add and take out of a chat. Adding needs an account and Messages, and
 * room: whoever doesn't fit is added once there is some. Taking out needs the
 * chat to no longer reach them, and nothing else, so losing Messages for a
 * while costs nobody their place.
 */
function changeTo(
  reaching: Reaching,
  audience: Audience | "everyone",
  inIt: ReadonlySet<string>,
): Change & { waiting: number } {
  // With no term there's nothing to go by, so everyone stays.
  if (!reaching.reach && audience !== "everyone")
    return { add: [], remove: [], waiting: 0 };
  const theirs = reachedBy(reaching, audience);
  const remove = [...inIt].filter((id) => !theirs.has(id));
  const wanted = reaching.canJoin.filter(
    (id) => theirs.has(id) && !inIt.has(id),
  );
  const room = Math.max(0, LIMITS.people - (inIt.size - remove.length));
  return {
    add: wanted.slice(0, room),
    remove,
    waiting: Math.max(0, wanted.length - room),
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

type Plan = {
  chat: Chat;
  change: Change;
  /** Its groups, positions or account types that were deleted. */
  deleted: Target[];
  /** Deleting them left nobody in it. */
  nobodyLeft: boolean;
};

/** What has to change for every chapter chat to have the right people. */
async function planChanges(db: Database, only?: string): Promise<Plan[]> {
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
  const inside = await peopleIn(db, ids);
  const { live } = await targetNames(db);
  const reaching = await readReaching(db);
  return going.flatMap((chat) => {
    const targets = rows.get(chat.id) ?? [];
    const deleted = targets.filter((t) => !live.has(idOf(t)));
    const left = targets.filter((t) => live.has(idOf(t)));
    const audience = chat.everyone ? "everyone" : audienceOf(left);
    const inIt = new Set((inside.get(chat.id) ?? []).map((r) => r.memberId));
    const { add, remove } = changeTo(reaching, audience, inIt);
    const nobodyLeft =
      deleted.length > 0 && inIt.size - remove.length + add.length === 0;
    if (add.length + remove.length + deleted.length === 0) return [];
    return [{ chat, change: { add, remove }, deleted, nobodyLeft }];
  });
}

/**
 * Brings every chapter chat in step with the groups, positions and account
 * types it's for. Call it in the transaction of anything that changes them, or
 * who has an account or Messages. It changes only the chats it has to.
 */
export async function followChapterChats(
  tx: Database,
  only?: string,
): Promise<void> {
  const first = await planChanges(tx, only);
  if (first.length === 0) return;
  // The members' rows before the lock on who's in chats, as removing a member
  // takes them. What was read before the lock is read again under it.
  const adding = new Set(first.flatMap((p) => p.change.add));
  if (adding.size > 0) await holdMembership(tx, [...adding]);
  await lockPeople(tx);
  for (const plan of await planChanges(tx, only)) {
    const { chat, change, deleted, nobodyLeft } = plan;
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
          value: namesOf(deleted.map(idOf), names),
        },
      ]);
    }
    if (add.length + change.remove.length === 0) continue;
    await chatPeople(tx, chat.id, {
      add,
      remove: { memberIds: change.remove, how: "followed" },
      by: null,
    });
  }
}

/** Deletes the chats whose people could read them until now, from HQ and the service. */
export async function deleteUnreadableChats(tx: Database): Promise<void> {
  const gone = await tx
    .delete(chats)
    .where(and(eq(chats.kind, "chapter"), lte(chats.readOnlyUntil, now())))
    .returning({ id: chats.id });
  for (const { id } of gone) await queueDeletedChat(tx, id);
}

// ---- Making one, and changing who it's for ----

/** Whom a choice of groups, positions and account types would put in a chat. */
export async function whoWouldJoin(
  db: Database,
  audience: Audience | "everyone",
): Promise<string[]> {
  const reaching = await readReaching(db);
  const theirs = reachedBy(reaching, audience);
  return reaching.canJoin.filter((id) => theirs.has(id));
}

/** Everyone, once every account type there is was chosen. */
export async function wholeChapterOr(
  db: Database,
  audience: Audience,
): Promise<Audience | "everyone"> {
  const { typeIds } = await targetNames(db);
  return typeIds.length > 0 &&
    typeIds.every((id) => audience.accountTypeIds.includes(id))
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

/** Whether the whole chapter already has a chat, besides this one. */
export async function wholeChapterHasOne(
  db: Database,
  besides?: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: chats.id })
    .from(chats)
    .where(
      and(
        goingOn,
        eq(chats.everyone, true),
        besides ? ne(chats.id, besides) : undefined,
      ),
    );
  return rows.length > 0;
}

/** Makes a chapter chat with these people. Call `holdMembership` and `lockPeople` first. */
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
): Promise<void> {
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
  await queueChat(tx, made!);
}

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
  const targets = audience === "everyone" ? [] : targetsOf(audience);
  const was = before.map(idOf);
  const will = targets.map(idOf);
  const added = will.filter((id) => !was.includes(id));
  const removed = was.filter((id) => !will.includes(id));
  const everyone = audience === "everyone";
  if (everyone === chat.everyone && added.length + removed.length === 0)
    return false;

  await tx.delete(chatAudiences).where(eq(chatAudiences.chatId, chat.id));
  if (targets.length > 0) {
    await tx
      .insert(chatAudiences)
      .values(targets.map((t) => ({ ...t, chatId: chat.id })));
  }
  const { names } = await targetNames(tx);
  const lines: NewLine[] = [];
  const say = (what: "audience-added" | "audience-removed", value: string) => {
    if (value) lines.push({ what, byMemberId: by, value });
  };
  if (everyone) say("audience-added", EVERYONE);
  else {
    say("audience-added", namesOf(added, names));
    say("audience-removed", chat.everyone ? EVERYONE : namesOf(removed, names));
  }
  await tx.update(chats).set({ everyone }).where(eq(chats.id, chat.id));
  await followChapterChats(tx, chat.id);
  // After its people, so whoever this lets in can read the line.
  await saveChat(tx, chat.id, {}, lines);
  return true;
}

// ---- What its settings show ----

export const mayManage = (access: Access) =>
  can(access, "manage-chapter-chats");

export type ChapterChatSettings = {
  id: string;
  name: string;
  everyone: boolean;
  audience: Audience;
  /** What it's for, by name, in the order they're chosen in. */
  audienceNames: string[];
  /** Everyone in it now, by id. */
  memberIds: string[];
  size: number;
  /** How many it reaches who have no room. */
  waiting: number;
  /** Since when new people see what was said, or null while they don't. */
  earlierSince: number | null;
  permissions: ChapterSettings;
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
  const { names } = await targetNames(db);
  const audience = audienceOf(rows);
  const inIt = new Set(inside.map((p) => p.memberId));
  const { waiting } = chat.readOnlyUntil
    ? { waiting: 0 }
    : changeTo(
        await readReaching(db),
        chat.everyone ? "everyone" : audience,
        inIt,
      );
  const adminIds = inside.flatMap((p) => (p.isAdmin ? p.memberId : []));
  const people = await loadMemberNames(db, adminIds);
  return {
    id: chat.id,
    name: chat.name ?? "",
    everyone: chat.everyone,
    audience,
    audienceNames: [...names]
      .filter(([id]) => rows.some((r) => idOf(r) === id))
      .map(([, name]) => name),
    memberIds: [...inIt],
    size: inIt.size,
    waiting,
    earlierSince: chat.earlierVisibleSince?.getTime() ?? null,
    permissions: chat.permissions ?? CHAPTER_START,
    admins: [...people.values()]
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    inChat: me !== undefined,
    readOnlyUntil: chat.readOnlyUntil?.getTime() ?? null,
  };
}

export type ChapterChatRow = {
  id: string;
  name: string;
  size: number;
  /** Who can write in it. */
  write: ChapterSettings["write"];
  inChat: boolean;
  /** Set once it was deleted: until when it can be read. */
  readOnlyUntil: number | null;
};

/** Every chapter chat, by name, for people with "Manage chapter chats"; null for everyone else. */
export async function listChapterChats(
  db: Database,
  access: Access,
): Promise<ChapterChatRow[] | null> {
  if (!mayManage(access) || !(await isOn(db, "messages", access))) return null;
  const all = await db
    .select()
    .from(chats)
    .where(eq(chats.kind, "chapter"))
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
      write: (chat.permissions ?? CHAPTER_START).write,
      inChat: people.some((p) => p.memberId === access.memberId),
      readOnlyUntil: chat.readOnlyUntil?.getTime() ?? null,
    };
  });
}

export type AudienceChoice = { id: string; name: string; memberIds: string[] };
export type AudienceChoices = Record<keyof Audience, AudienceChoice[]> & {
  /** Everyone who could be in a chat, the longest in HQ first. */
  canJoin: { id: string; name: string }[];
};

/** The account types, groups and positions a chat can be for, with who each would bring. */
export async function audienceChoices(db: Database): Promise<AudienceChoices> {
  const { live } = await targetNames(db);
  const { reach, canJoin } = await readReaching(db);
  const allowed = new Set(canJoin);
  const choices = async (
    key: string,
    table: typeof accountTypes | typeof groups | typeof positions,
  ): Promise<AudienceChoice[]> => {
    const rows = await db
      .select({ id: table.id })
      .from(table)
      .where(isNull(table.deletedAt));
    const ids = new Set(rows.map((r) => r.id));
    return [...live].flatMap(([id, name]) =>
      ids.has(id)
        ? {
            id,
            name,
            memberIds: [...(reach?.members.get(`${key}:${id}`) ?? [])].filter(
              (memberId) => allowed.has(memberId),
            ),
          }
        : [],
    );
  };
  const names = await loadMemberNames(db, canJoin);
  return {
    accountTypeIds: await choices("account-type", accountTypes),
    groupIds: await choices("group", groups),
    positionIds: await choices("position", positions),
    canJoin: canJoin.map((id) => ({ id, name: names.get(id)?.name ?? "" })),
  };
}
