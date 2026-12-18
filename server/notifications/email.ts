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
import { settingFor } from "./kinds.ts";
import { plainText, type TextPart } from "./model.ts";
import { wants } from "./preferences.ts";
import { unsubscribeUrls } from "./unsubscribe.ts";

// The email for a notification, queued by sendNotification as a "notification-email" outbox row.

const payload = z.object({
  notificationId: z.uuid(),
  subject: z.string().min(1).max(200),
  details: z.array(z.string().min(1).max(500)).max(4).optional(),
});

/** The handler for "notification-email" rows; tests pass the fake Google's `deps`. */
export function createNotificationEmailHandler(deps?: GoogleDeps): Handler {
  return async ({ payload: raw, db }) => {
    const { notificationId, subject, details = [] } = payload.parse(raw);
    const [row] = await db
      .select({
        memberId: notifications.memberId,
        kind: notifications.kind,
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
    if (!(await wants(db, row.memberId, row.kind, "email"))) return;
    // The email's link opens the notifications page, so while the switch is
    // off for this member nothing is sent.
    if (
      !(await isOn(db, "notifications", await loadAccess(db, row.memberId)))
    ) {
      return;
    }

    const parts = row.parts as TextPart[];
    const open = appUrl(`/notifications/open/${notificationId}`);
    const name = appName(await getChapterSettings(db));
    const setting = settingFor(row.kind);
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
            text: `${plainText(parts)}\n\n${details.map((d) => `${d}\n`).join("")}${details.length ? "\n" : ""}Open in ${name}: ${open}`,
            html: `<p style="margin:0 0 16px">${parts.map(html).join("")}</p>${
              details.length
                ? `<p style="margin:0 0 16px;font-size:13px;line-height:18px;color:#59636E">${details.map(escapeHtml).join("<br>")}</p>`
                : ""
            }<p style="margin:0"><a href="${escapeHtml(open)}" style="color:#0969DA;text-decoration:underline">Open in ${escapeHtml(name)}</a></p>`,
            ...(setting && {
              unsubscribe: unsubscribeUrls(row.memberId, setting.id),
            }),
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
