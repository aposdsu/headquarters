import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import {
  aboutOf,
  whoHandlesReports,
  type Report,
} from "../messages/reports.ts";
import { sendNotification, sendNotificationToMembers } from "./send.ts";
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

/**
 * Tells whoever sent a report that someone looked at it, once however often
 * it's closed. It says nothing of what was done, or by whom.
 */
export async function tellLookedAt(
  tx: Database,
  report: Pick<Report, "id" | "kind" | "reporterMemberId">,
): Promise<void> {
  if (!report.reporterMemberId) return;
  const here = await tx
    .select({ id: members.id })
    .from(members)
    .where(
      and(eq(members.id, report.reporterMemberId), isNull(members.removedAt)),
    );
  const [reporter] = await withNotificationsOn(
    tx,
    await withSwitchOn(
      tx,
      "messages",
      here.map(({ id }) => id),
    ),
  );
  if (!reporter) return;
  // Placeholder copy for a group, not yet worded by the designer.
  const what = report.kind === "group" ? "group" : "message";
  await sendNotification(tx, {
    key: `report-looked-at:${report.id}`,
    memberId: reporter,
    category: "members",
    kind: "report-looked-at",
    icon: "flag",
    text: [
      {
        text: `Someone looked at the ${what} you reported. Thank you for telling us.`,
      },
    ],
    href: null,
  });
}
