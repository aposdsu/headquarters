import type { Thing } from "../../../lib/messages/shapes.ts";
import type { Database } from "../../db/index.ts";
import {
  chatAudiences,
  chatPermissionAudiences,
  chats,
} from "../../db/schema.ts";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { THINGS } from "../../../lib/messages/shapes.ts";
import { holdMembership } from "../../members/lock.ts";
import { chatPeople, lockPeople, saveChat } from "../chats.ts";
import { now } from "../../clock.ts";
import { listed } from "../../../lib/included-types.ts";
import { CHAPTER_START } from "../../../lib/messages/may.ts";
import { recordAudit } from "../../audit-record.ts";
import {
  type Chat,
  READABLE_MS,
  type Target,
  audienceOf,
  goingOn,
  idOf,
  named,
  peopleIn,
  readReaching,
  targetNames,
  whoWouldJoin,
} from "./chat-reach.ts";
import {
  type Change,
  type SettingRow,
  changeTo,
  reachedChanges,
  saveReached,
  settingSays,
} from "./reach-changes.ts";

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
