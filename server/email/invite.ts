import { addDays } from "date-fns";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now, pause } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { emailSends, invitations, members, outbox } from "../db/schema.ts";
import {
  emailStep,
  INVITE_BATCH_KIND,
  INVITE_EMAIL_KIND,
  invitationLink,
  invitationMark,
  invitationToSend,
  markNotSent,
  markSent,
  notSent,
  startDays,
} from "../invitations.ts";
import { Waiting, type Handler } from "../jobs/outbox.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { Refusals } from "./refusals.ts";
import { escapeHtml, sendEmails, type Email } from "./send.ts";

// The email with an invitation's link, queued by the invitation actions.

const Payload = z.object({
  invitationId: z.uuid(),
  sendId: z.uuid(),
  // The link's one-time token. Gone from the row once the email is sent.
  token: z.string().min(1).optional(),
});

/** The invitation email for one person. */
export function inviteEmail(input: {
  app: string;
  chapter: string;
  /** Who invited them; empty for a system admin who hasn't given a name. */
  inviter: string;
  /** Invited as an admin by a system admin, so the email says what for. */
  asAdmin?: boolean;
  to: { name: string; address: string };
  url: string;
  until: string;
  mark?: Email["mark"];
}): Email {
  const { app, chapter, inviter, asAdmin, to, url, until, mark } = input;
  const about = `${app}, ${chapter}'s app for events, credit and dues.`;
  const intro = !asAdmin
    ? `${inviter} invited you to ${about}`
    : inviter
      ? `${inviter} invited you to be an admin of ${about}`
      : `You're invited to be an admin of ${about}`;
  const after = `This link works until ${until}. If you weren't expecting this email, you can ignore it.`;
  return {
    kind: INVITE_EMAIL_KIND,
    to,
    subject: `Join ${app}`,
    text: `${intro}\n\nAccept the invitation: ${url}\n\n${after}\n`,
    preheader: intro,
    html: `<p>${escapeHtml(intro)}</p>`,
    action: { label: "Accept invitation", url },
    note: escapeHtml(after),
    footer: inviter
      ? `You got this email because ${inviter} invited you to ${app}.`
      : `You got this email because you were invited to ${app}.`,
    ...(mark && { mark }),
  };
}

type Send = typeof sendEmails;

/** An email that couldn't go in this many days isn't sent without being asked. */
const LATEST_DAYS = 30;

/**
 * Emails one invitation's current link, which works for 7 days from then
 * however long it waited. Nothing is sent once a newer link or an account makes
 * this one pointless. One whose time hasn't come waits in the outbox. One that
 * can't go (they're removed, have no address or one that bounces, or it's 30
 * days late) shows as not sent.
 */
async function emailInvitation(
  db: Database,
  send: Send,
  jobKey: string,
  { invitationId, token }: { invitationId: string; token: string },
) {
  const current = await invitationToSend(db, token);
  if (current?.id !== invitationId || notSent(current)) return;
  if (current.sentAt > now()) {
    throw new Waiting(
      `Invitations wait until ${current.sentAt.toISOString()}.`,
    );
  }
  const [row] = await db
    .select({
      ...memberNameColumns,
      address: members.email,
      accountId: members.accountId,
      invitedBy: invitations.invitedByMemberId,
      adminBy: invitations.adminBySystemAdmin,
      removedAt: members.removedAt,
      bouncedAt: members.emailBouncedAt,
    })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    .where(eq(invitations.id, invitationId));
  if (!row || row.removedAt) return markNotSent(db, token, "removed");
  if (!row.address) return markNotSent(db, token, "no-email");
  if (row.bouncedAt) return markNotSent(db, token, "bouncing");
  if (row.accountId) return;
  const [tried] = await db
    .select({ sentAt: emailSends.sentAt, heldUntil: emailSends.heldUntil })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.jobKey, jobKey),
        eq(emailSends.address, row.address.toLowerCase()),
      ),
    );
  // Without an answer it may have reached them, so its link has to go on
  // working.
  const mayHaveGone = tried && (tried.sentAt || !tried.heldUntil);
  if (!mayHaveGone && addDays(current.sentAt, LATEST_DAYS) <= now()) {
    return markNotSent(db, token, "too-late");
  }
  // One that has gone keeps the days it named.
  const ends = tried?.sentAt ? current.expiresAt : await startDays(db, token);
  if (!ends) return;
  const settings = await getChapterSettings(db);
  const app = appName(settings);
  await send({
    db,
    jobKey,
    emails: [
      inviteEmail({
        app,
        chapter: settings.name,
        // A system admin isn't a chapter officer, so their own name or none.
        ...(row.adminBy !== null
          ? { inviter: row.adminBy.trim(), asAdmin: true }
          : { inviter: await inviterName(db, row.invitedBy) }),
        to: { name: memberName(row), address: row.address },
        url: invitationLink(token),
        mark: invitationMark(token),
        until: formatChapterTime(ends, settings.timeZone, "EEE, MMM d"),
      }),
    ],
  });
  await markSent(db, token, ends);
}

export function sendInvitationEmail(send: Send = sendEmails): Handler {
  return async ({ payload, db, lastTry }) => {
    const { invitationId, sendId, token } = Payload.parse(payload);
    if (!token) return;
    const key = `${INVITE_EMAIL_KIND}:${invitationId}:${sendId}`;
    try {
      await emailInvitation(db, send, key, { invitationId, token });
    } catch (error) {
      const refusals = new Refusals(db, {
        kind: INVITE_EMAIL_KIND,
        jobKey: key,
        lastTry,
      });
      await refusals.pass(error);
      await refusals.finish();
      await markNotSent(db, token, null);
    }
    await forgetToken(db, key, { invitationId, sendId });
  };
}

const BatchPayload = z.object({
  batchId: z.string().min(1),
  invitations: z.array(Payload),
});

/**
 * One outbox row holds a batch of an import's invitations: one step per
 * person, so a retry after a failure emails only the people not yet reached.
 * Someone whose email Gmail still refuses at the last try shows as not sent.
 */
export function sendInvitationBatch(send: Send = sendEmails): Handler {
  return async ({ payload, step, db, lastTry }) => {
    const { batchId, invitations: batch } = BatchPayload.parse(payload);
    // One job key for the whole batch, so Gmail's failure notices are checked
    // once for it and not once for every person.
    const jobKey = `${INVITE_BATCH_KIND}:${batchId}`;
    const refusals = new Refusals(db, {
      kind: INVITE_EMAIL_KIND,
      jobKey,
      lastTry,
    });
    const refused: string[] = [];
    for (const { invitationId, token } of batch) {
      if (!token) continue;
      try {
        await step(emailStep(invitationId), () =>
          emailInvitation(db, send, jobKey, { invitationId, token }),
        );
      } catch (error) {
        await refusals.pass(error);
        refused.push(token);
      }
    }
    await refusals.finish();
    for (const token of refused) await markNotSent(db, token, null);
    await db
      .update(outbox)
      .set({
        payload: {
          batchId,
          invitations: batch.map(({ invitationId, sendId }) => ({
            invitationId,
            sendId,
          })),
        },
      })
      .where(
        and(
          eq(outbox.kind, INVITE_BATCH_KIND),
          sql`${outbox.payload}->>'batchId' = ${batchId}`,
        ),
      );
  };
}

const OpenPayload = z.object({ due: z.iso.datetime() });

/**
 * The moment held invitations are due. Their own rows send them, after this
 * one in the same delivery. QStash's clock can be a moment ahead, and one that
 * looked too early would leave them until the daily sweep, so it waits.
 */
export function openInvitations(
  sleep: (ms: number) => Promise<void> = pause,
): Handler {
  return async ({ payload }) => {
    const { due } = OpenPayload.parse(payload);
    const early = new Date(due).getTime() - now().getTime();
    if (early > 0) await sleep(early);
  };
}

async function inviterName(db: Database, id: string | null): Promise<string> {
  if (!id) return "A chapter officer";
  const [inviter] = await db
    .select(memberNameColumns)
    .from(members)
    .where(eq(members.id, id));
  return inviter ? memberName(inviter) : "A chapter officer";
}

/** Once sent, the token stays only as a hash in the invitation. */
async function forgetToken(
  db: Database,
  key: string,
  payload: { invitationId: string; sendId: string },
) {
  await db.update(outbox).set({ payload }).where(eq(outbox.key, key));
}
