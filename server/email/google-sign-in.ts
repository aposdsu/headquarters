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

// The email telling a member that Google sign-in was connected to their
// account, or that they disconnected it, and what to do if it wasn't them.
// Anything else that disconnects it says so in its own email.

export const GOOGLE_SIGN_IN_KIND = "google-sign-in-email";

const Payload = z.object({
  changeId: z.uuid(),
  memberId: z.uuid(),
  connected: z.boolean(),
  at: z.iso.datetime(),
  // The address the account had at the change. Read later instead, it could be
  // one the account has been moved to since.
  to: z.string(),
});

export async function queueGoogleSignInEmail(
  tx: Database,
  change: { memberId: string; connected: boolean; to: string },
) {
  const changeId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${GOOGLE_SIGN_IN_KIND}:${change.memberId}:${changeId}`,
    kind: GOOGLE_SIGN_IN_KIND,
    payload: { ...change, changeId, at: now().toISOString() },
  });
}

export function sendGoogleSignInEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const { changeId, memberId, connected, at, to } = Payload.parse(payload);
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
      jobKey: `${GOOGLE_SIGN_IN_KIND}:${memberId}:${changeId}`,
      emails: [
        googleSignInEmail({
          app,
          firstName: shownFirstName(member),
          name: memberName(member),
          address: to,
          when,
          connected,
        }),
      ],
    });
  };
}

/** The email about Google sign-in being connected or disconnected. */
export function googleSignInEmail(input: {
  app: string;
  firstName: string;
  name: string;
  address: string;
  when: string;
  connected: boolean;
}): Email {
  const { app, when, connected } = input;
  const greeting = `Hi ${input.firstName},`;
  const what = connected
    ? `Google sign-in was connected to your ${app} account on ${when}. You can sign in with Google now, as well as with your password. If that wasn't you, reset your password now, which disconnects Google too:`
    : `Google sign-in was disconnected from your ${app} account on ${when}. You sign in with your email and password now. If that wasn't you, reset your password now:`;
  const newPassword = appUrl("/forgot-password");
  return {
    kind: GOOGLE_SIGN_IN_KIND,
    to: { name: input.name, address: input.address },
    subject: connected
      ? `Google was connected to your ${app} account`
      : `Google was disconnected from your ${app} account`,
    text: `${greeting}\n\n${what}\n${newPassword}\n\n${NO_LINK_EMAIL}\n`,
    html: [escapeHtml(greeting), escapeHtml(what)]
      .map((p) => `<p>${p}</p>`)
      .join("\n"),
    after: `<p>${escapeHtml(NO_LINK_EMAIL)}</p>`,
    action: { label: "Reset your password", url: newPassword },
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}
