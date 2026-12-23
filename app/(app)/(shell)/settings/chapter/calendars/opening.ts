import type { Opening } from "@/server/calendars";
import type { Database } from "@/server/db";
import { getGoogleConnection } from "@/server/google/tokens";

/**
 * Whether to warn that a calendar for everyone isn't public in Google yet.
 * While the calendar account is disconnected, the admins' banner says so
 * instead.
 */
export async function warnsNotOpen(
  db: Database,
  opening: Opening | null,
): Promise<boolean> {
  if (opening !== "late" && opening !== "stuck") return false;
  return (await getGoogleConnection(db, "calendar"))?.status !== "broken";
}
