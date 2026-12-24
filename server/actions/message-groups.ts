import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { may } from "../../lib/messages/may.ts";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chatMembers, chats } from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import {
  chatPeople,
  findChat,
  groupLimit,
  lockPeople,
  saveChat,
  type NewLine,
} from "../messages/chats.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
} from "./define.ts";
import {
  everyoneCanGetMessages,
  refuseFullGroup,
  refuseSendingOff,
} from "./messages.ts";

// What members do with the groups they make. None of it writes an audit
// entry, because that would show officers who talks to whom: the group's own
// gray lines say who did what.

const chatId = z.uuid().lowercase();
const memberId = z.uuid().lowercase();

type Group = {
  chat: typeof chats.$inferSelect;
  /** Who's in it now, whoever has been in longest first. */
  people: (typeof chatMembers.$inferSelect)[];
  isAdmin: boolean;
};
type Kinds = (typeof chats.$inferSelect)["kind"][];

/**
 * The group, with its people held still until this is saved. One the member
 * isn't in now is answered like one that doesn't exist.
 */
async function theirGroup(
  tx: Database,
  id: string,
  actor: string,
  kinds: Kinds = ["group"],
): Promise<Group> {
  await lockPeople(tx);
  await tx
    .select({ id: chats.id })
    .from(chats)
    .where(eq(chats.id, id))
    .for("update");
  return readGroup(tx, id, actor, kinds);
}

async function readGroup(
  db: Database,
  id: string,
  actor: string,
  kinds: Kinds = ["group"],
): Promise<Group> {
  const [chat] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.id, id), inArray(chats.kind, kinds)));
  const people = await db
    .select()
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, id), isNull(chatMembers.leftAt)))
    .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id));
  const me = people.find((p) => p.memberId === actor);
  if (!chat || !me) throw new NotFound("That group");
  return { chat, people, isAdmin: me.isAdmin };
}

/**
 * Adds people to a group. Anyone in it can; whoever's in it already is left as
 * they are. When another group has exactly these people, the refusal says so
 * under "same-people", with that group's id under "chat-id" to open it.
 */
export const addPeople = defineAction({
  name: "messages.add-people",
  input: z.object({
    chatId,
    memberIds: z.array(memberId).min(1).max(LIMITS.people),
  }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    // Before the lock on who's in chats, as removing a member takes them.
    await holdMembership(tx, [actor.memberId, ...input.memberIds]);
    const { people } = await theirGroup(tx, input.chatId, actor.memberId);
    await refuseSendingOff(tx, actor.memberId);
    const here = people.map((p) => p.memberId);
    const adding = [...new Set(input.memberIds)].filter(
      (id) => !here.includes(id),
    );
    if (adding.length === 0) return;
    await everyoneCanGetMessages(tx, actor.memberId, adding, "group");
    refuseFullGroup(here.length + adding.length, await groupLimit(tx));
    const same = await findChat(tx, "group", [...here, ...adding]);
    if (same) {
      const words = "You already have a chat with these people";
      throw new InvalidInput("same-people", words, {
        "same-people": [words],
        "chat-id": [same.id],
      });
    }
    await chatPeople(tx, input.chatId, { add: adding, by: actor.memberId });
  },
  audit: () => null,
});

/** Takes someone out of a group, which only its group admins do. Going yourself is `leave`. */
export const removePerson = defineAction({
  name: "messages.remove-person",
  input: z.object({ chatId, memberId }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const { isAdmin } = await theirGroup(tx, input.chatId, actor.memberId);
    if (!isAdmin || input.memberId === actor.memberId) throw new Forbidden();
    await chatPeople(tx, input.chatId, {
      remove: { memberIds: [input.memberId], how: "removed" },
      by: actor.memberId,
    });
  },
  audit: () => null,
});

/** Who becomes a group admin if this member leaves now, for the question before they do; null when nobody has to. */
export const nextGroupAdmin = defineRead({
  input: z.object({ chatId }),
  permission: "any-member",
  feature: "messages",
  run: async ({ db, actor, input }) => {
    const { people } = await readGroup(db, input.chatId, actor.memberId);
    const others = people.filter((p) => p.memberId !== actor.memberId);
    if (others.some((p) => p.isAdmin)) return null;
    return others[0]?.memberId ?? null;
  },
});

/**
 * Leaves a group. When its last group admin does, whoever has been in it
 * longest becomes one. Two groups can end up with the same people this way,
 * and both stay. An event's chat can be left too: the sign-up stays, and they
 * can join it again.
 */
export const leave = defineAction({
  name: "messages.leave",
  input: z.object({ chatId }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    await theirGroup(tx, input.chatId, actor.memberId, ["group", "event"]);
    await chatPeople(tx, input.chatId, {
      remove: { memberIds: [actor.memberId], how: "left" },
      by: actor.memberId,
    });
  },
  audit: () => null,
});

/** Makes someone in a group a group admin, or stops them being one while another stays. */
export const setAdmin = defineAction({
  name: "messages.set-admin",
  input: z.object({ chatId, memberId, isAdmin: z.boolean() }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const { people, isAdmin } = await theirGroup(
      tx,
      input.chatId,
      actor.memberId,
    );
    if (!isAdmin) throw new Forbidden();
    const them = people.find((p) => p.memberId === input.memberId);
    if (!them) throw new NotFound("That person");
    if (them.isAdmin === input.isAdmin) return;
    if (!input.isAdmin && people.filter((p) => p.isAdmin).length === 1) {
      throw new InvalidInput(
        "only-admin",
        "You're the only group admin. To stop, make someone else one first.",
      );
    }
    await tx
      .update(chatMembers)
      .set({ isAdmin: input.isAdmin })
      .where(eq(chatMembers.id, them.id));
    await saveChat(tx, input.chatId, {}, [
      {
        what: input.isAdmin ? "made-admin" : "stopped-admin",
        byMemberId: actor.memberId,
        memberIds: [input.memberId],
      },
    ]);
  },
  audit: () => null,
});

const words = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((typed) => typed || null)
    .nullable();

/**
 * Saves a group's name, description and photo; an empty one takes it away.
 * What's left out, or is the same, stays as it is. The photo is one the browser
 * sent to the messages service for this chat: the service has it, not HQ, and
 * shows none when it's anything else.
 */
export const saveDetails = defineAction({
  name: "messages.save-details",
  input: z.object({
    chatId,
    name: words(LIMITS.chatName).optional(),
    description: words(LIMITS.chatDescription).optional(),
    photoFileId: z.uuid().lowercase().nullable().optional(),
  }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const { chat, people, isAdmin } = await theirGroup(
      tx,
      input.chatId,
      actor.memberId,
    );
    await refuseSendingOff(tx, actor.memberId);
    const allowed = may(
      { inChat: true, isAdmin, maySend: true, lets: [] },
      {
        kind: chat.kind,
        size: people.length,
        readOnly: null,
        takesMessages: true,
      },
      "edit",
    );
    if (!allowed) throw new Forbidden();

    const {
      name = chat.name,
      description = chat.description,
      photoFileId = chat.photoFileId,
    } = input;
    const setBy = { memberId: actor.memberId, at: now().toISOString() };
    const detailsSet = { ...chat.detailsSet };
    const lines: NewLine[] = [];
    if (name !== chat.name) {
      detailsSet.name = setBy;
      lines.push({ what: "named", byMemberId: actor.memberId, value: name });
    }
    if (description !== chat.description) {
      detailsSet.description = setBy;
      lines.push({ what: "described", byMemberId: actor.memberId });
    }
    if (photoFileId !== chat.photoFileId) {
      detailsSet.photo = setBy;
      lines.push({ what: "photographed", byMemberId: actor.memberId });
    }
    if (lines.length === 0) return;
    await saveChat(
      tx,
      chat.id,
      { name, description, photoFileId, detailsSet },
      lines,
    );
  },
  audit: () => null,
});
