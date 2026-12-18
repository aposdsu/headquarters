import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import {
  canApproveClose,
  canCloseEvent,
  CLOSING_KINDS,
  creditKey,
  DECISIONS,
} from "../closing.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  credits,
  eventAttendanceDecisions,
  eventChairCredits,
  eventChairs,
  eventCheckIns,
  eventCredits,
  events,
  eventSignUps,
  requirementTerms,
  storedFiles,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import {
  amountOf,
  tellAttendance,
  tellCreditChanged,
} from "../notifications/credit.ts";
import { sendNotification } from "../notifications/send.ts";
import { loadAccess } from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { termOnDay } from "../terms.ts";
import {
  Closed,
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Closing an event: the closer's decisions on who attended, closing it (which
// gives credit, or waits for a second approval when the chapter asks for
// one), approving a close, and reopening, which takes back exactly the
// credit closing gave.

const FEATURE = "events";

// Larger than any requirement's amount could be, in its unit.
const MAX_AMOUNT = 600_000;
// More people than any event's list holds.
const MAX_PEOPLE = 2_000;

type EventRow = typeof events.$inferSelect;

/**
 * The event, locked until the transaction ends so two officers pressing at
 * the same moment take turns, with its chairs.
 */
async function lockEvent(
  tx: Database,
  eventId: string,
): Promise<{ event: EventRow; chairIds: string[] }> {
  const [event] = await tx
    .select()
    .from(events)
    .where(eq(events.id, eventId))
    .for("update");
  if (!event) throw new NotFound("That event");
  const chairIds = (
    await tx
      .select({ memberId: eventChairs.memberId })
      .from(eventChairs)
      .where(eq(eventChairs.eventId, eventId))
  ).map((c) => c.memberId);
  return { event, chairIds };
}

/** The event, locked, refusing anyone who can't close it. */
async function forClosing(tx: Database, actor: Actor, eventId: string) {
  const locked = await lockEvent(tx, eventId);
  const access = await loadAccess(tx, actor.memberId);
  if (
    !canCloseEvent(access, {
      organiserId: locked.event.organiserMemberId,
      chairIds: locked.chairIds,
    })
  ) {
    throw new Forbidden();
  }
  // Placeholder copy, not yet worded by the designer.
  if (locked.event.cancelledAt) {
    throw new InvalidInput("", "This event was cancelled.");
  }
  return locked;
}

/**
 * Everyone on the event's closing list: signed up and not cancelled, checked
 * in, or a chair given extra credit while the chapter gives it.
 */
async function onTheList(tx: Database, eventId: string): Promise<Set<string>> {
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

type NewCredit = { memberId: string; requirementId: string; amount: number };

/**
 * Writes credit from closing the event, in the term the event falls in. A
 * requirement that isn't set for that term can't count any credit, so its
 * rows are left out.
 */
async function giveCredit(
  tx: Database,
  event: EventRow,
  rows: NewCredit[],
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
  await tx.insert(credits).values(
    counted.map((r) => ({
      requirementId: r.requirementId,
      termId: term.id,
      memberId: r.memberId,
      amount: r.amount,
      source: "event",
      eventId: event.id,
    })),
  );
  return counted.length;
}

/**
 * Credit for everyone approved: each of the event's attending amounts, and
 * its driving amounts for those who drove, or the closer's own amounts where
 * they changed them. Given once the close is approved.
 */
async function giveAttendanceCredit(tx: Database, event: EventRow) {
  const listed = await onTheList(tx, event.id);
  const approved = (
    await tx
      .select()
      .from(eventAttendanceDecisions)
      .where(
        and(
          eq(eventAttendanceDecisions.eventId, event.id),
          eq(eventAttendanceDecisions.decision, "approved"),
        ),
      )
  ).filter((d) => listed.has(d.memberId));
  const rows = await tx
    .select()
    .from(eventCredits)
    .where(
      and(
        eq(eventCredits.eventId, event.id),
        inArray(eventCredits.kind, [...CLOSING_KINDS]),
      ),
    );
  const given = approved.flatMap((d) =>
    rows
      .filter((r) => r.kind === "attending" || d.drove)
      .map((r) => ({
        memberId: d.memberId,
        requirementId: r.requirementId,
        amount: d.amounts?.[creditKey(r.kind, r.position)] ?? r.amount,
      })),
  );
  await giveCredit(tx, event, given);
  return approved.length;
}

/** Extra credit chosen for the event's chairs, given at the close itself. */
async function giveChairCredit(tx: Database, event: EventRow) {
  const rows = await tx
    .select()
    .from(eventChairCredits)
    .where(eq(eventChairCredits.eventId, event.id));
  await giveCredit(tx, event, rows);
}

/**
 * Tells everyone who can approve the close that it's waiting for them: the
 * organiser and anyone who can close events, never whoever closed it.
 */
async function tellApprovers(tx: Database, event: EventRow, closerId: string) {
  const approvers = new Set(await holdersOf(tx, "close-events"));
  if (event.organiserMemberId) approvers.add(event.organiserMemberId);
  approvers.delete(closerId);
  const closer = (await loadMemberNames(tx, [closerId])).get(closerId);
  for (const memberId of approvers) {
    await sendNotification(tx, {
      key: `event-to-approve:${event.id}:${event.closedAt!.toISOString()}:${memberId}`,
      memberId,
      category: "events",
      kind: "event-to-approve",
      icon: "check-check",
      text: [
        { text: closer?.name ?? "Someone", bold: true },
        { text: " closed " },
        { text: event.title, bold: true },
        { text: ". It's waiting for your approval." },
      ],
      href: `/events/${event.id}/close`,
      email: { subject: `Approve the close: ${event.title}` },
    });
  }
}

/** The closer's work on who attended, saved as they go. */
export const saveDecisions = defineAction({
  name: "events.save-decisions",
  input: z.object({
    eventId: z.uuid(),
    decisions: z
      .array(
        z.object({
          memberId: z.uuid(),
          decision: z.enum(DECISIONS),
          amounts: z
            .record(z.string().max(40), z.number().int().min(0).max(MAX_AMOUNT))
            .nullish(),
          drove: z.boolean(),
        }),
      )
      .min(1)
      .max(MAX_PEOPLE),
  }),
  // The organiser, the event's chairs and anyone who can close events;
  // checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { event } = await forClosing(tx, actor, input.eventId);
    if (event.closedAt) throw new Closed("This event");
    const listed = await onTheList(tx, event.id);
    // Placeholder copy, not yet worded by the designer.
    if (input.decisions.some((d) => !listed.has(d.memberId))) {
      throw new InvalidInput("decisions", "That person isn't on the list.");
    }
    const rows = await tx
      .select()
      .from(eventCredits)
      .where(
        and(
          eq(eventCredits.eventId, event.id),
          inArray(eventCredits.kind, [...CLOSING_KINDS]),
        ),
      );
    const amountsOf = new Map(
      rows.map((r) => [creditKey(r.kind, r.position), r.amount]),
    );
    const at = now();
    await tx
      .insert(eventAttendanceDecisions)
      .values(
        input.decisions.map((d) => {
          const amounts = d.amounts ?? null;
          if (amounts && Object.keys(amounts).some((k) => !amountsOf.has(k))) {
            throw new InvalidInput(
              "decisions",
              "That credit isn't the event's.",
            );
          }
          // Amounts that are all the event's own are no change.
          const changed =
            amounts &&
            Object.entries(amounts).some(([k, v]) => amountsOf.get(k) !== v);
          return {
            eventId: event.id,
            memberId: d.memberId,
            decision: d.decision,
            amounts: changed ? amounts : null,
            drove: d.drove,
            decidedByMemberId: actor.memberId,
            decidedAt: at,
          };
        }),
      )
      .onConflictDoUpdate({
        target: [
          eventAttendanceDecisions.eventId,
          eventAttendanceDecisions.memberId,
        ],
        set: {
          decision: sql`excluded.decision`,
          amounts: sql`excluded.amounts`,
          drove: sql`excluded.drove`,
          decidedByMemberId: sql`excluded.decided_by_member_id`,
          decidedAt: sql`excluded.decided_at`,
        },
      });
    return { id: event.id, title: event.title };
  },
  audit: (_input, event) => ({
    summary: "Saved attendance decisions",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

/**
 * Closes the event. With no second approval needed, everyone approved gets
 * their credit at once; otherwise the close waits for someone else to
 * approve it, and only chair credit is given now. Either way the check-in
 * photos are deleted.
 */
export const closeEvent = defineAction({
  name: "events.close",
  input: z.object({ eventId: z.uuid() }),
  // The organiser, the event's chairs and anyone who can close events;
  // checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { event } = await forClosing(tx, actor, input.eventId);
    if (event.closedAt) throw new Closed("This event");
    const at = now();
    // Placeholder copy, not yet worded by the designer.
    if (at < event.endsAt) {
      throw new InvalidInput("", "This event hasn't ended yet.");
    }
    const settings = await getChapterSettings(tx);
    const waiting = settings.closeNeedsApproval;
    const [closed] = await tx
      .update(events)
      .set({
        closedAt: at,
        closedByMemberId: actor.memberId,
        closeApprovedAt: waiting ? null : at,
        closeApprovedByMemberId: null,
      })
      .where(eq(events.id, event.id))
      .returning();
    if (settings.chairCredit) await giveChairCredit(tx, closed);
    const approved = waiting ? 0 : await giveAttendanceCredit(tx, closed);
    if (waiting) await tellApprovers(tx, closed, actor.memberId);
    else await tellAttendance(tx, closed, await onTheList(tx, closed.id));

    // Photos sent to check in are kept only until the event closes.
    const photos = await tx
      .select({ file: storedFiles })
      .from(eventCheckIns)
      .innerJoin(storedFiles, eq(storedFiles.id, eventCheckIns.photoFileId))
      .where(
        and(
          eq(eventCheckIns.eventId, event.id),
          isNotNull(eventCheckIns.photoFileId),
          isNull(storedFiles.deletedAt),
        ),
      );
    for (const { file } of photos) {
      await removeStoredFileAfterCommit(
        tx,
        file,
        actor.memberId,
        "The event was closed",
      );
    }
    return { id: event.id, title: event.title, waiting, approved };
  },
  audit: (_input, event) => ({
    summary: event.waiting
      ? "Closed an event, waiting for approval"
      : "Closed an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

/**
 * Approves a close that's waiting: everyone approved gets their credit, once,
 * even when two people approve at the same moment.
 */
export const approveClose = defineAction({
  name: "events.approve-close",
  input: z.object({ eventId: z.uuid() }),
  // The organiser and anyone who can close events, other than whoever closed
  // it; checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { event } = await lockEvent(tx, input.eventId);
    const access = await loadAccess(tx, actor.memberId);
    if (
      !canApproveClose(access, {
        organiserId: event.organiserMemberId,
        closedById: event.closedByMemberId,
      })
    ) {
      throw new Forbidden();
    }
    // Placeholder copy, not yet worded by the designer.
    if (!event.closedAt) {
      throw new InvalidInput("", "This event isn't closed.");
    }
    if (event.closeApprovedAt) throw new Closed("This close");
    const [approved] = await tx
      .update(events)
      .set({ closeApprovedAt: now(), closeApprovedByMemberId: actor.memberId })
      .where(eq(events.id, event.id))
      .returning();
    const count = await giveAttendanceCredit(tx, approved);
    await tellAttendance(tx, approved, await onTheList(tx, approved.id));
    return { id: event.id, title: event.title, approved: count };
  },
  audit: (_input, event) => ({
    summary: "Approved closing an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

/**
 * Opens a closed event again, taking back exactly the credit closing gave
 * (credit added by hand stays). The decisions stay, so closing again starts
 * from them. It's also how a close waiting for approval is sent back.
 */
export const reopenEvent = defineAction({
  name: "events.reopen",
  input: z.object({ eventId: z.uuid() }),
  // The organiser, the event's chairs and anyone who can close events;
  // checked against the event in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { event } = await forClosing(tx, actor, input.eventId);
    // Placeholder copy, not yet worded by the designer.
    if (!event.closedAt) {
      throw new InvalidInput("", "This event isn't closed.");
    }
    const taken = await tx
      .delete(credits)
      .where(
        and(
          eq(credits.eventId, event.id),
          or(eq(credits.source, "event"), eq(credits.source, "linked")),
        ),
      )
      .returning({
        memberId: credits.memberId,
        requirementId: credits.requirementId,
        amount: credits.amount,
      });
    // Before the close was approved nobody was told of any credit.
    if (event.closeApprovedAt) {
      for (const memberId of new Set(taken.map((t) => t.memberId))) {
        const totals = new Map<string, number>();
        for (const row of taken.filter((t) => t.memberId === memberId)) {
          const total = totals.get(row.requirementId) ?? 0;
          totals.set(row.requirementId, row.amount + total);
        }
        const amounts = [];
        for (const [requirementId, amount] of totals) {
          amounts.push(await amountOf(tx, requirementId, amount));
        }
        await tellCreditChanged(tx, {
          key: `reopened:${event.id}:${event.closedAt.toISOString()}`,
          memberId,
          actorId: actor.memberId,
          verb: "removed",
          amounts,
          why: event.title,
        });
      }
    }
    await tx
      .update(events)
      .set({
        closedAt: null,
        closedByMemberId: null,
        closeApprovedAt: null,
        closeApprovedByMemberId: null,
      })
      .where(eq(events.id, event.id));
    return {
      id: event.id,
      title: event.title,
      members: new Set(taken.map((t) => t.memberId)).size,
    };
  },
  audit: (_input, event) => ({
    summary: "Reopened an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});
