import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import {
  aboutOf,
  whoHandlesReports,
  type Report,
} from "../messages/reports.ts";
import { SENDING_OFF } from "../messages/sending-off.ts";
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

/** Whether this member is in the chapter, with Messages and notifications on. */
async function canBeTold(tx: Database, memberId: string): Promise<boolean> {
  const here = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, memberId), isNull(members.removedAt)));
  const [told] = await withNotificationsOn(
    tx,
    await withSwitchOn(
      tx,
      "messages",
      here.map(({ id }) => id),
    ),
  );
  return told !== undefined;
}

/**
 * Tells a member that their sending was turned off or on, each time. It never
 * says who did it, or that anything was reported.
 */
export async function tellSendingChanged(
  tx: Database,
  memberId: string,
  to: "off" | "on",
): Promise<void> {
  if (!(await canBeTold(tx, memberId))) return;
  await sendNotification(tx, {
    key: `sending-changed:${crypto.randomUUID()}`,
    memberId,
    category: "members",
    kind: "sending-changed",
    icon: to === "off" ? "ban" : "circle-check",
    text: [
      {
        text: to === "off" ? SENDING_OFF : "You can send messages again.",
      },
    ],
    href: "/messages",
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
  const reporter = report.reporterMemberId;
  if (!reporter || !(await canBeTold(tx, reporter))) return;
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
