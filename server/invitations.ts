import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { invitations, members } from "./db/schema.ts";
import { queueSideEffect } from "./jobs/outbox.ts";
import { appUrl } from "./jobs/qstash.ts";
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

export type InvitationState =
  "waiting" | "accepted" | "bouncing" | "expired" | "no-email";

export type InvitationRow = {
  id: string;
  memberId: string;
  name: string;
  email: string | null;
  state: InvitationState;
  sentAt: Date;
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
  return new Date(from.getTime() + INVITATION_DAYS * 24 * 60 * 60 * 1000);
}

function stateOf(row: {
  acceptedAt: Date | null;
  bouncedAt: Date | null;
  expiresAt: Date;
  email: string | null;
}): InvitationState {
  if (row.acceptedAt) return "accepted";
  // Imported without an email: nobody is contacted until one is added.
  if (!row.email) return "no-email";
  if (row.bouncedAt) return "bouncing";
  return row.expiresAt <= now() ? "expired" : "waiting";
}

const ORDER: Record<InvitationState, number> = {
  bouncing: 0,
  expired: 1,
  "no-email": 2,
  waiting: 3,
  accepted: 4,
};

/** Every invitation: bouncing first, then expired, no email, waiting and accepted, each newest first. */
export async function listInvitations(db: Database): Promise<InvitationRow[]> {
  const rows = await db
    .select({
      id: invitations.id,
      memberId: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
      bouncedAt: members.emailBouncedAt,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt,
    })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    // Someone removed from the chapter is on the Removed tab instead.
    .where(isNull(members.removedAt))
    .orderBy(desc(invitations.sentAt));
  return rows
    .map((r) => ({
      id: r.id,
      memberId: r.memberId,
      name: memberName(r),
      email: r.email,
      state: stateOf(r),
      sentAt: r.sentAt,
      expiresAt: r.expiresAt,
      acceptedAt: r.acceptedAt,
      bouncedAt: r.acceptedAt ? null : r.bouncedAt,
    }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state]);
}

/**
 * The invitation a link belongs to, only while that exact link works: not
 * replaced by a newer one, not expired, not accepted.
 */
export async function findInvitationByToken(
  db: Database,
  token: string,
): Promise<{ id: string; memberId: string; expiresAt: Date } | null> {
  const [row] = await db
    .select({
      id: invitations.id,
      memberId: invitations.memberId,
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

/** What a new link sets on its invitation, and the token it holds. */
export function newLink(actorId: string) {
  const { token, tokenHash } = newInvitationToken();
  const sentAt = now();
  return {
    token,
    columns: {
      tokenHash,
      sentAt,
      expiresAt: invitationExpiry(sentAt),
      invitedByMemberId: actorId,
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
