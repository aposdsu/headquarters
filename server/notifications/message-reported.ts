import type { Database } from "../db/index.ts";
import {
  aboutOf,
  whoHandlesReports,
  type Report,
} from "../messages/reports.ts";
import { sendNotificationToMembers } from "./send.ts";
import { withNotificationsOn, withSwitchOn } from "./switch.ts";

/**
 * Tells the executive board and admins that something was reported, and never
 * whoever it's about. It says nothing of what, or who reported it: a push shows
 * on a locked phone, and an email is kept.
 */
export async function tellReported(
  tx: Database,
  report: Pick<Report, "id" | "reportedMemberId" | "groupDetails">,
): Promise<void> {
  const about = aboutOf(report);
  const others = (await whoHandlesReports(tx)).filter(
    (id) => !about.includes(id),
  );
  const officers = await withSwitchOn(tx, "messages", others);
  await sendNotificationToMembers(tx, await withNotificationsOn(tx, officers), {
    key: `message-reported:${report.id}`,
    category: "members",
    kind: "message-reported",
    icon: "flag",
    text: [{ text: "A member reported a message." }],
    href: `/message-reports/${report.id}`,
    email: { subject: "A member reported a message" },
  });
}
