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

/** The kind of the job for the moment held invitations are due. */
export const INVITATIONS_OPEN_KIND = "invitations-open";

/** How many invitations one batch row holds. */
export const INVITE_BATCH_SIZE = 25;

/**
 * The day HQ opens to the whole chapter. In production, invitations from an
 * import made before it wait until it starts, so officers can import everyone
 * and fix the list first. Inviting one person by hand doesn't wait.
 */
export const OPENING_DAY = "2027-01-01";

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

/** When an import's invitations go out: now, or once HQ opens. */
export async function importSendTime(
  db: Database,
): Promise<{ sentAt: Date; invitationsOn: string | null }> {
  const sentAt = now();
  if (process.env.VERCEL_ENV !== "production") {
    return { sentAt, invitationsOn: null };
  }
  const { timeZone } = await getChapterSettings(db);
  const opens = chapterDayStart(OPENING_DAY, timeZone);
  return opens > sentAt
    ? { sentAt: opens, invitationsOn: OPENING_DAY }
    : { sentAt, invitationsOn: null };
}

/** The moment and time zone a preview names, or null when nothing is held. */
export type HeldUntil = { at: string; timeZone: string } | null;

export async function heldUntil(db: Database): Promise<HeldUntil> {
  const { sentAt, invitationsOn } = await importSendTime(db);
  if (!invitationsOn) return null;
  const { timeZone } = await getChapterSettings(db);
  return { at: sentAt.toISOString(), timeZone };
}

/**
 * Gives the invitations held until `from` the send time an import would set
 * now, for when the chapter's time zone changes. One that wasn't sent stays so.
 */
export async function moveHeldInvitations(tx: Database, from: Date) {
  const { sentAt } = await importSendTime(tx);
  await tx
    .update(invitations)
    .set({ sentAt, expiresAt: invitationExpiry(sentAt) })
    .where(
      and(
        eq(invitations.sentAt, from),
        gt(invitations.expiresAt, invitations.sentAt),
      ),
    );
  // Handed over once the change is committed (sweep-schedule.ts).
  await bookHeldInvitations(tx, null);
}

/**
 * Books a delivery for the moment the held invitations are due, since on a
 * quiet night nothing else would wake HQ before the daily sweep. Call it after
 * holding some or moving them: it goes by what's stored, and replaces one
 * booked for another time.
 */
export async function bookHeldInvitations(
  tx: Database,
  qstash: QStashClient | null = getQStash(),
) {
  const [held] = await tx
    .select({ due: min(invitations.sentAt) })
    .from(invitations)
    .where(
      and(
        gt(invitations.sentAt, now()),
        gt(invitations.expiresAt, invitations.sentAt),
        isNull(invitations.acceptedAt),
      ),
    );
  const due = held?.due ?? null;
  const key = due && `${INVITATIONS_OPEN_KIND}:${due.toISOString()}`;
  await tx
    .delete(scheduledJob)
    .where(
      and(
        eq(scheduledJob.kind, INVITATIONS_OPEN_KIND),
        isNull(scheduledJob.queuedAt),
        key ? ne(scheduledJob.key, key) : undefined,
      ),
    );
  if (!due || !key) return;
  await scheduleJob(tx, qstash, {
    key,
    kind: INVITATIONS_OPEN_KIND,
    payload: { due: due.toISOString() },
    timing: "deadline",
    due,
  });
}

/** How many invitations are held for a coming day, and which: "January 1". */
export type InvitationsDue = { count: number; day: string };

/** The ones that would go out on the next such day, or null when none is held. */
export async function invitationsDue(
  db: Database,
): Promise<InvitationsDue | null> {
  const [row] = await db
    .select({ count: count(), first: min(invitations.sentAt) })
    .from(invitations)
    .innerJoin(members, eq(members.id, invitations.memberId))
    .where(
      and(
        gt(invitations.sentAt, now()),
        gt(invitations.expiresAt, invitations.sentAt),
        isNull(invitations.acceptedAt),
        isNotNull(members.email),
        isNull(members.emailBouncedAt),
        isNull(members.removedAt),
      ),
    );
  if (!row?.first) return null;
  const { timeZone } = await getChapterSettings(db);
  return {
    count: row.count,
    day: formatChapterTime(row.first, timeZone, "MMMM d"),
  };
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
  if (notSent(row)) return "not-sent";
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
  "going-out": 4,
  waiting: 5,
  accepted: 6,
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
          notSent(r) || state === "not-sent" ? r.notSentReason : null,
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
 * What a new link sets on its invitation, and the token it holds. A `sentAt`
 * still to come holds the email until then. `actorId` is null when no member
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

/**
 * Replaces an invitation's link, so the old one stops working, and queues the
 * email. One that's waiting for HQ to open keeps waiting, and the answer says
 * until when.
 */
export async function sendAgain(
  tx: Database,
  invitationId: string,
  actorId: string,
): Promise<HeldUntil> {
  const [before] = await tx
    .select({ sentAt: invitations.sentAt })
    .from(invitations)
    .where(eq(invitations.id, invitationId));
  const { token, columns } = newLink(
    actorId,
    before && before.sentAt > now() ? before.sentAt : now(),
  );
  await tx
    .update(invitations)
    .set(columns)
    .where(eq(invitations.id, invitationId));
  await queueInvitationEmail(tx, invitationId, token);
  if (columns.sentAt <= now()) return null;
  const { timeZone } = await getChapterSettings(tx);
  return { at: columns.sentAt.toISOString(), timeZone };
}
