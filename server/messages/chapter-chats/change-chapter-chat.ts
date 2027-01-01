import type { Database } from "../../db/index.ts";
import type { Audience } from "../../../lib/audience.ts";
import { now } from "../../clock.ts";
import {
  chatAudiences,
  chatMembers,
  chatPermissionAudiences,
  chats,
} from "../../db/schema.ts";
import { CHAPTER_START } from "../../../lib/messages/may.ts";
import { refuseTooLarge, saveChat } from "../chats.ts";
import { chatJobKey, queueChat } from "../queue.ts";
import { and, eq } from "drizzle-orm";
import { formerStatus } from "../../former-status.ts";
import type { NewLine } from "../chats.ts";
import { includedWith, listed } from "../../../lib/included-types.ts";
import type { ChapterSettings, Thing } from "../../../lib/messages/shapes.ts";
import {
  type Chat,
  currentTypes,
  idOf,
  named,
  peopleIn,
  readReaching,
  targetNames,
  targetsOf,
} from "./chat-reach.ts";
import { followChapterChats } from "./follow-chapter-chats.ts";
import { reachedChanges, saveReached, settingSays } from "./reach-changes.ts";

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
