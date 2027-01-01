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
import { escapeHtml, link, sendEmails, type Email } from "./send.ts";

// The email telling someone their two-step sign-in was reset, and what to do
// if they didn't ask: until they set it up again, their password is all that
// protects the account.

export const TWO_STEP_RESET_KIND = "two-step-reset-email";

const Payload = z.object({
  resetId: z.uuid(),
  memberId: z.uuid(),
  /** Who reset it; null for the system admin. */
  byMemberId: z.uuid().nullable(),
  at: z.iso.datetime(),
  // The address the account had at the reset. Read later instead, it could be
  // one whoever is taking the account over has moved it to.
  to: z.string(),
});

export async function queueTwoStepResetEmail(
  tx: Database,
  reset: { memberId: string; byMemberId: string | null; to: string },
) {
  const resetId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${TWO_STEP_RESET_KIND}:${reset.memberId}:${resetId}`,
    kind: TWO_STEP_RESET_KIND,
    payload: { ...reset, resetId, at: now().toISOString() },
  });
}

async function names(db: Database, memberId: string) {
  const [row] = await db
    .select(memberNameColumns)
    .from(members)
    .where(eq(members.id, memberId));
  return row;
}

export function sendTwoStepResetEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const { resetId, memberId, byMemberId, at, to } = Payload.parse(payload);
    const member = await names(db, memberId);
    if (!member) return;
    const officer = byMemberId && (await names(db, byMemberId));
    const settings = await getChapterSettings(db);
    const app = appName(settings);
    const when = formatChapterTime(
      new Date(at),
      settings.timeZone,
      "EEE, MMM d 'at' h:mm a",
    );
    await send({
      db,
      jobKey: `${TWO_STEP_RESET_KIND}:${memberId}:${resetId}`,
      emails: [
        twoStepResetEmail({
          app,
          when,
          address: to,
          name: memberName(member),
          firstName: shownFirstName(member),
          by: officer ? memberName(officer) : null,
        }),
      ],
    });
  };
}

/** The email about a member's two-step sign-in being reset. */
export function twoStepResetEmail(input: {
  app: string;
  when: string;
  address: string;
  name: string;
  firstName: string;
  /** The officer who reset it; null for the system admin. */
  by: string | null;
}): Email {
  const { app, when } = input;
  const greeting = `Hi ${input.firstName},`;
  const what = `${input.by ?? "The system admin"} reset your two-step sign-in on ${when}. You're signed out everywhere, and your old authenticator app and backup codes no longer work. Sign in to set it up again:`;
  const warning =
    "If you didn't ask for this, someone may know your password. Set a new one now:";
  const signIn = appUrl("/");
  const newPassword = appUrl("/forgot-password");
  return {
    kind: TWO_STEP_RESET_KIND,
    to: { name: input.name, address: input.address },
    subject: `Your ${app} two-step sign-in was reset`,
    text: `${greeting}\n\n${what}\n${signIn}\n\n${warning}\n${newPassword}\n\n${NO_LINK_EMAIL}\n`,
    html: [escapeHtml(greeting), escapeHtml(what)]
      .map((p) => `<p>${p}</p>`)
      .join("\n"),
    after: [
      escapeHtml(warning),
      link(newPassword, "Reset your password"),
      escapeHtml(NO_LINK_EMAIL),
    ]
      .map((p) => `<p>${p}</p>`)
      .join("\n"),
    action: { label: `Sign in to ${app}`, url: signIn },
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}
