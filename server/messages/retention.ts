import { subMonths } from "date-fns";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chatMembers, chats, members, outbox } from "../db/schema.ts";
import { createErrorClient, type ErrorClient } from "../errors.ts";
import {
  madeProgress,
  stopIfOutOfTime,
  transactionThenDeliver,
  MoreTomorrow,
  UntilSweep,
  Waiting,
  type Handler,
  type Step,
} from "../jobs/outbox.ts";
import { lockPeople } from "./chats.ts";
import { checkFiles } from "./files.ts";
import { sendChat, serviceNow } from "./jobs.ts";
import {
  chatDeletedPayload,
  chatErasedKey,
  memberErasedKey,
  memberPayload,
  queueErase,
  queueEraseChat,
} from "./queue.ts";
import { callMessages } from "./service.ts";

// What's erased from the messages service because of something in HQ: a deleted
// account, and a chat that's over. The service erases old messages by itself.

/**
 * The calls that erase some of an account's messages before the rest is left to
 * the next day: about 10,000 messages. Each is a few rows written, of the
 * 100,000 the service has in a day for everyone.
 */
const CALLS_A_DAY = 20;

/**
 * Has the service erase everything these members sent and all it holds about
 * them, some at a time until it says it's done.
 */
export async function eraseMembers(
  memberIds: readonly string[],
  { timeoutMs }: { timeoutMs?: number } = {},
): Promise<void> {
  const service = serviceNow();
  let calls = 0;
  for (const about of memberIds) {
    let done = false;
    while (!done) {
      if (calls === CALLS_A_DAY)
        throw new MoreTomorrow(
          "There's more to erase. It carries on tomorrow.",
        );
      calls += 1;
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

/** Has the service erase a chat that HQ deleted. */
export async function eraseChat(
  about: string,
  { timeoutMs }: { timeoutMs?: number } = {},
): Promise<void> {
  await callMessages(serviceNow(), "delete-chat", {
    about,
    body: null,
    timeoutMs,
  });
}

export const eraseChatJob: Handler = ({ payload }) =>
  eraseChat(chatDeletedPayload.parse(payload).chatId);

/** How long a chat stays once nobody is in it. */
const EMPTY_MONTHS = 12;

/**
 * Deletes the chats nobody has been in for 12 months and the chapter chats
 * whose last days are up, and has the service erase each.
 */
async function deleteFinished(tx: Database): Promise<void> {
  await lockPeople(tx);
  const at = now();
  // Nobody leaves a one-to-one, so it's empty once every account in it is deleted: both, or the one in a chat with yourself.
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
  const deleted = await tx
    .delete(chats)
    .where(
      or(
        lte(chats.emptiedAt, subMonths(at, EMPTY_MONTHS)),
        lte(chats.readOnlyUntil, at),
      ),
    )
    .returning({ id: chats.id });
  for (const { id } of deleted) await queueEraseChat(tx, id);
}

/**
 * Has the service erase deleted accounts nobody asked it to: ones deleted while
 * this copy of HQ had no address for it.
 */
async function eraseMissed(tx: Database): Promise<void> {
  const missed = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        isNotNull(members.deletedAt),
        exists(
          tx
            .select({ id: chatMembers.id })
            .from(chatMembers)
            .where(eq(chatMembers.memberId, members.id)),
        ),
        notExists(
          tx
            .select({ id: outbox.id })
            .from(outbox)
            .where(
              eq(
                outbox.key,
                sql`${memberErasedKey("")}::text || ${members.id}::text`,
              ),
            ),
        ),
      ),
    );
  for (const { id } of missed) await queueErase(tx, id, { whileOff: true });
}

/** Chats that may fail before the rest are left to another try. */
const MOST_FAILED = 3;

/**
 * Of the chats the service has and HQ doesn't, those HQ deleted. Any other means
 * HQ's list is wrong, as when its database was put back to an earlier day, and
 * the service may hold the only copy of what was said there. So nothing is ever
 * erased just because HQ doesn't know of it.
 */
async function deletedOf(
  db: Database,
  unknown: readonly string[],
): Promise<{ deleted: string[]; unexplained: number }> {
  if (unknown.length === 0) return { deleted: [], unexplained: 0 };
  const jobs = await db
    .select({ key: outbox.key, doneAt: outbox.doneAt })
    .from(outbox)
    .where(inArray(outbox.key, unknown.map(chatErasedKey)));
  const byKey = new Map(jobs.map((job) => [job.key, job]));
  // Made since the list was read, so as unknown to it as a deleted one.
  const made = new Set(
    (
      await db
        .select({ id: chats.id })
        .from(chats)
        .where(inArray(chats.id, [...unknown]))
    ).map((chat) => chat.id),
  );
  const left = unknown.filter((id) => !made.has(id));
  return {
    // Its own job does one that's still waiting. One that was done came back
    // with a state that was on its way.
    deleted: left.filter((id) => byKey.get(chatErasedKey(id))?.doneAt),
    unexplained: left.filter((id) => !byKey.has(chatErasedKey(id))).length,
  };
}

/**
 * The daily check: compares every chat with the service in one call, sends the
 * state of those that differ, and deletes the chats that are over. On a day the
 * service has a chat HQ can't explain, it deletes nothing at all.
 */
export async function checkChats(
  db: Database,
  step: Step,
  errors: ErrorClient = createErrorClient(process.env),
): Promise<void> {
  const service = serviceNow();
  const { send, unknown } = await callMessages(service, "versions", {
    body: {
      chats: await db
        .select({ id: chats.id, version: chats.version })
        .from(chats),
    },
  });
  const { deleted, unexplained } = await deletedOf(db, unknown);
  await inTurn(
    step,
    send.map((id) => ({
      name: `send:${id}`,
      run: () => sendChat(db, { chatId: id, lines: [] }),
    })),
  );
  if (unexplained > 0) {
    const error = new UntilSweep(
      `Chats the messages service has that the app neither has nor deleted: ${unexplained}. Nothing was erased. Check that this is the right database and that it wasn't put back to an earlier day.`,
    );
    errors.captureException(error, {
      properties: { source: "daily-sweep", check: "messages-chats" },
    });
    throw error;
  }
  await step("finished", () =>
    transactionThenDeliver(db, async (tx) => {
      await deleteFinished(tx);
      await eraseMissed(tx);
    }),
  );
  await inTurn(
    step,
    deleted.map((id) => ({ name: `erase:${id}`, run: () => eraseChat(id) })),
  );
  await checkFiles(db, step);
}

/**
 * Does each. One the service can't take mustn't keep the ones after it waiting,
 * every day. A service that's down does stop it.
 */
async function inTurn(
  step: Step,
  work: readonly { name: string; run: () => Promise<void> }[],
): Promise<void> {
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
