import { eq } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { notifications } from "../db/schema.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import type { NotificationKind } from "./kinds.ts";
import type {
  AnnouncementStyle,
  NotificationAction,
  NotificationCategory,
  NotificationIcon,
  TextPart,
} from "./model.ts";
import { wants, whoWants } from "./preferences.ts";

export { NOTIFICATION_CATEGORIES } from "./model.ts";

// The one way to tell a member something: a row for the notifications
// page and, if asked, an email through the outbox. Which events send one is
// up to the code for that event. Push to phones isn't built yet.

export type NewNotification = {
  /** Built from HQ's own ids, such as `spot-opened:<hold id>`. Sending a key twice makes one notification. */
  key: string;
  memberId: string;
  category: NotificationCategory;
  /** What happened, such as "spot-opened"; the member's choices go by it. */
  kind: NotificationKind;
  /** The kind's icon, such as "clock". */
  icon: NotificationIcon;
  /** The sentence, with the subject (an event, a person) bold. */
  text: TextPart[];
  /** Where the row goes, or null when it isn't a link. */
  href: string | null;
  /** Buttons in the row for a decision made there and then. */
  actions?: NotificationAction[];
  /** For an announcement: how its row is styled. */
  announcement?: AnnouncementStyle;
  /**
   * Its email's subject, sent if the member has this kind's email on, and the
   * lines of small type under the sentence, such as an event's time and place.
   */
  email?: { subject: string; details?: string[] };
  /** When it happened; now unless a test or a backfill says otherwise. */
  createdAt?: Date;
};

/**
 * Makes the notification, and queues its email, inside the caller's
 * transaction, so neither exists unless the change commits. `created` is
 * false when the key was sent before, and nothing changes.
 */
export async function sendNotification(
  tx: Database,
  n: NewNotification,
): Promise<{ id: string; created: boolean }> {
  const [row] = await tx
    .insert(notifications)
    .values({
      key: n.key,
      memberId: n.memberId,
      category: n.category,
      kind: n.kind,
      icon: n.icon,
      parts: n.text,
      href: n.href,
      actions: n.actions ?? [],
      priority: n.announcement?.priority ?? null,
      bannerTone: n.announcement?.tone ?? null,
      popup: n.announcement?.popup ?? false,
      execBoard: n.announcement?.execBoard ?? false,
      createdAt: n.createdAt ?? now(),
    })
    .onConflictDoNothing({ target: notifications.key })
    .returning({ id: notifications.id });
  if (!row) {
    const [existing] = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.key, n.key));
    return { id: existing.id, created: false };
  }
  // Not queued when the member turned it off, so it costs no job; the handler
  // asks again, in case they turn it off before it sends.
  if (n.email && (await wants(tx, n.memberId, n.kind, "email"))) {
    await queueSideEffect(tx, {
      key: `notification-email:${row.id}`,
      kind: "notification-email",
      payload: {
        notificationId: row.id,
        subject: n.email.subject,
        details: n.email.details,
      },
    });
  }
  return { id: row.id, created: true };
}

/**
 * Sends one notification to many members in a few queries, for something
 * every member is told. `key` gets the member's id added, so sending it twice
 * makes one notification each.
 */
export async function sendNotificationToMembers(
  tx: Database,
  memberIds: string[],
  n: Omit<NewNotification, "memberId">,
): Promise<void> {
  if (memberIds.length === 0) return;
  const rows = await tx
    .insert(notifications)
    .values(
      memberIds.map((memberId) => ({
        key: `${n.key}:${memberId}`,
        memberId,
        category: n.category,
        kind: n.kind,
        icon: n.icon,
        parts: n.text,
        href: n.href,
        actions: n.actions ?? [],
        priority: n.announcement?.priority ?? null,
        bannerTone: n.announcement?.tone ?? null,
        popup: n.announcement?.popup ?? false,
        execBoard: n.announcement?.execBoard ?? false,
        createdAt: n.createdAt ?? now(),
      })),
    )
    .onConflictDoNothing({ target: notifications.key })
    .returning({ id: notifications.id, memberId: notifications.memberId });
  const { email } = n;
  if (!email || rows.length === 0) return;
  const emailed = await whoWants(
    tx,
    rows.map((r) => r.memberId),
    n.kind,
    "email",
  );
  for (const row of rows) {
    if (!emailed.has(row.memberId)) continue;
    await queueSideEffect(tx, {
      key: `notification-email:${row.id}`,
      kind: "notification-email",
      payload: {
        notificationId: row.id,
        subject: email.subject,
        details: email.details,
      },
    });
  }
}
