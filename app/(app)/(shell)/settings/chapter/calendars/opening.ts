import type { Opening } from "@/server/calendars";
import type { Database } from "@/server/db";
import { getGoogleConnection } from "@/server/google/tokens";

/**
 * Whether to warn that a calendar for everyone isn't public in Google yet.
 * While the calendar account can't be used, the admins' banner says so
 * instead.
 */
export async function warnsNotOpen(
  db: Database,
  opening: Opening | null,
): Promise<boolean> {
  if (opening !== "late" && opening !== "stuck") return false;
  const connection = await getGoogleConnection(db, "calendar");
  return !connection || connection.status === "connected";
}
