// A percentage requirement with meetings, for the percentage progress specs.
// Not a test file.
//
// Each call makes its own account type, member, requirement and events. The
// clock can't be pinned in these specs, so every meeting is in the past of the
// seeded current term: one that counts as still left is simply not closed.
import { inArray } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../../server/db/schema.ts";
import { makeAccountType, makeMember, tag, THIS_TERM } from "./roster-helpers";

export type Meetings = {
  /** Done meetings (close approved) the member attended. */
  attended?: number;
  /** Done meetings they missed. */
  missed?: number;
  /** Done meetings they were excused from. */
  excused?: number;
  /** Meetings not closed yet. */
  left?: number;
  /** Meetings not over yet that the member is signed up for. */
  signedUp?: number;
  percent?: number;
};

const made: string[] = [];

/** Takes the meetings away, so they don't stay in other specs' closing queues. */
export async function removeMeetings() {
  const ids = made.splice(0);
  if (ids.length) await getDb().delete(events).where(inArray(events.id, ids));
}

export async function setUpMeetings({
  attended = 0,
  missed = 0,
  excused = 0,
  left = 0,
  signedUp = 0,
  percent = 75,
}: Meetings) {
  const db = getDb();
  const t = tag();
  const type = await makeAccountType(`Meetings type ${t}`);
  const lastName = `Meet${t}`;
  const member = await makeMember({ lastName, signIn: true, typeId: type.id });
  const name = `Meetings ${t}`;
  const [r] = await db
    .insert(requirements)
    .values({ name, color: "green", kind: "percentage" })
    .returning({ id: requirements.id });
  await db
    .insert(requirementTerms)
    .values({ requirementId: r!.id, termId: THIS_TERM });
  await db.insert(requirementTargets).values({
    requirementId: r!.id,
    termId: THIS_TERM,
    accountTypeId: type.id,
    amount: percent,
  });
  const kinds = [
    ...Array<"approved">(attended).fill("approved"),
    ...Array<"missed">(missed).fill("missed"),
    ...Array<"excused">(excused).fill("excused"),
    ...Array<"left">(left).fill("left"),
    ...Array<"coming">(signedUp).fill("coming"),
  ];
  for (const [i, kind] of kinds.entries()) {
    const day = String((i % 28) + 1).padStart(2, "0");
    const startsAt = new Date(`2026-09-${day}T18:00:00Z`);
    const done = kind !== "left" && kind !== "coming";
    const [e] = await db
      .insert(events)
      .values({
        title: `${name} ${i + 1}`,
        startsAt,
        // One still to come ends far off, so it isn't over whenever this runs.
        endsAt:
          kind === "coming"
            ? new Date("2099-01-01T00:00:00Z")
            : new Date(startsAt.getTime() + 3_600_000),
        closedAt: done ? startsAt : null,
        closeApprovedAt: done ? startsAt : null,
      })
      .returning({ id: events.id });
    made.push(e!.id);
    await db.insert(eventCredits).values({
      eventId: e!.id,
      kind: "attending",
      position: 0,
      requirementId: r!.id,
      amount: 1,
    });
    if (kind === "coming") {
      await db
        .insert(eventSignUps)
        .values({ eventId: e!.id, memberId: member.id });
    }
    if (kind === "approved" || kind === "excused") {
      await db
        .insert(eventAttendanceDecisions)
        .values({ eventId: e!.id, memberId: member.id, decision: kind });
    }
  }
  return { member, lastName, name, type, requirementId: r!.id };
}
