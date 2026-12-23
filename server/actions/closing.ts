import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { RELOAD_TO_SEE } from "../../lib/event-changes.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import {
  attendanceCredit,
  canApproveClose,
  canCloseEvent,
  CLOSING_KINDS,
  creditKey,
  DECISIONS,
  decisionsOnTheList,
  giveCredit,
  onTheList,
  recomputeLinkedCredit,
  type Decision,
} from "../closing.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  credits,
  eventAttendanceDecisions,
  eventCars,
  eventChairCredits,
  eventChairs,
  eventCredits,
  events,
  storedFiles,
} from "../db/schema.ts";
import { getEvent, NOT_ON_CALENDAR } from "../events.ts";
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
import {
  Closed,
  defineAction,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";
import { eventRefusal } from "./event-refusal.ts";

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
    throw eventRefusal(access, await getEvent(tx, eventId));
  }
  // Placeholder copy, not yet worded by the designer.
  if (locked.event.cancelledAt) {
    throw new InvalidInput("", "This event was cancelled.");
  }
  if (locked.event.suggestionState) {
    throw new InvalidInput("", NOT_ON_CALENDAR);
  }
  return locked;
}

/**
 * Credit for everyone approved, given once the close is approved. A part of
 * a linked set gives none of its own: the set's credit is worked out again
 * instead. Returns how many members were approved.
 */
async function giveAttendanceCredit(tx: Database, event: EventRow) {
  const approved = (await decisionsOnTheList(tx, event.id)).filter(
    (d) => d.decision === "approved",
  );
  if (event.linkId) {
    await recomputeLinkedCredit(tx, event.linkId);
  } else {
    const rows = await attendanceCredit(tx, event.id, approved);
    await giveCredit(tx, event, rows, "event");
  }
  return approved.length;
}

/** Extra credit chosen for the event's chairs, given at the close itself. */
async function giveChairCredit(tx: Database, event: EventRow) {
  const rows = await tx
    .select()
    .from(eventChairCredits)
    .where(eq(eventChairCredits.eventId, event.id));
  await giveCredit(tx, event, rows, "event");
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
    /**
     * The event's credits as the page shows them. The answer's amounts are by
     * the same keys, so a page showing other credits has to reload.
     */
    credits: z
      .array(
        z.object({
          key: z.string().max(40),
          requirementId: z.uuid(),
          amount: z.int(),
        }),
      )
      .max(100)
      .optional(),
    decisions: z
      .array(
        z.object({
          memberId: z.uuid(),
          // Each part left out stays as it is, so two people changing
          // different parts of one person don't undo each other.
          decision: z.enum(DECISIONS).optional(),
          /** The credits that change; null puts them all back to the event's. */
          amounts: z
            .record(z.string().max(40), z.number().int().min(0).max(MAX_AMOUNT))
            .nullish(),
          /** The requirement of each changed amount, from an older page. */
          requirements: z.record(z.string().max(40), z.uuid()).optional(),
          drove: z.boolean().optional(),
          /**
           * The decision the page showed, null for none, when this isn't a
           * new one: it saves only while that still stands. Left out, it
           * replaces whatever is saved.
           */
          seen: z.enum(DECISIONS).nullable().optional(),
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
    const requirementOf = new Map(
      rows.map((r) => [creditKey(r.kind, r.position), r.requirementId]),
    );
    const other = (key: string, id: string) => requirementOf.get(key) !== id;
    if (
      (input.credits &&
        (input.credits.length !== rows.length ||
          input.credits.some(
            (c) =>
              other(c.key, c.requirementId) ||
              amountsOf.get(c.key) !== c.amount,
          ))) ||
      input.decisions.some((d) =>
        Object.entries(d.requirements ?? {}).some(([k, id]) => other(k, id)),
      )
    ) {
      throw new InvalidInput("", RELOAD_TO_SEE);
    }
    // The event is locked, so nobody changes these before they're saved.
    const before = new Map(
      (
        await tx
          .select({
            memberId: eventAttendanceDecisions.memberId,
            decision: eventAttendanceDecisions.decision,
            amounts: eventAttendanceDecisions.amounts,
            drove: eventAttendanceDecisions.drove,
            byId: eventAttendanceDecisions.decidedByMemberId,
            at: eventAttendanceDecisions.decidedAt,
          })
          .from(eventAttendanceDecisions)
          .where(eq(eventAttendanceDecisions.eventId, event.id))
      ).map(({ memberId, ...d }) => [
        memberId,
        { ...d, decision: d.decision as Decision },
      ]),
    );
    const stillStands = (d: (typeof input.decisions)[number]) =>
      d.seen === undefined ||
      d.seen === (before.get(d.memberId)?.decision ?? null);
    // Until someone decides, whether they drove is whether they offered to.
    const offered = new Set(
      (
        await tx
          .select({ memberId: eventCars.driverId })
          .from(eventCars)
          .where(eq(eventCars.eventId, event.id))
      ).map((c) => c.memberId),
    );
    const at = now();
    const values = input.decisions.filter(stillStands).map((d) => {
      const was = before.get(d.memberId);
      if (d.amounts && Object.keys(d.amounts).some((k) => !amountsOf.has(k))) {
        throw new InvalidInput("decisions", "That credit isn't the event's.");
      }
      // An amount changed earlier goes with its credit once the event no
      // longer gives it.
      const stored = Object.entries(was?.amounts ?? {}).filter(([k]) =>
        amountsOf.has(k),
      );
      const amounts =
        d.amounts === null
          ? null
          : { ...Object.fromEntries(stored), ...d.amounts };
      // Amounts that are all the event's own are no change.
      const changed =
        amounts &&
        Object.entries(amounts).some(([k, v]) => amountsOf.get(k) !== v);
      return {
        eventId: event.id,
        memberId: d.memberId,
        // Someone undecided whose credit or drive is set came, so they're
        // approved.
        decision: d.decision ?? was?.decision ?? "approved",
        amounts: changed ? amounts : null,
        drove: d.drove ?? was?.drove ?? offered.has(d.memberId),
        // Whose decision it is, which changing another part doesn't take over.
        decidedByMemberId: was && !d.decision ? was.byId : actor.memberId,
        decidedAt: was && !d.decision ? was.at : at,
      };
    });
    if (values.length) {
      await tx
        .insert(eventAttendanceDecisions)
        .values(values)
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
    }
    const kept = input.decisions
      .filter((d) => !stillStands(d))
      .map((d) => ({ memberId: d.memberId, found: before.get(d.memberId) }));
    const names = await loadMemberNames(
      tx,
      kept.flatMap((k) => k.found?.byId ?? []),
    );
    const after = new Map(before);
    for (const v of values) {
      after.set(v.memberId, {
        decision: v.decision,
        amounts: v.amounts,
        drove: v.drove,
        byId: v.decidedByMemberId,
        at: v.decidedAt,
      });
    }
    return {
      id: event.id,
      title: event.title,
      saved: values.length,
      /** Everyone decided, as it now stands, so the page shows others' changes. */
      decisions: [...after].map(([memberId, { decision, amounts, drove }]) => ({
        memberId,
        decision,
        amounts,
        drove,
      })),
      // What stands in place of the ones not saved, and whose decision it is,
      // for the page to show.
      kept: kept.map(({ memberId, found }) => {
        if (!found) return { memberId, standing: null };
        const { byId, decision, amounts, drove } = found;
        const by = (byId && names.get(byId)?.name) || null;
        return { memberId, standing: { decision, amounts, drove, by } };
      }),
    };
  },
  audit: (_input, event) =>
    event.saved
      ? {
          summary: "Saved attendance decisions",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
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

    // Photos sent to check in are kept only until the event closes, the ones
    // whose check-in never went through included.
    const photos = await tx
      .select()
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.kind, "check-in-photo"),
          eq(storedFiles.belongsToType, "event"),
          eq(storedFiles.belongsToId, event.id),
          isNull(storedFiles.deletedAt),
        ),
      );
    for (const file of photos) {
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
      throw eventRefusal(access, await getEvent(tx, event.id));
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
      .where(and(eq(credits.eventId, event.id), eq(credits.source, "event")))
      .returning({
        memberId: credits.memberId,
        requirementId: credits.requirementId,
        amount: credits.amount,
      });
    await tx
      .update(events)
      .set({
        closedAt: null,
        closedByMemberId: null,
        closeApprovedAt: null,
        closeApprovedByMemberId: null,
      })
      .where(eq(events.id, event.id));
    // A part open again means nobody has attended every part yet, so the
    // set's linked credit goes too.
    const removed = [
      ...taken,
      ...(event.linkId ? await recomputeLinkedCredit(tx, event.linkId) : []),
    ];
    // Before the close was approved nobody was told of any credit.
    if (event.closeApprovedAt) {
      for (const memberId of new Set(removed.map((t) => t.memberId))) {
        const totals = new Map<string, number>();
        for (const row of removed.filter((t) => t.memberId === memberId)) {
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
    return {
      id: event.id,
      title: event.title,
      members: new Set(removed.map((r) => r.memberId)).size,
    };
  },
  audit: (_input, event) => ({
    summary: "Reopened an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});
