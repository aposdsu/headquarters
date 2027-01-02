import type { Database } from "../db/index.ts";
import { isOn } from "../features/check.ts";
import { offerStands } from "../waitlist.ts";

// A push or an email can go hours after its notification was made, so the
// kinds whose news can stop being true while they wait are checked again just
// before sending. A notification answered in HQ is the caller's own check.

/** Whether what a notification says still holds, or nothing is left to send. */
export async function stillTrue(
  db: Database,
  row: { kind: string; href: string | null; memberId: string },
): Promise<boolean> {
  // Passed on or cancelled while it waited.
  if (
    row.kind === "spot-opened" &&
    !(await offerStands(db, row.href, row.memberId))
  ) {
    return false;
  }
  // Turned off while it waited.
  if (
    row.kind === "term-started-unreviewed" &&
    !(await isOn(db, "start-a-term", null))
  ) {
    return false;
  }
  return true;
}
