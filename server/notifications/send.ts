import { eq, inArray } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { notifications, pushSubscriptions } from "../db/schema.ts";
import { queueSideEffects } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { scheduleJob } from "../jobs/schedule.ts";
import type { NotificationKind } from "./kinds.ts";
import type { Words } from "./late.ts";
import type {
  AnnouncementStyle,
  NotificationAction,
  NotificationCategory,
  NotificationIcon,
  TextPart,
} from "./model.ts";
import { whoWants } from "./preferences.ts";

export { NOTIFICATION_CATEGORIES } from "./model.ts";

// The one way to tell a member something: a row for the notifications
// page, a push to the devices they turned it on for and, if asked, an email,
// both through the outbox. Which events send one is up to the code for that
// event.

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
  email?: { subject: string; details?: string[]; trueUntil?: Date };
  /**
   * When its words stop being true, such as midnight for "tomorrow". Emailed
   * or pushed later than that, its kind says it again, or it isn't sent. An
   * email whose subject alone goes out of date has its own.
   */
  trueUntil?: Date;
  /** The push's own words, true until then, for a phone that's off. */
  push?: Words["push"];
  /** Not pushed before this time, such as when the chapter's waking hours next start. */
  pushFrom?: Date;
  /** When it happened; now unless a test or a backfill says otherwise. */
  createdAt?: Date;
};

/**
 * Makes the notification, and queues its push and email, inside the caller's
 * transaction, so none exists unless the change commits. `created` is
 * false when the key was sent before, and nothing changes.
 */
export async function sendNotification(
  tx: Database,
  n: NewNotification,
): Promise<{ id: string; created: boolean }> {
  const [made] = await sendNotifications(tx, [n]);
  if (made) return { id: made.id, created: true };
  const [existing] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.key, n.key));
  return { id: existing.id, created: false };
}

/**
 * Sends one notification to many members, for something every member is told.
 * `key` gets the member's id added, so sending it twice makes one notification
 * each.
 */
export async function sendNotificationToMembers(
  tx: Database,
  memberIds: string[],
  n: Omit<NewNotification, "memberId">,
): Promise<void> {
  await sendNotifications(
    tx,
    memberIds.map((memberId) => ({
      ...n,
      key: `${n.key}:${memberId}`,
      memberId,
    })),
  );
}

type Made = NewNotification & { id: string };

/**
 * `sendNotification` for many, each with words of its own, in a few queries
 * however many there are. Answers the ones it made: a key sent before is left
 * out, with its push and email.
 */
export async function sendNotifications(
  tx: Database,
  all: NewNotification[],
): Promise<Made[]> {
  if (all.length === 0) return [];
  // Each row holds its member's, in the order every other change takes them.
  const inOrder = [...all].sort((a, b) => (a.memberId < b.memberId ? -1 : 1));
  const rows = await tx
    .insert(notifications)
    .values(
      inOrder.map((n) => ({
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
      })),
    )
    .onConflictDoNothing({ target: notifications.key })
    .returning({ id: notifications.id, key: notifications.key });
  const byKey = new Map(all.map((n) => [n.key, n]));
  const made = rows.map(({ id, key }) => ({ ...byKey.get(key)!, id }));
  if (made.length === 0) return made;
  await queuePushes(tx, made);
  // Not queued when the member turned it off, so it costs no job; the handler
  // asks again, in case they turn it off before it sends.
  const emailed = await wanting(
    tx,
    made.filter((n) => n.email),
    "email",
  );
  await queueSideEffects(
    tx,
    emailed.map(({ id, email, trueUntil }) => ({
      key: `notification-email:${id}`,
      kind: "notification-email",
      payload: {
        notificationId: id,
        subject: email!.subject,
        details: email!.details,
        trueUntil: email!.trueUntil ?? trueUntil,
      },
    })),
  );
  return made;
}

/** The ones whose member wants their kind this way: one look for each kind. */
async function wanting(
  tx: Database,
  made: Made[],
  channel: "email" | "push",
): Promise<Made[]> {
  const wanted: Made[] = [];
  for (const kind of new Set(made.map((n) => n.kind))) {
    const ofKind = made.filter((n) => n.kind === kind);
    const memberIds = ofKind.map((n) => n.memberId);
    const who = await whoWants(tx, memberIds, kind, channel);
    wanted.push(...ofKind.filter((n) => who.has(n.memberId)));
  }
  return wanted;
}

/** Which of these members have a device to push to. */
async function withDevice(
  db: Database,
  memberIds: string[],
): Promise<Set<string>> {
  const subscribed = await db
    .selectDistinct({ memberId: pushSubscriptions.memberId })
    .from(pushSubscriptions)
    .where(inArray(pushSubscriptions.memberId, memberIds));
  return new Set(subscribed.map((s) => s.memberId));
}

/**
 * How many of these members an announcement would reach by push and by email
 * now, as sending it decides: an Urgent banner is pushed whatever they chose.
 */
export async function announcementChannels(
  db: Database,
  memberIds: string[],
  urgent: boolean,
): Promise<{ pushes: number; emails: number }> {
  const device = await withDevice(db, memberIds);
  const pushed = urgent
    ? device
    : await whoWants(db, [...device], "announcement", "push");
  const emailed = await whoWants(db, memberIds, "announcement", "email");
  return { pushes: pushed.size, emails: emailed.size };
}

/**
 * Queues a push for each of these new notifications whose member has a device
 * to push to and wants its kind, so the rest cost no job. An announcement
 * with an Urgent banner is pushed whatever they chose.
 */
async function queuePushes(tx: Database, made: Made[]): Promise<void> {
  const reached = await withDevice(
    tx,
    made.map((n) => n.memberId),
  );
  if (reached.size === 0) return;
  const onDevice = made.filter((n) => reached.has(n.memberId));
  const urgent = (n: Made) => n.announcement?.tone === "urgent";
  const chosen = await wanting(
    tx,
    onDevice.filter((n) => !urgent(n)),
    "push",
  );
  const soon = [];
  for (const n of [...onDevice.filter(urgent), ...chosen]) {
    const work = {
      key: `push:${n.id}`,
      kind: "push",
      payload: { notificationId: n.id, trueUntil: n.trueUntil, push: n.push },
    };
    if (n.pushFrom && n.pushFrom > now()) {
      await scheduleJob(tx, getQStash(), {
        ...work,
        timing: "deadline",
        due: n.pushFrom,
      });
    } else soon.push(work);
  }
  await queueSideEffects(tx, soon);
}
