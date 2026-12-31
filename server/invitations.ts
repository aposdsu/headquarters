import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  min,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterDayStart, formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  emailSends,
  invitations,
  members,
  outbox,
  scheduledJob,
} from "./db/schema.ts";
import { queueSideEffect } from "./jobs/outbox.ts";
import { appUrl, getQStash, type QStashClient } from "./jobs/qstash.ts";
import { scheduleJob } from "./jobs/schedule.ts";
import { memberName, memberNameColumns } from "./members/name.ts";

// Invitations to join HQ. A member's link holds a random token; only its hash
// is stored, so reading the table never gives anyone a working link.

/** The outbox kind of the email that carries a link. */
export const INVITE_EMAIL_KIND = "invite-email";

/** The outbox kind of a batch of invitation emails, from an import. */
export const INVITE_BATCH_KIND = "invite-email-batch";

/** How many invitations one batch row holds. */
export const INVITE_BATCH_SIZE = 25;

/** How long a link works. */
export const INVITATION_DAYS = 7;
const DAYS_MS = INVITATION_DAYS * 24 * 60 * 60 * 1000;

export type InvitationState =
  /** Its email hasn't gone yet, and goes by itself. */
  | "going-out"
  /** Sent, and not accepted yet. */
  | "waiting"
  | "accepted"
  | "bouncing"
  | "expired"
  | "no-email"
  /** Made by an import or an update, and not sent until someone chooses. */
  | "held"
  /** Its email couldn't go out, and nothing is waiting to: send it again. */
  | "not-sent";

export type NotSentReason = NonNullable<
  typeof invitations.$inferSelect.notSentReason
>;

export type InvitationRow = {
  id: string;
  memberId: string;
  name: string;
  email: string | null;
  state: InvitationState;
  /** Why it wasn't sent, when it wasn't and HQ knows. */
  notSentReason: NotSentReason | null;
  /** When this person was invited or imported. */
  createdAt: Date;
  /**
   * When the email went out, or was due while it's going out, which an import
   * can set ahead.
   */
  sentAt: Date;
  /** Says nothing while it's going out: the days start when the email goes. */
  expiresAt: Date;
  acceptedAt: Date | null;
  /** When the email was reported undelivered, while it still bounces. */
  bouncedAt: Date | null;
};

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** A new link's token, and the hash to store for it. */
export function newInvitationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hash(token) };
}

/** The page a link opens. */
export const invitationLink = (token: string) => appUrl(`/invite/${token}`);

/** When a link sent at `from` stops working. */
export function invitationExpiry(from: Date): Date {
  return new Date(from.getTime() + DAYS_MS);
}

/**
 * What an import or an update makes for someone it hasn't invited: a record
 * with no email going out and nothing booked. Someone who can invite sends it
 * (`sendHeldInvitations`, or one at a time).
 */
export function heldInvitation(actorId: string | null) {
  const sentAt = now();
  return {
    sentAt,
    expiresAt: sentAt,
    notSentReason: "held" as const,
    invitedByMemberId: actorId,
  };
}

const heldWhere = and(
  eq(invitations.notSentReason, "held"),
  lte(invitations.expiresAt, invitations.sentAt),
  isNull(invitations.acceptedAt),
  isNull(members.removedAt),
);

/**
 * Sends every held invitation whose person has a good email, a batch of
 * emails at a time. One that was sent meanwhile isn't held any more, so a
 * second call sends nothing.
 */
export async function sendHeld(tx: Database, actorId: string) {
  const held = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    .where(
      and(heldWhere, isNotNull(members.email), isNull(members.emailBouncedAt)),
    )
    .for("update", { of: invitations });
  const toEmail: { invitationId: string; sendId: string; token: string }[] = [];
  for (const { id } of held) {
    const { token, columns } = newLink(actorId);
    await tx.update(invitations).set(columns).where(eq(invitations.id, id));
    toEmail.push({ invitationId: id, sendId: randomUUID(), token });
  }
  const batchId = randomUUID();
  for (let n = 0; n * INVITE_BATCH_SIZE < toEmail.length; n++) {
    await queueSideEffect(tx, {
      key: `${INVITE_BATCH_KIND}:${batchId}:${n}`,
      kind: INVITE_BATCH_KIND,
      payload: {
        batchId: `${batchId}:${n}`,
        invitations: toEmail.slice(
          n * INVITE_BATCH_SIZE,
          (n + 1) * INVITE_BATCH_SIZE,
        ),
      },
    });
  }
  const [left] = await tx
    .select({ n: count() })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    .where(and(heldWhere, isNull(members.email)));
  return { sent: toEmail.length, withoutEmail: left?.n ?? 0 };
}

export const notSent = (row: { sentAt: Date; expiresAt: Date }) =>
  row.expiresAt <= row.sentAt;

function stateOf(row: {
  goingOut: boolean;
  notSentReason: NotSentReason | null;
  acceptedAt: Date | null;
  bouncedAt: Date | null;
  sentAt: Date;
  expiresAt: Date;
  email: string | null;
}): InvitationState {
  if (row.acceptedAt) return "accepted";
  // Imported without an email: nobody is contacted until one is added.
  if (!row.email) return "no-email";
  if (row.bouncedAt) return "bouncing";
  if (notSent(row)) return row.notSentReason === "held" ? "held" : "not-sent";
  if (row.goingOut) return "going-out";
  // Its link goes on working, in case it did arrive.
  if (row.notSentReason === "not-delivered") return "not-sent";
  return row.expiresAt <= now() ? "expired" : "waiting";
}

const ORDER: Record<InvitationState, number> = {
  bouncing: 0,
  "not-sent": 1,
  expired: 2,
  "no-email": 3,
  held: 4,
  "going-out": 5,
  waiting: 6,
  accepted: 7,
};

/** Every invitation: bouncing first, then not sent, expired, no email, going out, waiting and accepted, each newest first. */
export async function listInvitations(db: Database): Promise<InvitationRow[]> {
  // Read first, so one that goes in between is still listed as going out.
  const emails = await db
    .select({
      kind: outbox.kind,
      payload: outbox.payload,
      doneSteps: outbox.doneSteps,
    })
    .from(outbox)
    .where(
      and(
        isNull(outbox.doneAt),
        inArray(outbox.kind, [INVITE_EMAIL_KIND, INVITE_BATCH_KIND]),
      ),
    );
  const goingOut = new Set(
    emails.flatMap(linksToSend).map((link) => link.tokenHash),
  );
  const rows = await db
    .select({
      id: invitations.id,
      memberId: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
      bouncedAt: members.emailBouncedAt,
      createdAt: invitations.createdAt,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt,
      notSentReason: invitations.notSentReason,
      tokenHash: invitations.tokenHash,
    })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    // Someone removed from the chapter is on the Removed tab instead.
    .where(isNull(members.removedAt))
    .orderBy(desc(invitations.sentAt));
  return rows
    .map((r) => {
      const state = stateOf({ ...r, goingOut: goingOut.has(r.tokenHash) });
      return {
        id: r.id,
        memberId: r.memberId,
        name: memberName(r),
        email: r.email,
        state,
        notSentReason:
          state === "held"
            ? null
            : notSent(r) || state === "not-sent"
              ? r.notSentReason
              : null,
        createdAt: r.createdAt,
        sentAt: r.sentAt,
        expiresAt: r.expiresAt,
        acceptedAt: r.acceptedAt,
        bouncedAt: r.acceptedAt ? null : r.bouncedAt,
      };
    })
    .sort((a, b) => ORDER[a.state] - ORDER[b.state]);
}

/**
 * The invitation a link belongs to, only while that exact link works: not
 * replaced by a newer one, not expired, not accepted.
 */
export async function findInvitationByToken(
  db: Database,
  token: string,
): Promise<{
  id: string;
  memberId: string;
  sentAt: Date;
  expiresAt: Date;
} | null> {
  const [row] = await db
    .select({
      id: invitations.id,
      memberId: invitations.memberId,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(
      and(
        eq(invitations.tokenHash, hash(token)),
        isNull(invitations.acceptedAt),
        sql`${invitations.expiresAt} > ${now()}`,
      ),
    );
  return row ?? null;
}

/** Marks an invitation as not sent: its link has no time left to work. */
const notSentBecause = (reason: NotSentReason | null) => ({
  expiresAt: sql`${invitations.sentAt}`,
  notSentReason: reason,
});

/** The invitation a queued email's link belongs to, expired or not, until it's accepted. */
export async function invitationToSend(db: Database, token: string) {
  const [row] = await db
    .select({
      id: invitations.id,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(
      and(
        eq(invitations.tokenHash, hash(token)),
        isNull(invitations.acceptedAt),
      ),
    );
  return row ?? null;
}

/** Its email's turn came and couldn't go out, so the list says so, and why. */
export async function markNotSent(
  db: Database,
  token: string,
  reason: NotSentReason | null,
) {
  await db
    .update(invitations)
    .set(notSentBecause(reason))
    .where(
      and(
        eq(invitations.tokenHash, hash(token)),
        isNull(invitations.acceptedAt),
      ),
    );
}

type Link = { invitationId: string; token?: string };
type EmailRow = Pick<
  typeof outbox.$inferSelect,
  "kind" | "payload" | "doneSteps"
>;

/** The links an outbox row still has to email. */
function linksToSend({ kind, payload, doneSteps }: EmailRow) {
  const links =
    kind === INVITE_BATCH_KIND
      ? (payload as { invitations: Link[] }).invitations
      : [payload as Link];
  return links.flatMap(({ invitationId, token }) =>
    token === undefined || doneSteps.includes(emailStep(invitationId))
      ? []
      : [{ invitationId, tokenHash: hash(token) }],
  );
}

/** The emails still in the outbox that carry an invitation's current link. */
async function waitingCopies(
  db: Database,
  invitation: { id: string; tokenHash: string },
) {
  // Locked, so a delivery starting now reads what the caller saves.
  const rows = await db
    .select({
      kind: outbox.kind,
      payload: outbox.payload,
      doneSteps: outbox.doneSteps,
    })
    .from(outbox)
    .where(and(isNull(outbox.doneAt), hasInvitation(invitation.id)))
    .for("update");
  return rows.filter((row) =>
    linksToSend(row).some(
      (l) =>
        l.invitationId === invitation.id &&
        l.tokenHash === invitation.tokenHash,
    ),
  );
}

/** Whether an invitation's email hasn't gone yet and goes by itself. */
export async function isGoingOut(
  db: Database,
  invitation: { id: string; tokenHash: string; sentAt: Date; expiresAt: Date },
): Promise<boolean> {
  return (
    !notSent(invitation) && (await waitingCopies(db, invitation)).length > 0
  );
}

/**
 * Gives a link its days as its email goes out, and answers when they end, or
 * null for a link that was replaced or used. Saved before the email is handed
 * to Gmail, so the link works however long Gmail's answer takes, or if it's
 * lost.
 */
export async function startDays(
  db: Database,
  token: string,
): Promise<Date | null> {
  const [row] = await db
    .update(invitations)
    .set({ expiresAt: invitationExpiry(now()) })
    .where(
      and(
        eq(invitations.tokenHash, hash(token)),
        isNull(invitations.acceptedAt),
      ),
    )
    .returning({ expiresAt: invitations.expiresAt });
  return row?.expiresAt ?? null;
}

/** The header an invitation's email carries, with what says which link is in it. */
export const INVITATION_HEADER = "X-HQ-Invitation";
export const invitationMark = (token: string) =>
  ({
    name: INVITATION_HEADER,
    value: hash(token),
  }) as const;

/** Two servers' clocks can differ by this much. */
const CLOCKS_DIFFER_MS = 60 * 1000;

/**
 * For a notice that an invitation's email, sent at `sentAt`, didn't arrive:
 * it's listed as not sent, so an officer sends it again. Only while that link
 * is the current one, nobody has joined with it, and no later email had it.
 */
export async function markNotDelivered(
  db: Database,
  { mark, sentAt }: { mark: string; sentAt: Date },
): Promise<void> {
  await db
    .update(invitations)
    .set({ notSentReason: "not-delivered" })
    .where(
      and(
        eq(invitations.tokenHash, mark),
        isNull(invitations.acceptedAt),
        gt(invitations.expiresAt, invitations.sentAt),
        lte(invitations.sentAt, new Date(sentAt.getTime() + CLOCKS_DIFFER_MS)),
      ),
    );
}

/** Its email went out: it's listed with the day its days started. */
export async function markSent(db: Database, token: string, expiresAt: Date) {
  await db
    .update(invitations)
    .set({
      sentAt: new Date(expiresAt.getTime() - DAYS_MS),
      // One before it that didn't arrive no longer counts.
      notSentReason: null,
    })
    .where(eq(invitations.tokenHash, hash(token)));
}

/**
 * Whether an invitation may have reached this address: a delivery has picked
 * its email up, sending one there was tried, even without an answer, or its
 * time has come and none is waiting in the outbox. One Gmail refused for being
 * over its limit didn't, and neither did one marked as not sent.
 *
 * Its emails stay locked until the caller's transaction ends, so no delivery
 * starts on one between this answer and what's done with it.
 */
export async function invitationMayHaveReached(
  tx: Database,
  invitation: { id: string; sentAt: Date; expiresAt: Date },
  address: string,
): Promise<boolean> {
  const due = invitation.sentAt <= now();
  const rows = await tx
    .select({ claimedUntil: outbox.claimedUntil })
    .from(outbox)
    .where(and(isNull(outbox.doneAt), hasInvitation(invitation.id)))
    .for("update");
  if (due && rows.some((r) => r.claimedUntil)) return true;
  const [tried] = await tx
    .select({ id: emailSends.id })
    .from(emailSends)
    .where(
      and(
        eq(emailSends.kind, INVITE_EMAIL_KIND),
        eq(emailSends.address, address.toLowerCase()),
        or(isNotNull(emailSends.sentAt), isNull(emailSends.heldUntil)),
      ),
    )
    .limit(1);
  if (tried) return true;
  return due && !notSent(invitation) && rows.length === 0;
}

/**
 * For an address saved by an officer who can't send invitations. An email
 * still waiting goes to it, with a new link when the old one may have reached
 * the address before (`reached`). With none waiting, the link stops working:
 * the list says the invitation wasn't sent, or, for the same address after a
 * bounce, that it has expired, since it did go out.
 */
export async function keepOrReplaceLink(
  tx: Database,
  invitation: { id: string; tokenHash: string; sentAt: Date; expiresAt: Date },
  {
    reached,
    from,
  }: { reached: boolean; from: "no-email" | "same" | "other-address" },
) {
  if (notSent(invitation)) return;
  const waiting = (await waitingCopies(tx, invitation)).length > 0;
  if (waiting && !reached) return;
  const { token, tokenHash } = newInvitationToken();
  const due = invitation.sentAt <= now();
  await tx
    .update(invitations)
    .set({
      tokenHash,
      ...(!waiting &&
        (from === "same" && due
          ? { expiresAt: now() }
          : notSentBecause(
              from === "other-address"
                ? "email-changed"
                : // Only once its day has come is that why it didn't go.
                  from === "no-email" && due
                  ? "no-email"
                  : null,
            ))),
    })
    .where(eq(invitations.id, invitation.id));
  // The email that was waiting carries the old link, so it sends nothing now.
  if (waiting) await queueInvitationEmail(tx, invitation.id, token);
}

/** The step of a batch's row that emails one person. */
export const emailStep = (invitationId: string) => `email:${invitationId}`;

/** The outbox rows that carry this invitation's link, one of its own or an import's batch. */
export const hasInvitation = (invitationId: string) =>
  or(
    and(
      eq(outbox.kind, INVITE_EMAIL_KIND),
      sql`${outbox.payload}->>'invitationId' = ${invitationId}`,
    ),
    and(
      eq(outbox.kind, INVITE_BATCH_KIND),
      sql`${outbox.payload}->'invitations' @> ${JSON.stringify([{ invitationId }])}::jsonb`,
    ),
  );

/** What a link's page shows: the form to accept, or why it can't be used. */
export type InvitationLink =
  | { state: "open"; memberId: string; email: string }
  | { state: "used" | "expired" };

/**
 * The state of a link. A link nobody knows, such as one a newer link
 * replaced, reads as expired.
 */
export async function readInvitationLink(
  db: Database,
  token: string,
): Promise<InvitationLink> {
  const [row] = await db
    .select({
      memberId: members.id,
      email: members.email,
      accountId: members.accountId,
      acceptedAt: invitations.acceptedAt,
      expiresAt: invitations.expiresAt,
      removedAt: members.removedAt,
    })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    .where(eq(invitations.tokenHash, hash(token)));
  if (row?.acceptedAt || row?.accountId) return { state: "used" };
  // Someone removed from the chapter before accepting can't join with it.
  if (!row?.email || row.expiresAt <= now() || row.removedAt) {
    return { state: "expired" };
  }
  return { state: "open", memberId: row.memberId, email: row.email };
}

export type EmailOwner = {
  id: string;
  name: string;
  /** Their invitation, while they haven't accepted it. */
  invitationId: string | null;
};

/**
 * Who has this address (whatever its letter case), and their invitation while
 * it isn't accepted.
 */
export async function emailOwner(
  db: Database,
  address: string,
): Promise<EmailOwner | null> {
  const [owner] = await db
    .select({
      ...memberNameColumns,
      id: members.id,
      invitationId: invitations.id,
      acceptedAt: invitations.acceptedAt,
    })
    .from(members)
    .leftJoin(invitations, eq(invitations.memberId, members.id))
    .where(sql`lower(${members.email}) = lower(${address})`);
  if (!owner) return null;
  return {
    id: owner.id,
    name: memberName(owner),
    invitationId: owner.acceptedAt ? null : owner.invitationId,
  };
}

/** Queues the email for a link just made: ids and the one-time token, which the handler forgets once it's sent. */
export async function queueInvitationEmail(
  tx: Database,
  invitationId: string,
  token: string,
) {
  const sendId = randomUUID();
  await queueSideEffect(tx, {
    key: `${INVITE_EMAIL_KIND}:${invitationId}:${sendId}`,
    kind: INVITE_EMAIL_KIND,
    payload: { invitationId, sendId, token },
  });
}

/**
 * What a new link sets on its invitation, and the token it holds. `actorId` is null when no member
 * made it: the recovery command did.
 */
export function newLink(actorId: string | null, sentAt = now()) {
  const { token, tokenHash } = newInvitationToken();
  return {
    token,
    columns: {
      tokenHash,
      sentAt,
      expiresAt: invitationExpiry(sentAt),
      invitedByMemberId: actorId,
      notSentReason: null,
    },
  };
}

/** Replaces an invitation's link, so the old one stops working, and queues the email. */
export async function sendAgain(
  tx: Database,
  invitationId: string,
  actorId: string,
) {
  const { token, columns } = newLink(actorId);
  await tx
    .update(invitations)
    .set(columns)
    .where(eq(invitations.id, invitationId));
  await queueInvitationEmail(tx, invitationId, token);
}
