import type { Database } from "../db/index.ts";
import { queueSideEffect } from "../jobs/outbox.ts";

// An email to many members, as outbox rows of a few members each: one that
// fails or is cut off holds up only its own, and others can go in between.

/** How many members one row emails: about half a minute's sending. */
export const EMAIL_BATCH_SIZE = 25;

/** Queues a row of this kind for every batch, `memberIds` added to its payload. */
export async function queueInBatches(
  tx: Database,
  work: { key: string; kind: string; payload: Record<string, unknown> },
  memberIds: readonly string[],
): Promise<void> {
  for (let n = 0; n * EMAIL_BATCH_SIZE < memberIds.length; n++) {
    await queueSideEffect(tx, {
      key: n === 0 ? work.key : `${work.key}:${n}`,
      kind: work.kind,
      payload: {
        ...work.payload,
        memberIds: memberIds.slice(
          n * EMAIL_BATCH_SIZE,
          (n + 1) * EMAIL_BATCH_SIZE,
        ),
      },
    });
  }
}
