import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  CHECK_IN_CLOSES,
  CHECK_IN_OPENS,
  checkInProblem,
  DEFAULT_CHECK_IN_OPENS,
  defaultCloses,
  opensChoices,
  type CheckInCloses,
  type CheckInOpens,
} from "../../lib/check-in-times.ts";
import type { CancelledBefore } from "../../lib/cancelled-before.ts";
import { onlineOnly } from "../../lib/locations.ts";
import { parseDuration } from "../../lib/duration.ts";
import { CHANGED_MEANWHILE, RELOAD_TO_SEE } from "../../lib/event-changes.ts";
import { lostCreditRow, lostCreditWords } from "../../lib/closing-words.ts";
import { ALREADY_LISTED, requirementTwice } from "../../lib/event-credit.ts";
import { EVENT_REMINDERS } from "../../lib/event-reminder.ts";
import {
  addDays,
  daysBetween,
  planSeries,
  repeatSchema,
} from "../../lib/repeat.ts";
import { richTextFileIds, sanitizeRichText } from "../../lib/rich-text.ts";
import { scheduleAttendanceNotices } from "../attendance-notices.ts";
import {
  allowOnPublic,
  eventsWithCalendar,
  loadCalendarAudiences,
  queueEventSync,
  watchCalendars,
  whoCanSeeCalendar,
} from "../calendars.ts";
import { queueMemberCopy } from "../google/member-copies.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { movedAmounts, recomputeLinkedCredit } from "../closing.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { withParticipants } from "../event-participants.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  calendars,
  credits,
  eventAttendance,
  eventAttendanceDecisions,
  eventChairCredits,
  eventChairs,
  eventCredits,
  eventLinks,
  events,
  eventSeries,
  eventSignUps,
  googleEventCopies,
  groups,
  members,
  positions,
  requirements,
  requirementTerms,
  storedFiles,
  type EventAudience,
} from "../db/schema.ts";
import { audienceKeys, outsideWhoCanSee } from "../../lib/audience.ts";
import { canSeeCalendar, heldThroughBreaks, loadReach } from "../audience.ts";
import {
  EVENT_CANCELLED_KIND,
  eventCancelledKey,
} from "../email/event-cancelled.ts";
import {
  canEditEvent,
  canSeeEvent,
  mayJoinEvent,
  fromWallClock,
  getEvent,
  hasRoomToVolunteer,
  isFull,
  NOT_ON_CALENDAR,
  notSuggested,
  requirementsById,
  signUpWindow,
  suggestionColumns,
  suggestionOf,
  type CreditKind,
  type EventDetail,
} from "../events.ts";
import { dropDraftOfEvent } from "./event-drafts.ts";
import { lockDraftId } from "../event-drafts.ts";
import { attachEventFiles, newEventFiles } from "../event-files.ts";
import { timeEventReminders } from "../event-reminders.ts";
import { isOn, isOnForAnyone } from "../features/check.ts";
import { requestOf, sentSomethingElse } from "../first-try.ts";
import { timeGuestAnswerReads } from "../guest-answers.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import {
  queueEventChanged,
  timesAndPlaces,
} from "../notifications/event-changed.ts";
import {
  audienceDiffers,
  changedBy,
  mergeEdit,
  opensUp,
  withoutDeleted,
} from "../event-edits.ts";
import { sendNotification } from "../notifications/send.ts";
import { holdMembership } from "../members/lock.ts";
import {
  eventChatsFor,
  followEventChat,
  followEventChats,
  keepEventChats,
  makeEventChats,
  renameEventChats,
  type ListChange,
} from "../messages/event-chats.ts";
import {
  FORMER_MEMBER,
  loadMemberNames,
  loadNamesOrFormer,
} from "../members/name.ts";
import {
  can,
  canEditCalendar,
  loadAccess,
  type Access,
} from "../permissions/check.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { holdFiles } from "../storage/hold.ts";
import { tellEditors } from "../suggestions.ts";
import { termOnDay } from "../terms.ts";
import { fillSpot, leaveForSignUpList } from "../waitlist.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
  type Action,
  type Actor,
} from "./define.ts";
import { withCheckedLinks } from "./event-files.ts";
import { eventRefusal } from "./event-refusal.ts";
import { lockSeries, withCalendars } from "./event-suggestions.ts";
import { takeOffSignUpList } from "./waitlist.ts";

// The waiting list and changing the sign-up list have their own file; they
// are event actions like the rest.
export {
  acceptSpot,
  addToEventList,
  declineSpot,
  joinWaitlist,
  leaveWaitlist,
  removeFromEventList,
} from "./waitlist.ts";

export { approveSuggestion, declineSuggestion } from "./event-suggestions.ts";

// Creating and changing events. Times come in as wall-clock times in the
// chapter's time zone ("2027-03-02T14:00"); credit as typed in the form
// ("1h 30m", "0", "2"), read in the requirement's unit.

const FEATURE = "events";
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const LISTS = {
  attendCredit: "attending",
  runCredit: "running",
  driverCredit: "driving",
} as const satisfies Record<string, CreditKind>;
type List = keyof typeof LISTS;
const ALL_KINDS = Object.values(LISTS);

const creditRow = z.object({
  requirementId: z.string().trim().max(40),
  credit: z.string().trim().max(20),
});
const creditList = z.array(creditRow).max(20).default([]);
const wallClock = z.string().regex(WALL);

const ids = z.array(z.uuid()).max(200).default([]);
/** Some of the chapter: any mix of account types, groups and positions. */
const audience = z.object({
  accountTypeIds: ids,
  groupIds: ids,
  positionIds: ids,
});

const eventFields = z.object({
  title: z.string().trim().min(1, "Add a title.").max(200),
  starts: wallClock,
  ends: wallClock,
  allDay: z.boolean().default(false),
  repeat: z.union([z.literal("none"), repeatSchema]).default("none"),
  locations: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(500),
        note: z.string().trim().max(200).optional(),
      }),
    )
    .max(10)
    .default([]),
  description: z.string().max(200_000).default(""),
  attendCredit: creditList,
  runCredit: creditList,
  driverCredit: creditList,
  organiserId: z.uuid().optional(),
  chairIds: z.array(z.uuid()).max(50).default([]),
  // Extra credit for chosen chairs, in each requirement's unit (minutes for
  // hours). Only while the chapter gives it; otherwise left as it was.
  chairCredits: z
    .array(
      z.object({
        memberId: z.uuid(),
        requirementId: z.uuid(),
        amount: z.int().min(1).max(1_000_000),
      }),
    )
    .max(200)
    .default([]),
  volunteerChairs: z.int().min(1).max(50).nullable().default(null),
  attendanceLimit: z.int().min(1).max(100_000).nullable().default(null),
  signUpsOpen: wallClock.nullable().default(null),
  signUpsLock: wallClock.nullable().default(null),
  whoCanSee: z.union([z.literal("everyone"), audience]).default("everyone"),
  whoCanSignUp: z
    .union([z.literal("everyone-who-can-see"), audience])
    .default("everyone-who-can-see"),
  // Left out by someone the check-in switch is off for. A new event then
  // gets the starting choices, and a saved one keeps its own.
  checkInOpens: z.enum(CHECK_IN_OPENS).optional(),
  // Left out with opening given, it's the starting choice for that opening
  // (halfway, or the first that keeps check-in open long enough).
  checkInCloses: z.enum(CHECK_IN_CLOSES).optional(),
  // Left out, a new event offers the typed code when it only meets on a
  // call, and a saved one keeps its own choice.
  offersTypedCode: z.boolean().optional(),
  // A chapter calendar other than its main requirement's; null for that
  // one. Left out when changing an event, it stays where it is.
  calendarId: z.uuid().nullable().optional(),
  // When members signed up are reminded. Left out, a new event gets the
  // evening before and a saved one keeps its own.
  reminder: z.enum(EVENT_REMINDERS).optional(),
});
type Fields = z.output<typeof eventFields>;

/**
 * Makes the event a chat: one for all its dates when it repeats, or one for
 * each. Left out, none is made, and one it has stays.
 */
const chat = z.enum(["one", "each"]).optional();

/** The form's own checks, each under the field it's about ("attendCredit.0.credit"). */
function checkFields(v: Omit<Fields, "repeat">, ctx: z.RefinementCtx) {
  const problem = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  if (v.allDay) {
    if (v.ends.slice(0, 10) < v.starts.slice(0, 10)) {
      problem("ends", "Choose an end date on or after the start date.");
    }
  } else if (v.ends <= v.starts) {
    problem("ends", "Enter an end time after the start time.");
  }
  if (!v.attendCredit.length) {
    problem("attendCredit", "Add a main requirement.");
  }
  for (const list of Object.keys(LISTS) as List[]) {
    v[list].forEach((row, i) => {
      if (!z.uuid().safeParse(row.requirementId).success) {
        problem(`${list}.${i}.requirementId`, "Choose a requirement.");
      }
      if (!row.credit)
        problem(`${list}.${i}.credit`, "Enter the credit, or 0.");
    });
  }
}

type Core = Omit<Fields, "repeat">;
type Credit = Omit<typeof eventCredits.$inferInsert, "eventId">;
type Parts = { credits: Credit[]; chairIds: string[] };

/**
 * Checks what the fields point at and works out what to write besides the
 * event row: its credit and chairs. Credit is read in each requirement's
 * unit: minutes for hours, a whole number otherwise.
 */
async function prepareParts(
  tx: Database,
  input: Core,
  organiserId: string,
  saved?: Pick<EventDetail, List>,
): Promise<Parts> {
  for (const list of Object.keys(LISTS) as List[]) {
    const twice = requirementTwice(input[list], saved?.[list]);
    if (twice !== null) {
      throw new InvalidInput(`${list}.${twice}.requirementId`, ALREADY_LISTED);
    }
  }
  const requirementIds = (Object.keys(LISTS) as List[]).flatMap((list) =>
    input[list].map((r) => r.requirementId),
  );
  const kinds = new Map(
    (
      await tx
        .select({ id: requirements.id, kind: requirements.kind })
        .from(requirements)
        .where(inArray(requirements.id, requirementIds))
    ).map((r) => [r.id, r.kind]),
  );
  const credits: Credit[] = [];
  for (const list of Object.keys(LISTS) as List[]) {
    input[list].forEach((row, position) => {
      const kind = kinds.get(row.requirementId);
      if (!kind) {
        throw new InvalidInput(
          `${list}.${position}.requirementId`,
          "Choose a requirement.",
        );
      }
      const amount =
        kind === "hours"
          ? parseDuration(row.credit)
          : /^\d{1,6}$/.test(row.credit)
            ? Number(row.credit)
            : null;
      if (amount === null) {
        throw new InvalidInput(
          `${list}.${position}.credit`,
          "Enter the credit, or 0.",
        );
      }
      credits.push({
        kind: LISTS[list],
        position,
        requirementId: row.requirementId,
        amount,
      });
    });
  }

  const chairIds = [...new Set(input.chairIds)];
  const people = [...new Set([organiserId, ...chairIds])];
  const found = await tx
    .select({ id: members.id })
    .from(members)
    .where(inArray(members.id, people));
  if (found.length !== people.length) throw new NotFound("That member");
  return { credits, chairIds };
}

/**
 * Replaces these kinds of credit on every one of the events. The amounts a
 * closer changed for someone move with their requirement.
 */
async function writeCredits(
  tx: Database,
  eventIds: string[],
  credits: Credit[],
  kinds: CreditKind[],
) {
  const decisions = await tx
    .select({
      eventId: eventAttendanceDecisions.eventId,
      memberId: eventAttendanceDecisions.memberId,
      amounts: eventAttendanceDecisions.amounts,
    })
    .from(eventAttendanceDecisions)
    .where(
      and(
        inArray(eventAttendanceDecisions.eventId, eventIds),
        isNotNull(eventAttendanceDecisions.amounts),
      ),
    );
  const before = decisions.length
    ? await tx
        .select()
        .from(eventCredits)
        .where(inArray(eventCredits.eventId, eventIds))
    : [];
  await tx
    .delete(eventCredits)
    .where(
      and(
        inArray(eventCredits.eventId, eventIds),
        inArray(eventCredits.kind, kinds),
      ),
    );
  const rows = eventIds.flatMap((eventId) =>
    credits
      .filter((c) => kinds.includes(c.kind as CreditKind))
      .map((c) => ({ ...c, eventId })),
  );
  if (rows.length) await tx.insert(eventCredits).values(rows);

  for (const { eventId, memberId, amounts } of decisions) {
    const had = before.filter((c) => c.eventId === eventId);
    const has = [
      ...had.filter((c) => !kinds.includes(c.kind as CreditKind)),
      ...rows.filter((c) => c.eventId === eventId),
    ];
    await tx
      .update(eventAttendanceDecisions)
      .set({ amounts: movedAmounts(amounts!, had, has) })
      .where(
        and(
          eq(eventAttendanceDecisions.eventId, eventId),
          eq(eventAttendanceDecisions.memberId, memberId),
        ),
      );
  }
}

/**
 * Sets the chairs of every one of the events. Chairs who stay keep their row,
 * so a volunteer stays marked and their chair credit stays; one taken off
 * takes their chair credit with them.
 */
async function writeChairs(
  tx: Database,
  eventIds: string[],
  chairIds: string[],
) {
  await tx
    .delete(eventChairs)
    .where(
      and(
        inArray(eventChairs.eventId, eventIds),
        chairIds.length
          ? notInArray(eventChairs.memberId, chairIds)
          : undefined,
      ),
    );
  const rows = eventIds.flatMap((eventId) =>
    chairIds.map((memberId) => ({ eventId, memberId })),
  );
  if (rows.length)
    await tx.insert(eventChairs).values(rows).onConflictDoNothing();
}

type ChairCredit = Fields["chairCredits"][number];

/**
 * The chair credit to save, checked against the event's chairs and the term
 * its date falls in; null while the chapter doesn't give chair credit, so
 * what was chosen stays as it was, unused.
 */
async function checkChairCredits(
  tx: Database,
  rows: ChairCredit[],
  chairIds: string[],
  startsAt: Date,
): Promise<ChairCredit[] | null> {
  if (!(await getChapterSettings(tx)).chairCredit) return null;
  if (!rows.length) return [];
  const term = await termOnDay(tx, startsAt);
  const found = await tx
    .select({
      id: requirements.id,
      name: requirements.name,
      kind: requirements.kind,
    })
    .from(requirements)
    .where(
      inArray(requirements.id, [...new Set(rows.map((r) => r.requirementId))]),
    );
  const setFor = new Set(
    term
      ? (
          await tx
            .select({ id: requirementTerms.requirementId })
            .from(requirementTerms)
            .where(eq(requirementTerms.termId, term.id))
        ).map((r) => r.id)
      : [],
  );
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const field = `chairCredits.${i}`;
    if (!chairIds.includes(row.memberId)) {
      throw new InvalidInput(`${field}.memberId`, "Choose a chair.");
    }
    const requirement = found.find((r) => r.id === row.requirementId);
    if (!requirement) {
      throw new InvalidInput(`${field}.requirementId`, "Choose a requirement.");
    }
    if (requirement.kind === "percentage") {
      throw new InvalidInput(
        `${field}.requirementId`,
        "A percentage can't be given as credit. Choose another requirement.",
      );
    }
    if (!setFor.has(requirement.id)) {
      throw new InvalidInput(
        `${field}.requirementId`,
        term
          ? `${requirement.name} isn't set for ${term.name}. Choose another requirement.`
          : `${requirement.name} isn't set for the event's term. Choose another requirement.`,
      );
    }
    const key = `${row.memberId}:${row.requirementId}`;
    if (seen.has(key)) {
      throw new InvalidInput(
        `${field}.requirementId`,
        `This chair already has ${requirement.name} credit. Choose another requirement.`,
      );
    }
    seen.add(key);
  });
  return rows;
}

/** Replaces the chair credit of every one of the events. */
async function writeChairCredits(
  tx: Database,
  eventIds: string[],
  rows: ChairCredit[],
) {
  await tx
    .delete(eventChairCredits)
    .where(inArray(eventChairCredits.eventId, eventIds));
  const values = eventIds.flatMap((eventId) =>
    rows.map((r) => ({ ...r, eventId })),
  );
  if (values.length) await tx.insert(eventChairCredits).values(values);
}

/**
 * Who can see and sign up, as stored (null for everyone), refusing a sign-up
 * choice that reaches people who can't see the event.
 */
async function audiences(
  tx: Database,
  input: Pick<Fields, "whoCanSee" | "whoCanSignUp">,
  // One nobody touched stays exactly as it is, even naming a group deleted
  // since: checking it would make them choose again to change the title.
  kept = { see: false, signUp: false },
) {
  const { whoCanSee, whoCanSignUp } = input;
  const empty = (a: EventAudience) => audienceKeys(a).length === 0;
  if (!kept.see && whoCanSee !== "everyone" && empty(whoCanSee)) {
    throw new InvalidInput("whoCanSee", "Choose who can see it.");
  }
  if (
    !kept.signUp &&
    whoCanSignUp !== "everyone-who-can-see" &&
    empty(whoCanSignUp)
  ) {
    throw new InvalidInput("whoCanSignUp", "Choose who can sign up.");
  }
  if (!kept.see && whoCanSee !== "everyone") {
    await requireChoices(tx, "whoCanSee", whoCanSee);
  }
  if (!kept.signUp && whoCanSignUp !== "everyone-who-can-see") {
    await requireChoices(tx, "whoCanSignUp", whoCanSignUp);
  }
  const [live] = await withoutDeleted(tx, [{ whoCanSee, whoCanSignUp }]);
  const outside =
    (kept.see && kept.signUp) ||
    live!.whoCanSee === "everyone" ||
    live!.whoCanSignUp === "everyone-who-can-see"
      ? []
      : outsideWhoCanSee(
          await loadReach(tx, ...(await heldThroughBreaks(tx))),
          live!.whoCanSee,
          live!.whoCanSignUp,
        );
  if (outside.length) {
    const names = await choiceNames(tx, outside);
    throw new InvalidInput(
      "whoCanSignUp",
      `${names.join(", ")} can't see this event. Add them to who can see it first.`,
    );
  }
  return {
    whoCanSee: whoCanSee === "everyone" ? null : whoCanSee,
    whoCanSignUp: whoCanSignUp === "everyone-who-can-see" ? null : whoCanSignUp,
  };
}

/** Whether a stored audience (null for everyone) is the one the event has. */
export const sameAudience = (
  stored: EventAudience | null,
  had: EventAudience | "everyone" | "everyone-who-can-see",
) =>
  typeof had === "string"
    ? stored === null
    : stored !== null &&
      [...audienceKeys(stored)].sort().join() ===
        [...audienceKeys(had)].sort().join();

/**
 * Refuses a choice that doesn't exist, or that was removed while the form was
 * open. A removed group or position stays in the database, marked deleted, as
 * does a position of a removed group.
 */
async function requireChoices(
  tx: Database,
  field: "whoCanSee" | "whoCanSignUp",
  a: EventAudience,
) {
  const lists: [string[], { id: string; gone: boolean }[]][] = [];
  if (a.accountTypeIds.length) {
    const rows = await tx
      .select({ id: accountTypes.id })
      .from(accountTypes)
      .where(inArray(accountTypes.id, a.accountTypeIds));
    lists.push([a.accountTypeIds, rows.map((r) => ({ ...r, gone: false }))]);
  }
  if (a.groupIds.length) {
    const rows = await tx
      .select({
        id: groups.id,
        gone: sql<boolean>`${groups.deletedAt} is not null`,
      })
      .from(groups)
      .where(inArray(groups.id, a.groupIds));
    lists.push([a.groupIds, rows]);
  }
  if (a.positionIds.length) {
    const rows = await tx
      .select({
        id: positions.id,
        gone: sql<boolean>`${positions.deletedAt} is not null or ${groups.deletedAt} is not null`,
      })
      .from(positions)
      .innerJoin(groups, eq(groups.id, positions.groupId))
      .where(inArray(positions.id, a.positionIds));
    lists.push([a.positionIds, rows]);
  }
  for (const [ids, found] of lists) {
    if (found.length < new Set(ids).size) {
      throw new NotFound("A choice in who can see or sign up");
    }
    if (found.some((r) => r.gone)) {
      throw new InvalidInput(
        field,
        "Something you chose here was deleted. Choose again.",
      );
    }
  }
}

/** The names of account types, groups and positions, from their reach keys. */
async function choiceNames(tx: Database, keys: string[]): Promise<string[]> {
  const idsOf = (kind: string) =>
    keys.filter((k) => k.startsWith(`${kind}:`)).map((k) => k.split(":")[1]!);
  // One after another: inside a transaction they share one connection.
  const named = async (
    table: typeof accountTypes | typeof groups | typeof positions,
    kind: string,
  ) =>
    idsOf(kind).length
      ? tx
          .select({ name: table.name })
          .from(table)
          .where(inArray(table.id, idsOf(kind)))
      : [];
  const types = await named(accountTypes, "account-type");
  const groupRows = await named(groups, "group");
  const positionRows = await named(positions, "position");
  return [...types, ...groupRows, ...positionRows].map((r) => r.name);
}

type CheckInChoice = {
  checkInOpens: CheckInOpens;
  checkInCloses: CheckInCloses;
};

/**
 * When check-in opens and closes. Choices the form sent are checked against
 * the event's times. Without them, a saved event keeps its own unless the
 * new times rule them out, and then it gets the starting choices, as a new
 * event does.
 */
function checkInChoice(
  times: { starts: Date; ends: Date },
  input: Core,
  saved: CheckInChoice | null,
): CheckInChoice {
  if (!input.checkInOpens && !input.checkInCloses) {
    if (
      saved &&
      !checkInProblem(times, saved.checkInOpens, saved.checkInCloses)
    ) {
      // Only the two choices: `saved` may be the whole event.
      return {
        checkInOpens: saved.checkInOpens,
        checkInCloses: saved.checkInCloses,
      };
    }
    const opens =
      saved && opensChoices(times).includes(saved.checkInOpens)
        ? saved.checkInOpens
        : DEFAULT_CHECK_IN_OPENS;
    return { checkInOpens: opens, checkInCloses: defaultCloses(times, opens) };
  }
  const opens =
    input.checkInOpens ?? saved?.checkInOpens ?? DEFAULT_CHECK_IN_OPENS;
  const closes = input.checkInCloses ?? defaultCloses(times, opens);
  const problem = checkInProblem(times, opens, closes);
  if (problem) throw new InvalidInput(problem.field, problem.message);
  return { checkInOpens: opens, checkInCloses: closes };
}

/**
 * Holds the images the description shows, so none is deleted as it saves. One
 * that's been deleted can't be newly added; those the saved description
 * already had stay as they are.
 */
async function holdDescriptionImages(
  tx: Database,
  description: string,
  saved = "",
) {
  const before = new Set(richTextFileIds(saved));
  const ids = richTextFileIds(sanitizeRichText(description));
  const held = await holdFiles(tx, ids);
  if (ids.some((id) => !held.has(id) && !before.has(id))) {
    throw new InvalidInput(
      "description",
      "The image was deleted. Add it again.",
    );
  }
}

/** The event row's columns from the form's fields; `saved` is the event's check-in before the change. */
function columns(
  timeZone: string,
  input: Core,
  organiserId: string,
  saved: (CheckInChoice & { offersTypedCode: boolean }) | null = null,
) {
  const at = (wall: string | null) =>
    wall === null ? null : fromWallClock(wall, timeZone);
  // An all-day event runs from midnight on its first date to midnight after
  // its last.
  const startsAt = input.allDay
    ? at(`${input.starts.slice(0, 10)}T00:00`)!
    : at(input.starts)!;
  const endsAt = input.allDay
    ? new Date(
        fromWallClock(`${input.ends.slice(0, 10)}T00:00`, timeZone).getTime() +
          24 * 60 * 60 * 1000,
      )
    : at(input.ends)!;
  const checkIn = checkInChoice(
    { starts: startsAt, ends: endsAt },
    input,
    saved,
  );
  return {
    title: input.title,
    startsAt,
    endsAt,
    allDay: input.allDay,
    locations: input.locations.map((l) => ({
      text: l.text,
      note: l.note || null,
    })),
    description: sanitizeRichText(input.description),
    organiserMemberId: organiserId,
    volunteerChairs: input.volunteerChairs,
    attendanceLimit: input.attendanceLimit,
    signUpsOpenAt: at(input.signUpsOpen),
    signUpsLockAt: at(input.signUpsLock),
    ...(input.reminder && { reminder: input.reminder }),
    ...checkIn,
    offersTypedCode:
      input.offersTypedCode ??
      saved?.offersTypedCode ??
      onlineOnly(input.locations),
    updatedAt: now(),
  };
}

/** A wall-clock time moved by whole days, keeping its time of day. */
const shifted = (wall: string, days: number) =>
  `${addDays(wall.slice(0, 10), days)}${wall.slice(10)}`;

/** The calendar of the event's main requirement, if it has one. */
async function requirementCalendarId(
  tx: Database,
  requirementId: string | undefined,
): Promise<string | null> {
  if (!requirementId) return null;
  const [calendar] = await tx
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.requirementId, requirementId));
  return calendar?.id ?? null;
}

/**
 * The calendar column for the calendar the form picked: null for the main
 * requirement's own, so the event follows its main requirement.
 */
async function pickedCalendar(
  tx: Database,
  calendarId: string | null,
  mainRequirementId: string | undefined,
): Promise<string | null> {
  if (!calendarId) return null;
  const [calendar] = await tx
    .select({ id: calendars.id, requirementId: calendars.requirementId })
    .from(calendars)
    .where(
      and(eq(calendars.id, calendarId), isNull(calendars.subscribedGoogleId)),
    );
  if (!calendar) throw new NotFound("That calendar");
  return calendar.requirementId && calendar.requirementId === mainRequirementId
    ? null
    : calendar.id;
}

/** Refuses someone who may not suggest events for this calendar: they need the permission, and to see it. */
async function requireSuggesting(
  tx: Database,
  access: Access,
  calendarId: string | null,
) {
  if (!can(access, "suggest-events") || !calendarId) throw new Forbidden();
  const audience = whoCanSeeCalendar(
    await loadCalendarAudiences(tx),
    calendarId,
  );
  if (!canSeeCalendar(access, { audience })) throw new Forbidden();
}

/** Refuses to suggest an event that's over: nobody could approve it. */
function requireStillToCome(endsAt: Date) {
  if (endsAt > now()) return;
  throw new InvalidInput(
    "ends",
    "Choose a later date or time. An officer can't approve an event that's already over.",
  );
}

export const createEvent = withCheckedLinks(
  defineAction({
    name: "events.create",
    // The id is the form's idempotency key, so a double submit makes one event.
    input: eventFields
      .extend({
        id: z.uuid().optional(),
        files: newEventFiles.default([]),
        chat,
      })
      .superRefine(checkFields)
      .superRefine((v, ctx) => {
        if (v.repeat === "none") return;
        const plan = planSeries(v.starts.slice(0, 10), v.repeat);
        if (!plan.ok) {
          ctx.addIssue({
            code: "custom",
            path: ["repeat"],
            message: plan.message,
          });
        }
      }),
    // Edit access to the calendar it goes on, checked in `run`.
    permission: "any-member",
    feature: FEATURE,
    once: (input) => input,
    run: async ({ tx, actor, input }) => {
      const goesOn =
        input.calendarId ??
        (await requirementCalendarId(tx, input.attendCredit[0]?.requirementId));
      const access = await loadAccess(tx, actor.memberId);
      // Without edit access, someone who may suggest events saves one that
      // waits for the calendar's editors.
      const suggesting = !canEditCalendar(access, goesOn);
      if (suggesting) await requireSuggesting(tx, access, goesOn);
      const id = input.id ?? randomUUID();
      // A draft saved at this moment finishes first, so it's deleted below.
      await lockDraftId(tx, id);
      const [existing] = await tx
        .select({ id: events.id })
        .from(events)
        .where(eq(events.id, id));
      if (existing)
        return {
          id,
          title: input.title,
          created: false,
          events: 0,
          suggested: suggesting,
        };
      const organiserId = input.organiserId ?? actor.memberId;
      const { timeZone } = await getChapterSettings(tx);
      const parts = await prepareParts(tx, input, organiserId);

      // Every date of a series is an event of its own, each with the first's
      // time of day, length and sign-up times, moved to its date.
      const first = input.starts.slice(0, 10);
      let seriesId: string | null = null;
      let dates = [first];
      if (input.repeat !== "none") {
        const plan = planSeries(first, input.repeat);
        if (!plan.ok) throw new InvalidInput("repeat", plan.message);
        dates = plan.dates;
        [{ id: seriesId }] = await tx
          .insert(eventSeries)
          .values({ repeat: input.repeat })
          .returning({ id: eventSeries.id });
      }
      const calendarId = await pickedCalendar(
        tx,
        input.calendarId ?? null,
        input.attendCredit[0]?.requirementId,
      );
      const audience = await audiences(tx, input);
      await holdDescriptionImages(tx, input.description);
      const rows = dates.map((date, i) => {
        const days = daysBetween(first, date);
        const dated = {
          ...input,
          starts: shifted(input.starts, days),
          ends: shifted(input.ends, days),
          signUpsOpen: input.signUpsOpen && shifted(input.signUpsOpen, days),
          signUpsLock: input.signUpsLock && shifted(input.signUpsLock, days),
        };
        return {
          id: i === 0 ? id : randomUUID(),
          ...columns(timeZone, dated, organiserId),
          ...audience,
          calendarId,
          createdByMemberId: actor.memberId,
          seriesId,
          ...(suggesting && {
            suggestionState: "waiting",
            suggestedByMemberId: actor.memberId,
          }),
        };
      });
      if (suggesting) requireStillToCome(rows[0]!.endsAt);
      const chairCredits = await checkChairCredits(
        tx,
        input.chairCredits,
        parts.chairIds,
        rows[0]!.startsAt,
      );
      await tx.insert(events).values(rows);
      const ids = rows.map((r) => r.id);
      await writeCredits(tx, ids, parts.credits, ALL_KINDS);
      if (parts.chairIds.length) await writeChairs(tx, ids, parts.chairIds);
      if (chairCredits?.length) await writeChairCredits(tx, ids, chairCredits);
      if (suggesting) {
        await tellEditors(
          tx,
          { ...rows[0]!, repeats: seriesId !== null },
          goesOn,
          actor.memberId,
        );
      } else {
        for (const eventId of ids) await queueEventSync(tx, eventId);
        await timeEventReminders(tx, ids);
        await timeGuestAnswerReads(tx, ids);
        await scheduleAttendanceNotices(tx, ids);
      }
      await attachEventFiles(tx, actor, id, input.files, null);
      // Made from a draft, it leaves the drafts.
      await dropDraftOfEvent(tx, actor.memberId, id);
      if (input.chat) await makeEventChats(tx, actor.memberId, ids, input.chat);
      return {
        id,
        title: input.title,
        created: true,
        events: ids.length,
        suggested: suggesting,
      };
    },
    audit: (_input, event) =>
      event.created
        ? {
            summary: event.suggested
              ? "Suggested an event"
              : event.events > 1
                ? "Created a repeating event"
                : "Created an event",
            recordType: "event",
            recordId: event.id,
            recordName: event.title,
          }
        : null,
  }),
);

/** Loads the event for a change, refusing anyone who may not edit it. */
async function forEditing(tx: Database, actor: Actor, id: string) {
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  const event = await getEvent(tx, id);
  const access = await loadAccess(tx, actor.memberId);
  if (!event || !canEditEvent(access, event)) {
    throw eventRefusal(access, event);
  }
  return event;
}

/**
 * Runs an action on an event only for someone who may edit it, decided before
 * anything else they sent is looked at. To someone who can't see the event it
 * doesn't exist. The action checks again once it has the event locked.
 */
function forItsEditors<T>(action: Action<T>): Action<T> {
  return async (db, actor, raw, options) => {
    const sent = z.object({ id: z.uuid() }).safeParse(raw);
    const access =
      actor && sent.success ? await loadAccess(db, actor.memberId) : null;
    // With nobody signed in, no event named or events switched off, the action
    // has its own answer, which needs no event.
    if (sent.success && access && (await isOn(db, FEATURE, access))) {
      const event = await getEvent(db, sent.data.id);
      if (!event || !canSeeEvent(access, event)) {
        return { ok: false, error: "not-found" };
      }
      if (!canEditEvent(access, event))
        return { ok: false, error: "forbidden" };
    }
    return action(db, actor, raw, options);
  };
}

/** Which dates of a series a change reaches: this one, it and the later ones, or every one. */
const applyTo = z.enum(["this", "following", "all"]).default("this");
type ApplyTo = z.output<typeof applyTo>;

/**
 * The other dates of the event's series that a change reaches, locked. Each
 * must be one the actor may edit, or the whole change is refused. An event
 * that doesn't repeat, or a change to "this" date, reaches no others. A
 * change to a suggested date reaches only those still suggested, and one to a
 * date on the calendar only those on it.
 */
async function otherDates(
  tx: Database,
  actor: Actor,
  event: EventDetail,
  scope: ApplyTo,
) {
  if (!event.seriesId || scope === "this") return [];
  const others = await tx
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      cancelledAt: events.cancelledAt,
      organiserId: events.organiserMemberId,
      ...suggestionColumns,
    })
    .from(events)
    .where(
      and(
        eq(events.seriesId, event.seriesId),
        ne(events.id, event.id),
        event.suggestion ? isNotNull(events.suggestionState) : notSuggested,
        scope === "following" ? gte(events.startsAt, event.starts) : undefined,
      ),
    )
    .orderBy(asc(events.startsAt))
    .for("update");
  if (!others.length) return others;
  const access = await loadAccess(tx, actor.memberId);
  const ids = others.map((o) => o.id);
  const calendarOf = new Map(
    (await eventsWithCalendar(tx).where(inArray(events.id, ids))).map((r) => [
      r.eventId,
      r.calendarId,
    ]),
  );
  const chairs = await tx
    .select({ eventId: eventChairs.eventId, memberId: eventChairs.memberId })
    .from(eventChairs)
    .where(
      inArray(
        eventChairs.eventId,
        others.map((o) => o.id),
      ),
    );
  for (const other of others) {
    const chairIds = chairs
      .filter((c) => c.eventId === other.id)
      .map((c) => c.memberId);
    const calendarId = calendarOf.get(other.id) ?? null;
    if (
      !canEditEvent(access, {
        calendarId,
        organiserId: other.organiserId,
        chairIds,
        suggestion: suggestionOf(other),
      })
    ) {
      throw new Forbidden();
    }
  }
  return others;
}

/** The event and every date a change to it reaches, earliest first, all checked for who may edit them. */
async function datesInScope(
  tx: Database,
  actor: Actor,
  id: string,
  scope: ApplyTo,
) {
  await lockSeries(tx, id);
  const event = await forEditing(tx, actor, id);
  const others = await otherDates(tx, actor, event, scope);
  const dates = [
    {
      id: event.id,
      title: event.title,
      startsAt: event.starts,
      cancelledAt: event.cancelled?.at ?? null,
    },
    ...others,
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return { event, dates };
}

/**
 * What the form showed when it opened, and when that was. Null from a tab
 * opened before the form sent it.
 */
const loadedFields = eventFields
  .omit({ repeat: true })
  .extend({
    at: z.int(),
    // Left out while the chapter doesn't give chair credit.
    chairCredits: eventFields.shape.chairCredits.unwrap().optional(),
  })
  .nullish();

/** How far back an old tab may be undoing someone's change without knowing. */
const OLD_TAB_MS = 24 * 60 * 60 * 1000;

const changeEvent = withCheckedLinks(
  defineAction({
    name: "events.update",
    input: eventFields
      .omit({ repeat: true })
      .extend({
        id: z.uuid(),
        // With it, only what the person changed from it is saved, and a part
        // someone else changed meanwhile is refused. Left out, a save
        // replaces every field.
        loaded: loadedFields,
        // Ignored for an event that doesn't repeat.
        applyTo,
        files: newEventFiles.default([]),
        // They picked "Everyone in the chapter" themselves, rather than
        // leaving it as it was.
        choseEveryone: z.boolean().default(false),
        chat,
      })
      .superRefine(checkFields),
    // Whoever can edit the event, and every date it reaches; checked
    // against the event in `run`.
    permission: "any-member",
    feature: FEATURE,
    run: async ({ tx, actor, input: sent }) => {
      await lockSeries(tx, sent.id);
      const event = await forEditing(tx, actor, sent.id);
      const { timeZone } = await getChapterSettings(tx);
      // An old tab can't say what it showed. It may be undoing someone's
      // change, and must never open the event to more people.
      if (
        sent.loaded === null &&
        ((await audienceDiffers(tx, event, sent, timeZone)) ||
          (
            await changedBy(
              tx,
              event,
              new Date(now().getTime() - OLD_TAB_MS),
              actor.memberId,
            )
          ).length > 0)
      ) {
        throw new InvalidInput("", RELOAD_TO_SEE);
      }
      const merged = sent.loaded
        ? await mergeEdit(tx, {
            event,
            sent,
            loaded: sent.loaded,
            actorId: actor.memberId,
            timeZone,
          })
        : null;
      const refused = Object.keys(merged?.refused ?? {});
      if (merged && refused.length) {
        throw new InvalidInput(refused[0]!, CHANGED_MEANWHILE, merged.refused);
      }
      const input = { ...sent, ...merged?.fields };
      const organiserId =
        input.organiserId ?? event.organiserId ?? actor.memberId;
      const parts = await prepareParts(tx, input, organiserId, event);
      await holdDescriptionImages(tx, input.description, event.descriptionHtml);
      const submitted = {
        ...columns(timeZone, input, organiserId, event),
        // To the letter, rather than read back from what the form shows.
        ...(merged &&
          !merged.changed.has("times") && {
            startsAt: event.starts,
            endsAt: event.ends,
          }),
        ...(merged &&
          !merged.changed.has("description") && {
            description: event.descriptionHtml,
          }),
      };
      // Check-in someone else changed since, which the new times rule out: it
      // isn't put back to the starting choices without a word.
      if (
        sent.loaded?.checkInOpens &&
        merged?.changed.has("times") &&
        !merged.changed.has("checkIn")
      ) {
        const problem = checkInProblem(
          { starts: submitted.startsAt, ends: submitted.endsAt },
          event.checkInOpens,
          event.checkInCloses,
        );
        if (problem) throw new InvalidInput(problem.field, problem.message);
      }
      const chairCredits = await checkChairCredits(
        tx,
        input.chairCredits,
        parts.chairIds,
        submitted.startsAt,
      );
      const audience = await audiences(
        tx,
        input,
        merged
          ? { see: !merged.changedSee, signUp: !merged.changedSignUp }
          : undefined,
      );
      const [{ calendarId: ownCalendar }] = await tx
        .select({ calendarId: events.calendarId })
        .from(events)
        .where(eq(events.id, input.id));
      // Leaving the calendar out keeps it.
      const picked =
        input.calendarId === undefined
          ? ownCalendar
          : await pickedCalendar(
              tx,
              input.calendarId,
              input.attendCredit[0]?.requirementId,
            );

      // Moving it to another calendar, by picking one or by changing the main
      // requirement whose calendar it follows, needs edit access to both.
      const movesTo =
        picked ??
        (await requirementCalendarId(tx, input.attendCredit[0]?.requirementId));
      const access = await loadAccess(tx, actor.memberId);
      const theirs = event.suggestion?.byId === actor.memberId;
      // Its suggester changing a declined one submits it again.
      const resubmits = theirs && event.suggestion?.state === "declined";
      if (theirs) requireStillToCome(submitted.endsAt);
      if (theirs && !canEditCalendar(access, movesTo)) {
        await requireSuggesting(tx, access, movesTo);
      } else if (movesTo !== event.calendarId && !theirs) {
        if (
          !canEditCalendar(access, event.calendarId) ||
          !canEditCalendar(access, movesTo)
        ) {
          throw new Forbidden();
        }
      }

      // The other dates the change reaches, each keeping what it wasn't
      // changed in: only what the organiser changed on this date is changed there.
      const others = await otherDates(tx, actor, event, input.applyTo);
      // Read before anything is written, to tell what the save moved.
      const before = await timesAndPlaces(tx, [
        input.id,
        ...others.map((o) => o.id),
      ]);
      const markMoved = await watchCalendars(tx, [
        input.id,
        ...others.map((o) => o.id),
      ]);

      const wallOf = (at: Date) =>
        formatChapterTime(at, timeZone, "yyyy-MM-dd'T'HH:mm");
      const same = (a: Date | null, b: Date | null) =>
        a?.getTime() === b?.getTime();
      const creditsOf = (rows: { requirementId: string; amount: number }[]) =>
        JSON.stringify(rows.map((r) => [r.requirementId, r.amount]));
      const savedCredit: Record<CreditKind, string> = {
        attending: creditsOf(event.attendCredit),
        running: creditsOf(event.runCredit),
        driving: creditsOf(event.driverCredit),
      };
      const changedKinds = ALL_KINDS.filter(
        (kind) =>
          creditsOf(parts.credits.filter((c) => c.kind === kind)) !==
          savedCredit[kind],
      );
      const changed = {
        title: submitted.title !== event.title,
        description: submitted.description !== event.descriptionHtml,
        locations:
          JSON.stringify(submitted.locations) !==
          JSON.stringify(
            event.locations.map((l) => ({ text: l.text, note: l.note })),
          ),
        allDay: submitted.allDay !== event.allDay,
        organiser: submitted.organiserMemberId !== event.organiserId,
        volunteerChairs: submitted.volunteerChairs !== event.volunteerChairs,
        attendanceLimit: submitted.attendanceLimit !== event.attendanceLimit,
        calendar: picked !== ownCalendar,
        // Time of day and length; a date stays where it is.
        time:
          submitted.allDay !== event.allDay ||
          submitted.endsAt.getTime() - submitted.startsAt.getTime() !==
            event.ends.getTime() - event.starts.getTime() ||
          wallOf(submitted.startsAt).slice(11) !==
            wallOf(event.starts).slice(11),
        signUpsOpen: !same(submitted.signUpsOpenAt, event.signUpsOpenAt),
        signUpsLock: !same(submitted.signUpsLockAt, event.signUpsLockAt),
        chairs:
          JSON.stringify([...parts.chairIds].sort()) !==
          JSON.stringify([...event.chairIds].sort()),
        chairCredits:
          chairCredits !== null &&
          chairCreditKey(chairCredits) !== chairCreditKey(event.chairCredits),
        whoCanSee: !sameAudience(audience.whoCanSee, event.whoCanSee),
        whoCanSignUp: !sameAudience(audience.whoCanSignUp, event.whoCanSignUp),
        checkIn:
          submitted.checkInOpens !== event.checkInOpens ||
          submitted.checkInCloses !== event.checkInCloses,
        reminder:
          submitted.reminder !== undefined &&
          submitted.reminder !== event.reminder,
        typedCode: submitted.offersTypedCode !== event.offersTypedCode,
      };
      const anyChange =
        Object.values(changed).some(Boolean) || changedKinds.length > 0;

      // This date takes everything that was submitted. One changed on its own
      // says so.
      await tx
        .update(events)
        .set({
          ...submitted,
          ...audience,
          calendarId: picked,
          ...(event.seriesId && input.applyTo === "this" && anyChange
            ? { changedAlone: true }
            : {}),
        })
        .where(eq(events.id, input.id));
      await writeCredits(tx, [input.id], parts.credits, ALL_KINDS);
      await writeChairs(tx, [input.id], parts.chairIds);
      if (chairCredits) await writeChairCredits(tx, [input.id], chairCredits);

      let keptOwn = 0;
      if (others.length && anyChange) {
        const ids = others.map((o) => o.id);
        if (changed.calendar || changed.whoCanSee || changed.whoCanSignUp) {
          keptOwn = await spreadAudience(tx, event, ids, {
            ...(changed.calendar && { calendarId: picked }),
            // Who can sign up is some of who can see it, so they go together.
            ...(changed.whoCanSee && audience),
            ...(changed.whoCanSignUp && {
              whoCanSignUp: audience.whoCanSignUp,
            }),
          });
        }
        const common = {
          updatedAt: submitted.updatedAt,
          ...(changed.title && { title: submitted.title }),
          ...(changed.description && { description: submitted.description }),
          ...(changed.locations && { locations: submitted.locations }),
          ...(changed.allDay && { allDay: submitted.allDay }),
          ...(changed.organiser && {
            organiserMemberId: submitted.organiserMemberId,
          }),
          ...(changed.volunteerChairs && {
            volunteerChairs: submitted.volunteerChairs,
          }),
          ...(changed.attendanceLimit && {
            attendanceLimit: submitted.attendanceLimit,
          }),
          // Relative to each date's own times, so the same choice fits them all.
          ...(changed.checkIn && {
            checkInOpens: submitted.checkInOpens,
            checkInCloses: submitted.checkInCloses,
          }),
          ...(changed.reminder && { reminder: submitted.reminder }),
          ...(changed.typedCode && {
            offersTypedCode: submitted.offersTypedCode,
          }),
        };
        const perDate =
          changed.time || changed.signUpsOpen || changed.signUpsLock;
        if (!perDate) {
          await tx.update(events).set(common).where(inArray(events.id, ids));
        } else {
          const firstDate = wallOf(event.starts).slice(0, 10);
          const lastOffset = daysBetween(
            input.starts.slice(0, 10),
            input.ends.slice(0, 10),
          );
          for (const other of others) {
            const date = wallOf(other.startsAt).slice(0, 10);
            const days = daysBetween(firstDate, date);
            const when = changed.time
              ? columns(
                  timeZone,
                  {
                    ...input,
                    starts: `${date}${input.starts.slice(10)}`,
                    ends: `${addDays(date, lastOffset)}${input.ends.slice(10)}`,
                  },
                  organiserId,
                )
              : null;
            await tx
              .update(events)
              .set({
                ...common,
                ...(when && { startsAt: when.startsAt, endsAt: when.endsAt }),
                ...(changed.signUpsOpen && {
                  signUpsOpenAt: input.signUpsOpen
                    ? fromWallClock(shifted(input.signUpsOpen, days), timeZone)
                    : null,
                }),
                ...(changed.signUpsLock && {
                  signUpsLockAt: input.signUpsLock
                    ? fromWallClock(shifted(input.signUpsLock, days), timeZone)
                    : null,
                }),
              })
              .where(eq(events.id, other.id));
          }
        }
        if (changedKinds.length) {
          await writeCredits(tx, ids, parts.credits, changedKinds);
        }
        if (changed.chairs) await writeChairs(tx, ids, parts.chairIds);
        if (changed.chairCredits) {
          // Only to the dates with this date's chairs: a date with its own
          // chairs keeps its own chair credit.
          const same = [...parts.chairIds].sort().join();
          const chairsOf = await tx
            .select({
              eventId: eventChairs.eventId,
              memberId: eventChairs.memberId,
            })
            .from(eventChairs)
            .where(inArray(eventChairs.eventId, ids));
          const matching = ids.filter(
            (eventId) =>
              chairsOf
                .filter((c) => c.eventId === eventId)
                .map((c) => c.memberId)
                .sort()
                .join() === same,
          );
          if (matching.length) {
            await writeChairCredits(tx, matching, chairCredits!);
          }
        }
      }
      await markMoved();
      const movedUp: ListChange[] = [];
      // Only this choice puts an event kept off public Google calendars back
      // on one.
      const opened =
        input.choseEveryone && input.whoCanSee === "everyone"
          ? await allowOnPublic(tx, [input.id, ...others.map((o) => o.id)])
          : [];
      if (
        changed.attendanceLimit ||
        changed.time ||
        changed.signUpsLock ||
        changed.whoCanSee ||
        changed.whoCanSignUp ||
        changed.calendar ||
        movesTo !== event.calendarId
      ) {
        // A higher limit, a later close, or more people who can see it or sign
        // up can open spots to the waiting list. Every date changed is locked already.
        await fillSpot(tx, input.id, movedUp);
        if (anyChange)
          for (const other of others) await fillSpot(tx, other.id, movedUp);
      }
      if (changed.time) {
        await scheduleAttendanceNotices(tx, [
          input.id,
          ...others.map((o) => o.id),
        ]);
      }
      await attachEventFiles(tx, actor, input.id, input.files, null);
      // Done last: it holds the lock on who's in chats until the save ends, and
      // nothing should wait on another service while it does.
      const bringChatsInStep = async () => {
        const reached = [
          input.id,
          ...(anyChange ? others.map((o) => o.id) : []),
        ];
        // A chat for all the dates is a change to all of them, locked before
        // the chats are.
        const dates =
          input.chat === "one"
            ? await otherDates(tx, actor, event, "all")
            : others;
        await followEventChats(tx, [
          ...reached.map((eventId) => ({ eventId, signedUp: [] })),
          ...movedUp,
        ]);
        if (input.chat)
          await makeEventChats(
            tx,
            actor.memberId,
            [input.id, ...dates.map((d) => d.id)],
            input.chat,
            { editing: input.id },
          );
        if (changed.title)
          await renameEventChats(tx, reached, submitted.title, {
            justOne: input.applyTo === "this",
          });
      };
      // The dates of a repeating one that have passed stay declined.
      let submittedAgain: { id: string; startsAt: Date }[] = [];
      if (resubmits) {
        submittedAgain = await tx
          .update(events)
          .set({
            suggestionState: "waiting",
            suggestionDecidedByMemberId: null,
            suggestionDecidedAt: null,
            suggestionDeclineReason: null,
          })
          .where(
            and(
              event.seriesId
                ? eq(events.seriesId, event.seriesId)
                : eq(events.id, event.id),
              eq(events.suggestionState, "declined"),
              gt(events.endsAt, now()),
            ),
          )
          .returning({ id: events.id, startsAt: events.startsAt });
        submittedAgain.sort(
          (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
        );
      }
      const saved = {
        id: input.id,
        title: input.title,
        events: 1 + (anyChange ? others.length : 0),
        resubmitted: resubmits,
        /** Other dates whose own audience the change would have opened up. */
        keptOwn,
      };
      if (event.suggestion) {
        // Moved to another calendar, it waits for that one's editors.
        const moved = movesTo !== event.calendarId;
        if (theirs && (resubmits || moved)) {
          const startsAt = submitted.startsAt;
          await tellEditors(
            tx,
            { ...saved, startsAt, repeats: event.seriesId !== null },
            movesTo,
            actor.memberId,
          );
          // A date moved on its own is on another calendar than the rest.
          const told = new Set([movesTo]);
          for (const date of await withCalendars(tx, submittedAgain)) {
            if (told.has(date.calendarId)) continue;
            told.add(date.calendarId);
            await tellEditors(
              tx,
              { ...date, title: input.title, repeats: true },
              date.calendarId,
              actor.memberId,
            );
          }
        }
        await bringChatsInStep();
        // Nothing else hears of it until it's approved.
        return saved;
      }
      await queueEventChanged(tx, input.id, before, submitted.updatedAt);
      await queueEventSync(tx, input.id);
      for (const other of others) {
        if (anyChange || opened.includes(other.id)) {
          await queueEventSync(tx, other.id);
        }
      }
      // A reminder follows its event's start and its own choice, so it's
      // timed again only for the dates where one of them changed.
      const retime = changed.reminder || changed.allDay;
      const moved = submitted.startsAt.getTime() !== event.starts.getTime();
      await timeEventReminders(tx, [
        ...(retime || moved ? [input.id] : []),
        ...(anyChange && (retime || changed.time)
          ? others.map((o) => o.id)
          : []),
      ]);
      if (changed.signUpsLock) {
        await timeGuestAnswerReads(tx, [
          input.id,
          ...(anyChange ? others.map((o) => o.id) : []),
        ]);
      }
      await bringChatsInStep();
      return saved;
    },
    audit: (_input, event) => ({
      summary: event.resubmitted
        ? "Submitted a suggested event again"
        : event.events > 1
          ? "Changed a repeating event"
          : "Changed an event",
      recordType: "event",
      recordId: event.id,
      recordName: event.title,
    }),
  }),
);

export const updateEvent = forItsEditors(changeEvent);

/**
 * Changes who can see and sign up for the event's other dates, or their
 * calendar. A date with an audience of its own keeps it when the change would
 * let more people in: nobody opens a date by editing another one. Returns how
 * many kept theirs.
 */
async function spreadAudience(
  tx: Database,
  event: EventDetail,
  ids: string[],
  change: Partial<
    Pick<
      typeof events.$inferSelect,
      "calendarId" | "whoCanSee" | "whoCanSignUp"
    >
  >,
): Promise<number> {
  const dates = await tx
    .select({
      id: events.id,
      calendarId: events.calendarId,
      whoCanSee: events.whoCanSee,
      whoCanSignUp: events.whoCanSignUp,
    })
    .from(events)
    .where(inArray(events.id, ids));
  const calendarRows = await loadCalendarAudiences(tx);
  const reach = await loadReach(tx, ...(await heldThroughBreaks(tx)));
  const who = (d: Omit<(typeof dates)[number], "id">) => ({
    whoCanSee: d.whoCanSee,
    whoCanSignUp: d.whoCanSignUp,
    // A requirement's own calendar is for everyone.
    calendar: whoCanSeeCalendar(calendarRows, d.calendarId),
  });
  const takes = dates.filter((d) => {
    const own =
      d.calendarId !== event.pickedCalendarId ||
      !sameAudience(d.whoCanSee, event.whoCanSee) ||
      !sameAudience(d.whoCanSignUp, event.whoCanSignUp);
    return !own || !opensUp(reach, who(d), who({ ...d, ...change }));
  });
  if (takes.length) {
    await tx
      .update(events)
      .set(change)
      .where(
        inArray(
          events.id,
          takes.map((d) => d.id),
        ),
      );
  }
  return dates.length - takes.length;
}

/** Chair credit as a value to compare, whatever order it came in. */
const chairCreditKey = (
  rows: { memberId: string; requirementId: string; amount: number }[],
) =>
  rows
    .map((r) => `${r.memberId}:${r.requirementId}:${r.amount}`)
    .sort()
    .join();

/** A cancelled event takes no sign-ups, volunteers or notes, and what was there stays. */
function refuseIfCancelled(event: Pick<EventDetail, "cancelled">) {
  if (event.cancelled)
    throw new InvalidInput(
      "",
      "This event was cancelled, so it can't be changed.",
    );
}

export const volunteerToChair = defineAction({
  name: "events.volunteer-to-chair",
  input: z.object({ id: z.uuid() }),
  // Anyone the event lets sign up; checked below.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // One volunteer at a time per event, so two can't take the last place.
    await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, input.id))
      .for("update");
    const event = await getEvent(tx, input.id);
    if (!event) throw new NotFound("That event");
    const access = await loadAccess(tx, actor.memberId);
    if (!canSeeEvent(access, event)) throw new NotFound("That event");
    if (!mayJoinEvent(access, event)) throw new Forbidden();
    refuseIfCancelled(event);
    if (event.chairIds.includes(actor.memberId)) {
      return { id: event.id, title: event.title, added: false };
    }
    // They can be removed from the chapter while this is on its way.
    if (!(await holdMembership(tx, [actor.memberId])).length) {
      throw new Forbidden();
    }
    if (!hasRoomToVolunteer(event)) {
      throw new InvalidInput(
        "",
        "All the chair spots are taken. Ask the organiser to add more.",
      );
    }
    await tx
      .insert(eventSignUps)
      .values({ eventId: event.id, memberId: actor.memberId })
      .onConflictDoUpdate({
        target: [eventSignUps.eventId, eventSignUps.memberId],
        set: { cancelledAt: null },
      });
    await tx.insert(eventChairs).values({
      eventId: event.id,
      memberId: actor.memberId,
      volunteered: true,
    });
    await scheduleAttendanceNotices(tx, [event.id]);
    await queueMemberCopy(tx, event.id, actor.memberId);
    // Last, since it holds the lock on who's in chats until the change is saved.
    await followEventChat(
      tx,
      event.id,
      event.signedUpIds.includes(actor.memberId) ? [] : [actor.memberId],
    );
    return { id: event.id, title: event.title, added: true };
  },
  audit: (_input, event) =>
    event.added
      ? {
          summary: "Volunteered to chair an event",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

// Signing up and cancelling, for members the event lets sign up. Each locks
// the event's row first, so the open and lock times are read once for the
// whole change.

/**
 * The event, locked, refusing a change once sign-ups aren't open. An event
 * the member can't see is not found; `joining` also needs them to be in who
 * can sign up. Leaving, or changing a note, only needs them to see it: people
 * already on the list keep their spot when who can sign up changes.
 */
async function openForSignUps(
  tx: Database,
  id: string,
  memberId: string,
  joining = false,
): Promise<EventDetail> {
  await tx
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  const event = await getEvent(tx, id);
  if (!event) throw new NotFound("That event");
  const access = await loadAccess(tx, memberId);
  if (!canSeeEvent(access, event)) throw new NotFound("That event");
  if (joining && !mayJoinEvent(access, event)) throw new Forbidden();
  refuseIfCancelled(event);
  const window = signUpWindow(event, now());
  if (window.state === "locked") {
    throw new InvalidInput("", "Sign-ups are locked.");
  }
  if (window.state === "not-open") {
    const { timeZone } = await getChapterSettings(tx);
    throw new InvalidInput(
      "",
      `Sign-ups open ${formatChapterTime(window.opensAt, timeZone, "EEE, MMM d 'at' h:mm a")}.`,
    );
  }
  return event;
}

const noteFields = {
  note: z
    .string()
    .trim()
    .max(200, "Keep the note to 200 characters.")
    .optional(),
  noteForEveryone: z.boolean().optional(),
};

/** Changes the note on someone's sign-up. Answers whether it said something else. */
async function changeNote(
  tx: Database,
  eventId: string,
  memberId: string,
  { note, noteForEveryone }: { note?: string; noteForEveryone?: boolean },
): Promise<boolean> {
  const to = {
    note: note || null,
    noteForEveryone: noteForEveryone ?? false,
  };
  const changed = await tx
    .update(eventSignUps)
    .set(to)
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        eq(eventSignUps.memberId, memberId),
        isNull(eventSignUps.cancelledAt),
        or(
          sql`${eventSignUps.note} is distinct from ${to.note}`,
          ne(eventSignUps.noteForEveryone, to.noteForEveryone),
        ),
      ),
    )
    .returning({ memberId: eventSignUps.memberId });
  return changed.length > 0;
}

/** The event's chat, for whoever has just signed up: to join, or to open. */
async function chatOf(tx: Database, eventId: string, actor: Actor) {
  if (!(await isOnForAnyone(tx, "messages"))) return null;
  const access = await loadAccess(tx, actor.memberId);
  return (await eventChatsFor(tx, access, [eventId])).get(eventId) ?? null;
}

export const signUpForEvent = defineAction({
  name: "events.sign-up",
  input: z.object({ id: z.uuid(), ...noteFields }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await openForSignUps(tx, input.id, actor.memberId, true);
    // Signing up again is safe: a retry finds it done. A note that came with it
    // is the one they want now, though: the first try's answer may never have
    // come, and they changed it since. Without one, the note there is stays.
    if (event.signedUpIds.includes(actor.memberId)) {
      const noteChanged =
        input.note !== undefined &&
        (await changeNote(tx, event.id, actor.memberId, input));
      return {
        id: event.id,
        title: event.title,
        added: false,
        noteChanged,
        chat: await chatOf(tx, event.id, actor),
      };
    }
    // They can be removed from the chapter while this is on its way.
    if (!(await holdMembership(tx, [actor.memberId])).length) {
      throw new Forbidden();
    }
    // The event's row is locked and the count read under it, so two members
    // after the last spot can't both take it.
    if (isFull(event)) {
      throw new InvalidInput("", "This event is full.");
    }
    const values = {
      note: input.note || null,
      noteForEveryone: input.noteForEveryone ?? false,
      cancelledAt: null,
    };
    await tx
      .insert(eventSignUps)
      .values({ eventId: event.id, memberId: actor.memberId, ...values })
      .onConflictDoUpdate({
        target: [eventSignUps.eventId, eventSignUps.memberId],
        set: values,
      });
    await leaveForSignUpList(tx, event.id, actor.memberId);
    await queueMemberCopy(tx, event.id, actor.memberId);
    await followEventChat(tx, event.id, [actor.memberId]);
    return {
      id: event.id,
      title: event.title,
      added: true,
      noteChanged: false,
      chat: await chatOf(tx, event.id, actor),
    };
  },
  audit: (_input, event) =>
    event.added || event.noteChanged
      ? {
          summary: event.added
            ? "Signed up for an event"
            : "Changed a sign-up note",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

export const cancelEventSignUp = defineAction({
  name: "events.cancel-sign-up",
  input: z.object({ id: z.uuid() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const event = await openForSignUps(tx, input.id, actor.memberId);
    // Off the list is out of the carpools: their seat goes, and a driver's
    // riders are told.
    if (!(await takeOffSignUpList(tx, event, actor.memberId))) {
      return { id: event.id, title: event.title, cancelled: false };
    }
    // Their spot goes to the next person waiting, under the same lock.
    await fillSpot(tx, event.id);
    return { id: event.id, title: event.title, cancelled: true };
  },
  audit: (_input, event) =>
    event.cancelled
      ? {
          summary: "Cancelled a sign-up",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");

// A summary, or the times arrived and left, never both.
const attendanceFields = z
  .object({
    id: z.uuid(),
    summary: z
      .string()
      .trim()
      .min(1, "Say what you did.")
      .max(500, "Keep what you did to 500 characters or fewer.")
      .optional(),
    arrived: clockTime.optional(),
    left: clockTime.optional(),
  })
  .superRefine((v, ctx) => {
    const times = v.arrived !== undefined || v.left !== undefined;
    const complete =
      v.summary !== undefined
        ? !times
        : v.arrived !== undefined && v.left !== undefined;
    if (!complete) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a summary, or the times you arrived and left.",
      });
    }
  });

/**
 * A member on an event's list says what they did, from the moment it ends
 * until it's closed. Sending again replaces what they sent. It waits for the
 * closer and gives no credit.
 */
export const submitAttendance = defineAction({
  name: "events.submit-attendance",
  input: attendanceFields,
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // Locked, so an event can't close between the check and the save.
    await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.id, input.id))
      .for("update");
    const event = await getEvent(tx, input.id);
    const signedUp = event?.signedUpIds.includes(actor.memberId);
    if (!event || !signedUp) {
      throw eventRefusal(await loadAccess(tx, actor.memberId), event);
    }
    refuseIfCancelled(event);
    // Its own key, so the form knows to stop offering to send.
    if (event.closedAt) {
      throw new InvalidInput(
        "closed",
        "This event was closed, so attendance can't be sent. Ask the organiser.",
      );
    }
    // Held, so nothing they send outlasts their account being deleted.
    if (!(await holdMembership(tx, [actor.memberId])).length) {
      throw new Forbidden();
    }
    if (now() < event.ends) {
      throw new InvalidInput(
        "",
        "The event hasn't ended yet. Send attendance once it has.",
      );
    }
    // Earlier on the clock is only right on an event that runs past midnight.
    const { arrived, left } = input;
    if (arrived !== undefined && left !== undefined && left <= arrived) {
      const { timeZone } = await getChapterSettings(tx);
      const day = (at: Date) => formatChapterTime(at, timeZone, "yyyy-MM-dd");
      // An event ending at midnight ends on the day before, though someone
      // may have left right at midnight.
      const oneDay =
        day(event.starts) === day(new Date(event.ends.getTime() - 1));
      const atMidnight = left === "00:00" && arrived !== "00:00";
      if (oneDay && !atMidnight) {
        throw new InvalidInput(
          "left",
          "Enter a time you left after the time you arrived.",
        );
      }
    }
    const values = {
      summary: input.summary ?? null,
      arrived: input.arrived ?? null,
      left: input.left ?? null,
      updatedAt: now(),
    };
    await tx
      .insert(eventAttendance)
      .values({ eventId: event.id, memberId: actor.memberId, ...values })
      .onConflictDoUpdate({
        target: [eventAttendance.eventId, eventAttendance.memberId],
        set: values,
      });
    return { id: event.id, title: event.title };
  },
  audit: (_input, event) => ({
    summary: "Sent attendance for an event",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

/** Changes the member's own note on an event they're signed up for; empty removes it. */
export const saveSignUpNote = defineAction({
  name: "events.save-sign-up-note",
  input: z.object({
    id: z.uuid(),
    note: noteFields.note,
    noteForEveryone: z.boolean(),
  }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    // A note changes with the sign-up, so not once sign-ups lock.
    const event = await openForSignUps(tx, input.id, actor.memberId);
    const saved = await tx
      .update(eventSignUps)
      .set({ note: input.note || null, noteForEveryone: input.noteForEveryone })
      .where(
        and(
          eq(eventSignUps.eventId, event.id),
          eq(eventSignUps.memberId, actor.memberId),
          isNull(eventSignUps.cancelledAt),
        ),
      )
      .returning({ memberId: eventSignUps.memberId });
    if (!saved.length)
      throw new InvalidInput("", "Sign up first, then add a note.");
    return event;
  },
  audit: (_input, event) => ({
    summary: "Changed a sign-up note",
    recordType: "event",
    recordId: event.id,
    recordName: event.title,
  }),
});

// Cancelling and deleting. Both reach the dates of a series the same way a
// change does, and both need permission on every date they reach.

const cancelFields = z.object({
  id: z.uuid(),
  applyTo,
  message: z.string().trim().max(1000).optional(),
});

/** What a try at cancelling sent, for telling whether a later one differs. */
const cancelSent = ({
  id,
  applyTo,
  message,
}: z.output<typeof cancelFields>) => ({
  id,
  applyTo,
  message: message || undefined,
});

/**
 * Who had cancelled this event before this press, and which dates with it, when
 * their people were told something else than what's written now: another officer,
 * while the dialog was open, or this one's own first try, when this one reaches
 * more dates. Null when there's nothing to say, or the first try did it all.
 */
async function cancelledBefore(
  tx: Database,
  actor: Actor,
  input: z.output<typeof cancelFields>,
  { cancelled }: EventDetail,
  dates: { startsAt: Date; cancelledAt: Date | null }[],
  justNow: number,
): Promise<CancelledBefore | null> {
  if (!cancelled) return null;
  const isOwn = cancelled.byId === actor.memberId;
  if (isOwn) {
    const isChanged =
      (cancelled.message || undefined) !== (input.message || undefined) &&
      (await sentSomethingElse(
        tx,
        "events.cancel",
        actor.memberId,
        requestOf("events.cancel", cancelSent(input))!,
      ));
    if (justNow === 0 || !isChanged) return null;
  }
  // One press cancels all its dates at the same moment.
  const theirs = dates.filter(
    (d) => d.cancelledAt?.getTime() === cancelled.at.getTime(),
  );
  const { timeZone } = await getChapterSettings(tx);
  const name =
    !isOwn && cancelled.byId
      ? (await loadNamesOrFormer(tx, [cancelled.byId])).get(cancelled.byId)
          ?.name
      : undefined;
  return {
    isOwn,
    by: name && name !== FORMER_MEMBER ? name : null,
    dates: theirs.length,
    day: formatChapterTime(theirs[0]!.startsAt, timeZone, "EEE, MMM d"),
  };
}

export const cancelEvent = defineAction({
  name: "events.cancel",
  input: cancelFields,
  once: cancelSent,
  // Whoever can edit the event, and every date it reaches; checked
  // against each date in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { event, dates } = await datesInScope(
      tx,
      actor,
      input.id,
      input.applyTo,
    );
    // Nobody could sign up for it, so there's nobody to tell: it's deleted.
    if (event.suggestion) throw new InvalidInput("", NOT_ON_CALENDAR);
    // A date already cancelled keeps who, when and what was said.
    // Once a date has started it can be cancelled only while the chapter
    // allows it; a series' started dates are left as they are otherwise.
    const at = now();
    const late = (await getChapterSettings(tx)).cancelAfterStart;
    if (!late && !event.cancelled && event.starts <= at) {
      throw new InvalidInput("", "It has started, so it can't be cancelled.");
    }
    const open = dates.filter(
      (d) => !d.cancelledAt && (late || d.startsAt > at),
    );
    const ids = open.map((d) => d.id);
    // Cancelling an event with participants says why, to them and on its page.
    if (!input.message && (await withParticipants(tx, ids)).size) {
      throw new InvalidInput("message", "Say why it's cancelled.");
    }
    if (late && ids.length) {
      // A started date gave its credit as if it happened: take back what
      // closing, linked events and chairs got from it. Credit added by hand
      // has no event, so stays.
      await tx.delete(credits).where(inArray(credits.eventId, ids));
    }
    if (ids.length) {
      await tx
        .update(events)
        .set({
          cancelledAt: at,
          cancelledByMemberId: actor.memberId,
          cancelMessage: input.message || null,
          updatedAt: at,
        })
        .where(inArray(events.id, ids));
      // A cancelled part no longer counts, so its set may be complete now.
      for (const linkId of await setsOf(tx, ids)) {
        await recomputeLinkedCredit(tx, linkId);
      }
      await queueSideEffect(tx, {
        key: eventCancelledKey(ids),
        kind: EVENT_CANCELLED_KIND,
        payload: { eventIds: ids },
      });
      // Google's copies go too, the chapter's and members' own.
      for (const id of ids) await queueEventSync(tx, id);
    }
    return {
      id: event.id,
      title: event.title,
      cancelled: ids.length,
      before: await cancelledBefore(tx, actor, input, event, dates, ids.length),
    };
  },
  audit: (_input, event) =>
    event.cancelled
      ? {
          summary:
            event.cancelled > 1
              ? "Cancelled a repeating event"
              : "Cancelled an event",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});

/**
 * The credit cancelling these dates takes back, for the "Cancel this event?"
 * confirmation, or null when they gave none.
 */
async function creditGiven(db: Database, ids: string[]) {
  if (!ids.length) return null;
  const given = await db
    .select({
      memberId: credits.memberId,
      requirementId: credits.requirementId,
      amount: credits.amount,
    })
    .from(credits)
    .where(inArray(credits.eventId, ids));
  // The main requirement first, as the event lists them.
  const inOrder = await db
    .select({ id: eventCredits.requirementId })
    .from(eventCredits)
    .where(inArray(eventCredits.eventId, ids))
    .orderBy(asc(eventCredits.position));
  const reqs = await requirementsById(db, [
    ...new Set(given.map((g) => g.requirementId)),
  ]);
  const requirements = [
    ...new Set([...inOrder.map((r) => r.id), ...reqs.keys()]),
  ].flatMap((id) => reqs.get(id) ?? []);
  return { given, requirements };
}

async function creditTakenBack(
  db: Database,
  ids: string[],
): Promise<string | null> {
  const found = await creditGiven(db, ids);
  const lost = found && lostCreditWords(found.given, found.requirements);
  if (!lost) return null;
  return ids.length > 1
    ? `Credit from the dates that have already started is taken back: ${lost}`
    : `It has already started, so the credit it gave is taken back: ${lost}`;
}

/** Who a cancellation would tell and the credit it takes back, for the "Cancel this event?" confirmation. */
export const describeEventCancel = defineRead({
  input: z.object({ id: z.uuid(), applyTo }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const { dates } = await datesInScope(db, actor, input.id, input.applyTo);
    // The dates cancelling reaches: started ones only while late cancels are on.
    const at = now();
    const late = (await getChapterSettings(db)).cancelAfterStart;
    const open = dates.filter(
      (d) => !d.cancelledAt && (late || d.startsAt > at),
    );
    const { signUps } = await whatDeletingTakes(
      db,
      open.map((d) => d.id),
    );
    const names = await loadMemberNames(db, [
      ...new Set(signUps.map((s) => s.memberId)),
    ]);
    const busy = await withParticipants(
      db,
      open.map((d) => d.id),
    );
    return {
      events: open.length,
      datesWithParticipants: busy.size,
      creditTaken: await creditTakenBack(
        db,
        open.map((d) => d.id),
      ),
      people: [...names.values()]
        .map((m) => ({ id: m.id, name: m.name, initials: m.initials }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

/** The members signed up (a cancelled sign-up doesn't count), the stored files and the Google calendars holding a copy of these events. */
async function whatDeletingTakes(tx: Database, eventIds: string[]) {
  if (!eventIds.length) return { signUps: [], files: [], googleCalendars: [] };
  const signUps = await tx
    .select({ eventId: eventSignUps.eventId, memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(
        inArray(eventSignUps.eventId, eventIds),
        isNull(eventSignUps.cancelledAt),
      ),
    );
  const files = await tx
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.belongsToType, "event"),
        inArray(storedFiles.belongsToId, eventIds),
        isNull(storedFiles.deletedAt),
      ),
    );
  const googleCalendars = (
    await tx
      .selectDistinct({ name: calendars.name })
      .from(googleEventCopies)
      .innerJoin(
        calendars,
        eq(calendars.googleCalendarId, googleEventCopies.googleCalendarId),
      )
      .where(inArray(googleEventCopies.eventId, eventIds))
      .orderBy(asc(calendars.name))
  ).map((c) => c.name);
  return { signUps, files, googleCalendars };
}

/**
 * Why these dates can't be deleted: some have participants and aren't
 * cancelled, since a cancelled event's people were told then. Null when they can.
 */
async function deleteRefusal(
  db: Database,
  dates: { id: string; startsAt: Date; cancelledAt: Date | null }[],
): Promise<string | null> {
  const busy = await withParticipants(
    db,
    dates.filter((d) => !d.cancelledAt).map((d) => d.id),
  );
  const blocked = dates.filter((d) => busy.has(d.id));
  if (!blocked.length) return null;
  if (dates.length === 1) {
    return "This event has participants, so it can't be deleted. Cancel it first.";
  }
  const { timeZone } = await getChapterSettings(db);
  const days = blocked.map((d) =>
    formatChapterTime(d.startsAt, timeZone, "EEE, MMM d"),
  );
  if (days.length === 1) {
    return `${days[0]} has participants, so it can't be deleted. Cancel it first, or choose other dates.`;
  }
  const named =
    days.length === 2
      ? `${days[0]} and ${days[1]}`
      : `${days[0]}, ${days[1]} and ${days.length - 2} more`;
  return `${days.length} of these dates have participants, so the event can't be deleted: ${named}. Cancel those dates first, or choose other dates.`;
}

/** What deleting would take, for the "Delete this event?" confirmation. */
export const describeEventDelete = defineRead({
  input: z.object({ id: z.uuid(), applyTo }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ db, actor, input }) => {
    const { dates } = await datesInScope(db, actor, input.id, input.applyTo);
    const { signUps, files, googleCalendars } = await whatDeletingTakes(
      db,
      dates.map((d) => d.id),
    );
    return {
      refusal: await deleteRefusal(db, dates),
      events: dates.length,
      members: new Set(signUps.map((s) => s.memberId)).size,
      files: files.length,
      googleCalendars,
      credit: await creditLostByDeleting(
        db,
        dates.map((d) => d.id),
      ),
    };
  },
});

/** The credit closing gave that deleting these events takes back; left out when they gave none. */
async function creditLostByDeleting(db: Database, ids: string[]) {
  const found = await creditGiven(db, ids);
  return (found && lostCreditRow(found.given, found.requirements)) ?? undefined;
}

export const deleteEvent = defineAction({
  name: "events.delete",
  input: z.object({ id: z.uuid(), applyTo }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const { event, dates } = await datesInScope(
      tx,
      actor,
      input.id,
      input.applyTo,
    );
    const { timeZone } = await getChapterSettings(tx);
    const { signUps, files } = await whatDeletingTakes(
      tx,
      dates.map((d) => d.id),
    );
    // A sign-up locks its event, so it has either committed before this looks
    // or waits until this has deleted.
    await tx
      .select({ id: events.id })
      .from(events)
      .where(
        inArray(
          events.id,
          dates.map((d) => d.id),
        ),
      )
      .orderBy(asc(events.id))
      .for("update");
    const refusal = await deleteRefusal(tx, dates);
    if (refusal) throw new InvalidInput("", refusal);
    // Each member hears once for each date they were signed up for; a cancelled
    // date told them already.
    for (const date of dates.filter((d) => !d.cancelledAt)) {
      const day = formatChapterTime(date.startsAt, timeZone, "EEE, MMM d");
      for (const signUp of signUps.filter((s) => s.eventId === date.id)) {
        await sendNotification(tx, {
          key: `event-deleted:${date.id}:${signUp.memberId}`,
          memberId: signUp.memberId,
          category: "events",
          kind: "event-deleted",
          icon: "trash-2",
          text: [
            { text: date.title, bold: true },
            {
              text: ` on ${day} was deleted. You're no longer signed up.`,
            },
          ],
          href: null,
          email: { subject: `${date.title} on ${day} was deleted` },
        });
      }
    }
    // The objects go once the deletion commits, so a refusal never leaves a
    // record whose file is gone.
    for (const file of files) {
      await removeStoredFileAfterCommit(
        tx,
        file,
        actor.memberId,
        "Its event was deleted",
      );
    }
    const sets = await setsOf(
      tx,
      dates.map((d) => d.id),
    );
    const keepChats = await keepEventChats(
      tx,
      dates.map((d) => d.id),
    );
    // Sign-ups, credit and chairs go with the event.
    await tx.delete(events).where(
      inArray(
        events.id,
        dates.map((d) => d.id),
      ),
    );
    await keepChats();
    // The sets it was part of are smaller now, so they may be complete.
    for (const linkId of sets) await recomputeLinkedCredit(tx, linkId);
    // Each date's Google copy goes with it.
    for (const date of dates) await queueEventSync(tx, date.id);
    return {
      id: event.id,
      title: event.title,
      deleted: dates.length,
      dates: dates.map((d) => ({ id: d.id, title: d.title })),
    };
  },
  audit: (_input, result) =>
    result.dates.map((d) => ({
      summary: "Deleted an event",
      recordType: "event",
      recordId: d.id,
      recordName: d.title,
    })),
});

/** The linked sets the events are parts of. */
async function setsOf(tx: Database, ids: string[]): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ linkId: events.linkId })
    .from(events)
    .where(and(inArray(events.id, ids), isNotNull(events.linkId)));
  return rows.map((r) => r.linkId!);
}

/**
 * The parts of a set, locked one by one in a fixed order (before the set
 * itself, as closing does), refusing anyone who can't edit every one, and
 * refused once one has closed: its credit may already count.
 */
async function forLinking(tx: Database, actor: Actor, ids: string[]) {
  const sorted = [...new Set(ids)].sort();
  for (const id of sorted) {
    const event = await forEditing(tx, actor, id);
    if (event.suggestion) throw new InvalidInput("", NOT_ON_CALENDAR);
  }
  const parts = await tx
    .select({ id: events.id, linkId: events.linkId, closedAt: events.closedAt })
    .from(events)
    .where(inArray(events.id, sorted));
  if (parts.some((p) => p.closedAt)) {
    throw new InvalidInput(
      "",
      "One of these linked events has closed, so the links can't change.",
    );
  }
  return parts;
}

/**
 * Makes a set of linked events, or with `linkId` adds events to one. A
 * member then gets the parts' credit only once they've attended every part.
 */
export const linkEvents = defineAction({
  name: "events.link",
  input: z.object({
    eventIds: z.array(z.uuid()).min(1).max(50),
    name: z.string().trim().min(1).max(200),
    linkId: z.uuid().optional(),
  }),
  // Whoever can edit every part; checked against each event in `run`.
  permission: "any-member",
  feature: "linked-events",
  run: async ({ tx, actor, input }) => {
    const already = input.linkId
      ? await tx
          .select({ id: events.id })
          .from(events)
          .where(eq(events.linkId, input.linkId))
      : [];
    const parts = await forLinking(tx, actor, [
      ...input.eventIds,
      ...already.map((p) => p.id),
    ]);
    let set: { id: string; name: string | null } | undefined;
    if (input.linkId) {
      [set] = await tx
        .select({ id: eventLinks.id, name: eventLinks.name })
        .from(eventLinks)
        .where(eq(eventLinks.id, input.linkId))
        .for("update");
      if (!set) throw new NotFound("That set of linked events");
    }
    if (parts.length < 2) {
      throw new InvalidInput("eventIds", "Choose another event to link.");
    }
    if (parts.some((p) => p.linkId && p.linkId !== set?.id)) {
      throw new InvalidInput("eventIds", "That event is already linked.");
    }
    if (!set) {
      [set] = await tx
        .insert(eventLinks)
        .values({ name: input.name, createdByMemberId: actor.memberId })
        .returning({ id: eventLinks.id, name: eventLinks.name });
    }
    await tx
      .update(events)
      .set({ linkId: set!.id })
      .where(
        inArray(
          events.id,
          parts.map((p) => p.id),
        ),
      );
    await recomputeLinkedCredit(tx, set!.id);
    return { id: set!.id, name: set!.name ?? input.name };
  },
  audit: (_input, set) => ({
    summary: "Linked events",
    recordType: "event-link",
    recordId: set.id,
    recordName: set.name,
  }),
});

/**
 * Takes an event out of its linked set. A set needs two parts, so taking
 * out the last but one ends it.
 */
export const unlinkEvent = defineAction({
  name: "events.unlink",
  input: z.object({ eventId: z.uuid() }),
  // Whoever can edit every part; checked against each event in `run`.
  permission: "any-member",
  feature: "linked-events",
  run: async ({ tx, actor, input }) => {
    const [event] = await tx
      .select({ title: events.title, linkId: events.linkId })
      .from(events)
      .where(eq(events.id, input.eventId));
    if (!event) throw new NotFound("That event");
    if (!event.linkId) {
      await forEditing(tx, actor, input.eventId);
      return { id: input.eventId, title: event.title, changed: false };
    }
    const parts = await tx
      .select({ id: events.id })
      .from(events)
      .where(eq(events.linkId, event.linkId));
    await forLinking(
      tx,
      actor,
      parts.map((p) => p.id),
    );
    const left = parts.filter((p) => p.id !== input.eventId);
    if (left.length < 2) {
      await tx.delete(eventLinks).where(eq(eventLinks.id, event.linkId));
    } else {
      await tx
        .update(events)
        .set({ linkId: null })
        .where(eq(events.id, input.eventId));
      await recomputeLinkedCredit(tx, event.linkId);
    }
    return { id: input.eventId, title: event.title, changed: true };
  },
  audit: (_input, event) =>
    event.changed
      ? {
          summary: "Took an event out of its linked set",
          recordType: "event",
          recordId: event.id,
          recordName: event.title,
        }
      : null,
});
