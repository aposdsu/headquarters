import { randomBytes } from "node:crypto";
import { addHours } from "date-fns";
import { and, desc, eq, like } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  auditLog,
  members,
  outbox,
  signInMethods,
  verifications,
} from "../db/schema.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { appUrl } from "../jobs/qstash.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "../members/name.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";
import { isTooLate } from "./too-late.ts";

// The email with a link to set a new password: queued by Better Auth's
// sendResetPassword (server/auth.ts) for someone who asked, or when an officer
// reset their password.

export const RESET_EMAIL_KIND = "password-reset-email";

export const resetEmailKey = (requestId: string) =>
  `${RESET_EMAIL_KIND}:${requestId}`;

/** How Better Auth names the token of a link to set a new password. */
const TOKEN_PREFIX = "reset-password:";

/** How long a link someone asked for works. */
export const RESET_LINK_MINUTES = 60;

/**
 * How long a link works after an officer's reset, from when its email goes: the
 * member didn't ask, so they may see it hours later.
 */
export const OFFICER_LINK_HOURS = 24;

/** The action that resets a member's password, as the audit log has it. */
export const FORCE_RESET_ACTION = "members.force-password-reset";

/** The last line of an email to a member with the link "Reset your password". */
export const NO_LINK_EMAIL =
  "If the email with the link doesn't come, talk to an officer.";

const Payload = z.object({
  requestId: z.uuid(),
  accountId: z.string().min(1),
  // Better Auth's link, holding the one-time token. Gone once it's sent.
  url: z.url().optional(),
  // The officer who reset it, in place of a link: that one is made when the
  // email goes. Gone once it's sent.
  byMemberId: z.uuid().optional(),
  // Or the system admin who reset it, by their name then.
  bySystemAdmin: z.string().min(1).optional(),
  // The officer's reset disconnected Google sign-in.
  googleEnded: z.boolean().optional(),
});

/** Queues the email after an officer's reset, or a system admin's. */
export async function queueOfficerResetEmail(
  tx: Database,
  reset: {
    accountId: string;
    googleEnded: boolean;
  } & ({ byMemberId: string } | { bySystemAdmin: string }),
) {
  const requestId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: resetEmailKey(requestId),
    kind: RESET_EMAIL_KIND,
    payload: { requestId, ...reset },
  });
}

/** Stops every link emailed to this account to set a new password. */
export async function forgetResetLinks(tx: Database, accountId: string) {
  await tx
    .delete(verifications)
    .where(
      and(
        eq(verifications.value, accountId),
        like(verifications.identifier, `${TOKEN_PREFIX}%`),
      ),
    );
}

/**
 * Makes a link in Better Auth's own form, whose 24 hours start now. Each try at
 * sending makes a new one, so one sent before the member's address changed is
 * never made to work again.
 */
async function officerLink(db: Database, accountId: string): Promise<string> {
  const token = randomBytes(18).toString("base64url");
  await db.insert(verifications).values({
    id: crypto.randomUUID(),
    identifier: `${TOKEN_PREFIX}${token}`,
    value: accountId,
    expiresAt: addHours(now(), OFFICER_LINK_HOURS),
  });
  const page = encodeURIComponent("/reset-password?reset=officer");
  return appUrl(`/api/auth/reset-password/${token}?callbackURL=${page}`);
}

/**
 * The officer's name now; null for one whose account was deleted. When the
 * member asked for the link again, it's whoever last reset their password.
 */
async function officerName(
  db: Database,
  { byMemberId, memberId }: { byMemberId?: string; memberId: string },
): Promise<string | null> {
  const [last] = byMemberId
    ? [{ id: byMemberId }]
    : await db
        .select({ id: auditLog.actorMemberId })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, FORCE_RESET_ACTION),
            eq(auditLog.recordId, memberId),
          ),
        )
        .orderBy(desc(auditLog.at))
        .limit(1);
  if (!last?.id) return null;
  const [officer] = await db
    .select({ ...memberNameColumns, deletedAt: members.deletedAt })
    .from(members)
    .where(eq(members.id, last.id));
  return officer && !officer.deletedAt ? memberName(officer) : null;
}

type ResetEmail = {
  app: string;
  firstName: string | null;
  address: string;
  url: string;
};

/** The reset email for one account. */
export const resetEmail = (input: ResetEmail): Email =>
  emailWith(input, {
    subject: `Set a new password for ${input.app}`,
    what: `Someone asked to reset the password you use for ${input.app}. Set a new one here:`,
    after:
      "It works for 1 hour. If you didn't ask, ignore this email: your password stays the same.",
  });

/** The one after an officer's reset, when the old password has stopped working. */
export function officerResetEmail(
  input: ResetEmail & {
    officer: string | null;
    /** They have a password: false for someone who signed in with Google only. */
    hadPassword: boolean;
    googleEnded: boolean;
  },
): Email {
  const { app, hadPassword, googleEnded } = input;
  const officer = input.officer ?? "An officer";
  const works = `It works for ${OFFICER_LINK_HOURS} hours.`;
  if (!hadPassword) {
    return emailWith(input, {
      subject: `Set a password for ${app}`,
      what: `${officer} reset how you sign in to ${app}. Google sign-in was disconnected, so set a password to sign in with:`,
      label: "Set a password",
      after: `${works} You can connect Google again afterwards, in Settings, under Account.`,
    });
  }
  return emailWith(input, {
    subject: `Your ${app} password was reset`,
    what: `${officer} reset your ${app} password, so your old one no longer works. Set a new one here:`,
    after: works,
    last: googleEnded
      ? "Google sign-in was disconnected too. You can connect it again afterwards, in Settings, under Account."
      : undefined,
  });
}

function emailWith(
  { app, firstName, address, url }: ResetEmail,
  {
    subject,
    what,
    label = "Set a new password",
    after,
    last,
  }: {
    subject: string;
    what: string;
    label?: string;
    after: string;
    last?: string;
  },
): Email {
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const ending = last ? [after, last] : [after];
  return {
    kind: RESET_EMAIL_KIND,
    to: { address },
    subject,
    text: `${greeting}\n\n${what}\n${url}\n\n${ending.join("\n\n")}\n`,
    html: [greeting, what].map((p) => `<p>${escapeHtml(p)}</p>`).join("\n"),
    after: ending.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n"),
    action: { label, url },
    footer: `This email is about your ${app} account, so it always comes.`,
  };
}

export function sendPasswordResetEmail(
  send: typeof sendEmails = sendEmails,
): Handler {
  return async ({ payload, db }) => {
    const {
      requestId,
      accountId,
      url,
      byMemberId,
      bySystemAdmin,
      googleEnded,
    } = Payload.parse(payload);
    if (!url && !byMemberId && !bySystemAdmin) return;
    const key = resetEmailKey(requestId);
    // Where it goes is read, and an officer's link made, in one step, so a new
    // address or password saved meanwhile never leaves that link working.
    const account = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          address: accounts.email,
          resetByOfficer: accounts.passwordResetForcedAt,
          member: memberNameColumns,
        })
        .from(accounts)
        .leftJoin(members, eq(members.accountId, accounts.id))
        .where(eq(accounts.id, accountId))
        .for("update", { of: accounts });
      // Until they set a new password they can't sign in, so any link says so,
      // one they asked for too, and it goes however late it is.
      return row?.resetByOfficer && row.member
        ? { ...row, made: await officerLink(tx, accountId) }
        : row && { ...row, made: null };
    });
    if (account) {
      const { address, member, made } = account;
      const to = {
        app: appName(await getChapterSettings(db)),
        address,
        firstName: member && shownFirstName(member),
      };
      let email: Email | undefined;
      if (made && member) {
        const officer =
          bySystemAdmin ??
          (await officerName(db, { byMemberId, memberId: member.id }));
        email = officerResetEmail({
          ...to,
          officer,
          url: made,
          hadPassword: await hasPassword(db, accountId),
          googleEnded: googleEnded ?? false,
        });
      } else if (url && !(await isTooLate(db, key, RESET_LINK_MINUTES))) {
        email = resetEmail({ ...to, url });
      }
      if (email) await send({ db, jobKey: key, emails: [email] });
    }
    await forgetLink(db, key, { requestId, accountId });
  };
}

async function hasPassword(db: Database, accountId: string) {
  const passwords = await db.$count(
    signInMethods,
    and(
      eq(signInMethods.userId, accountId),
      eq(signInMethods.providerId, "credential"),
    ),
  );
  return passwords > 0;
}

/** The token stays only in Better Auth's verification table once sent. */
async function forgetLink(
  db: Database,
  key: string,
  payload: { requestId: string; accountId: string },
) {
  await db.update(outbox).set({ payload }).where(eq(outbox.key, key));
}
