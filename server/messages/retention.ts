import { subMonths } from "date-fns";
import { and, eq, isNull, lte, notExists, or } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chatMembers, chats, members } from "../db/schema.ts";
import {
  madeProgress,
  stopIfOutOfTime,
  Waiting,
  type Handler,
  type Step,
} from "../jobs/outbox.ts";
import { lockPeople } from "./chats.ts";
import { sendChat, serviceNow } from "./jobs.ts";
import { memberPayload } from "./queue.ts";
import { callMessages } from "./service.ts";

// What's erased from the messages service because of something in HQ: a deleted
// account, and a chat that's over. The service erases old messages by itself.

/**
 * Has the service erase everything these members sent and all it holds about
 * them, some at a time until it says it's done.
 */
export async function eraseMembers(
  memberIds: readonly string[],
  { timeoutMs }: { timeoutMs?: number } = {},
): Promise<void> {
  const service = serviceNow();
  for (const about of memberIds) {
    let done = false;
    while (!done) {
      stopIfOutOfTime();
      ({ done } = await callMessages(service, "delete-member", {
        about,
        body: null,
        timeoutMs,
      }));
      // What this call erased stays erased, so the next delivery has less to do.
      madeProgress();
    }
  }
}

export const eraseJob: Handler = ({ payload }) =>
  eraseMembers(memberPayload.parse(payload).memberIds);

/** How long a chat stays once nobody is in it. */
const EMPTY_MONTHS = 12;

/**
 * Deletes the chats nobody has been in for 12 months and the chapter chats
 * whose last days are up. The service still has them: the check that follows
 * finds that HQ doesn't and has them erased, today or any later day.
 */
async function deleteFinished(tx: Database): Promise<void> {
  await lockPeople(tx);
  const at = now();
  // Nobody leaves a one-to-one, so it's empty once both accounts are deleted.
  await tx
    .update(chats)
    .set({ emptiedAt: at })
    .where(
      and(
        eq(chats.kind, "direct"),
        isNull(chats.emptiedAt),
        notExists(
          tx
            .select({ id: chatMembers.id })
            .from(chatMembers)
            .innerJoin(members, eq(members.id, chatMembers.memberId))
            .where(
              and(eq(chatMembers.chatId, chats.id), isNull(members.deletedAt)),
            ),
        ),
      ),
    );
  await tx
    .delete(chats)
    .where(
      or(
        lte(chats.emptiedAt, subMonths(at, EMPTY_MONTHS)),
        lte(chats.readOnlyUntil, at),
      ),
    );
}

/** Chats that may fail before the rest are left to another try. */
const MOST_FAILED = 3;

/**
 * The daily check: compares every chat with the service in one call, sends the
 * state of those that differ, and has it erase the ones HQ doesn't have.
 */
export async function checkChats(db: Database, step: Step): Promise<void> {
  const service = serviceNow();
  await step("finished", () => db.transaction(deleteFinished));
  const { send, unknown } = await callMessages(service, "versions", {
    body: {
      chats: await db
        .select({ id: chats.id, version: chats.version })
        .from(chats),
    },
  });
  const erase = async (id: string) => {
    // One made since the list was read is as unknown to it as a deleted one.
    if ((await db.$count(chats, eq(chats.id, id))) > 0) return;
    await callMessages(service, "delete-chat", { about: id, body: null });
  };
  const work = [
    ...send.map((id) => ({
      name: `send:${id}`,
      run: () => sendChat(db, { chatId: id, lines: [] }),
    })),
    ...unknown.map((id) => ({ name: `erase:${id}`, run: () => erase(id) })),
  ];
  // One the service can't take mustn't keep the ones after it waiting, every
  // day. A service that's down does stop it.
  const failures: unknown[] = [];
  for (const { name, run } of work) {
    stopIfOutOfTime();
    try {
      await step(name, run);
    } catch (error) {
      // Paused for the day, so the rest would be refused as well.
      if (error instanceof Waiting) throw error;
      failures.push(error);
      if (failures.length === MOST_FAILED) break;
    }
  }
  if (failures.length > 0) throw failures[0];
}

export const checkJob: Handler = ({ db, step }) => checkChats(db, step);
