import { and, asc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  nextRequirementColor,
  REQUIREMENT_COLORS,
} from "../../lib/requirement-colors.ts";
import {
  audienceKeys,
  outsideWhoCanSee,
  type Audience,
  type Reach,
} from "../../lib/audience.ts";
import {
  canSeeCalendar,
  heldToday,
  loadReach,
  reachedMembers,
  stillInHq,
  type AudienceRow,
} from "../audience.ts";
import {
  CALENDAR_SHARE_KIND,
  CALENDAR_UNSHARE_KIND,
  calendarAddresses,
  calendarSharing,
  queueCalendarShare,
} from "../calendar-sharing.ts";
import {
  calendarOfEvent,
  countIfPublic,
  eventIdsOn,
  eventsToMove,
  eventsWithCalendar,
  getCalendar,
  googleCalendarsOn,
  googleDeleteNeeded,
  otherCalendarColors,
  queueCalendarCreate,
  queueCalendarDelete,
  queueCalendarRename,
  queueCalendarSharing,
  watchCalendars,
  type CalendarAudience,
} from "../calendars.ts";
import { now } from "../clock.ts";
import { CHANGED_MEANWHILE, RELOAD_TO_SEE } from "../../lib/event-changes.ts";
import { googleCalendarId } from "../../lib/google-calendar-id.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import {
  cannotSee,
  isPublicCalendar,
  queueRead,
  readTheirEvents,
  sixMonthsFrom,
} from "../subscribed-calendars.ts";
import type { Database } from "../db/index.ts";
import {
  calendarAudiences,
  calendarEditors,
  calendars,
  eventCredits,
  events,
  eventSignUps,
  groups,
  members,
  positions,
  roles,
} from "../db/schema.ts";
import { googleAddress } from "../google/accounts.ts";
import { addingSettings } from "../google/member-copies.ts";
import { loadMemberNames } from "../members/name.ts";
import { can, canEditCalendar, loadAccess } from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";
import { listRequirements } from "../requirements.ts";
import { audienceChoice } from "./announcements.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
} from "./define.ts";
import { allIn } from "../in-turn.ts";

// Chapter calendars that aren't a requirement's, such as a meetings
// calendar, and who can see each one. A requirement's own calendar comes and
// goes with the requirement (server/actions/requirements.ts) and is for
// everyone in the chapter.

const PERMISSION = "manage-calendars";
const FEATURE = "month-calendar";

const NAME_ERROR = "Give the calendar a name.";
const LENGTH_ERROR = "Keep the name to 40 characters or fewer.";
const MOVE_ERROR = "Choose where its events go.";
const NO_TYPES = "Choose at least one account type.";
const NOBODY = "Choose who can see it.";

/** `repeat` when the first try had made it already. */
type Saved = { id: string; name: string; repeat?: true };
type Choice = z.output<typeof audienceChoice>;

const audit = (summary: string) => (_input: unknown, r: Saved) =>
  r.repeat
    ? null
    : {
        summary,
        recordType: "calendar",
        recordId: r.id,
        recordName: r.name,
      };

const name = z.string().trim().min(1, NAME_ERROR).max(40, LENGTH_ERROR);

/** The audience's own errors, under "audience" for the form. */
function chosen(input: { audience: Choice }, ctx: z.RefinementCtx) {
  const a = input.audience;
  if (a.kind === "account-types" && !a.accountTypeIds.length) {
    ctx.addIssue({
      code: "custom",
      path: ["audience"],
      message: NO_TYPES,
    });
  }
  if (
    a.kind === "custom" &&
    ![a.accountTypeIds, a.groupIds, a.positionIds, a.memberIds].some(
      (list) => list.length,
    )
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["audience"],
      message: NOBODY,
    });
  }
}

/**
 * Refuses a name another calendar has, a requirement's included, whatever
 * its capitals.
 */
export async function checkCalendarNameFree(
  tx: Database,
  name: string,
  except?: string,
) {
  const [taken] = await tx
    .select({ id: calendars.id })
    .from(calendars)
    .where(
      and(
        sql`lower(${calendars.name}) = lower(${name})`,
        except ? ne(calendars.id, except) : undefined,
      ),
    );
  if (taken) {
    throw new InvalidInput(
      "name",
      `There's already a calendar called ${name}.`,
    );
  }
}

/**
 * The calendar_audiences rows a choice is saved as: none for everyone in the
 * chapter, and the executive board's group for the executive board. Anything
 * deleted since it was chosen is left out, and a choice with nothing left is
 * refused, since no rows would mean everyone.
 */
async function rowsFor(tx: Database, a: Choice): Promise<AudienceRow[]> {
  const row = (r: Partial<AudienceRow>): AudienceRow => ({
    accountTypeId: null,
    groupId: null,
    positionId: null,
    memberId: null,
    ...r,
  });
  switch (a.kind) {
    case "everyone":
      return [];
    case "executive-board": {
      const [board] = await tx
        .select({ id: groups.id })
        .from(groups)
        .where(
          and(eq(groups.isExecutiveBoard, true), isNull(groups.deletedAt)),
        );
      if (!board) throw new NotFound("The executive board");
      return [row({ groupId: board.id })];
    }
    case "account-types":
      return liveRows(
        tx,
        a.accountTypeIds.map((accountTypeId) => row({ accountTypeId })),
        NO_TYPES,
      );
    case "custom":
      return liveRows(
        tx,
        [
          ...a.accountTypeIds.map((accountTypeId) => row({ accountTypeId })),
          ...a.groupIds.map((groupId) => row({ groupId })),
          ...a.positionIds.map((positionId) => row({ positionId })),
          ...[...new Set(a.memberIds)].map((memberId) => row({ memberId })),
        ],
        NOBODY,
      );
  }
}

async function liveRows(tx: Database, rows: AudienceRow[], none: string) {
  const live = await stillInHq(tx, rows);
  const left = rows.filter((r) =>
    live.has((r.accountTypeId ?? r.groupId ?? r.positionId ?? r.memberId)!),
  );
  if (!left.length) throw new InvalidInput("audience", none);
  return left;
}

const asAudience = (rows: AudienceRow[]): CalendarAudience =>
  rows.length ? rows : "everyone";

/** Writes who can see the calendar, in place of what it had. */
async function saveAudience(
  tx: Database,
  calendarId: string,
  rows: AudienceRow[],
) {
  await tx
    .delete(calendarAudiences)
    .where(eq(calendarAudiences.calendarId, calendarId));
  if (rows.length) {
    await tx
      .insert(calendarAudiences)
      .values(rows.map((r) => ({ calendarId, ...r })));
  }
}

/**
 * Makes a calendar that isn't a requirement's, with who can see it, and a
 * Google calendar for it: public for everyone in the chapter, private for
 * anything less. Without a color it takes the first one no requirement or
 * calendar uses. Whoever makes it can edit its events.
 */
export const createCalendar = defineAction({
  name: "calendars.create",
  input: z
    .object({
      id: z.uuid().optional(),
      name,
      color: z.enum(REQUIREMENT_COLORS).optional(),
      audience: audienceChoice.default({ kind: "everyone" }),
    })
    .superRefine(chosen),
  permission: PERMISSION,
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }): Promise<Saved> => {
    if (input.id) {
      const [made] = await tx
        .select({ id: calendars.id, name: calendars.name })
        .from(calendars)
        .where(eq(calendars.id, input.id));
      if (made) return { ...made, repeat: true };
    }
    await checkCalendarNameFree(tx, input.name);
    const color =
      input.color ??
      nextRequirementColor([
        ...(await listRequirements(tx)).map((r) => r.color),
        ...(await otherCalendarColors(tx)),
      ]);
    const [saved] = await tx
      .insert(calendars)
      .values({
        ...(input.id ? { id: input.id } : {}),
        name: input.name,
        color,
      })
      .returning({ id: calendars.id, name: calendars.name });
    await saveAudience(tx, saved!.id, await rowsFor(tx, input.audience));
    await tx
      .insert(calendarEditors)
      .values({ calendarId: saved!.id, memberId: actor.memberId });
    if (await googleCalendarsOn(tx)) await queueCalendarCreate(tx, saved!.id);
    return saved!;
  },
  audit: audit("Created a calendar"),
});

/** A calendar HQ keeps in Google itself, which alone can be deleted or take events. */
async function hqCalendar(tx: Database, id: string, lock = false) {
  const calendar = await ownCalendar(tx, id, lock);
  if (calendar.subscribedGoogleId) throw new NotFound("That calendar");
  return calendar;
}

/** A calendar that isn't a requirement's, locked for a change. */
async function ownCalendar(tx: Database, id: string, lock = false) {
  const query = tx
    .select()
    .from(calendars)
    .where(and(eq(calendars.id, id), isNull(calendars.requirementId)));
  const [calendar] = lock ? await query.for("update") : await query;
  if (!calendar) throw new NotFound("That calendar");
  return calendar;
}

const newAudience = z.object({
  calendarId: z.uuid(),
  audience: audienceChoice,
});

/** What a confirmation showed, sent back with the save it was about. */
const shownChange = z.object({
  lose: z.array(z.uuid()),
  signedUp: z.array(z.uuid()),
  google: z.enum(["private", "public"]).nullable(),
  onlySomeInHq: z.int(),
  stayHidden: z.int(),
  events: z.string(),
});

/**
 * Renames and recolors a calendar that isn't a requirement's and sets who can
 * see it. What's left out stays as it is, so a page that's out of date can't
 * undo who can see it by changing the name. A new audience is refused without
 * what the confirmation said it does, or when it no longer does that. Google follows: its new name, and
 * public or private when it goes between everyone in the chapter and some
 * people.
 */
export const updateCalendar = defineAction({
  name: "calendars.update",
  input: z
    .object({
      calendarId: z.uuid(),
      name: name.optional(),
      color: z.enum(REQUIREMENT_COLORS).optional(),
      audience: audienceChoice.optional(),
      // What they were told a new audience changes. A page opened before the
      // form sent it leaves it out, and has to be reloaded to change that.
      asked: shownChange.optional(),
    })
    .superRefine(({ audience }, ctx) => {
      if (audience) chosen({ audience }, ctx);
    }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    const calendar = await ownCalendar(tx, input.calendarId, true);
    const newName = input.name ?? calendar.name;
    if (input.name) await checkCalendarNameFree(tx, input.name, calendar.id);
    const was = (await getCalendar(tx, calendar.id))!.audience;
    const rows = input.audience && (await rowsFor(tx, input.audience));
    if (rows && !sameRows(was, rows)) {
      // Under the audience, where a form that doesn't know "asked" shows it.
      if (!input.asked) throw new InvalidInput("audience", RELOAD_TO_SEE);
      const change = await audienceChange(tx, calendar, rows);
      if (changeKey(change) !== changeKey(input.asked)) {
        throw new InvalidInput("asked", CHANGED_MEANWHILE);
      }
    }
    await tx
      .update(calendars)
      .set({ name: newName, color: input.color ?? calendar.color })
      .where(eq(calendars.id, calendar.id));
    if (rows) await saveAudience(tx, calendar.id, rows);
    // A subscribed calendar's name, color and audience are HQ's own; HQ never
    // writes to it in Google.
    if (calendar.subscribedGoogleId) return { id: calendar.id, name: newName };
    // A calendar made in Google follows even while HQ isn't keeping Google
    // in step, so a private calendar never stays public there.
    if (await googleDeleteNeeded(tx, calendar)) {
      if (newName !== calendar.name) {
        await queueCalendarRename(tx, calendar.id);
      }
      if (rows && (was === "everyone") !== (rows.length === 0)) {
        await queueCalendarSharing(tx, calendar.id);
      }
    }
    return { id: calendar.id, name: newName };
  },
  audit: audit("Changed a calendar"),
});

/** Names, sorted, for a confirmation's list. */
async function named(db: Database, ids: string[]) {
  const names = await loadMemberNames(db, ids);
  return ids
    .flatMap((memberId) => {
      const found = names.get(memberId);
      return found ? [{ memberId, name: found.name }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What saving these rows as who can see a calendar changes: who can't see it
 * anymore (people with "Manage calendars" always can), which of them are
 * signed up for an upcoming event on it, whether its Google calendar turns
 * private or public, and, when it turns public, how its events show there.
 * `events` stands for the events on it, so an event added since is a change too.
 */
async function audienceChange(
  db: Database,
  calendar: typeof calendars.$inferSelect,
  rows: AudienceRow[],
) {
  const before = (await getCalendar(db, calendar.id))!.audience;
  const today = await heldToday(db);
  const after = new Set(await reachedMembers(db, asAudience(rows), ...today));
  const managers = await holdersOf(db, PERMISSION);
  const lose = (await reachedMembers(db, before, ...today)).filter(
    (id) => !after.has(id) && !managers.has(id),
  );
  const upcoming = (
    await eventsWithCalendar(db).where(
      and(
        eq(calendarOfEvent, calendar.id),
        gte(events.startsAt, now()),
        isNull(events.cancelledAt),
        isNull(events.suggestionState),
      ),
    )
  ).map((e) => e.eventId);
  const signedUp =
    lose.length && upcoming.length
      ? await db
          .selectDistinct({ memberId: eventSignUps.memberId })
          .from(eventSignUps)
          .where(
            and(
              inArray(eventSignUps.eventId, upcoming),
              inArray(eventSignUps.memberId, lose),
              isNull(eventSignUps.cancelledAt),
            ),
          )
      : [];
  const on = await eventIdsOn(db, calendar.id);
  const wasEveryone = before === "everyone";
  const google =
    calendar.subscribedGoogleId ||
    wasEveryone === (rows.length === 0) ||
    !(await googleDeleteNeeded(db, calendar))
      ? null
      : wasEveryone
        ? ("private" as const)
        : ("public" as const);
  return {
    lose,
    signedUp: signedUp.map((s) => s.memberId),
    google,
    ...(google === "public"
      ? await countIfPublic(db, on)
      : { onlySomeInHq: 0, stayHidden: 0 }),
    events: createHash("sha256")
      .update([...on].sort().join())
      .digest("base64url"),
  };
}

/** Whether these rows are who can see it already. */
function sameRows(was: CalendarAudience, rows: AudienceRow[]) {
  // One left for nobody has a row that names no one: that isn't everyone.
  if ((was === "everyone") !== (rows.length === 0)) return false;
  const key = (list: AudienceRow[]) =>
    list
      .map((r) => r.accountTypeId ?? r.groupId ?? r.positionId ?? r.memberId)
      .sort()
      .join();
  return key(was === "everyone" ? [] : was) === key(rows);
}

/** The same answer, whatever order its people are in. */
const changeKey = (change: z.output<typeof shownChange>) =>
  JSON.stringify([
    [...change.lose].sort(),
    [...change.signedUp].sort(),
    change.google,
    change.onlySomeInHq,
    change.stayHidden,
    change.events,
  ]);

/** What saving a new audience for a calendar would change, for its confirmation. */
export const describeCalendarAudienceChange = defineRead({
  input: newAudience.superRefine(chosen),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }) => {
    const calendar = await ownCalendar(db, input.calendarId);
    const change = await audienceChange(
      db,
      calendar,
      await rowsFor(db, input.audience),
    );
    return {
      ...change,
      lose: await named(db, change.lose),
      signedUp: await named(db, change.signedUp),
    };
  },
});

/** The events on a calendar, soonest first. */
async function eventsOn(db: Database, calendarId: string) {
  return db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      suggestionState: events.suggestionState,
    })
    .from(events)
    .where(eq(events.calendarId, calendarId))
    .orderBy(asc(events.startsAt));
}

/** Whether each of the events has a main requirement whose calendar it can go back to. */
async function everyHasRequirement(db: Database, eventIds: string[]) {
  if (eventIds.length === 0) return true;
  const mains = await db
    .select({ eventId: eventCredits.eventId })
    .from(eventCredits)
    .where(
      and(
        inArray(eventCredits.eventId, eventIds),
        eq(eventCredits.kind, "attending"),
        eq(eventCredits.position, 0),
      ),
    );
  return new Set(mains.map((m) => m.eventId)).size === eventIds.length;
}

/**
 * What deleting a calendar changes, for its confirmation: the events on it,
 * the next five of them, and whether each can go back to its main
 * requirement's calendar.
 */
export const describeCalendarDelete = defineRead({
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }) => {
    const calendar = await hqCalendar(db, input.id);
    const on = await eventsOn(db, calendar.id);
    return {
      name: calendar.name,
      eventCount: on.length,
      events: on,
      // A suggested event moves too, but isn't theirs to know about.
      next: on
        .filter((e) => !e.suggestionState && e.startsAt >= now())
        .slice(0, 5),
      everyEventHasRequirement: await everyHasRequirement(
        db,
        on.map((e) => e.id),
      ),
    };
  },
});

/**
 * The choices of `a` inside `b`, and of `b` inside `a`, by how they're built
 * (the same choice, a position in a chosen group, a type that builds on a
 * chosen type), never by who they reach today, so nobody who joins later
 * gains what they couldn't see.
 */
function within(reach: Reach, a: Audience, b: Audience): Audience {
  const outA = new Set(outsideWhoCanSee(reach, b, a));
  const outB = new Set(outsideWhoCanSee(reach, a, b));
  const keys = new Set([
    ...audienceKeys(a).filter((k) => !outA.has(k)),
    ...audienceKeys(b).filter((k) => !outB.has(k)),
  ]);
  const of = (kind: string) =>
    [...keys]
      .filter((k) => k.startsWith(`${kind}:`))
      .map((k) => k.slice(kind.length + 1));
  return {
    accountTypeIds: of("account-type"),
    groupIds: of("group"),
    positionIds: of("position"),
  };
}

/**
 * Narrows each event leaving a calendar for some people, so wherever it goes
 * it reaches nobody new: one for everyone gets the calendar's account types,
 * groups and positions, and one with its own audience keeps only what's
 * inside both. An event can't name single members, so those chosen for the
 * calendar lose its events, unless they run them or signed up.
 */
async function keepReach(tx: Database, calendarId: string, eventIds: string[]) {
  const rows = await tx
    .select()
    .from(calendarAudiences)
    .where(eq(calendarAudiences.calendarId, calendarId));
  if (!rows.length || !eventIds.length) return;
  const ids = (k: "accountTypeId" | "groupId" | "positionId") =>
    rows.flatMap((r) => r[k] ?? []);
  const calendar: Audience = {
    accountTypeIds: ids("accountTypeId"),
    groupIds: ids("groupId"),
    positionIds: ids("positionId"),
  };
  // Compares the choices themselves, whoever they reach.
  const reach = await loadReach(tx, null);
  const moving = await tx
    .select({ id: events.id, whoCanSee: events.whoCanSee })
    .from(events)
    .where(inArray(events.id, eventIds));
  for (const e of moving) {
    await tx
      .update(events)
      .set({
        whoCanSee: e.whoCanSee
          ? within(reach, e.whoCanSee, calendar)
          : calendar,
      })
      .where(eq(events.id, e.id));
  }
}

/**
 * Deletes a calendar that isn't a requirement's. Its events move to the
 * chapter calendar chosen, or back to their main requirement's calendar, in
 * HQ and in Google, and then the Google calendar is deleted. They keep who
 * could see them. Nothing else is deleted and nobody is notified.
 */
export const deleteCalendar = defineAction({
  name: "calendars.delete",
  input: z.object({ id: z.uuid(), moveTo: z.uuid().nullish() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    const calendar = await hqCalendar(tx, input.id, true);
    const on = (await eventsOn(tx, calendar.id)).map((e) => e.id);
    if (input.moveTo) {
      if (input.moveTo === calendar.id) {
        throw new InvalidInput("moveTo", MOVE_ERROR);
      }
      await hqCalendar(tx, input.moveTo);
    } else if (!(await everyHasRequirement(tx, on))) {
      throw new InvalidInput("moveTo", MOVE_ERROR);
    }
    await keepReach(tx, calendar.id, on);
    const markMoved = await watchCalendars(tx, on);
    const moving = await eventsToMove(tx, calendar.id);
    if (input.moveTo && on.length) {
      await tx
        .update(events)
        .set({ calendarId: input.moveTo })
        .where(inArray(events.id, on));
    }
    if (await googleDeleteNeeded(tx, calendar)) {
      await queueCalendarDelete(tx, calendar, moving);
    }
    // Events still on it go back to their main requirement's calendar.
    await tx.delete(calendars).where(eq(calendars.id, calendar.id));
    await markMoved();
    return { id: calendar.id, name: calendar.name };
  },
  audit: audit("Deleted a calendar"),
});

/** One role, position, group or member. */
const editor = z
  .strictObject({
    roleId: z.uuid().optional(),
    positionId: z.uuid().optional(),
    groupId: z.uuid().optional(),
    memberId: z.uuid().optional(),
  })
  .refine((e) => Object.values(e).filter(Boolean).length === 1);

/** Editors by who they are, each once. */
const byEditor = (list: z.output<typeof editor>[]) =>
  new Map(
    list.map((e) => [e.roleId ?? e.positionId ?? e.groupId ?? e.memberId!, e]),
  );

/**
 * Who can create, change, cancel and delete a calendar's events, and choose
 * its editors, like sharing a Google calendar: positions, groups, roles and
 * single members. Replaces its editors, or with `seen`, the ones the page
 * showed, only adds and removes what differs from those: someone removed since
 * isn't put back. Only its editors and whoever has Edit
 * all calendars may change them, and a subscribed calendar has none, since
 * its events come from Google.
 */
export const setCalendarEditors = defineAction({
  name: "calendars.set-editors",
  input: z.object({
    calendarId: z.uuid(),
    editors: z.array(editor).max(200),
    seen: z.array(editor).max(200).optional(),
  }),
  // Edit access to the calendar, checked in `run`.
  permission: "any-member",
  feature: "events",
  run: async ({ tx, actor, input }): Promise<Saved> => {
    const [calendar] = await tx
      .select({
        id: calendars.id,
        name: calendars.name,
        subscribedGoogleId: calendars.subscribedGoogleId,
      })
      .from(calendars)
      .where(eq(calendars.id, input.calendarId))
      .for("update");
    if (!calendar) throw new NotFound("That calendar");
    if (!canEditCalendar(await loadAccess(tx, actor.memberId), calendar.id)) {
      throw new Forbidden();
    }
    if (calendar.subscribedGoogleId) {
      throw new InvalidInput(
        "editors",
        "Its events come from Google, so nobody edits them here.",
      );
    }
    const chosenRows = byEditor(input.editors);
    if (input.seen) {
      const seen = byEditor(input.seen);
      const current = byEditor(
        (
          await tx
            .select({
              roleId: calendarEditors.roleId,
              positionId: calendarEditors.positionId,
              groupId: calendarEditors.groupId,
              memberId: calendarEditors.memberId,
            })
            .from(calendarEditors)
            .where(eq(calendarEditors.calendarId, calendar.id))
        ).map((r) => ({
          roleId: r.roleId ?? undefined,
          positionId: r.positionId ?? undefined,
          groupId: r.groupId ?? undefined,
          memberId: r.memberId ?? undefined,
        })),
      );
      // The page doesn't list a deleted group or position, so nobody could
      // take one off. A removed member is listed, but can't edit anything
      // anymore, so they go with the next change too.
      const live = await stillInHq(tx, [...current.values()]);
      for (const [key, e] of current) {
        if (!e.roleId && !live.has(key)) current.delete(key);
      }
      for (const key of seen.keys()) {
        if (chosenRows.has(key)) chosenRows.delete(key);
        else current.delete(key);
      }
      // What's left was picked on this page.
      for (const [key, row] of current) chosenRows.set(key, row);
    }
    const rows = [...chosenRows.values()];
    const ids = (key: "roleId" | "positionId" | "groupId" | "memberId") =>
      rows.flatMap((r) => r[key] ?? []);
    const [roleIds, positionIds, groupIds, memberIds] = [
      ids("roleId"),
      ids("positionId"),
      ids("groupId"),
      ids("memberId"),
    ];
    const found = await allIn(tx, [
      async () =>
        roleIds.length ? tx.$count(roles, inArray(roles.id, roleIds)) : 0,
      async () =>
        positionIds.length
          ? tx.$count(
              positions,
              and(
                inArray(positions.id, positionIds),
                isNull(positions.deletedAt),
              ),
            )
          : 0,
      async () =>
        groupIds.length
          ? tx.$count(
              groups,
              and(inArray(groups.id, groupIds), isNull(groups.deletedAt)),
            )
          : 0,
      async () =>
        memberIds.length
          ? tx.$count(
              members,
              and(inArray(members.id, memberIds), isNull(members.removedAt)),
            )
          : 0,
    ]);
    if (
      found.reduce((a, b) => a + b, 0) !==
      roleIds.length + positionIds.length + groupIds.length + memberIds.length
    ) {
      throw new InvalidInput(
        "editors",
        "One of the people or groups you chose was removed. Reload the page and choose again.",
      );
    }
    await tx
      .delete(calendarEditors)
      .where(eq(calendarEditors.calendarId, calendar.id));
    if (rows.length) {
      await tx
        .insert(calendarEditors)
        .values(rows.map((r) => ({ calendarId: calendar.id, ...r })));
    }
    return { id: calendar.id, name: calendar.name };
  },
  audit: audit("Changed who can edit a calendar"),
});

// Subscribed calendars: Google calendars someone else owns, which HQ only reads.

const SUBSCRIBED = "subscribed-calendars";

const ID_ERROR =
  "That isn't a Google calendar ID or link. An ID looks like name@group.calendar.google.com.";
const UNREACHED_ERROR = "Couldn't reach Google. Try again.";

/** Refuses a Google calendar HQ already has, one of its own included. */
async function checkNotInHq(db: Database, googleId: string) {
  const [taken] = await db
    .select({ name: calendars.name })
    .from(calendars)
    .where(
      or(
        eq(calendars.subscribedGoogleId, googleId),
        eq(calendars.googleCalendarId, googleId),
      ),
    );
  if (taken) {
    throw new InvalidInput("idOrLink", `${taken.name} is already added.`);
  }
}

/**
 * The Google calendar someone pasted, as HQ's calendar account sees it now:
 * its name, how many events it has in the next 6 months, and whether it's
 * public. Adds nothing.
 */
export const findSubscribedCalendar = defineRead({
  input: z.object({ idOrLink: z.string().max(4000) }),
  permission: PERMISSION,
  feature: SUBSCRIBED,
  run: async ({ db, input }) => {
    const googleId = googleCalendarId(input.idOrLink);
    if (!googleId) throw new InvalidInput("idOrLink", ID_ERROR);
    await checkNotInHq(db, googleId);
    const at = now();
    let found;
    try {
      // No retries: someone is waiting on the page.
      found = await readTheirEvents(
        db,
        googleId,
        {
          timeMin: at.toISOString(),
          timeMax: sixMonthsFrom(at).toISOString(),
        },
        { retries: 0 },
      );
    } catch (error) {
      if (cannotSee(error)) {
        throw new InvalidInput(
          "idOrLink",
          `The app can't see this calendar yet. Ask its owner to share it with ${googleAddress("calendar") ?? "the app's calendar account"}, or to make it public, then try again.`,
        );
      }
      throw new InvalidInput("idOrLink", UNREACHED_ERROR);
    }
    return {
      googleId,
      name: found.name ?? googleId,
      eventCount: found.items.filter((e) => e.status !== "cancelled").length,
      public: (await isPublicCalendar(googleId)) ?? false,
    };
  },
});

/** Adds a found calendar and queues the first read of its events. */
export const subscribeCalendar = defineAction({
  name: "calendars.subscribe",
  input: z
    .object({
      id: z.uuid().optional(),
      googleId: z
        .string()
        .max(254, ID_ERROR)
        .refine((v) => googleCalendarId(v) === v, ID_ERROR),
      // What the search showed; the first read sets both again.
      googleName: z.string().trim().max(300).optional(),
      public: z.boolean().optional(),
      name,
      color: z.enum(REQUIREMENT_COLORS),
      audience: audienceChoice.default({ kind: "everyone" }),
    })
    .superRefine(chosen),
  permission: PERMISSION,
  feature: SUBSCRIBED,
  once: (input) => input,
  run: async ({ tx, input }): Promise<Saved> => {
    if (input.id) {
      const [made] = await tx
        .select({ id: calendars.id, name: calendars.name })
        .from(calendars)
        .where(eq(calendars.id, input.id));
      if (made) return { ...made, repeat: true };
    }
    await checkNotInHq(tx, input.googleId);
    await checkCalendarNameFree(tx, input.name);
    const [saved] = await tx
      .insert(calendars)
      .values({
        ...(input.id ? { id: input.id } : {}),
        name: input.name,
        color: input.color,
        subscribedGoogleId: input.googleId,
        googleName: input.googleName ?? null,
        subscribedPublic: input.public ?? false,
      })
      .returning({ id: calendars.id, name: calendars.name });
    await saveAudience(tx, saved!.id, await rowsFor(tx, input.audience));
    await queueRead(tx, saved!.id, "first");
    return saved!;
  },
  audit: audit("Added a subscribed calendar"),
});

async function subscribed(tx: Database, id: string) {
  const calendar = await ownCalendar(tx, id);
  if (!calendar.subscribedGoogleId) throw new NotFound("That calendar");
  return calendar;
}

/** Queues reading a subscribed calendar again, for "Update now" and "Try again". */
export const readCalendarNow = defineAction({
  name: "calendars.read-now",
  input: z.object({ calendarId: z.uuid() }),
  permission: PERMISSION,
  feature: SUBSCRIBED,
  run: async ({ tx, input }) => {
    const calendar = await subscribed(tx, input.calendarId);
    await queueRead(tx, calendar.id, randomUUID());
    return { id: calendar.id };
  },
  // Reading Google changes nothing anyone decided.
  audit: () => null,
});

/** Removes HQ's record and its copy of the events. Google isn't touched. */
export const unsubscribeCalendar = defineAction({
  name: "calendars.unsubscribe",
  input: z.object({ calendarId: z.uuid() }),
  permission: PERMISSION,
  feature: SUBSCRIBED,
  run: async ({ tx, input }): Promise<Saved> => {
    const calendar = await subscribed(tx, input.calendarId);
    await tx.delete(calendars).where(eq(calendars.id, calendar.id));
    return { id: calendar.id, name: calendar.name };
  },
  audit: audit("Removed a subscribed calendar"),
});

// Sharing HQ's own calendars in Google.

const SHARING = "calendar-sharing";
const SHARE = "share-calendars";

const shareInput = z.object({
  calendarId: z.uuid(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("Not an email address.").max(254, "Not an email address.")),
});

/**
 * One of HQ's own calendars that the member can see. One they can't see
 * answers as if it didn't exist, so nobody shares it with themselves.
 */
async function calendarToShare(db: Database, memberId: string, id: string) {
  const access = await loadAccess(db, memberId);
  const calendar = await getCalendar(db, id);
  if (
    !calendar ||
    calendar.subscribed ||
    !canSeeCalendar(access, { audience: calendar.audience })
  ) {
    throw new NotFound("That calendar");
  }
  return { access, calendar };
}

/** Queues a change to who a calendar is shared with, one at a time for each calendar. */
async function changeSharing(
  tx: Database,
  memberId: string,
  kind: typeof CALENDAR_SHARE_KIND | typeof CALENDAR_UNSHARE_KIND,
  { calendarId, email }: z.output<typeof shareInput>,
): Promise<Saved & { queued: boolean }> {
  await tx
    .select({ id: calendars.id })
    .from(calendars)
    .where(eq(calendars.id, calendarId))
    .for("update");
  const { calendar } = await calendarToShare(tx, memberId, calendarId);
  if (!calendar.googleId) {
    throw new InvalidInput("", "Google didn't share the calendar. Try again.");
  }
  const queued = await queueCalendarShare(tx, kind, calendar.id, email);
  return { id: calendar.id, name: calendar.name, queued };
}

/** The audit entry, unless the same request was already waiting. */
const auditQueued =
  (summary: string) => (input: unknown, r: Saved & { queued: boolean }) =>
    r.queued ? audit(summary)(input, r) : null;

/** Shares a calendar with someone by email, in Google, who emails them a link. */
export const shareCalendar = defineAction({
  name: "calendars.share",
  input: shareInput,
  permission: SHARE,
  feature: SHARING,
  run: ({ tx, actor, input }) =>
    changeSharing(tx, actor.memberId, CALENDAR_SHARE_KIND, input),
  audit: auditQueued("Shared a calendar"),
});

/** Stops sharing a calendar with someone in Google. */
export const unshareCalendar = defineAction({
  name: "calendars.unshare",
  input: shareInput,
  permission: SHARE,
  feature: SHARING,
  run: ({ tx, actor, input }) =>
    changeSharing(tx, actor.memberId, CALENDAR_UNSHARE_KIND, input),
  audit: auditQueued("Stopped sharing a calendar"),
});

/**
 * What the calendar's share screen shows: its public addresses, who it's
 * shared with for people with "Share calendars", and whether HQ also adds the
 * member's sign-ups to their Google Calendar. A calendar for some people has
 * nothing to show anyone else.
 */
export const describeCalendarSharing = defineRead({
  input: z.object({ calendarId: z.uuid() }),
  permission: "any-member",
  feature: SHARING,
  run: async ({ db, actor, input }) => {
    const { access, calendar } = await calendarToShare(
      db,
      actor.memberId,
      input.calendarId,
    );
    const shares = can(access, SHARE);
    const isPublic = calendar.audience === "everyone";
    if (!isPublic && !shares) throw new NotFound("That calendar");
    const adding = await addingSettings(db, actor.memberId);
    return {
      public: isPublic,
      /** Google hasn't opened it to everyone yet. */
      opening: calendar.openingSince !== null,
      addresses: await calendarAddresses(db, calendar),
      people: shares ? (await calendarSharing(db, calendar.id)).people : null,
      adding: adding !== null && adding.on && !adding.stopped,
    };
  },
});
