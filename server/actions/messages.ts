import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { LIMITS } from "../../lib/messages/shapes.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chats, messageSendingOff, outbox } from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import { loadNamesOrFormer } from "../members/name.ts";
import { whoMayUse } from "../messages/access.ts";
import { blocksBetween } from "../messages/blocks.ts";
import {
  findChat,
  groupLimit,
  lockPeople,
  makeChat,
} from "../messages/chats.ts";
import { sendChat } from "../messages/jobs.ts";
import { chatJobKey, TRY_MS } from "../messages/queue.ts";
import { messagesService } from "../messages/service.ts";
import { defineAction, InvalidInput, NotFound, type Action } from "./define.ts";

// Starting a chat. It writes no audit entry, because that would show officers
// who talks to whom.

/**
 * Why a chat wasn't started. The refusal is the key of the words to show, so a
 * screen can tell one from another.
 */
export type StartRefusal =
  | "cant-get-messages"
  | "you-blocked-them"
  | "too-many-started"
  | "group-full"
  | "sending-off";

const refuse = (why: StartRefusal, words: string) =>
  new InvalidInput(why, words);

const STARTED_AN_HOUR = 20;

export type StartedChat = {
  id: string;
  kind: "direct" | "group";
  name: string | null;
  /** They had it already, so nothing new was made. */
  existing: boolean;
};

const start = defineAction({
  name: "messages.start-chat",
  input: z.object({
    // Made by the browser, so starting it twice makes one.
    id: z.uuid().lowercase(),
    /** Everyone but whoever starts it. */
    memberIds: z.array(z.uuid().lowercase()).min(1).max(LIMITS.people),
    name: z.string().trim().max(LIMITS.chatName).optional(),
  }),
  permission: "any-member",
  feature: "messages",
  run: async ({ tx, actor, input }) => {
    const others = [...new Set(input.memberIds)].filter(
      (id) => id !== actor.memberId,
    );
    if (others.length === 0) throw new NotFound("That member");
    const kind = others.length === 1 ? "direct" : "group";
    // Nobody in it is removed while it's saved. Then one at a time from here,
    // so two people starting the same chat at once get one, and tries sent
    // together are each counted.
    await holdMembership(tx, [actor.memberId, ...others]);
    await lockPeople(tx);
    const answer = (chat: typeof chats.$inferSelect, existing: boolean) => ({
      chat: { id: chat.id, kind, name: chat.name, existing } as StartedChat,
      job: existing ? null : chatJobKey(chat),
    });

    const people = [actor.memberId, ...others];
    const theirs = await findChat(tx, kind, people);
    // Their chat with someone they blocked still opens: it says so there.
    if (theirs && kind === "direct") {
      const { blocked } = await blocksBetween(tx, actor.memberId, others);
      if (blocked.size > 0) return answer(theirs, true);
    }
    await everyoneCanGetMessages(tx, actor.memberId, others, kind);
    if (theirs) return answer(theirs, true);
    const [off] = await tx
      .select({ at: messageSendingOff.turnedOffAt })
      .from(messageSendingOff)
      .where(eq(messageSendingOff.memberId, actor.memberId));
    if (off) {
      throw refuse(
        "sending-off",
        "Sending messages is turned off for you. Talk to the executive board if you have questions.",
      );
    }

    if (kind === "group") {
      refuseFullGroup(people.length, await groupLimit(tx));
    }
    const [taken] = await tx
      .select({ id: chats.id })
      .from(chats)
      .where(eq(chats.id, input.id));
    if (taken) throw new NotFound("That chat");
    const started = await tx.$count(
      chats,
      and(
        eq(chats.startedByMemberId, actor.memberId),
        inArray(chats.kind, ["direct", "group"]),
        gt(chats.createdAt, new Date(now().getTime() - 60 * 60_000)),
      ),
    );
    if (started >= STARTED_AN_HOUR) {
      throw refuse(
        "too-many-started",
        "You've started a lot of chats. Wait an hour and try again.",
      );
    }
    return answer(
      await makeChat(tx, {
        id: input.id,
        kind,
        name: (kind === "group" && input.name) || null,
        startedBy: actor.memberId,
        memberIds: people,
      }),
      false,
    );
  },
  audit: () => null,
});

/** Refuses a group of more people than one can have. */
export function refuseFullGroup(size: number, limit: number) {
  if (size > limit) {
    throw refuse(
      "group-full",
      `A group can have ${limit} people, you included.`,
    );
  }
}

/**
 * Refuses in the same words whatever the reason, so it never says why: someone
 * who blocked whoever asks is like anyone else who can't get messages. Only the
 * ones they blocked themselves are said to be blocked.
 */
export async function everyoneCanGetMessages(
  tx: Database,
  asker: string,
  memberIds: string[],
  kind: "direct" | "group",
) {
  const can = await whoMayUse(tx, { memberIds });
  const { blocked, blockers } = await blocksBetween(tx, asker, memberIds);
  const theirs = memberIds.find((id) => blocked.has(id));
  const cannot =
    theirs ?? memberIds.find((id) => !can.has(id) || blockers.has(id));
  if (!cannot) return;
  const member = (await loadNamesOrFormer(tx, [cannot])).get(cannot);
  if (!member) throw new NotFound("That member");
  if (theirs) {
    throw refuse(
      "you-blocked-them",
      `You blocked ${member.firstName}. Unblock them to ${kind === "direct" ? "message" : "add"} them.`,
    );
  }
  throw refuse(
    "cant-get-messages",
    kind === "direct"
      ? `${member.firstName} can't get messages right now.`
      : `${member.name} can't be added to this group.`,
  );
}

/**
 * Starts a chat with these people, or answers with the one they have. The
 * service is told at once, so the chat is there when it's opened; if that
 * fails, the job queued with it tells the service again.
 */
export const startChat: Action<StartedChat> = async (db, actor, input) => {
  const result = await start(db, actor, input);
  if (!result.ok) return result;
  const { chat, job } = result.data;
  if (job && messagesService()) await tellNow(db, job);
  return { ok: true, data: chat };
};

async function tellNow(db: Database, job: string) {
  const row = and(eq(outbox.key, job), sql`${outbox.doneAt} is null`);
  const [queued] = await db
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(row);
  if (!queued) return;
  try {
    await sendChat(db, queued.payload, { timeoutMs: TRY_MS });
  } catch {
    // The job is still there, and tries until it works.
    return;
  }
  await db.update(outbox).set({ doneAt: now() }).where(row);
}
