import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, like, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { maskEmail } from "../lib/sign-in.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  members,
  invitations,
  outbox,
  signInMethods,
  verifications,
} from "./db/schema.ts";
import { escapeHtml, sendEmails, type Email } from "./email/send.ts";
import { SIGN_IN_PROVIDER } from "./google/sign-in.ts";
import { invitationMayHaveReached } from "./invitations.ts";
import { queueSideEffect, Waiting, type Handler } from "./jobs/outbox.ts";
import { appUrl } from "./jobs/qstash.ts";
import {
  memberName,
  memberNameColumns,
  shownFirstName,
} from "./members/name.ts";

// Changing a member's sign-in email, which is also their contact email. The
// new address only takes over once someone opens the link sent to it, so a
// typo or a stolen session can't move the account to an address its owner
// doesn't hold. A waiting change is one row of Better Auth's verification
// table per member, holding the new address and the hash of the link's token.

/** A new sign-in email, as the forms ask for it. */
export const newEmailInput = z
  .string()
  .trim()
  .max(254, "Enter an email address, like name@example.com.")
  .pipe(z.email("Enter an email address, like name@example.com."));

/** How long a link works, like an invitation's. */
export const EMAIL_CHANGE_DAYS = 7;

export const CONFIRM_KIND = "email-change-confirm";
export const NOTICE_KIND = "email-change-notice";
export const CHANGED_KIND = "email-changed";
export const INVITATION_MOVED_KIND = "invitation-moved";

const PREFIX = "email-change:";

const Stored = z.object({
  email: z.string(),
  tokenHash: z.string(),
  requestedByMemberId: z.uuid(),
  sentAt: z.iso.datetime(),
});

export type PendingEmailChange = {
  email: string;
  sentAt: Date;
  expiresAt: Date;
  requestedByMemberId: string;
};

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

const confirmLink = (token: string) => appUrl(`/confirm-email/${token}`);

function read(row: { value: string; expiresAt: Date }): PendingEmailChange {
  const stored = Stored.parse(JSON.parse(row.value));
  return {
    email: stored.email,
    sentAt: new Date(stored.sentAt),
    expiresAt: row.expiresAt,
    requestedByMemberId: stored.requestedByMemberId,
  };
}

/** The change waiting for the member to confirm, while its link still works. `lock` holds it for the caller's transaction. */
export async function getPendingEmailChange(
  db: Database,
  memberId: string,
  { lock = false } = {},
): Promise<PendingEmailChange | null> {
  const query = db
    .select({ value: verifications.value, expiresAt: verifications.expiresAt })
    .from(verifications)
    .where(eq(verifications.identifier, PREFIX + memberId));
  const [row] = await (lock ? query.for("update") : query);
  return row && row.expiresAt > now() ? read(row) : null;
}

/** The address a member's change is to, even once its link has expired. */
export async function pendingEmailOf(
  db: Database,
  memberId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ value: verifications.value, expiresAt: verifications.expiresAt })
    .from(verifications)
    .where(eq(verifications.identifier, PREFIX + memberId));
  return row ? read(row).email : null;
}

/** Whether another account or member already uses the address, in any letter case. */
export async function addressTaken(
  db: Database,
  email: string,
  memberId: string,
): Promise<boolean> {
  const lower = email.toLowerCase();
  const [member] = await db
    .select({ accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  const [taken] = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(sql`lower(${members.email}) = ${lower}`, ne(members.id, memberId)),
    );
  if (taken) return true;
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        sql`lower(${accounts.email}) = ${lower}`,
        member?.accountId ? ne(accounts.id, member.accountId) : undefined,
      ),
    );
  return Boolean(account);
}

/**
 * Puts the address a member signs in with back on their record, when the two
 * have come apart. It was confirmed when they joined or changed it, so it
 * needs no link. Drops a change waiting on one.
 */
export async function matchRecordToSignIn(
  tx: Database,
  memberId: string,
  email: string,
) {
  await cancelEmailChange(tx, memberId);
  await tx
    .update(members)
    .set({ email, emailBouncedAt: null, emailWorkingSince: null })
    .where(eq(members.id, memberId));
}

/** Whether the member's account has Google sign-in connected. */
export async function hasGoogleSignIn(
  db: Database,
  accountId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: signInMethods.id })
    .from(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, accountId),
        eq(signInMethods.providerId, SIGN_IN_PROVIDER),
      ),
    );
  return Boolean(row);
}

/**
 * Starts (or replaces) the member's waiting change and emails the link to the
 * new address. A change an officer asked for also tells the old address at
 * once. Any earlier link stops working. The caller checks who may ask and
 * that the address is free.
 */
export async function startEmailChange(
  tx: Database,
  input: { memberId: string; email: string; byMemberId: string },
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const sentAt = now();
  const value = JSON.stringify({
    email: input.email,
    tokenHash: hash(token),
    requestedByMemberId: input.byMemberId,
    sentAt: sentAt.toISOString(),
  });
  const expiresAt = expiryFrom(sentAt);
  await tx
    .delete(verifications)
    .where(eq(verifications.identifier, PREFIX + input.memberId));
  await tx.insert(verifications).values({
    id: crypto.randomUUID(),
    identifier: PREFIX + input.memberId,
    value,
    expiresAt,
    createdAt: sentAt,
    updatedAt: sentAt,
  });
  const sendId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${CONFIRM_KIND}:${input.memberId}:${sendId}`,
    kind: CONFIRM_KIND,
    payload: {
      memberId: input.memberId,
      sendId,
      email: input.email,
      url: confirmLink(token),
    },
  });
  if (input.byMemberId !== input.memberId) {
    const [old] = await tx
      .select({ email: accounts.email })
      .from(members)
      .innerJoin(accounts, eq(accounts.id, members.accountId))
      .where(eq(members.id, input.memberId));
    // The old address goes in the payload: once the change is confirmed the
    // member's records hold only the new one.
    await queueSideEffect(tx, {
      key: `${NOTICE_KIND}:${input.memberId}:${sendId}`,
      kind: NOTICE_KIND,
      payload: {
        memberId: input.memberId,
        sendId,
        byMemberId: input.byMemberId,
        oldEmail: old?.email,
        newEmail: input.email,
      },
    });
  }
}

/** When a link sent at `sentAt` stops working. */
const expiryFrom = (sentAt: Date) =>
  new Date(sentAt.getTime() + EMAIL_CHANGE_DAYS * 24 * 60 * 60 * 1000);

/**
 * Sends a waiting change's link again with a new token and a fresh 7 days, so
 * the earlier link stops working. `pending` is the change as the caller locked
 * it, and `byMemberId` who it belongs to from now on.
 */
export async function resendEmailChange(
  tx: Database,
  memberId: string,
  pending: PendingEmailChange,
  byMemberId: string,
): Promise<PendingEmailChange> {
  const token = randomBytes(32).toString("base64url");
  const sentAt = now();
  await tx
    .update(verifications)
    .set({
      value: JSON.stringify({
        email: pending.email,
        tokenHash: hash(token),
        requestedByMemberId: byMemberId,
        sentAt: sentAt.toISOString(),
      }),
      expiresAt: expiryFrom(sentAt),
      updatedAt: sentAt,
    })
    .where(eq(verifications.identifier, PREFIX + memberId));
  const sendId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${CONFIRM_KIND}:${memberId}:${sendId}`,
    kind: CONFIRM_KIND,
    payload: {
      memberId,
      sendId,
      email: pending.email,
      url: confirmLink(token),
    },
  });
  return {
    ...pending,
    requestedByMemberId: byMemberId,
    sentAt,
    expiresAt: expiryFrom(sentAt),
  };
}

/** The addresses other current members are changing to, while the link they were sent works. */
export async function pendingEmailsBut(
  db: Database,
  memberId: string,
): Promise<string[]> {
  const rows = await db
    .select({ value: verifications.value, expiresAt: verifications.expiresAt })
    .from(verifications)
    .innerJoin(
      members,
      eq(verifications.identifier, sql`${PREFIX}::text || ${members.id}::text`),
    )
    .where(
      and(
        ne(members.id, memberId),
        isNull(members.removedAt),
        gt(verifications.expiresAt, now()),
      ),
    );
  return rows.map((r) => read(r).email);
}

/** Drops the member's waiting change; true when there was one. */
export async function cancelEmailChange(
  tx: Database,
  memberId: string,
): Promise<boolean> {
  const removed = await tx
    .delete(verifications)
    .where(eq(verifications.identifier, PREFIX + memberId))
    .returning({ id: verifications.id });
  return removed.length > 0;
}

/**
 * The waiting change a link's token belongs to, locked for the caller's
 * transaction, or null for a token that's unknown, replaced or expired.
 */
export async function findEmailChangeByToken(
  db: Database,
  token: string,
): Promise<(PendingEmailChange & { memberId: string }) | null> {
  // ponytail: reads the token hash out of the JSON, a scan of the
  // verification table, which holds only short-lived rows.
  const [row] = await db
    .select({
      identifier: verifications.identifier,
      value: verifications.value,
      expiresAt: verifications.expiresAt,
    })
    .from(verifications)
    .where(
      and(
        like(verifications.identifier, `${PREFIX}%`),
        sql`(${verifications.value})::jsonb->>'tokenHash' = ${hash(token)}`,
      ),
    )
    .for("update");
  if (!row || row.expiresAt <= now()) return null;
  return { ...read(row), memberId: row.identifier.slice(PREFIX.length) };
}

// The emails: the link to confirm the new address, and the notices to the old one.

const Confirm = z.object({
  memberId: z.uuid(),
  sendId: z.uuid(),
  // The address the link goes to, as the row was queued.
  email: z.string(),
  // The link, holding the one-time token. Gone from the row once sent.
  url: z.url().optional(),
});

const Notice = z.object({
  memberId: z.uuid(),
  sendId: z.uuid(),
  byMemberId: z.uuid(),
  oldEmail: z.string().optional(),
  newEmail: z.string(),
});

const Changed = z.object({
  memberId: z.uuid(),
  confirmId: z.uuid(),
  oldEmail: z.string(),
  newEmail: z.string(),
});

/** Who an email is to: their names, account and current sign-in email. */
async function recipient(db: Database, memberId: string) {
  const [row] = await db
    .select({
      ...memberNameColumns,
      accountId: members.accountId,
      current: accounts.email,
    })
    .from(members)
    .leftJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  return row
    ? {
        first: shownFirstName(row),
        name: memberName(row),
        accountId: row.accountId,
        current: row.current,
      }
    : null;
}

const paragraphs = (lines: string[]) =>
  lines.map((p) => `<p>${escapeHtml(p)}</p>`).join("\n");

export function sendConfirmEmail(send = sendEmails): Handler {
  return async ({ payload, db }) => {
    const { memberId, sendId, email: address, url } = Confirm.parse(payload);
    if (!url) return;
    const key = `${CONFIRM_KIND}:${memberId}:${sendId}`;
    const token = url.slice(url.lastIndexOf("/") + 1);
    const pending = await db.transaction((tx) =>
      findEmailChangeByToken(tx, token),
    );
    // Replaced, cancelled or already confirmed: the link no longer works.
    const member = pending && (await recipient(db, memberId));
    if (pending && member) {
      const settings = await getChapterSettings(db);
      const app = appName(settings);
      const byOfficer = pending.requestedByMemberId !== memberId;
      const officer = byOfficer
        ? (await recipient(db, pending.requestedByMemberId))?.name
        : null;
      const google =
        byOfficer &&
        member.accountId !== null &&
        (await hasGoogleSignIn(db, member.accountId));
      const email = confirmEmail({
        app,
        name: member.name,
        firstName: member.first,
        address: pending.email,
        current: member.current,
        officer,
        googleEnds: google,
        until: formatChapterTime(
          pending.expiresAt,
          settings.timeZone,
          "EEE, MMM d",
        ),
        url,
      });
      await send({ db, jobKey: key, emails: [email] });
    }
    // Once sent, the token stays only as a hash in the waiting change.
    await db
      .update(outbox)
      .set({ payload: { memberId, sendId, email: address } })
      .where(eq(outbox.key, key));
  };
}

export function sendNoticeEmail(send = sendEmails): Handler {
  return async ({ payload, db }) => {
    const { memberId, sendId, byMemberId, oldEmail, newEmail } =
      Notice.parse(payload);
    const member = await recipient(db, memberId);
    if (!oldEmail || !member) return;
    const app = appName(await getChapterSettings(db));
    const officer =
      (await recipient(db, byMemberId))?.name ?? "A chapter officer";
    await send({
      db,
      jobKey: `${NOTICE_KIND}:${memberId}:${sendId}`,
      emails: [
        noticeEmail({
          app,
          name: member.name,
          firstName: member.first,
          address: oldEmail,
          officer,
          newEmail,
        }),
      ],
    });
  };
}

type InvitationMove = {
  invitationId: string;
  from: {
    email: string | null;
    bouncedAt: Date | null;
    sentAt: Date;
    expiresAt: Date;
  };
  newEmail: string;
};

/**
 * Whether the old address is told that an invitation now goes to another.
 * Nobody is when it hadn't gone out yet, bounced, or is going to the same
 * address again.
 */
export async function tellsOldAddress(
  tx: Database,
  { invitationId, from, newEmail }: InvitationMove,
): Promise<boolean> {
  return (
    from.email !== null &&
    !from.bouncedAt &&
    from.email.toLowerCase() !== newEmail.toLowerCase() &&
    (await invitationMayHaveReached(
      tx,
      { ...from, id: invitationId },
      from.email,
    ))
  );
}

/**
 * Queues the email telling an address that the invitation sent to it now goes
 * to another, and answers whether it did.
 */
export async function queueInvitationMoved(
  tx: Database,
  move: InvitationMove & { memberId: string; byMemberId: string },
): Promise<boolean> {
  const { memberId, byMemberId, from, newEmail } = move;
  if (!from.email || !(await tellsOldAddress(tx, move))) return false;
  // One still waiting says where it goes by the time it's sent, so this takes
  // its place.
  await tx.delete(outbox).where(
    and(
      eq(outbox.kind, INVITATION_MOVED_KIND),
      isNull(outbox.doneAt),
      // One being sent right now is left to finish.
      or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now())),
      sql`${outbox.payload}->>'memberId' = ${memberId}`,
      sql`lower(${outbox.payload}->>'oldEmail') = ${from.email.toLowerCase()}`,
    ),
  );
  const sendId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${INVITATION_MOVED_KIND}:${memberId}:${sendId}`,
    kind: INVITATION_MOVED_KIND,
    payload: { memberId, sendId, byMemberId, oldEmail: from.email, newEmail },
  });
  return true;
}

/**
 * Tells the old address when the new invitation goes out, so one held until HQ
 * opens holds this too, and says where it goes by then: nothing, when it's back
 * at the old address.
 */
export function sendInvitationMovedEmail(send = sendEmails): Handler {
  return async ({ payload, db }) => {
    const { memberId, sendId, byMemberId, oldEmail, newEmail } =
      Notice.parse(payload);
    const [invitation] = await db
      .select({ sentAt: invitations.sentAt, address: members.email })
      .from(invitations)
      .innerJoin(members, eq(members.id, invitations.memberId))
      .where(eq(invitations.memberId, memberId));
    if (invitation && invitation.sentAt > now()) {
      throw new Waiting(
        `Invitations wait until ${invitation.sentAt.toISOString()}.`,
      );
    }
    const address = invitation?.address ?? newEmail;
    if (address.toLowerCase() === oldEmail?.toLowerCase()) return;
    const member = await recipient(db, memberId);
    if (!oldEmail || !member) return;
    const app = appName(await getChapterSettings(db));
    const officer =
      (await recipient(db, byMemberId))?.name ?? "A chapter officer";
    await send({
      db,
      jobKey: `${INVITATION_MOVED_KIND}:${memberId}:${sendId}`,
      emails: [
        invitationMovedEmail({
          app,
          name: member.name,
          firstName: member.first,
          address: oldEmail,
          officer,
          newAddress: address,
        }),
      ],
    });
  };
}

/** Queues the email telling the old address the change went through. */
export async function queueChangedEmail(
  tx: Database,
  input: {
    memberId: string;
    oldEmail: string;
    newEmail: string;
  },
) {
  const confirmId = crypto.randomUUID();
  await queueSideEffect(tx, {
    key: `${CHANGED_KIND}:${input.memberId}:${confirmId}`,
    kind: CHANGED_KIND,
    payload: { ...input, confirmId },
  });
}

export function sendChangedEmail(send = sendEmails): Handler {
  return async ({ payload, db }) => {
    const { memberId, confirmId, oldEmail, newEmail } = Changed.parse(payload);
    const member = await recipient(db, memberId);
    if (!member) return;
    const app = appName(await getChapterSettings(db));
    await send({
      db,
      jobKey: `${CHANGED_KIND}:${memberId}:${confirmId}`,
      emails: [
        changedEmail({
          app,
          name: member.name,
          firstName: member.first,
          address: oldEmail,
          newEmail,
        }),
      ],
    });
  };
}

type Recipient = {
  app: string;
  name: string;
  firstName: string;
  address: string;
};

const OLD_ADDRESS_REASON =
  "This goes to your old address so a change you didn't ask for doesn't go unnoticed.";

/** The email to the new address, asking to confirm it. */
export function confirmEmail(
  input: Recipient & {
    /** The address they sign in with until they confirm. */
    current: string | null;
    /** The officer who asked; null when they asked themselves. */
    officer: string | null | undefined;
    /** Confirming disconnects Google sign-in. */
    googleEnds: boolean | null;
    until: string;
    url: string;
  },
): Email {
  const { app, officer, url } = input;
  const intro = officer
    ? `${officer} asked to change your ${app} sign-in email to this address. Confirm it to start using it.`
    : `You asked to change your ${app} sign-in email to this address. Confirm it to start using it.`;
  const lines = [`Hi ${input.firstName},`, intro];
  if (input.googleEnds) {
    lines.push(
      "Confirming disconnects Google sign-in, because a connected Google account must use your sign-in email. You can connect a Google account that uses this address afterwards.",
    );
  }
  const after = `This link works until ${input.until}. Until you open it, you sign in with ${input.current}. If you weren't expecting this email, you can ignore it.`;
  return {
    kind: CONFIRM_KIND,
    to: { name: input.name, address: input.address },
    subject: `Confirm your new email for ${app}`,
    text: `${lines.join("\n\n")}\n\nConfirm email: ${url}\n`,
    html: paragraphs(lines),
    action: { label: "Confirm email", url },
    footer: escapeHtml(after),
  };
}

/** The email to the old address, saying a change was asked for. */
export function noticeEmail(
  input: Recipient & { officer: string; newEmail: string },
): Email {
  const { app } = input;
  const lines = [
    `Hi ${input.firstName},`,
    `${input.officer} asked to change the email you sign in to ${app} with to ${maskEmail(input.newEmail)}.`,
    "Until the new address is confirmed, you still sign in with this one. If you didn't expect this, talk to an officer.",
  ];
  return {
    kind: NOTICE_KIND,
    to: { name: input.name, address: input.address },
    subject: `Your ${app} sign-in email is changing`,
    text: `${lines.join("\n\n")}\n`,
    html: paragraphs(lines),
    footer: escapeHtml(OLD_ADDRESS_REASON),
  };
}

/** The email to the old address, saying an invitation now goes elsewhere. */
export function invitationMovedEmail(
  input: Recipient & { officer: string; newAddress: string },
): Email {
  const { app } = input;
  const lines = [
    `Hi ${input.firstName},`,
    `${input.officer} changed where your invitation to join ${app} goes. It now goes to ${maskEmail(input.newAddress)}, and the link sent to this address no longer works.`,
    "If you didn't expect this, talk to an officer.",
  ];
  return {
    kind: INVITATION_MOVED_KIND,
    to: { name: input.name, address: input.address },
    subject: `Your ${app} invitation is going to a new address`,
    text: `${lines.join("\n\n")}\n`,
    html: paragraphs(lines),
    footer: escapeHtml(OLD_ADDRESS_REASON),
  };
}

/** The email to the old address, saying the change went through. */
export function changedEmail(input: Recipient & { newEmail: string }): Email {
  const { app } = input;
  const lines = [
    `Hi ${input.firstName},`,
    `Your ${app} sign-in email is now ${maskEmail(input.newEmail)}, and members see it as your contact email. You can't sign in with this address anymore.`,
    "If you didn't expect this, talk to an officer.",
  ];
  return {
    kind: CHANGED_KIND,
    to: { name: input.name, address: input.address },
    subject: `Your ${app} sign-in email changed`,
    text: `${lines.join("\n\n")}\n`,
    html: paragraphs(lines),
    footer: escapeHtml(OLD_ADDRESS_REASON),
  };
}
