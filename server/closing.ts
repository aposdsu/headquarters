import { and, asc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { extraLine } from "../lib/closing-words.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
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
} from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { can, type Access } from "./permissions/check.ts";
import type { Kind } from "./requirements.ts";
import { termOnDay } from "./terms.ts";
import type { RequirementColor } from "../lib/requirement-colors.ts";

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

export const DECISIONS = ["approved", "rejected", "excused"] as const;
export type Decision = (typeof DECISIONS)[number];

/** The credit kinds closing gives: for attending, and on top for driving. */
export const CLOSING_KINDS = ["attending", "driving"] as const;
export type ClosingKind = (typeof CLOSING_KINDS)[number];

/** An event_credits row's key in a decision's amounts. */
export const creditKey = (kind: string, position: number) =>
  `${kind}:${position}`;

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
  /** What happened, in words: "Checked in 9:02 AM". */
  happened: string;
  checkIn: { method: string; at: Date } | null;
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
  if (!event) return null;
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
  const names = await loadMemberNames(db, [
    ...listed,
    ...(event.closedByMemberId ? [event.closedByMemberId] : []),
    ...(event.closeApprovedByMemberId ? [event.closeApprovedByMemberId] : []),
  ]);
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
          : // Placeholder copy, not yet worded by the designer.
            "Chair, not signed up";
    return [
      {
        memberId,
        name: name.name,
        initials: name.initials,
        photoUrl: photos.get(memberId) ?? null,
        happened,
        checkIn: checkIn ? { method: checkIn.method, at: checkIn.at } : null,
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
    rows
      .filter((r) => r.kind === "attending" || d.drove)
      .map((r) => ({
        memberId: d.memberId,
        requirementId: r.requirementId,
        amount: d.amounts?.[creditKey(r.kind, r.position)] ?? r.amount,
      })),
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
 * nothing of its own. Returns the members whose linked credit was taken
 * away.
 */
export async function recomputeLinkedCredit(
  tx: Database,
  linkId: string,
): Promise<Set<string>> {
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
        .returning({ memberId: creditTable.memberId })
    : [];
  const lost = new Set(taken.map((t) => t.memberId));
  const counted = parts.filter((p) => !p.cancelledAt);
  if (!counted.length || counted.some((p) => !p.closeApprovedAt)) return lost;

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
  for (const memberId of attendedEvery) lost.delete(memberId);
  return lost;
}
