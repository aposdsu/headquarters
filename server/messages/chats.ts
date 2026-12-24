import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { LIMITS, type Line } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings, chatMembers, chats } from "../db/schema.ts";
import { stopIfOutOfTime } from "../jobs/outbox.ts";
import { holdMembership } from "../members/lock.ts";
import { everyStep, sendChat, type EachStep } from "./jobs.ts";
import { queueChat, queueResend } from "./queue.ts";

// Who is in each chat. Every change to that, and to anything else the messages
// service is told about a chat, goes through here: it raises the chat's
// version and queues the chat's new state in the same transaction.

type Chat = typeof chats.$inferSelect;

export const GROUP_LIMIT = "messages:group-limit";

/** The most people in a group, as the system admin set it; null is everyone in the chapter. */
export async function savedGroupLimit(db: Database): Promise<number | null> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, GROUP_LIMIT));
  const set = Number(row?.value);
  return set > 0 ? Math.min(set, LIMITS.people) : null;
}

/** The most people a group members make can have, whoever starts it included. */
export const groupLimit = async (db: Database): Promise<number> =>
  (await savedGroupLimit(db)) ?? LIMITS.people;

/**
 * The last check on how many people a chat has, for every way into one. Each of
 * those refuses in its own words first, or adds only who fits.
 */
export function refuseTooLarge(size: number) {
  if (size > LIMITS.people)
    throw new Error(`A chat can't have more than ${LIMITS.people} people.`);
}

/** Names a set of people, whatever order they're in. */
const peopleKeyOf = (memberIds: readonly string[]) =>
  createHash("sha256")
    .update([...new Set(memberIds)].sort().join())
    .digest("base64url");

/**
 * One change to who's in a chat at a time, across all of them: whether two
 * have the same people depends on both. Work that changes several chats takes
 * it before the first, or two of them could wait for each other for good.
 *
 * Always after the rows of the members it's about (`holdMembership`), as
 * removing or deleting a member does, for the same reason.
 */
export const lockPeople = (tx: Database) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('chat-people'))`);

/** The one-to-one or group with exactly these people in it, or null. */
export async function findChat(
  db: Database,
  kind: "direct" | "group",
  memberIds: readonly string[],
): Promise<Chat | null> {
  const [chat] = await db
    .select()
    .from(chats)
    .where(
      and(
        eq(chats.kind, kind),
        eq(chats.peopleKey, peopleKeyOf(memberIds)),
        eq(chats.twin, false),
      ),
    );
  return chat ?? null;
}

/** Makes a one-to-one or a group. Call `lockPeople` and `findChat` first. */
export async function makeChat(
  tx: Database,
  chat: {
    id: string;
    kind: "direct" | "group";
    name: string | null;
    startedBy: string;
    memberIds: readonly string[];
  },
): Promise<Chat> {
  refuseTooLarge(chat.memberIds.length);
  const at = now();
  const [made] = await tx
    .insert(chats)
    .values({
      id: chat.id,
      kind: chat.kind,
      name: chat.name,
      peopleKey: peopleKeyOf(chat.memberIds),
      startedByMemberId: chat.startedBy,
      createdAt: at,
      ...(chat.name && {
        detailsSet: {
          name: { memberId: chat.startedBy, at: at.toISOString() },
        },
      }),
    })
    .returning();
  await tx.insert(chatMembers).values(
    chat.memberIds.map((memberId) => ({
      chatId: chat.id,
      memberId,
      joinedAt: at,
      seesFrom: at,
      addedByMemberId: chat.startedBy,
      isAdmin: chat.kind === "group" && memberId === chat.startedBy,
    })),
  );
  // Whoever starts it waits for the service to have it, so that's sent there.
  await queueChat(tx, made!, [], { tryNow: false });
  return made!;
}

/**
 * Saves something about a chat and sends the service its new state, with a
 * gray line for each thing that changed. `lines` leaves out their keys, which
 * name the change so that one sent twice is shown once.
 */
export async function saveChat(
  tx: Database,
  chatId: string,
  set: Partial<
    Omit<typeof chats.$inferInsert, "id" | "version" | "peopleKey" | "twin">
  > = {},
  lines: NewLine[] = [],
  { tryNow }: { tryNow?: boolean } = {},
): Promise<Chat> {
  const [chat] = await tx
    .update(chats)
    .set({ ...set, version: sql`${chats.version} + 1` })
    .where(eq(chats.id, chatId))
    .returning();
  if (!chat) throw new Error("That chat doesn't exist.");
  const at = now().getTime();
  await queueChat(
    tx,
    chat,
    lines.map((line, i) => ({
      ...line,
      key: `${chat.id}:${chat.version}:${i}`,
      at,
    })) as Line[],
    { tryNow },
  );
  return chat;
}

type WithoutKey<L> = L extends unknown ? Omit<L, "key" | "at"> : never;
export type NewLine = WithoutKey<Line>;

export type PeopleChange = {
  add?: readonly string[];
  remove?: {
    memberIds: readonly string[];
    how: NonNullable<(typeof chatMembers.$inferSelect)["leftHow"]>;
  };
  /** Who's doing it, or null when it's HQ itself. */
  by: string | null;
  /** Who runs it, where HQ decides that: an event's organiser and chairs. Nobody else in it does. */
  admins?: ReadonlySet<string>;
  /** False when whoever does it waits for the service to have it. */
  tryNow?: boolean;
};

/**
 * The one place anyone is added to a chat or taken out of it. Adding someone
 * who's in it already, or taking out someone who isn't, changes nothing.
 * Answers the chat as it is afterwards.
 */
export async function chatPeople(
  tx: Database,
  chatId: string,
  { add = [], remove, by, admins, tryNow }: PeopleChange,
): Promise<Chat> {
  if (add.length > 0) await holdMembership(tx, by ? [...add, by] : add);
  await lockPeople(tx);
  const [chat] = await tx
    .select()
    .from(chats)
    .where(eq(chats.id, chatId))
    .for("update");
  if (!chat) throw new Error("That chat doesn't exist.");
  // Everyone who ever was, in the order they joined.
  const rows = await tx
    .select()
    .from(chatMembers)
    .where(eq(chatMembers.chatId, chatId))
    .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id));
  const inIt = rows.filter((r) => !r.leftAt);
  const here = new Set(inIt.map((r) => r.memberId));
  const leaving = new Set(remove?.memberIds.filter((id) => here.has(id)));
  const joining = [...new Set(add)].filter((id) => !here.has(id));
  const changing = inIt.filter(
    (r) =>
      admins &&
      !leaving.has(r.memberId) &&
      r.isAdmin !== admins.has(r.memberId),
  );
  if (leaving.size + joining.length + changing.length === 0) return chat;

  const at = now();
  const lines: NewLine[] = [];
  const byMemberId = by ?? undefined;
  // A chapter chat's line says which groups it's for, not each person.
  const say = (line: NewLine) => chat.kind !== "chapter" && lines.push(line);

  if (remove && leaving.size > 0) {
    await tx
      .update(chatMembers)
      .set({ leftAt: at, leftHow: remove.how })
      .where(
        and(
          eq(chatMembers.chatId, chatId),
          inArray(chatMembers.memberId, [...leaving]),
          isNull(chatMembers.leftAt),
        ),
      );
    const memberIds = [...leaving];
    say(
      remove.how === "removed" && by
        ? { what: "removed", byMemberId, memberIds }
        : { what: "left", byMemberId, memberIds },
    );
  }

  if (joining.length > 0) {
    refuseTooLarge(inIt.length - leaving.size + joining.length);
    const before = new Set(rows.map((r) => r.memberId));
    const seesFrom = (memberId: string) => {
      // An event's chat hides nothing from the people signed up.
      if (chat.kind === "event") return chat.createdAt;
      if (chat.kind === "chapter" && !before.has(memberId)) {
        return chat.earlierVisibleSince ?? at;
      }
      return at;
    };
    await tx.insert(chatMembers).values(
      joining.map((memberId) => ({
        chatId,
        memberId,
        joinedAt: at,
        seesFrom: seesFrom(memberId),
        addedByMemberId: by,
        isAdmin: admins?.has(memberId) ?? false,
      })),
    );
    say(
      joining.length === 1 && joining[0] === by
        ? { what: "joined", byMemberId, memberIds: joining }
        : { what: "added", byMemberId, memberIds: joining },
    );
  }

  for (const { id, isAdmin } of changing)
    await tx
      .update(chatMembers)
      .set({ isAdmin: !isAdmin })
      .where(eq(chatMembers.id, id));

  const staying = inIt.filter((r) => !leaving.has(r.memberId));
  // A group always has someone who can run it: whoever has been in longest.
  const [longest] = staying;
  if (chat.kind === "group" && longest && !staying.some((r) => r.isAdmin)) {
    await tx
      .update(chatMembers)
      .set({ isAdmin: true })
      .where(eq(chatMembers.id, longest.id));
    say({ what: "made-admin", memberIds: [longest.memberId] });
  }

  const people = [...staying.map((r) => r.memberId), ...joining];
  if (chat.kind === "group") await nameGroupsPeople(tx, chat, people);
  return saveChat(
    tx,
    chatId,
    { emptiedAt: people.length === 0 ? at : null },
    lines,
    { tryNow },
  );
}

/**
 * Keeps one group for each set of people the one that starting a chat with
 * them opens: the oldest. The others with the same people are its twins.
 */
async function nameGroupsPeople(
  tx: Database,
  chat: Chat,
  memberIds: readonly string[],
) {
  const key = peopleKeyOf(memberIds);
  // A twin while they're sorted out, so two never hold the same place.
  await tx
    .update(chats)
    .set({ peopleKey: key, twin: true })
    .where(eq(chats.id, chat.id));
  for (const one of new Set([chat.peopleKey!, key])) {
    const same = and(eq(chats.kind, "group"), eq(chats.peopleKey, one));
    const [oldest] = await tx
      .select({ id: chats.id })
      .from(chats)
      .where(same)
      .orderBy(asc(chats.createdAt), asc(chats.id))
      .limit(1);
    if (!oldest) continue;
    await tx
      .update(chats)
      .set({ twin: true })
      .where(and(same, eq(chats.twin, false), ne(chats.id, oldest.id)));
    await tx
      .update(chats)
      .set({ twin: false })
      .where(and(eq(chats.id, oldest.id), eq(chats.twin, true)));
  }
}

/**
 * The chats these members are in now, or with `ever` the ones they were in as
 * well.
 */
const chatsOf = (
  db: Database,
  memberIds: readonly string[],
  { ever = false } = {},
) =>
  db
    .selectDistinct({
      id: chats.id,
      kind: chats.kind,
      readOnlyUntil: chats.readOnlyUntil,
    })
    .from(chats)
    .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
    .where(
      and(
        inArray(chatMembers.memberId, [...memberIds]),
        ever ? undefined : isNull(chatMembers.leftAt),
      ),
    )
    .orderBy(chats.id);

/**
 * Raises the version of the one-to-ones these members are in, or with `every`
 * of every chat they are or were in, and sends each. For what's true of a chat
 * because of who's in it: whether it takes messages, and a deleted member's
 * name. A job of its own, one chat at a time, so a change to a member holds no
 * chat while it's saved.
 */
export async function resendChats(
  db: Database,
  { memberIds, every }: { memberIds: readonly string[]; every: boolean },
  { timeoutMs, step = everyStep }: { timeoutMs?: number; step?: EachStep } = {},
) {
  if (memberIds.length === 0) return;
  for (const { id, kind } of await chatsOf(db, memberIds, { ever: every })) {
    if (!every && kind !== "direct") continue;
    stopIfOutOfTime();
    await step(`chat:${id}`, async () => {
      await db
        .update(chats)
        .set({ version: sql`${chats.version} + 1` })
        .where(eq(chats.id, id));
      await sendChat(db, { chatId: id, lines: [] }, { timeoutMs });
    });
  }
}

/**
 * Someone removed from the chapter leaves every chat but their one-to-ones,
 * which stay so the other person can read them. The caller holds their row.
 */
export async function leaveChats(tx: Database, memberId: string) {
  await lockPeople(tx);
  for (const chat of await chatsOf(tx, [memberId])) {
    // Nobody's place changes in a chat that can only be read.
    if (chat.kind === "direct" || chat.readOnlyUntil) continue;
    await chatPeople(tx, chat.id, {
      remove: { memberIds: [memberId], how: "removed" },
      by: null,
    });
  }
  await queueResend(tx, [memberId]);
}

/** Who's in a chat now. Null for a member who isn't in it, as for one that never was. */
export async function whoIsIn(
  db: Database,
  chatId: string,
  memberId: string,
): Promise<string[] | null> {
  const here = await db
    .select({ id: chatMembers.memberId })
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, chatId), isNull(chatMembers.leftAt)));
  const ids = here.map((one) => one.id);
  return ids.includes(memberId) ? ids : null;
}
