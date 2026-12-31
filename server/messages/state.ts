import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { letsFrom } from "../../lib/messages/may.ts";
import type {
  ChatPerson,
  ChatState,
  MemberState,
} from "../../lib/messages/shapes.ts";
import type { Database } from "../db/index.ts";
import {
  chatMembers,
  chats,
  members,
  messageSendingOff,
  notificationChoices,
  pushSubscriptions,
} from "../db/schema.ts";
import { whoHas } from "../features/check.ts";
import { FORMER_MEMBER, loadNamesOrFormer } from "../members/name.ts";
import { currentPushKey, usable } from "../notifications/push-refusals.ts";
import { getPreference } from "../preferences.ts";
import { whoMayUse } from "./access.ts";
import { blockedBy, blocksBetween } from "./blocks.ts";

// What HQ tells the messages service about one chat and one member: always
// the whole of it, so a call that's repeated or late does no harm.

type Row = typeof chatMembers.$inferSelect;

/** The stretches of time someone can read from, with any that overlap as one. */
function periodsOf(rows: Row[]): ChatPerson["periods"] {
  const periods: ChatPerson["periods"] = [];
  const each = rows
    .map((r) => ({
      from: r.seesFrom.getTime(),
      until: r.leftAt?.getTime() ?? null,
    }))
    .sort((a, b) => a.from - b.from);
  for (const next of each) {
    const last = periods.at(-1);
    if (!last || (last.until !== null && last.until < next.from)) {
      periods.push(next);
    } else if (last.until !== null) {
      last.until =
        next.until === null ? null : Math.max(last.until, next.until);
    }
  }
  return periods;
}

/** Whether a one-to-one takes messages: both can use Messages, and neither blocked the other. */
async function takesMessages(db: Database, ids: string[]): Promise<boolean> {
  if ((await whoMayUse(db, { memberIds: ids })).size < ids.length) return false;
  const [one, ...others] = ids;
  if (!one) return true;
  const { blocked, blockers } = await blocksBetween(db, one, others);
  return blocked.size + blockers.size === 0;
}

/** One chat's whole state, or null once the chat is deleted. */
export async function loadChatState(
  db: Database,
  chatId: string,
): Promise<ChatState | null> {
  // The version comes with the first read. What's read after it can only be
  // newer, and whatever made it newer sends a state of its own.
  const [chat] = await db.select().from(chats).where(eq(chats.id, chatId));
  if (!chat) return null;
  const rows = await db
    .select()
    .from(chatMembers)
    .where(eq(chatMembers.chatId, chatId))
    .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id));
  const ids = [...new Set(rows.map((r) => r.memberId))];
  const names = await loadNamesOrFormer(db, ids);
  const gone = new Map<string, ChatPerson["gone"]>(
    ids.length === 0
      ? []
      : (
          await db
            .select({
              id: members.id,
              removedAt: members.removedAt,
              deletedAt: members.deletedAt,
            })
            .from(members)
            .where(inArray(members.id, ids))
        ).map((m) => [
          m.id,
          m.deletedAt ? "account-deleted" : m.removedAt ? "left-chapter" : null,
        ]),
  );
  const people = ids.map((memberId): ChatPerson => {
    const theirs = rows.filter((r) => r.memberId === memberId);
    const now = theirs.find((r) => !r.leftAt);
    // The last time, for someone who was in it more than once.
    const last = now ? undefined : theirs.at(-1);
    const isAdmin = now?.isAdmin ?? false;
    return {
      memberId,
      name: names.get(memberId)?.name ?? FORMER_MEMBER,
      isAdmin,
      inChat: now !== undefined,
      leftHow: last?.leftHow ?? null,
      gone: gone.get(memberId) ?? null,
      periods: periodsOf(theirs),
      lets:
        now && chat.permissions
          ? letsFrom(chat.permissions, isAdmin, (thing) =>
              now.reachedBy.includes(thing),
            )
          : [],
    };
  });
  const event = chat.eventId
    ? ({ kind: "event", id: chat.eventId } as const)
    : chat.seriesId
      ? ({ kind: "series", id: chat.seriesId } as const)
      : null;
  return {
    version: chat.version,
    kind: chat.kind,
    name: chat.name,
    description: chat.description,
    photo: chat.photoFileId,
    takesMessages: chat.kind !== "direct" || (await takesMessages(db, ids)),
    everyone: chat.everyone,
    event,
    // The others see a new one only once someone writes in it. Whoever started
    // it sees it at once, so the service has to know who that is.
    startedBy:
      chat.kind === "direct" || chat.kind === "group"
        ? (chat.startedByMemberId ?? undefined)
        : undefined,
    settings: chat.permissions,
    readOnly:
      chat.readOnlyUntil && chat.readOnlyWhy
        ? { until: chat.readOnlyUntil.getTime(), why: chat.readOnlyWhy }
        : null,
    people,
  };
}

/** One member's whole state. The caller took `version` before calling this. */
export async function loadMemberState(
  db: Database,
  memberId: string,
  version: number,
): Promise<MemberState | null> {
  const name = (await loadNamesOrFormer(db, [memberId])).get(memberId)?.name;
  if (name === undefined) return null;
  const mayUse = (await whoMayUse(db, { memberIds: [memberId] })).has(memberId);
  const { showSeen, showOnline } = await getPreference(
    db,
    { memberId },
    "messages",
  );
  // Nothing is pushed to someone who can't use Messages, so their devices stay
  // in HQ. So does their name, unless it's in a chat that others still read.
  const devices = !mayUse
    ? []
    : await db
        .select({
          endpoint: pushSubscriptions.endpoint,
          p256dh: pushSubscriptions.p256dh,
          auth: pushSubscriptions.auth,
        })
        .from(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.memberId, memberId),
            // One set up with another key would refuse whatever it's sent.
            usable(currentPushKey()),
          ),
        );
  const named =
    mayUse ||
    (await db.$count(chatMembers, eq(chatMembers.memberId, memberId))) > 0;
  const [choice] = await db
    .select({ enabled: notificationChoices.enabled })
    .from(notificationChoices)
    .where(
      and(
        eq(notificationChoices.memberId, memberId),
        eq(notificationChoices.kind, "message"),
        eq(notificationChoices.channel, "push"),
      ),
    );
  const pushIsOn = Boolean(
    (await whoHas(db, "push-notifications"))?.(memberId),
  );
  const [off] = await db
    .select({ at: messageSendingOff.turnedOffAt })
    .from(messageSendingOff)
    .where(eq(messageSendingOff.memberId, memberId));
  return {
    version,
    name: named ? name : "",
    mayUse,
    maySend: !off,
    showSeen,
    showOnline,
    blocked: await blockedBy(db, memberId),
    devices,
    push: pushIsOn && (choice?.enabled ?? true),
  };
}

/**
 * Puts a chat's version past one the service holds, which happens after HQ's
 * database went back to an earlier day. Answers whether it was lower: when it
 * wasn't, a newer state of HQ's own is already on its way.
 */
export async function raiseChatVersion(
  db: Database,
  chatId: string,
  held: number,
): Promise<boolean> {
  const raised = await db
    .update(chats)
    .set({ version: held + 1 })
    .where(and(eq(chats.id, chatId), lt(chats.version, held)))
    .returning({ id: chats.id });
  return raised.length > 0;
}
