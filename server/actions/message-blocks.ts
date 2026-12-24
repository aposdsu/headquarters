import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { members, messageBlocks } from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import { findChat, lockPeople, saveChat } from "../messages/chats.ts";
import { queueMembers } from "../messages/queue.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// Blocking someone in Messages, and undoing it. Neither writes an audit entry
// or tells the other person, whose own state isn't sent again either.

const input = z.object({ memberId: z.uuid().lowercase() });

/** Finds who it's about, and holds them and whoever asks until it's saved. */
async function whomToBlock(tx: Database, actor: string, memberId: string) {
  if (memberId === actor) {
    // No screen offers it.
    throw new InvalidInput("memberId", "You can't block yourself.");
  }
  await holdMembership(tx, [actor, memberId]);
  const [member] = await tx
    .select({ deletedAt: members.deletedAt })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member || member.deletedAt) throw new NotFound("That member");
}

/**
 * Tells the service whom this member blocks now, and that their one-to-one
 * takes messages or doesn't.
 */
async function blocksChanged(tx: Database, blocker: string, blocked: string) {
  await queueMembers(tx, [blocker]);
  await lockPeople(tx);
  const chat = await findChat(tx, "direct", [blocker, blocked]);
  if (chat) await saveChat(tx, chat.id);
}

/** Blocks someone. Doing it again changes nothing. */
export const block = defineAction({
  name: "messages.block",
  input,
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input: { memberId } }) => {
    await whomToBlock(tx, actor.memberId, memberId);
    const made = await tx
      .insert(messageBlocks)
      .values({ blockerMemberId: actor.memberId, blockedMemberId: memberId })
      .onConflictDoNothing()
      .returning({ id: messageBlocks.blockedMemberId });
    if (made.length > 0) await blocksChanged(tx, actor.memberId, memberId);
  },
  audit: () => null,
});

/** Undoes a block. One that isn't there changes nothing. */
export const unblock = defineAction({
  name: "messages.unblock",
  input,
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input: { memberId } }) => {
    await whomToBlock(tx, actor.memberId, memberId);
    const undone = await tx
      .delete(messageBlocks)
      .where(
        and(
          eq(messageBlocks.blockerMemberId, actor.memberId),
          eq(messageBlocks.blockedMemberId, memberId),
        ),
      )
      .returning({ id: messageBlocks.blockedMemberId });
    if (undone.length > 0) await blocksChanged(tx, actor.memberId, memberId);
  },
  audit: () => null,
});
