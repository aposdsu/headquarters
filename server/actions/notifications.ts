import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import { notificationSeen, notifications } from "../db/schema.ts";
import { effects, taskOfReminder } from "../notifications/effects.ts";
import { NOTIFICATION_ACTIONS } from "../notifications/model.ts";
import { removeTaskButtons, TASK_KINDS } from "../task-notices.ts";
import { defineAction, NotFound } from "./define.ts";
import { whyNotTickable, type NotTickable } from "./tasks.ts";

// A member's own notifications. Marking read is a change like any
// other, so it goes through an action with its audit entry; the page asks
// only when something it shows is unread or new, so a visit with nothing new
// writes nothing.

/**
 * Marks the member's own listed notifications read, and records when they
 * last looked at the page. Called only while the page is visible and its
 * window has focus.
 * Notifications that aren't theirs are ignored.
 */
export const markNotificationsRead = defineAction({
  name: "notifications.read",
  input: z.object({
    ids: z.array(z.uuid()).max(200),
    /** Also everything unread that arrived up to this moment: what the page loaded past its first batch. */
    upTo: z.iso.datetime().optional(),
  }),
  permission: "any-member",
  feature: "notifications",
  run: async ({ tx, actor, input }) => {
    const at = now();
    const listed =
      input.ids.length > 0 ? inArray(notifications.id, input.ids) : undefined;
    const earlier = input.upTo
      ? lte(notifications.createdAt, new Date(input.upTo))
      : undefined;
    const which = listed && earlier ? or(listed, earlier) : (listed ?? earlier);
    const marked = !which
      ? []
      : await tx
          .update(notifications)
          .set({ readAt: at })
          .where(
            and(
              eq(notifications.memberId, actor.memberId),
              which,
              isNull(notifications.readAt),
            ),
          )
          .returning({ id: notifications.id });
    await tx
      .insert(notificationSeen)
      .values({ memberId: actor.memberId, seenAt: at })
      .onConflictDoUpdate({
        target: notificationSeen.memberId,
        set: { seenAt: at },
      });
    return { memberId: actor.memberId, marked: marked.length };
  },
  audit: (_input, { memberId }) => ({
    summary: "Read notifications",
    recordType: "member",
    recordId: memberId,
    recordName: "Notifications",
  }),
});

/**
 * Uses one of a row's buttons, once: it marks the notification read and
 * records which button, so the row shows what happened instead of the
 * buttons. "Mark as done" on a task that's done already changes nothing and
 * still answers that it's done. On one that can't be marked done by them
 * anymore, it takes the button off and answers why. What the button does besides that is registered by whatever
 * sends the notification (server/notifications/effects.ts).
 */
export const actOnNotification = defineAction({
  name: "notifications.act",
  input: z.object({
    id: z.uuid(),
    action: z.enum(NOTIFICATION_ACTIONS),
  }),
  permission: "any-member",
  feature: "notifications",
  run: async ({
    tx,
    actor,
    input,
  }): Promise<{
    id: string;
    kind: string;
    changed: boolean;
    /** Why "Mark as done" can't work for this task anymore; its buttons are gone. */
    gone?: NotTickable;
  }> => {
    if (input.action === "mark-done") {
      const [asked] = await tx
        .select({
          id: notifications.id,
          kind: notifications.kind,
          href: notifications.href,
        })
        .from(notifications)
        .where(
          and(
            eq(notifications.id, input.id),
            eq(notifications.memberId, actor.memberId),
            inArray(notifications.kind, TASK_KINDS),
            isNull(notifications.actionDone),
          ),
        );
      const taskId = asked && taskOfReminder(asked.href);
      const gone = taskId && (await whyNotTickable(tx, taskId, actor.memberId));
      if (gone) {
        await removeTaskButtons(tx, taskId, actor.memberId);
        return { id: asked.id, kind: asked.kind, changed: false, gone };
      }
    }
    // Taking the row in one statement, so two taps do it once.
    const [row] = await tx
      .update(notifications)
      .set({ actionDone: input.action, readAt: now() })
      .where(
        and(
          eq(notifications.id, input.id),
          eq(notifications.memberId, actor.memberId),
          isNull(notifications.actionDone),
          sql`${input.action} = any(${notifications.actions})`,
        ),
      )
      .returning({
        id: notifications.id,
        kind: notifications.kind,
        href: notifications.href,
      });
    if (!row) {
      // The task was marked done from another row, or on its own page.
      const [used] =
        input.action === "mark-done"
          ? await tx
              .update(notifications)
              .set({
                readAt: sql`coalesce(${notifications.readAt}, ${now()})`,
              })
              .where(
                and(
                  eq(notifications.id, input.id),
                  eq(notifications.memberId, actor.memberId),
                  eq(notifications.actionDone, input.action),
                ),
              )
              .returning({ id: notifications.id, kind: notifications.kind })
          : [];
      if (!used) throw new NotFound("That notification's button");
      return { ...used, changed: false };
    }
    await effects[input.action]?.({
      tx,
      memberId: actor.memberId,
      notification: row,
    });
    return { id: row.id, kind: row.kind, changed: true };
  },
  audit: (input, row) =>
    row.changed
      ? {
          summary: `Used "${input.action}" on a notification`,
          recordType: "notification",
          recordId: row.id,
          recordName: row.kind,
        }
      : null,
});

/**
 * Marks one of the member's notifications read and says where it goes: the
 * link in a push notification or an email (/notifications/open/<id>). A
 * notification that isn't theirs, or is gone, answers not found.
 */
export const openNotification = defineAction({
  name: "notifications.open",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: "notifications",
  run: async ({ tx, actor, input }) => {
    const [row] = await tx
      .select({
        id: notifications.id,
        kind: notifications.kind,
        href: notifications.href,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.id, input.id),
          eq(notifications.memberId, actor.memberId),
        ),
      );
    if (!row) throw new NotFound("That notification");
    await tx
      .update(notifications)
      .set({ readAt: now() })
      .where(and(eq(notifications.id, row.id), isNull(notifications.readAt)));
    return row;
  },
  audit: (_input, row) => ({
    summary: "Opened a notification",
    recordType: "notification",
    recordId: row.id,
    recordName: row.kind,
  }),
});
