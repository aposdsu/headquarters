import {
  chatAudiences,
  chatMembers,
  chats,
  groups,
  memberAccountTypes,
  members,
  terms,
} from "../../db/schema.ts";
import { and, asc, desc, eq, inArray, isNull, lte, ne } from "drizzle-orm";
import type { Audience, Reach } from "../../../lib/audience.ts";
import type { Database } from "../../db/index.ts";
import { reached, typeChain } from "../../../lib/audience.ts";
import { whoHas } from "../../features/check.ts";
import { dayThatCounts } from "../../terms.ts";
import { loadReach, typesInOrder } from "../../audience.ts";
import { formerStatus } from "../../former-status.ts";
import { loadPositionNames } from "../../position-names.ts";
import { everyCurrentType } from "../../../lib/included-types.ts";
import type { OfferedType } from "../../../lib/included-types.ts";
import type { Access } from "../../permissions/check.ts";
import { can } from "../../permissions/check.ts";

// The chapter's chats: ones for HQ's own groups, positions and account types.
// HQ keeps who's in them. `followChapterChats` compares whom each one reaches
// with who's in it, and runs in the same transaction as whatever changed that.

export type Chat = typeof chats.$inferSelect;

const DAY_MS = 24 * 60 * 60_000;
/** How long a deleted chat's people can still read it. */
export const READABLE_MS = 30 * DAY_MS;
/** How long whoever deleted a chat can undo it. */
export const UNDO_MS = 10 * 60_000;

/** The chapter chats that go on, which leaves out ones that can only be read. */
export const goingOn = and(
  eq(chats.kind, "chapter"),
  isNull(chats.readOnlyUntil),
);

// ---- Whom a chat reaches ----

/** Whom each group, position and account type reaches now, and who can be put in a chat. */
export type Reaching = {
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

export async function readReaching(db: Database): Promise<Reaching> {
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

export type Target = Pick<
  typeof chatAudiences.$inferSelect,
  "accountTypeId" | "groupId" | "positionId"
>;

export const audienceOf = (rows: readonly Target[]): Audience => ({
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
export function reachedBy(
  { reach, everyone }: Reaching,
  audience: Audience | "everyone",
): Set<string> {
  if (audience === "everyone") return everyone ?? new Set();
  return reach ? reached(reach, audience) : new Set();
}

/** The groups, positions and account types there are, by id, as each is called. */
export async function targetNames(db: Database) {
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

export const idOf = (t: Target) =>
  (t.accountTypeId ?? t.groupId ?? t.positionId)!;

export const peopleIn = async (db: Database, chatIds: readonly string[]) =>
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

/** The account types the whole chapter's chat stands for, as they're chosen and named. */
export const currentTypes = (
  types: readonly OfferedType[],
  former: string | null,
) => types.flatMap((t) => (t.deleted || t.id === former ? [] : t.id));

// ---- What its settings show ----

export const mayManage = (access: Access) =>
  can(access, "manage-chapter-chats");

/** What a chat is for by name, in the order they're chosen in. */
export const named = (
  rows: readonly Target[],
  names: ReadonlyMap<string, string>,
) =>
  [...names]
    .filter(([id]) => rows.some((r) => idOf(r) === id))
    .map(([, name]) => name);
