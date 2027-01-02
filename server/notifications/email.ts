import { memberName } from "../members/name.ts";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { notifications, members, outbox } from "../db/schema.ts";
import { sendEmails, type Email } from "../email/send.ts";
import { isOn } from "../features/check.ts";
import type { GoogleDeps } from "../google/client.ts";
import type { Handler } from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import { loadAccess } from "../permissions/check.ts";
import { settingFor } from "./kinds.ts";
import { wordsNow } from "./late.ts";
import { plainText, type TextPart } from "./model.ts";
import { wants } from "./preferences.ts";
import { stillTrue } from "./still-true.ts";
import { unsubscribeUrls } from "./unsubscribe.ts";

// The email for a notification, queued by sendNotification as a "notification-email" outbox row.

const payload = z.object({
  notificationId: z.uuid(),
  // Gone from the row once the email is sent.
  subject: z.string().min(1).max(200).optional(),
  details: z.array(z.string().min(1).max(500)).max(4).optional(),
  trueUntil: z.iso.datetime().optional(),
});

/** The handler for "notification-email" rows; tests pass the fake Google's `deps`. */
export function createNotificationEmailHandler(deps?: GoogleDeps): Handler {
  return async ({ payload: raw, db, lastTry }) => {
    const { notificationId, subject, details, trueUntil } = payload.parse(raw);
    // Sent already.
    if (!subject) return;
    const [row] = await db
      .select({
        memberId: notifications.memberId,
        key: notifications.key,
        kind: notifications.kind,
        parts: notifications.parts,
        href: notifications.href,
        actionDone: notifications.actionDone,
        firstName: members.firstName,
        preferredFirstName: members.preferredFirstName,
        lastName: members.lastName,
        address: members.email,
      })
      .from(notifications)
      .innerJoin(members, eq(members.id, notifications.memberId))
      .where(eq(notifications.id, notificationId));
    // Deleted since, or a member with no email yet: nothing to send.
    if (!row?.address) return;
    // Answered in HQ since.
    if (row.actionDone) return;
    if (!(await wants(db, row.memberId, row.kind, "email"))) return;
    // The email's link opens the notifications page, so while the switch is
    // off for this member nothing is sent.
    if (
      !(await isOn(db, "notifications", await loadAccess(db, row.memberId)))
    ) {
      return;
    }
    const text = row.parts as TextPart[];
    const words = await wordsNow(
      db,
      row.kind,
      {
        key: row.key,
        memberId: row.memberId,
        href: row.href,
        text,
      },
      {
        text,
        subject,
        details,
        trueUntil: trueUntil ? new Date(trueUntil) : undefined,
      },
    );
    if (!words) return;
    if (!(await stillTrue(db, row))) return;

    await sendEmails(
      {
        db,
        jobKey: `notification-email:${notificationId}`,
        lastTry,
        emails: [
          notificationEmail({
            memberId: row.memberId,
            kind: row.kind,
            to: {
              name: memberName(row),
              address: row.address,
            },
            subject: words.subject,
            details: words.details,
            parts: words.text,
            path: `/notifications/open/${notificationId}`,
            app: appName(await getChapterSettings(db)),
          }),
        ],
      },
      deps,
    );
    // The subject can name someone, and nothing reads it again.
    await db
      .update(outbox)
      .set({ payload: { notificationId } })
      .where(eq(outbox.key, `notification-email:${notificationId}`));
  };
}

/** The kind a notification's email is recorded as, whatever it says. */
export const NOTIFICATION_EMAIL = "notification";

/** A notification as an email: its sentence, and a link into HQ. */
export function notificationEmail(input: {
  memberId: string;
  kind: string;
  to: { name: string; address: string };
  subject: string;
  /** Lines of small type under the sentence, such as an event's date, time and place. */
  details?: string[];
  parts: TextPart[];
  /** Where "Open in" goes, such as a notification's own page. */
  path: string;
  app: string;
  /** The turn-off links, when they're not made for this member. */
  unsubscribe?: Email["unsubscribe"];
}): Email {
  const { memberId, kind, to, subject, parts, app, details = [] } = input;
  const open = appUrl(input.path);
  const setting = settingFor(kind);
  return {
    kind: NOTIFICATION_EMAIL,
    to,
    subject,
    text: `${plainText(parts)}\n\n${details.map((d) => `${d}\n`).join("")}${details.length ? "\n" : ""}Open in ${app}: ${open}`,
    html: `<p style="margin:0 0 16px">${parts.map(html).join("")}</p>${
      details.length
        ? `<p class="muted" style="font-size:13px;line-height:18px;color:#59636E">${details.map(escapeHtml).join("<br>")}</p>`
        : ""
    }`,
    action: { label: `Open in ${app}`, url: open },
    ...(setting && {
      unsubscribe: input.unsubscribe ?? unsubscribeUrls(memberId, setting.id),
    }),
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
