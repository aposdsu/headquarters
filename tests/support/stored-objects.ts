import { sql } from "drizzle-orm";
import type { Database } from "../../server/db/index.ts";
import { processOutbox } from "../../server/jobs/outbox.ts";
import {
  DELETE_OBJECT_KIND,
  deleteStoredObject,
} from "../../server/storage/files.ts";

// Helpers for tests of what becomes of a stored file's object.

/** Runs the queued deletions, as the delivery after a change does. */
export const deleteQueuedObjects = (db: Database) =>
  processOutbox(db, { [DELETE_OBJECT_KIND]: deleteStoredObject });

/**
 * Makes every later change fail at its last write, the audit log's entry, as
 * when the database is lost just before the change is saved.
 */
export async function failSaves(db: Database) {
  await db.execute(sql`
    create function fail_saves() returns trigger language plpgsql
    as $$ begin raise exception 'The save failed.'; end $$`);
  await db.execute(sql`
    create trigger fail_saves before insert on audit_log
    execute function fail_saves()`);
}
