import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { extraLine, gotWords } from "../lib/closing-words.ts";
import { formatDuration } from "../lib/duration.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import { listCredits } from "./credit.ts";
import type { Database } from "./db/index.ts";
import {
  credits as creditTable,
  eventAttendance,
  eventAttendanceDecisions,
  eventCars,
  eventChairCredits,
  eventChairs,
  eventCheckIns,
  eventCredits,
  eventLinks,
  events,
  eventSignUps,
  requirements,
  requirementTerms,
  storedFiles,
} from "./db/schema.ts";
import { countsTowardProgress, requirementsById } from "./events.ts";
import { isOn } from "./features/check.ts";
import { PAGE_WAIT, readGuestAnswers } from "./guest-answers.ts";
import { logError } from "./log.ts";
import { deletedAmong, loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { can, type Access } from "./permissions/check.ts";
import type { Kind } from "./requirements.ts";
import { amountOf, tellCreditChanged } from "./notifications/credit.ts";
import { termOnDay } from "./terms.ts";
import { signDownload } from "./storage/client.ts";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import { allIn, mapIn } from "./in-turn.ts";

// Who can close an event, and who can approve a close when the chapter asks
// for a second approval. Everything about closing asks these two.

/** The organiser, the event's chairs and anyone who can close events. */
export function canCloseEvent(
  access: Access,
  event: { organiserId: string | null; chairIds: string[] },
): boolean {
  return (
    event.organiserId === access.memberId ||
    event.chairIds.includes(access.memberId) ||
    can(access, "close-events")
  );
}

/**
 * The organiser and anyone who can close events, but never whoever closed it,
 * so a second person always looks. A chair can close an event but not
 * approve the close.
 */
export function canApproveClose(
  access: Access,
  event: { organiserId: string | null; closedById: string | null },
): boolean {
  if (event.closedById === access.memberId) return false;
  return event.organiserId === access.memberId || can(access, "close-events");
}

/** A requirement and amount an event gives, as its label shows it. */
export type CreditLabel = {
  name: string;
  color: RequirementColor;
  text: string;
};

/** An ended event nobody has closed, for the closing queue. */
export type EventToClose = {
  id: string;
  title: string;
  endsAt: Date;
  /** The member organises or chairs it, so it's on their Mine tab. */
  mine: boolean;
  /** Signed up and still on the list. */
  onList: number;
  sentAttendance: number;
  credit: CreditLabel[];
};

/** A closed event waiting for the second approval. */
export type EventToApprove = {
  id: string;
  title: string;
  closedAt: Date;
  closedBy: string;
  approved: number;
  rejected: number;
  credit: CreditLabel[];
};

/**
 * The closing queue for one member: ended events that aren't closed or
 * cancelled and that they can close, the one that ended longest ago first;
 * then closed events waiting for a second approval that they can approve,
 * the oldest close first.
 */
export async function listEventsToClose(
  db: Database,
  access: Access,
): Promise<{ toClose: EventToClose[]; toApprove: EventToApprove[] }> {
  const me = access.memberId;
  const count = (table: typeof eventSignUps | typeof eventAttendance) =>
    sql<number>`(select count(*)::int from ${table} where ${table.eventId} = ${events.id}${
      table === eventSignUps
        ? sql` and ${eventSignUps.cancelledAt} is null`
        : sql``
    })`;
  const decided = (decision: string) =>
    sql<number>`(select count(*)::int from ${eventAttendanceDecisions} where ${eventAttendanceDecisions.eventId} = ${events.id} and ${eventAttendanceDecisions.decision} = ${decision})`;

  // Someone who can close any event sees them all; anyone else only the ones
  // they organise or chair, which canCloseEvent then confirms.
  const ended = await db
    .select({
      id: events.id,
      title: events.title,
      endsAt: events.endsAt,
      organiserId: events.organiserMemberId,
      onList: count(eventSignUps),
      sentAttendance: count(eventAttendance),
    })
    .from(events)
    .where(
      and(
        isNull(events.closedAt),
        countsTowardProgress,
        lt(events.endsAt, now()),
        can(access, "close-events")
          ? undefined
          : or(
              eq(events.organiserMemberId, me),
              inArray(
                events.id,
                db
                  .select({ id: eventChairs.eventId })
                  .from(eventChairs)
                  .where(eq(eventChairs.memberId, me)),
              ),
            ),
      ),
    )
    .orderBy(asc(events.endsAt));
  const closed = await db
    .select({
      id: events.id,
      title: events.title,
      closedAt: events.closedAt,
      closedById: events.closedByMemberId,
      organiserId: events.organiserMemberId,
      approved: decided("approved"),
      rejected: decided("rejected"),
    })
    .from(events)
    .where(
      and(
        isNotNull(events.closedAt),
        isNull(events.closeApprovedAt),
        countsTowardProgress,
      ),
    )
    .orderBy(asc(events.closedAt));
  const toApprove = closed.filter((e) => canApproveClose(access, e));

  const ids = [...ended.map((e) => e.id), ...toApprove.map((e) => e.id)];
  const chairs = ended.length
    ? await db
        .select({
          eventId: eventChairs.eventId,
          memberId: eventChairs.memberId,
        })
        .from(eventChairs)
        .where(
          inArray(
            eventChairs.eventId,
            ended.map((e) => e.id),
          ),
        )
    : [];
  const credits = ids.length
    ? await db
        .select({
          eventId: eventCredits.eventId,
          requirementId: eventCredits.requirementId,
          amount: eventCredits.amount,
        })
        .from(eventCredits)
        .where(
          and(
            inArray(eventCredits.eventId, ids),
            eq(eventCredits.kind, "attending"),
          ),
        )
        .orderBy(asc(eventCredits.position))
    : [];
  const [requirementsOf, names] = await allIn(db, [
    async () =>
      requirementsById(db, [...new Set(credits.map((c) => c.requirementId))]),
    async () =>
      loadMemberNames(
        db,
        toApprove.flatMap((e) => (e.closedById ? [e.closedById] : [])),
      ),
  ]);
  const creditOf = (eventId: string) =>
    credits.flatMap((c) => {
      const r = c.eventId === eventId && requirementsOf.get(c.requirementId);
      if (!r) return [];
      const amount =
        r.kind === "hours" ? formatDuration(c.amount) : String(c.amount);
      return [{ name: r.name, color: r.color, text: `${r.name} ${amount}` }];
    });

  return {
    toClose: ended.flatMap((e) => {
      const chairIds = chairs
        .filter((c) => c.eventId === e.id)
        .map((c) => c.memberId);
      if (!canCloseEvent(access, { organiserId: e.organiserId, chairIds })) {
        return [];
      }
      return [
        {
          id: e.id,
          title: e.title,
          endsAt: e.endsAt,
          mine: e.organiserId === me || chairIds.includes(me),
          onList: e.onList,
          sentAttendance: e.sentAttendance,
          credit: creditOf(e.id),
        },
      ];
    }),
    toApprove: toApprove.map((e) => ({
      id: e.id,
      title: e.title,
      closedAt: e.closedAt!,
      closedBy: (e.closedById && names.get(e.closedById)?.name) ?? "",
      approved: e.approved,
      rejected: e.rejected,
      credit: creditOf(e.id),
    })),
  };
}
export const DECISIONS = ["approved", "rejected", "excused"] as const;
export type Decision = (typeof DECISIONS)[number];

/** The credit kinds closing gives: for attending, and on top for driving. */
export const CLOSING_KINDS = ["attending", "driving"] as const;
export type ClosingKind = (typeof CLOSING_KINDS)[number];

/** An event_credits row's key in a decision's amounts. */
export const creditKey = (kind: string, position: number) =>
  `${kind}:${position}`;

type EventCredit = {
  kind: string;
  position: number;
  requirementId: string;
  amount: number;
};

/**
 * A closer's own amounts after the event's credits change. They're kept by
 * each credit's place in its list, and saving the event numbers the lists
 * again, so each amount moves to its requirement's new place. One whose
 * requirement is gone goes too, and so does one that was only the event's own
 * amount, which follows the event. Null when none of theirs is left.
 */
export function movedAmounts(
  amounts: Record<string, number>,
  before: EventCredit[],
  after: EventCredit[],
): Record<string, number> | null {
  // A requirement listed twice keeps its order.
  const byRequirement = (rows: EventCredit[]) => {
    const seen = new Map<string, number>();
    return [...rows]
      .sort((a, b) => a.position - b.position)
      .map((r) => {
        const credit = `${r.kind}:${r.requirementId}`;
        const nth = seen.get(credit) ?? 0;
        seen.set(credit, nth + 1);
        return [`${credit}:${nth}`, r] as const;
      });
  };
  const now = new Map(byRequirement(after));
  const moved = byRequirement(before).flatMap(([credit, was]) => {
    const amount = amounts[creditKey(was.kind, was.position)];
    const to = now.get(credit);
    return to && amount !== undefined && amount !== was.amount
      ? [[creditKey(to.kind, to.position), amount] as const]
      : [];
  });
  return moved.length ? Object.fromEntries(moved) : null;
}

/**
 * Where a closed event stands: open (not closed yet), waiting (closed, the
 * second approval still to come) or closed (approved, so credit is given).
 */
export type CloseState = "open" | "waiting" | "closed";

export function closeState(event: {
  closedAt: Date | null;
  closeApprovedAt: Date | null;
}): CloseState {
  if (!event.closedAt) return "open";
  return event.closeApprovedAt ? "closed" : "waiting";
}

export type ClosingCredit = {
  /** `<kind>:<position>`, as a decision's amounts are keyed. */
  key: string;
  kind: ClosingKind;
  requirementId: string;
  /** In the requirement's unit: minutes for hours. */
  amount: number;
};

export type ClosingRequirement = {
  id: string;
  name: string;
  color: RequirementColor;
  kind: Kind;
};

export type ClosingRow = {
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  /** False once their account is deleted. */
  hasProfile: boolean;
  /** What happened, in words: "Checked in 9:02 AM". */
  happened: string;
  checkIn: { method: string; at: Date } | null;
  /** A link that opens the photo they checked in with, for an hour. */
  checkInPhotoUrl: string | null;
  /** What they sent, the latest version. */
  attendance: {
    summary: string | null;
    arrived: string | null;
    left: string | null;
  } | null;
  decision: Decision | null;
  /** The closer's own amounts, keyed as credits are; null for the event's. */
  amounts: Record<string, number> | null;
  /** Whether they get the driving credit: to start, whether they offered to drive. */
  drove: boolean;
  offeredToDrive: boolean;
  /** Extra credit chosen for them as a chair, given at the close. */
  chairCredit: { requirementId: string; amount: number }[];
  /** The extras they get, in words: "Chair · +1h", "Drove · +1h". */
  extras: string[];
};

export type ClosingList = {
  event: {
    id: string;
    title: string;
    starts: Date;
    allDay: boolean;
    ends: Date;
    organiserId: string | null;
    chairIds: string[];
    cancelled: boolean;
    state: CloseState;
    closedAt: Date | null;
    closedById: string | null;
    closedByName: string | null;
    approvedAt: Date | null;
    approvedByName: string | null;
  };
  credits: ClosingCredit[];
  /** The main requirement: the first attending credit's. */
  mainRequirementId: string | null;
  requirements: ClosingRequirement[];
  rows: ClosingRow[];
  canClose: boolean;
  canApprove: boolean;
};

/**
 * An event's closing list: everyone signed up (not cancelled) or checked in,
 * what happened for each, and the closer's saved decisions. Null when the
 * event doesn't exist; "forbidden" for someone who can neither close it nor
 * approve its close.
 */
export async function getClosingList(
  db: Database,
  access: Access,
  eventId: string,
): Promise<ClosingList | "forbidden" | null> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  // A suggested event isn't on the calendar, so there's nothing to close.
  if (!event || event.suggestionState) return null;
  // One after another: inside a transaction they share one connection.
  const chairIds = (
    await db
      .select({ memberId: eventChairs.memberId })
      .from(eventChairs)
      .where(eq(eventChairs.eventId, eventId))
  ).map((c) => c.memberId);
  const canClose = canCloseEvent(access, {
    organiserId: event.organiserMemberId,
    chairIds,
  });
  const canApprove =
    event.closedAt !== null &&
    event.closeApprovedAt === null &&
    canApproveClose(access, {
      organiserId: event.organiserMemberId,
      closedById: event.closedByMemberId,
    });
  if (!canClose && !canApprove) return "forbidden";
  // Guests' answers as they stand when the event is closed.
  if (canClose && (await isOn(db, "guests", access))) {
    try {
      await readGuestAnswers(db, eventId, PAGE_WAIT);
    } catch (error) {
      // Closing goes on with the last ones read.
      logError("Couldn't read guests' answers from Google", error);
    }
  }

  const settings = await getChapterSettings(db);
  const credits = (
    await db
      .select()
      .from(eventCredits)
      .where(
        and(
          eq(eventCredits.eventId, eventId),
          inArray(eventCredits.kind, [...CLOSING_KINDS]),
        ),
      )
      .orderBy(asc(eventCredits.kind), asc(eventCredits.position))
  ).map((c) => ({
    key: creditKey(c.kind, c.position),
    kind: c.kind as ClosingKind,
    requirementId: c.requirementId,
    amount: c.amount,
  }));
  const signedUp = await db
    .select({ memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(eq(eventSignUps.eventId, eventId), isNull(eventSignUps.cancelledAt)),
    );
  const checkIns = await db
    .select()
    .from(eventCheckIns)
    .where(eq(eventCheckIns.eventId, eventId));
  const sent = await db
    .select()
    .from(eventAttendance)
    .where(eq(eventAttendance.eventId, eventId));
  const decisions = await db
    .select()
    .from(eventAttendanceDecisions)
    .where(eq(eventAttendanceDecisions.eventId, eventId));
  const drivers = new Set(
    (
      await db
        .select({ memberId: eventCars.driverId })
        .from(eventCars)
        .where(eq(eventCars.eventId, eventId))
    ).map((c) => c.memberId),
  );
  const chairRows = settings.chairCredit
    ? await db
        .select()
        .from(eventChairCredits)
        .where(eq(eventChairCredits.eventId, eventId))
    : [];
  const requirementIds = [
    ...new Set([
      ...credits.map((c) => c.requirementId),
      ...chairRows.map((c) => c.requirementId),
    ]),
  ];
  const reqs = requirementIds.length
    ? await db
        .select({
          id: requirements.id,
          name: requirements.name,
          color: requirements.color,
          kind: requirements.kind,
        })
        .from(requirements)
        .where(inArray(requirements.id, requirementIds))
    : [];

  // A chair given extra credit is on the list even without signing up, so
  // the closer sees what the close gives them.
  const signedUpIds = new Set(signedUp.map((s) => s.memberId));
  const listed = [
    ...new Set([
      ...signedUp.map((s) => s.memberId),
      ...checkIns.map((c) => c.memberId),
      ...chairRows.map((c) => c.memberId),
    ]),
  ];
  // Closing deletes these, so only an event not yet closed has any.
  const photoFiles = await db
    .select({
      memberId: eventCheckIns.memberId,
      bucket: storedFiles.bucket,
      key: storedFiles.key,
    })
    .from(eventCheckIns)
    .innerJoin(storedFiles, eq(storedFiles.id, eventCheckIns.photoFileId))
    .where(
      and(eq(eventCheckIns.eventId, eventId), isNull(storedFiles.deletedAt)),
    );
  const checkInPhotos = new Map(
    await Promise.all(
      photoFiles.map(
        async (f) => [f.memberId, await signDownload(f.bucket, f.key)] as const,
      ),
    ),
  );
  const names = await loadMemberNames(db, [
    ...listed,
    ...(event.closedByMemberId ? [event.closedByMemberId] : []),
    ...(event.closeApprovedByMemberId ? [event.closeApprovedByMemberId] : []),
  ]);
  const deleted = await deletedAmong(db, listed);
  const photos = await loadPhotoUrls(db, listed, "small");
  const clock = (at: Date) =>
    formatChapterTime(at, settings.timeZone, "h:mm a");
  const twelveHour = (hhmm: string) =>
    formatChapterTime(new Date(`2000-01-01T${hhmm}:00Z`), "UTC", "h:mm a");

  const reqWords = reqs.map((r) => ({ ...r, kind: r.kind as Kind }));
  const mainRequirementId =
    credits.find((c) => c.key === creditKey("attending", 0))?.requirementId ??
    null;
  const rows = listed.flatMap((memberId): ClosingRow[] => {
    const name = names.get(memberId);
    if (!name) return [];
    const checkIn = checkIns.find((c) => c.memberId === memberId);
    const attendance = sent.find((a) => a.memberId === memberId);
    const decision = decisions.find((d) => d.memberId === memberId);
    const amounts = decision?.amounts ?? null;
    const drove = decision ? decision.drove : drivers.has(memberId);
    const chairCredit = chairRows
      .filter((c) => c.memberId === memberId)
      .map((c) => ({ requirementId: c.requirementId, amount: c.amount }));
    const driving = credits
      .filter((c) => c.kind === "driving")
      .map((c) => ({
        requirementId: c.requirementId,
        amount: amounts?.[c.key] ?? c.amount,
      }));
    const extras = [
      extraLine("Chair", chairCredit, mainRequirementId, reqWords),
      drove ? extraLine("Drove", driving, mainRequirementId, reqWords) : null,
    ].filter((e) => e !== null);
    const happened = checkIn
      ? checkIn.method === "photo"
        ? "Sent a photo"
        : `Checked in ${clock(checkIn.at)}`
      : attendance
        ? attendance.summary !== null
          ? `Sent attendance: “${attendance.summary}”`
          : `Sent attendance: ${twelveHour(attendance.arrived!)}–${twelveHour(attendance.left!)}`
        : signedUpIds.has(memberId)
          ? "Signed up, didn't check in"
          : "Chair, didn't sign up";
    return [
      {
        memberId,
        name: name.name,
        initials: name.initials,
        photoUrl: photos.get(memberId) ?? null,
        hasProfile: !deleted.has(memberId),
        happened,
        checkIn: checkIn ? { method: checkIn.method, at: checkIn.at } : null,
        checkInPhotoUrl: checkInPhotos.get(memberId) ?? null,
        attendance: attendance
          ? {
              summary: attendance.summary,
              arrived: attendance.arrived,
              left: attendance.left,
            }
          : null,
        decision: (decision?.decision as Decision | undefined) ?? null,
        amounts,
        drove,
        offeredToDrive: drivers.has(memberId),
        chairCredit,
        extras,
      },
    ];
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));

  return {
    event: {
      id: event.id,
      title: event.title,
      starts: event.startsAt,
      ends: event.endsAt,
      allDay: event.allDay,
      organiserId: event.organiserMemberId,
      chairIds,
      cancelled: event.cancelledAt !== null,
      state: closeState(event),
      closedAt: event.closedAt,
      closedById: event.closedByMemberId,
      closedByName: event.closedByMemberId
        ? (names.get(event.closedByMemberId)?.name ?? null)
        : null,
      approvedAt: event.closeApprovedByMemberId ? event.closeApprovedAt : null,
      approvedByName: event.closeApprovedByMemberId
        ? (names.get(event.closeApprovedByMemberId)?.name ?? null)
        : null,
    },
    credits,
    mainRequirementId,
    requirements: reqs.map((r) => ({
      ...r,
      color: r.color as RequirementColor,
      kind: r.kind as Kind,
    })),
    rows,
    canClose,
    canApprove,
  };
}

/**
 * How many members have credit from closing the event, for reopening's
 * warning. Reopening a part of a linked set takes back the set's linked
 * credit from every part, so that counts too.
 */
export async function membersCredited(
  db: Database,
  eventId: string,
): Promise<number> {
  const [event] = await db
    .select({ linkId: events.linkId })
    .from(events)
    .where(eq(events.id, eventId));
  const parts = event?.linkId
    ? (
        await db
          .select({ id: events.id })
          .from(events)
          .where(eq(events.linkId, event.linkId))
      ).map((p) => p.id)
    : [];
  const rows = await db
    .selectDistinct({ memberId: creditTable.memberId })
    .from(creditTable)
    .where(
      or(
        and(eq(creditTable.eventId, eventId), ne(creditTable.source, "hand")),
        parts.length
          ? and(
              eq(creditTable.source, "linked"),
              inArray(creditTable.eventId, parts),
            )
          : undefined,
      ),
    );
  return rows.length;
}

/** How many closed events are still waiting for their second approval. */
export async function waitingCloses(db: Database): Promise<number> {
  return db.$count(
    events,
    and(isNotNull(events.closedAt), isNull(events.closeApprovedAt)),
  );
}

type EventRow = typeof events.$inferSelect;
type DecisionRow = typeof eventAttendanceDecisions.$inferSelect;
type NewCredit = { memberId: string; requirementId: string; amount: number };

/**
 * Everyone on the event's closing list: signed up and not cancelled, checked
 * in, or a chair given extra credit while the chapter gives it.
 */
export async function onTheList(
  tx: Database,
  eventId: string,
): Promise<Set<string>> {
  const signedUp = await tx
    .select({ memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(eq(eventSignUps.eventId, eventId), isNull(eventSignUps.cancelledAt)),
    );
  const checkedIn = await tx
    .select({ memberId: eventCheckIns.memberId })
    .from(eventCheckIns)
    .where(eq(eventCheckIns.eventId, eventId));
  const chairs = (await getChapterSettings(tx)).chairCredit
    ? await tx
        .select({ memberId: eventChairCredits.memberId })
        .from(eventChairCredits)
        .where(eq(eventChairCredits.eventId, eventId))
    : [];
  return new Set([...signedUp, ...checkedIn, ...chairs].map((r) => r.memberId));
}

/** The decisions on the event for people still on its closing list. */
export async function decisionsOnTheList(
  tx: Database,
  eventId: string,
): Promise<DecisionRow[]> {
  const listed = await onTheList(tx, eventId);
  return (
    await tx
      .select()
      .from(eventAttendanceDecisions)
      .where(eq(eventAttendanceDecisions.eventId, eventId))
  ).filter((d) => listed.has(d.memberId));
}

type CreditLine = {
  kind: string;
  position: number;
  requirementId: string;
  amount: number;
};

/**
 * What an approved decision gives, given the event's attending and driving
 * credit: driving only to those who drove, and the closer's own amounts where
 * they changed them.
 */
export function creditDecided<L extends CreditLine>(
  lines: readonly L[],
  d: Pick<DecisionRow, "drove" | "amounts">,
): { requirementId: string; amount: number }[] {
  return lines
    .filter((l) => l.kind === "attending" || d.drove)
    .map((l) => ({
      requirementId: l.requirementId,
      amount: d.amounts?.[creditKey(l.kind, l.position)] ?? l.amount,
    }));
}

/**
 * The credit each approved member gets from the event: its attending
 * amounts, and its driving amounts for those who drove, or the closer's own
 * amounts where they changed them.
 */
export async function attendanceCredit(
  tx: Database,
  eventId: string,
  approved: DecisionRow[],
): Promise<NewCredit[]> {
  const rows = await tx
    .select()
    .from(eventCredits)
    .where(
      and(
        eq(eventCredits.eventId, eventId),
        inArray(eventCredits.kind, [...CLOSING_KINDS]),
      ),
    );
  return approved.flatMap((d) =>
    creditDecided(rows, d).map((c) => ({ memberId: d.memberId, ...c })),
  );
}

/**
 * Writes credit from the event, in the term the event falls in. A
 * requirement that isn't set for that term can't count any credit, so its
 * rows are left out.
 */
export async function giveCredit(
  tx: Database,
  event: EventRow,
  rows: NewCredit[],
  source: "event" | "linked",
): Promise<number> {
  const given = rows.filter((r) => r.amount > 0);
  if (!given.length) return 0;
  const term = await termOnDay(tx, event.startsAt);
  if (!term) return 0;
  const setFor = new Set(
    (
      await tx
        .select({ requirementId: requirementTerms.requirementId })
        .from(requirementTerms)
        .where(
          and(
            eq(requirementTerms.termId, term.id),
            inArray(requirementTerms.requirementId, [
              ...new Set(given.map((r) => r.requirementId)),
            ]),
          ),
        )
    ).map((r) => r.requirementId),
  );
  const counted = given.filter((r) => setFor.has(r.requirementId));
  if (!counted.length) return 0;
  await tx.insert(creditTable).values(
    counted.map((r) => ({
      requirementId: r.requirementId,
      termId: term.id,
      memberId: r.memberId,
      amount: r.amount,
      source,
      eventId: event.id,
    })),
  );
  return counted.length;
}

/**
 * Works a linked set's credit out again from its parts as they are now, so
 * every change to a part (closing, approving, reopening, cancelling,
 * deleting, adding or taking it out) leaves the credit right. Under a lock
 * on the set, so two closers finishing it at once give it once. The credit
 * comes when every part that isn't cancelled is closed and approved, to each
 * member who attended all of them: one row for each part's credit, from each
 * part they were approved for. An excused part counts as attended but gives
 * nothing of its own. Returns the linked credit taken away from members
 * who no longer have it.
 */
export async function recomputeLinkedCredit(
  tx: Database,
  linkId: string,
): Promise<NewCredit[]> {
  await tx
    .select({ id: eventLinks.id })
    .from(eventLinks)
    .where(eq(eventLinks.id, linkId))
    .for("update");
  const parts = await tx.select().from(events).where(eq(events.linkId, linkId));
  const taken = parts.length
    ? await tx
        .delete(creditTable)
        .where(
          and(
            eq(creditTable.source, "linked"),
            inArray(
              creditTable.eventId,
              parts.map((p) => p.id),
            ),
          ),
        )
        .returning({
          memberId: creditTable.memberId,
          requirementId: creditTable.requirementId,
          amount: creditTable.amount,
        })
    : [];
  const counted = parts.filter((p) => !p.cancelledAt);
  if (!counted.length || counted.some((p) => !p.closeApprovedAt)) return taken;

  const decided: { part: EventRow; decisions: DecisionRow[] }[] = [];
  for (const part of counted) {
    decided.push({ part, decisions: await decisionsOnTheList(tx, part.id) });
  }
  const attendedEvery = decided
    .map(
      ({ decisions }) =>
        new Set(
          decisions
            .filter(
              (d) => d.decision === "approved" || d.decision === "excused",
            )
            .map((d) => d.memberId),
        ),
    )
    .reduce((all, these) => new Set([...all].filter((m) => these.has(m))));
  for (const { part, decisions } of decided) {
    const approved = decisions.filter(
      (d) => d.decision === "approved" && attendedEvery.has(d.memberId),
    );
    await giveCredit(
      tx,
      part,
      await attendanceCredit(tx, part.id, approved),
      "linked",
    );
  }
  await tellLinkedCreditGiven(
    tx,
    linkId,
    counted,
    new Set(taken.map((t) => t.memberId)),
  );
  return taken.filter((t) => !attendedEvery.has(t.memberId));
}

/**
 * Tells each member newly given a complete set's credit what they got. A
 * member who already held it (the set worked out again after a part was
 * cancelled or deleted) isn't told again; after a reopening nobody holds
 * it, so completing the set again tells them. The key follows the approval
 * that completed the set, so a retry sends nothing new.
 */
async function tellLinkedCreditGiven(
  tx: Database,
  linkId: string,
  counted: EventRow[],
  held: Set<string>,
) {
  const last = counted.reduce((a, b) =>
    b.closeApprovedAt! > a.closeApprovedAt! ? b : a,
  );
  const given = await tx
    .select({
      memberId: creditTable.memberId,
      requirementId: creditTable.requirementId,
      amount: creditTable.amount,
    })
    .from(creditTable)
    .where(
      and(
        eq(creditTable.source, "linked"),
        inArray(
          creditTable.eventId,
          counted.map((p) => p.id),
        ),
      ),
    );
  if (!given.length) return;
  const [set] = await tx
    .select({ name: eventLinks.name })
    .from(eventLinks)
    .where(eq(eventLinks.id, linkId));
  for (const memberId of new Set(given.map((g) => g.memberId))) {
    if (held.has(memberId)) continue;
    const totals = new Map<string, number>();
    for (const row of given.filter((g) => g.memberId === memberId)) {
      totals.set(
        row.requirementId,
        (totals.get(row.requirementId) ?? 0) + row.amount,
      );
    }
    const amounts = [];
    for (const [requirementId, amount] of totals) {
      amounts.push(await amountOf(tx, requirementId, amount));
    }
    await tellCreditChanged(tx, {
      key: `linked:${linkId}:${last.closeApprovedAt!.toISOString()}`,
      memberId,
      // A close that needed no approval was approved by its closer.
      actorId: last.closeApprovedByMemberId ?? last.closedByMemberId,
      verb: "added",
      amounts,
      why: set?.name ?? last.title,
    });
  }
}

/** What a closed event's page tells a member about their own part in it. */
export type ClosedOutcome = {
  /** Null while nobody decided whether they came. */
  label: "Attended" | "Excused" | "Didn't attend" | null;
  line: string | null;
};

const OUTCOME_LABELS = {
  approved: "Attended",
  excused: "Excused",
  rejected: "Didn't attend",
} as const;

/**
 * What an approved close meant for the member looking, from the same credit
 * their progress counts. Null when they weren't on its closing list.
 * `organiser` is who to tell if it's wrong, null when there's nobody.
 */
export async function closedOutcome(
  db: Database,
  access: Access,
  event: {
    id: string;
    attendCredit: { requirementId: string }[];
    driverCredit: { requirementId: string }[];
  },
  organiser: string | null,
): Promise<ClosedOutcome | null> {
  const me = access.memberId;
  const given = await db
    .selectDistinct({
      requirementId: creditTable.requirementId,
      termId: creditTable.termId,
    })
    .from(creditTable)
    .where(
      and(
        eq(creditTable.eventId, event.id),
        eq(creditTable.memberId, me),
        ne(creditTable.source, "hand"),
      ),
    );
  // A chair's extra credit stays theirs after the chapter stops giving it,
  // which takes them off the list.
  if (!given.length && !(await onTheList(db, event.id)).has(me)) return null;
  const [decided] = await db
    .select({ decision: eventAttendanceDecisions.decision })
    .from(eventAttendanceDecisions)
    .where(
      and(
        eq(eventAttendanceDecisions.eventId, event.id),
        eq(eventAttendanceDecisions.memberId, me),
      ),
    );
  const decision = decided?.decision as Decision | undefined;
  const label = decision ? OUTCOME_LABELS[decision] : null;

  // In the order the event lists its credit.
  const listed = [...event.attendCredit, ...event.driverCredit].map(
    (c) => c.requirementId,
  );
  const place = (id: string) =>
    listed.includes(id) ? listed.indexOf(id) : listed.length;
  given.sort((a, b) => place(a.requirementId) - place(b.requirementId));
  const got = await mapIn(db, given, async (g) => ({
    requirementId: g.requirementId,
    amount: (await listCredits(db, { ...g, memberId: me, viewer: access }))
      .filter((c) => c.event?.id === event.id)
      .reduce((sum, c) => sum + c.counted, 0),
  }));
  if (got.length) {
    const names = await requirementsById(
      db,
      got.map((g) => g.requirementId),
    );
    return { label, line: gotWords(got, [...names.values()]) };
  }
  if (decision === "excused") {
    return { label, line: "No credit, and it doesn't count against you." };
  }
  // Nothing to be wrong about: the event gives none, or a linked set's comes
  // after every part.
  if (decision === "approved") {
    const [{ linkId }] = await db
      .select({ linkId: events.linkId })
      .from(events)
      .where(eq(events.id, event.id));
    const toCome = linkId
      ? await db.$count(
          events,
          and(
            eq(events.linkId, linkId),
            isNull(events.cancelledAt),
            isNull(events.closeApprovedAt),
          ),
        )
      : 0;
    if (toCome || !listed.length) return { label, line: null };
  }
  return {
    label,
    line: organiser
      ? `No credit. If that's wrong, tell ${organiser}.`
      : "No credit.",
  };
}
