import { and, desc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { eventDrafts, events, storedFiles } from "./db/schema.ts";
import {
  removeStoredFileAfterCommit,
  type StoredFile,
} from "./storage/files.ts";

// A new event is saved as a draft as it's filled in. A draft is its maker's
// alone and is never a row of events, so nothing members see can show it. The
// pictures and files added to it belong to ("event", the draft's id), the same
// as they will once it's an event.

export type EventDraft = {
  id: string;
  form: Record<string, unknown>;
  updatedAt: Date;
};

/** A draft as the Drafts list shows it, with how many pictures and files it holds. */
export type ListedDraft = EventDraft & { files: number };

/** Not an event already: a save that lands as the event is made leaves one behind. */
const notMade = notExists(
  sql`(select 1 from ${events} where ${events.id} = ${eventDrafts.id})`,
);

/** How many pictures and files are on the draft. */
export async function countDraftFiles(
  db: Database,
  id: string,
): Promise<number> {
  return (await draftFiles(db, [id])).filter((f) => f.confirmedAt).length;
}

/** The draft, when it's this member's. */
export async function getEventDraft(
  db: Database,
  memberId: string,
  id: string,
): Promise<EventDraft | null> {
  const [row] = await db
    .select({
      id: eventDrafts.id,
      form: eventDrafts.form,
      updatedAt: eventDrafts.updatedAt,
    })
    .from(eventDrafts)
    .where(
      and(eq(eventDrafts.id, id), eq(eventDrafts.memberId, memberId), notMade),
    );
  return row ?? null;
}

/** The member's drafts, the most recently saved first. */
export async function listEventDrafts(
  db: Database,
  memberId: string,
): Promise<ListedDraft[]> {
  const rows = await db
    .select({
      id: eventDrafts.id,
      form: eventDrafts.form,
      updatedAt: eventDrafts.updatedAt,
    })
    .from(eventDrafts)
    .where(and(eq(eventDrafts.memberId, memberId), notMade))
    .orderBy(desc(eventDrafts.updatedAt), desc(eventDrafts.id));
  const files = await draftFiles(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    ...r,
    files: files.filter((f) => f.belongsToId === r.id && f.confirmedAt).length,
  }));
}

/**
 * Waits its turn for an event's id, so saving a draft and creating the event
 * from it can't run at once: one finishes before the other looks.
 */
export async function lockDraftId(db: Database, id: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
}

/**
 * The files and pictures still there that belong to these drafts, leaving out
 * any whose id is an event's already: they are the event's now.
 */
export async function draftFiles(
  db: Database,
  draftIds: string[],
): Promise<StoredFile[]> {
  if (!draftIds.length) return [];
  return db
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.belongsToType, "event"),
        inArray(storedFiles.belongsToId, draftIds),
        notExists(
          sql`(select 1 from ${events} where ${events.id}::text = ${storedFiles.belongsToId})`,
        ),
        isNull(storedFiles.deletedAt),
      ),
    );
}

/** Deletes a person's drafts and the pictures and files added to them. */
export async function discardDraftsOf(
  tx: Database,
  memberId: string,
  by: string | null,
  reason: string,
): Promise<void> {
  const drafts = await tx
    .select({ id: eventDrafts.id })
    .from(eventDrafts)
    .where(eq(eventDrafts.memberId, memberId));
  const ids = drafts.map((d) => d.id);
  for (const file of await draftFiles(tx, ids)) {
    await removeStoredFileAfterCommit(tx, file, by, reason);
  }
  if (ids.length)
    await tx.delete(eventDrafts).where(inArray(eventDrafts.id, ids));
}
