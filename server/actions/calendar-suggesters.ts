import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import {
  accountTypes,
  calendarSuggesters,
  calendars,
  events,
  groups,
  positions,
} from "../db/schema.ts";
import { eventsWithCalendar } from "../calendars.ts";
import { suggesterNames } from "../suggestions.ts";
import { can, canEditCalendar, loadAccess } from "../permissions/check.ts";
import { writeChapterSettings } from "./chapter-settings.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
} from "./define.ts";
import { allIn } from "../in-turn.ts";

// Suggesting events: the chapter switch people with Manage calendars turn on,
// and each calendar's list of who can suggest on it.

const PERMISSION = "manage-calendars";
const FEATURE = "events";

export const setSuggestingEvents = defineAction({
  name: "calendars.set-suggesting",
  input: z.object({ on: z.boolean() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    await writeChapterSettings(tx, [["suggestingEvents", input.on]]);
    return { on: input.on };
  },
  audit: (_input, r) => ({
    summary: r.on
      ? "Turned on suggesting events"
      : "Turned off suggesting events",
    recordType: "chapter-settings",
    recordId: "chapter",
    recordName: "Chapter settings",
  }),
});

/** The suggested events still waiting, for the question before suggesting goes off. */
export const describeSuggestingOff = defineRead({
  input: z.object({}),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db }) => {
    const waiting = await eventsWithCalendar(db)
      .where(
        and(eq(events.suggestionState, "waiting"), gt(events.endsAt, now())),
      )
      .orderBy(events.createdAt);
    if (waiting.length === 0) return { waiting: [] };
    const rows = await db
      .select({
        id: events.id,
        title: events.title,
        startsAt: events.startsAt,
        byId: events.suggestedByMemberId,
      })
      .from(events)
      .where(
        inArray(
          events.id,
          waiting.map((w) => w.eventId),
        ),
      );
    const names = await suggesterNames(
      db,
      rows.flatMap((r) => (r.byId ? [r.byId] : [])),
    );
    const calendarName = new Map(
      (
        await db
          .select({ id: calendars.id, name: calendars.name })
          .from(calendars)
      ).map((c) => [c.id, c.name]),
    );
    return {
      waiting: rows.map((r) => ({
        id: r.id,
        title: r.title,
        calendar:
          calendarName.get(
            waiting.find((w) => w.eventId === r.id)?.calendarId ?? "",
          ) ?? "",
        startsAt: r.startsAt.toISOString(),
        suggestedBy: names(r.byId),
      })),
    };
  },
});

const who = z.object({
  kind: z.enum(["account-type", "group", "position"]),
  id: z.uuid(),
});

type Who = z.infer<typeof who>;

const column = {
  "account-type": calendarSuggesters.accountTypeId,
  group: calendarSuggesters.groupId,
  position: calendarSuggesters.positionId,
} as const;

const row = (calendarId: string, w: Who) => ({
  calendarId,
  accountTypeId: w.kind === "account-type" ? w.id : null,
  groupId: w.kind === "group" ? w.id : null,
  positionId: w.kind === "position" ? w.id : null,
});

/** Adds or takes away suggesters on one calendar; its editors and Manage calendars change it. */
function changeSuggesters(name: string, summary: string, adding: boolean) {
  return defineAction({
    name,
    input: z.object({
      calendarId: z.uuid(),
      who: z.array(who).min(1).max(200),
    }),
    // Edit access to the calendar, checked in `run`.
    permission: "any-member",
    feature: FEATURE,
    run: async ({ tx, actor, input }) => {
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
      const access = await loadAccess(tx, actor.memberId);
      if (!can(access, PERMISSION) && !canEditCalendar(access, calendar.id)) {
        throw new Forbidden();
      }
      if (calendar.subscribedGoogleId) {
        throw new InvalidInput(
          "who",
          "Its events come from Google, so nobody suggests on it here.",
        );
      }
      if (adding) {
        const kinds = {
          "account-type": input.who.filter((w) => w.kind === "account-type"),
          group: input.who.filter((w) => w.kind === "group"),
          position: input.who.filter((w) => w.kind === "position"),
        };
        const found = await allIn(tx, [
          async () =>
            kinds["account-type"].length
              ? tx.$count(
                  accountTypes,
                  and(
                    inArray(
                      accountTypes.id,
                      kinds["account-type"].map((w) => w.id),
                    ),
                    isNull(accountTypes.deletedAt),
                  ),
                )
              : 0,
          async () =>
            kinds.group.length
              ? tx.$count(
                  groups,
                  and(
                    inArray(
                      groups.id,
                      kinds.group.map((w) => w.id),
                    ),
                    isNull(groups.deletedAt),
                  ),
                )
              : 0,
          async () =>
            kinds.position.length
              ? tx.$count(
                  positions,
                  and(
                    inArray(
                      positions.id,
                      kinds.position.map((w) => w.id),
                    ),
                    isNull(positions.deletedAt),
                  ),
                )
              : 0,
        ]);
        if (found.reduce((a, b) => a + b, 0) !== input.who.length) {
          throw new InvalidInput(
            "who",
            "One of the account types, groups or positions you chose was removed. Reload the page and choose again.",
          );
        }
        await tx
          .insert(calendarSuggesters)
          .values(input.who.map((w) => row(calendar.id, w)))
          .onConflictDoNothing();
      } else {
        for (const w of input.who) {
          await tx
            .delete(calendarSuggesters)
            .where(
              and(
                eq(calendarSuggesters.calendarId, calendar.id),
                eq(column[w.kind], w.id),
              ),
            );
        }
      }
      return { id: calendar.id, name: calendar.name, count: input.who.length };
    },
    audit: (_input, r) => ({
      summary,
      recordType: "calendar",
      recordId: r.id,
      recordName: r.name,
    }),
  });
}

export const addCalendarSuggesters = changeSuggesters(
  "calendars.add-suggesters",
  "Added who can suggest events on a calendar",
  true,
);
export const removeCalendarSuggesters = changeSuggesters(
  "calendars.remove-suggesters",
  "Removed who can suggest events on a calendar",
  false,
);
