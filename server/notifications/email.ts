import { eq } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { notifications, members } from "../db/schema.ts";
import { sendEmails } from "../email/send.ts";
import { isOn } from "../features/check.ts";
import type { GoogleDeps } from "../google/client.ts";
import type { Handler } from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import { loadAccess } from "../permissions/check.ts";
import { plainText, type TextPart } from "./model.ts";

// The email for a notification (DESIGN.md › Notification wording › Email),
// queued by sendNotification as a "notification-email" outbox row.

const payload = z.object({
  notificationId: z.uuid(),
  subject: z.string().min(1).max(200),
});

/** The handler for "notification-email" rows; tests pass the fake Google's `deps`. */
export function createNotificationEmailHandler(deps?: GoogleDeps): Handler {
  return async ({ payload: raw, db }) => {
    const { notificationId, subject } = payload.parse(raw);
    const [row] = await db
      .select({
        memberId: notifications.memberId,
        parts: notifications.parts,
        firstName: members.firstName,
        lastName: members.lastName,
        address: members.email,
      })
      .from(notifications)
      .innerJoin(members, eq(members.id, notifications.memberId))
      .where(eq(notifications.id, notificationId));
    // Deleted since, or a member with no email yet: nothing to send.
    if (!row?.address) return;
    // The email's link opens the notifications page, so while the switch is
    // off for this member nothing is sent (docs/adr/0013).
    if (
      !(await isOn(db, "notifications", await loadAccess(db, row.memberId)))
    ) {
      return;
    }

    const parts = row.parts as TextPart[];
    const open = appUrl(`/notifications/open/${notificationId}`);
    const name = appName(await getChapterSettings(db));
    await sendEmails(
      {
        db,
        jobKey: `notification-email:${notificationId}`,
        emails: [
          {
            kind: "notification",
            to: {
              name: `${row.firstName} ${row.lastName}`,
              address: row.address,
            },
            subject,
            text: `${plainText(parts)}\n\nOpen in ${name}: ${open}`,
            html: `<p style="margin:0 0 16px">${parts.map(html).join("")}</p><p style="margin:0"><a href="${escapeHtml(open)}" style="color:#0969DA;text-decoration:underline">Open in ${escapeHtml(name)}</a></p>`,
            // Placeholder copy until the notification settings page and its
            // per-kind unsubscribe link exist: DESIGN.md's footer names the kind.
            footer: `You get these emails for notifications. Change that in Notification settings: ${appUrl("/settings/notifications")}`,
          },
        ],
      },
      deps,
    );
  };
}

function html({ text, bold }: TextPart): string {
  return bold ? `<strong>${escapeHtml(text)}</strong>` : escapeHtml(text);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
