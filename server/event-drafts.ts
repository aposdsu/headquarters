import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { eventDrafts, storedFiles } from "./db/schema.ts";
import type { StoredFile } from "./storage/files.ts";

// A new event is saved as a draft as it's filled in. A draft is its maker's
// alone and is never a row of events, so nothing members see can show it. The
// pictures and files added to it belong to ("event", the draft's id), the same
// as they will once it's an event.

export type EventDraft = {
  id: string;
  form: Record<string, unknown>;
  updatedAt: Date;
};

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
    .where(and(eq(eventDrafts.id, id), eq(eventDrafts.memberId, memberId)));
  return row ?? null;
}

/** The member's drafts, the most recently saved first. */
export async function listEventDrafts(
  db: Database,
  memberId: string,
): Promise<EventDraft[]> {
  return db
    .select({
      id: eventDrafts.id,
      form: eventDrafts.form,
      updatedAt: eventDrafts.updatedAt,
    })
    .from(eventDrafts)
    .where(eq(eventDrafts.memberId, memberId))
    .orderBy(desc(eventDrafts.updatedAt), desc(eventDrafts.id));
}

/**
 * True for a stored file that belongs to an event draft: the daily clean-up
 * leaves it alone. A condition for a query over `storedFiles`.
 */
export function usedByEventDraft(): SQL {
  return sql`(${storedFiles.belongsToType} = 'event' and exists (select 1 from ${eventDrafts} where ${eventDrafts.id}::text = ${storedFiles.belongsToId}))`;
}

/** The files and pictures still there that belong to these drafts. */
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
        isNull(storedFiles.deletedAt),
      ),
    );
}
