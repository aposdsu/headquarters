import { eq } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import { NO_LINK_EMAIL } from "./password-reset.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";

// The email telling a member that a Google Calendar was connected to their
// account, every time it is, and what to do if it wasn't them.

export const GOOGLE_CALENDAR_EMAIL_KIND = "google-calendar-email";

const Payload = z.object({
  changeId: z.uuid(),
  memberId: z.uuid(),
  at: z.iso.datetime(),
  // The address the account had at the change. Read later instead, it could be
  // one the account has been moved to since.
  to: z.string(),
  /** The connected Google account's address, which can be any Google account. */
  googleAccount: z.string(),
  /** Google allowed adding events too, not only reading. */
  adding: z.boolean(),
});

export async function queueGoogleCalendarEmail(
  tx: Database,
  change: {
    memberId: string;
    to: string;
    googleAccount: string;
    adding: boolean;
  },
) {
  const changeId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${GOOGLE_CALENDAR_EMAIL_KIND}:${change.memberId}:${changeId}`,
    kind: GOOGLE_CALENDAR_EMAIL_KIND,
    payload: { ...change, changeId, at: now().toISOString() },
  });
}

export function sendGoogleCalendarEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const { changeId, memberId, at, to, googleAccount, adding } =
      Payload.parse(payload);
    const [member] = await db
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, memberId));
    if (!member) return;
    const settings = await getChapterSettings(db);
    const app = appName(settings);
    const when = formatChapterTime(
      new Date(at),
      settings.timeZone,
      "EEE, MMM d 'at' h:mm a",
    );
    await send({
      db,
      jobKey: `${GOOGLE_CALENDAR_EMAIL_KIND}:${memberId}:${changeId}`,
      emails: [
        googleCalendarEmail({
          app,
          firstName: shownFirstName(member),
          name: memberName(member),
          address: to,
          when,
          googleAccount,
          adding,
        }),
      ],
    });
  };
}

/** The email about a connected Google Calendar. */
export function googleCalendarEmail(input: {
  app: string;
  firstName: string;
  name: string;
  address: string;
  when: string;
  googleAccount: string;
  adding: boolean;
}): Email {
  const { app, when, googleAccount, adding } = input;
  const greeting = `Hi ${input.firstName},`;
  const can = adding
    ? `${app} can now read your calendar and add the events you sign up for to it.`
    : `${app} can now read your calendar.`;
  const what = `Google Calendar was connected to your ${app} account on ${when}, with the Google account ${googleAccount}. ${can} If that wasn't you, reset your password now, which disconnects Google Calendar too:`;
  const disconnect =
    "To stop sharing your calendar, disconnect it in Settings, under Google Calendar.";
  const newPassword = appUrl("/forgot-password");
  return {
    kind: GOOGLE_CALENDAR_EMAIL_KIND,
    to: { name: input.name, address: input.address },
    subject: `Google Calendar was connected to your ${app} account`,
    text: `${greeting}\n\n${what}\n${newPassword}\n\n${NO_LINK_EMAIL}\n\n${disconnect}\n`,
    html: [escapeHtml(greeting), escapeHtml(what)]
      .map((p) => `<p>${p}</p>`)
      .join("\n"),
    after: [escapeHtml(NO_LINK_EMAIL), escapeHtml(disconnect)]
      .map((p) => `<p>${p}</p>`)
      .join("\n"),
    action: { label: "Reset your password", url: newPassword },
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}
