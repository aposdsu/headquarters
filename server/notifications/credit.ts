import { and, asc, eq } from "drizzle-orm";
import { formatDuration } from "../../lib/duration.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  credits,
  eventAttendanceDecisions,
  requirements,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import type { TextPart } from "./model.ts";
import {
  sendNotification,
  sendNotifications,
  type NewNotification,
} from "./send.ts";

// Telling a member their attendance was decided, or their credit changed.

/** Credit on one requirement, as a sentence names it: "Service 2h". */
type Amount = {
  requirementId: string;
  name: string;
  kind: string;
  amount: number;
};

const words = (rows: Amount[]) =>
  rows
    .map(
      (r) =>
        `${r.name} ${r.kind === "hours" ? formatDuration(r.amount) : r.amount}`,
    )
    .join(", ");

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * "Priya added Service 2h: Book drive.", or removed. `why` is the hand
 * credit's note or the event's title. `key` names the change.
 */
export async function tellCreditChanged(
  tx: Database,
  change: {
    key: string;
    memberId: string;
    actorId: string | null;
    verb: "added" | "removed";
    amounts: Amount[];
    why: string;
  },
): Promise<void> {
  const { memberId, actorId, verb } = change;
  const actor = actorId
    ? (await loadMemberNames(tx, [actorId])).get(actorId)
    : undefined;
  const amount = words(change.amounts);
  await sendNotification(tx, {
    key: `${change.key}:${memberId}`,
    memberId,
    category: "attendance",
    kind: `credit-${verb}`,
    icon: "circle-check",
    text: [
      { text: actor?.name ?? "Someone", bold: true },
      { text: ` ${verb} ` },
      { text: amount, bold: true },
      { text: `: ${sentence(change.why)}` },
    ],
    // My progress is on Home, one row for each requirement.
    href: `/#requirement-${change.amounts[0]!.requirementId}`,
    email: { subject: `Credit ${verb}: ${amount}` },
  });
}

/** An amount of credit on a requirement, with the name its sentence uses. */
export async function amountOf(
  tx: Database,
  requirementId: string,
  amount: number,
): Promise<Amount> {
  const [r] = await tx
    .select({ name: requirements.name, kind: requirements.kind })
    .from(requirements)
    .where(eq(requirements.id, requirementId));
  return { ...r!, requirementId, amount };
}

/**
 * Once a close is approved (at the closing itself when no second approval is
 * needed): tells everyone decided on, and anyone else the event gave credit.
 */
export async function tellAttendance(
  tx: Database,
  event: {
    id: string;
    title: string;
    startsAt: Date;
    closedAt: Date | null;
    closedByMemberId: string | null;
  },
  listed: Set<string>,
): Promise<void> {
  const decisions = (
    await tx
      .select({
        memberId: eventAttendanceDecisions.memberId,
        decision: eventAttendanceDecisions.decision,
      })
      .from(eventAttendanceDecisions)
      .where(eq(eventAttendanceDecisions.eventId, event.id))
  ).filter((d) => listed.has(d.memberId));
  const given = await tx
    .select({
      memberId: credits.memberId,
      requirementId: credits.requirementId,
      name: requirements.name,
      kind: requirements.kind,
      amount: credits.amount,
    })
    .from(credits)
    .innerJoin(requirements, eq(requirements.id, credits.requirementId))
    .where(and(eq(credits.eventId, event.id), eq(credits.source, "event")))
    .orderBy(asc(requirements.name));
  // The same requirement can come from attending and from driving.
  const creditOf = (memberId: string) => {
    const totals = new Map<string, Amount>();
    for (const row of given.filter((g) => g.memberId === memberId)) {
      const total = totals.get(row.name)?.amount ?? 0;
      totals.set(row.name, { ...row, amount: row.amount + total });
    }
    return [...totals.values()];
  };

  const { timeZone } = await getChapterSettings(tx);
  const day = formatChapterTime(event.startsAt, timeZone, "EEE, MMM d");
  // A later close, after a reopening, tells them again.
  const key = `attendance:${event.id}:${event.closedAt!.toISOString()}`;
  const name = { text: event.title, bold: true };
  const all = decisions.map(({ memberId, decision }): NewNotification => {
    const amounts = creditOf(memberId);
    const told: {
      kind:
        "attendance-approved" | "attendance-rejected" | "attendance-excused";
      text: TextPart[];
      subject: string;
    } =
      decision === "approved"
        ? {
            kind: "attendance-approved",
            text: [
              { text: "Your attendance at " },
              name,
              {
                text: amounts.length
                  ? ` was approved: ${words(amounts)}.`
                  : " was approved.",
              },
            ],
            subject: `Attendance approved: ${event.title}`,
          }
        : decision === "rejected"
          ? {
              kind: "attendance-rejected",
              text: [
                { text: "Your attendance at " },
                name,
                { text: " wasn't approved." },
              ],
              subject: `Attendance not approved: ${event.title}`,
            }
          : {
              kind: "attendance-excused",
              text: [
                { text: "You were excused from " },
                name,
                { text: ` on ${day}.` },
              ],
              subject: `Excused: ${event.title}, ${day}`,
            };
    return {
      key: `${key}:${memberId}`,
      memberId,
      category: "attendance",
      kind: told.kind,
      icon: decision === "rejected" ? "circle-alert" : "circle-check",
      text: told.text,
      href: `/events/${event.id}`,
      email: { subject: told.subject },
    };
  });
  await sendNotifications(tx, all);

  // Chairs given extra credit without being approved as attending.
  const approved = new Set(
    decisions.filter((d) => d.decision === "approved").map((d) => d.memberId),
  );
  for (const memberId of new Set(given.map((g) => g.memberId))) {
    if (approved.has(memberId)) continue;
    await tellCreditChanged(tx, {
      key: `${key}:credit`,
      memberId,
      actorId: event.closedByMemberId,
      verb: "added",
      amounts: creditOf(memberId),
      why: event.title,
    });
  }
}
