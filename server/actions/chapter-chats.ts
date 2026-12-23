import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Audience } from "../../lib/audience.ts";
import { letsFrom, may } from "../../lib/messages/may.ts";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chatMembers, chats } from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import {
  allThere,
  changeAudience,
  followChapterChats,
  makeChapterChat,
  mayManage,
  READABLE_MS,
  targetsOf,
  UNDO_MS,
  wholeChapterHasOne,
  wholeChapterOr,
  whoWouldJoin,
} from "../messages/chapter-chats.ts";
import { lockPeople, saveChat, type NewLine } from "../messages/chats.ts";
import { loadAccess } from "../permissions/check.ts";
import { defineAction, Forbidden, InvalidInput, NotFound } from "./define.ts";

// The chapter's chats, for groups, positions and account types. Unlike what
// members do with groups of their own, every change is in the audit log.

const id = z.uuid().lowercase();
const some = z.array(id).max(500);
const chosen = { accountTypeIds: some, groupIds: some, positionIds: some };
const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(LIMITS.chatName, `Use up to ${LIMITS.chatName} characters.`);

const record = (
  summary: string,
  chat: { id: string; name: string | null },
) => ({
  summary,
  recordType: "chat",
  recordId: chat.id,
  recordName: chat.name ?? "",
});

/** What was chosen, each once, refused when it's nothing or no longer there. */
async function audienceFrom(
  tx: Database,
  input: Audience,
): Promise<Audience | "everyone"> {
  const audience = {
    accountTypeIds: [...new Set(input.accountTypeIds)],
    groupIds: [...new Set(input.groupIds)],
    positionIds: [...new Set(input.positionIds)],
  };
  if (targetsOf(audience).length === 0)
    throw new InvalidInput("audience", "Choose at least one.");
  if (!(await allThere(tx, audience)))
    throw new NotFound("Something chosen for this chat");
  return wholeChapterOr(tx, audience);
}

function refuseTooMany(size: number) {
  if (size > LIMITS.people) {
    throw new InvalidInput(
      "audience",
      `A chat can have ${LIMITS.people} people. This is ${size}.`,
    );
  }
}

async function refuseSecondWholeChapter(
  tx: Database,
  everyone: boolean,
  besides?: string,
) {
  if (everyone && (await wholeChapterHasOne(tx, besides))) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput("audience", "The whole chapter already has a chat.");
  }
}

/**
 * Makes a chat for groups, positions and account types. Whoever makes it runs
 * it when they're one of its people. When they aren't, they don't join it, and
 * choose who does.
 */
export const createChapterChat = defineAction({
  name: "chapter-chats.create",
  // Made by the browser, so sending it twice makes one.
  input: z.object({ id, name, ...chosen, adminMemberId: id.optional() }),
  permission: "manage-chapter-chats",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const audience = await audienceFrom(tx, input);
    // The members' rows before the lock on who's in chats, as everywhere.
    await holdMembership(tx, await whoWouldJoin(tx, audience));
    await lockPeople(tx);
    const [already] = await tx
      .select({ id: chats.id, name: chats.name, by: chats.startedByMemberId })
      .from(chats)
      .where(eq(chats.id, input.id));
    if (already) {
      if (already.by !== actor.memberId) throw new NotFound("That chat");
      return { ...already, made: false };
    }
    await refuseSecondWholeChapter(tx, audience === "everyone");
    const memberIds = await whoWouldJoin(tx, audience);
    refuseTooMany(memberIds.length);
    const adminId = memberIds.includes(actor.memberId)
      ? actor.memberId
      : input.adminMemberId;
    if (!adminId || !memberIds.includes(adminId))
      throw new InvalidInput("adminMemberId", "Choose a group admin.");
    await makeChapterChat(tx, {
      id: input.id,
      name: input.name,
      audience,
      startedBy: actor.memberId,
      adminId,
      memberIds,
    });
    return { id: input.id, name: input.name, made: true };
  },
  audit: (_input, chat) =>
    chat.made ? record("Made a chapter chat", chat) : null,
});

/**
 * The chat, with who's in chats held still, for someone who may change it: a
 * group admin in it now, or anyone with "Manage chapter chats". Someone who's
 * neither, and not in it, is answered as if it didn't exist.
 */
async function theirChat(tx: Database, actor: string, chatId: string) {
  await lockPeople(tx);
  const [chat] = await tx
    .select()
    .from(chats)
    .where(and(eq(chats.id, chatId), eq(chats.kind, "chapter")))
    .for("update");
  const [me] = await tx
    .select({ isAdmin: chatMembers.isAdmin })
    .from(chatMembers)
    .where(
      and(
        eq(chatMembers.chatId, chatId),
        eq(chatMembers.memberId, actor),
        isNull(chatMembers.leftAt),
      ),
    );
  if (!chat) throw new NotFound("That chat");
  if (me?.isAdmin || mayManage(await loadAccess(tx, actor))) return chat;
  throw me ? new Forbidden() : new NotFound("That chat");
}

/** The same, for a chat that hasn't been deleted. */
async function theirOpenChat(tx: Database, actor: string, chatId: string) {
  const chat = await theirChat(tx, actor, chatId);
  if (chat.readOnlyUntil) throw new NotFound("That chat");
  return chat;
}

/** Changes whom a chat is for, and its people with it. */
export const setChapterChatPeople = defineAction({
  name: "chapter-chats.set-people",
  input: z.object({ chatId: id, ...chosen }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    // Held before the lock `theirOpenChat` takes; who may ask is checked there.
    const wanted = await wholeChapterOr(tx, input);
    await holdMembership(tx, await whoWouldJoin(tx, wanted));
    const chat = await theirOpenChat(tx, actor.memberId, input.chatId);
    const audience = await audienceFrom(tx, input);
    await refuseSecondWholeChapter(tx, audience === "everyone", chat.id);
    refuseTooMany((await whoWouldJoin(tx, audience)).length);
    const changed = await changeAudience(tx, chat, audience, actor.memberId);
    return { id: chat.id, name: chat.name, changed };
  },
  audit: (_input, chat) =>
    chat.changed ? record("Changed who a chapter chat is for", chat) : null,
});

/** Lets people who join from now on see what was said since this was turned on, or stops that. */
export const setChapterChatEarlier = defineAction({
  name: "chapter-chats.set-earlier",
  input: z.object({ chatId: id, on: z.boolean() }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const chat = await theirOpenChat(tx, actor.memberId, input.chatId);
    const result = { id: chat.id, name: chat.name };
    if (input.on === (chat.earlierVisibleSince !== null))
      return { ...result, changed: false };
    await saveChat(
      tx,
      chat.id,
      { earlierVisibleSince: input.on ? now() : null },
      [
        {
          what: input.on ? "earlier-on" : "earlier-off",
          byMemberId: actor.memberId,
        },
      ],
    );
    return { ...result, changed: true };
  },
  audit: ({ on }, chat) =>
    chat.changed
      ? record(
          on
            ? "Let new people see earlier messages in a chapter chat"
            : "Stopped new people seeing earlier messages in a chapter chat",
          chat,
        )
      : null,
});

/** Deletes a chat for everyone. Its people can read it for 30 more days. */
export const deleteChapterChat = defineAction({
  name: "chapter-chats.delete",
  input: z.object({ chatId: id }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const chat = await theirOpenChat(tx, actor.memberId, input.chatId);
    await saveChat(tx, chat.id, {
      readOnlyUntil: new Date(now().getTime() + READABLE_MS),
      readOnlyWhy: "deleted",
      deletedByMemberId: actor.memberId,
    });
    return { id: chat.id, name: chat.name };
  },
  audit: (_input, chat) => record("Deleted a chapter chat", chat),
});

/** Brings a chat back, for whoever deleted it and for 10 minutes. */
export const undoDeleteChapterChat = defineAction({
  name: "chapter-chats.undo-delete",
  input: z.object({ chatId: id }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockPeople(tx);
    const [chat] = await tx
      .select()
      .from(chats)
      .where(and(eq(chats.id, input.chatId), eq(chats.kind, "chapter")))
      .for("update");
    const deletedAt = (chat?.readOnlyUntil?.getTime() ?? 0) - READABLE_MS;
    if (
      !chat ||
      chat.readOnlyWhy !== "deleted" ||
      chat.deletedByMemberId !== actor.memberId ||
      now().getTime() > deletedAt + UNDO_MS
    )
      throw new NotFound("That chat");
    await refuseSecondWholeChapter(tx, chat.everyone);
    await saveChat(tx, chat.id, {
      readOnlyUntil: null,
      readOnlyWhy: null,
      deletedByMemberId: null,
    });
    // Whatever changed while it was deleted.
    await followChapterChats(tx, chat.id);
    return { id: chat.id, name: chat.name };
  },
  audit: (_input, chat) => record("Brought back a chapter chat", chat),
});

/** Saves a chat's name and description, for whoever its own setting lets. */
export const saveChapterChatDetails = defineAction({
  name: "chapter-chats.save-details",
  input: z.object({
    chatId: id,
    name,
    description: z
      .string()
      .trim()
      .max(LIMITS.chatDescription)
      .transform((typed) => typed || null),
  }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await lockPeople(tx);
    const [chat] = await tx
      .select()
      .from(chats)
      .where(and(eq(chats.id, input.chatId), eq(chats.kind, "chapter")))
      .for("update");
    const people = await tx
      .select()
      .from(chatMembers)
      .where(
        and(eq(chatMembers.chatId, input.chatId), isNull(chatMembers.leftAt)),
      );
    const me = people.find((p) => p.memberId === actor.memberId);
    if (!chat?.permissions || !me) throw new NotFound("That chat");
    const allowed = may(
      {
        inChat: true,
        isAdmin: me.isAdmin,
        maySend: true,
        lets: letsFrom(chat.permissions, me.isAdmin, () => false),
      },
      {
        kind: "chapter",
        size: people.length,
        readOnly: chat.readOnlyUntil && {},
        takesMessages: true,
      },
      "edit",
    );
    if (!allowed) throw new Forbidden();

    const setBy = { memberId: actor.memberId, at: now().toISOString() };
    const detailsSet = { ...chat.detailsSet };
    const lines: NewLine[] = [];
    if (input.name !== chat.name) {
      detailsSet.name = setBy;
      lines.push({
        what: "named",
        byMemberId: actor.memberId,
        value: input.name,
      });
    }
    if (input.description !== chat.description) {
      detailsSet.description = setBy;
      lines.push({ what: "described", byMemberId: actor.memberId });
    }
    const result = { id: chat.id, name: input.name };
    if (lines.length === 0) return { ...result, changed: false };
    const { name, description } = input;
    await saveChat(tx, chat.id, { name, description, detailsSet }, lines);
    return { ...result, changed: true };
  },
  audit: (_input, chat) =>
    chat.changed
      ? record("Changed a chapter chat's name or description", chat)
      : null,
});
