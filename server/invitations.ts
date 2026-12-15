import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { invitations, members } from "./db/schema.ts";
import { appUrl } from "./jobs/qstash.ts";
import { memberName, memberNameColumns } from "./members/name.ts";

// Invitations to join HQ. A member's link holds a random token; only its hash
// is stored, so reading the table never gives anyone a working link.

/** The outbox kind of the email that carries a link. */
export const INVITE_EMAIL_KIND = "invite-email";

/** How long a link works. */
export const INVITATION_DAYS = 7;

export type InvitationState = "waiting" | "accepted" | "bouncing" | "expired";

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
}): InvitationState {
  if (row.acceptedAt) return "accepted";
  if (row.bouncedAt) return "bouncing";
  return row.expiresAt <= now() ? "expired" : "waiting";
}

const ORDER: Record<InvitationState, number> = {
  bouncing: 0,
  expired: 1,
  waiting: 2,
  accepted: 3,
};

/** Every invitation: bouncing first, then expired, waiting and accepted, each newest first. */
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
