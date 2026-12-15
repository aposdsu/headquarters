import { subMonths } from "date-fns";
import { lt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { notifications } from "../db/schema.ts";
import { KEEP_MONTHS } from "./model.ts";

/** Where the list stops: nothing older is shown, and the daily sweep deletes it. */
export function oldestKept(): Date {
  return subMonths(now(), KEEP_MONTHS);
}

/** Deletes notifications older than 12 months. Safe to run twice. */
export async function deleteOldNotifications(db: Database): Promise<number> {
  const deleted = await db
    .delete(notifications)
    .where(lt(notifications.createdAt, oldestKept()))
    .returning({ id: notifications.id });
  return deleted.length;
}
