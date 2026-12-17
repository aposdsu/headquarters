import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { REQUIREMENT_COLORS } from "../../lib/requirement-colors.ts";
import type { Database } from "../db/index.ts";
import {
  calendars,
  hiddenChapterCalendars,
  memberCalendarViews,
  requirements,
} from "../db/schema.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { defineAction, Forbidden, NotFound } from "./define.ts";

// What a member changes on the Events page's calendar: the view they use,
// which chapter calendars they hide (in HQ only, never in Google), and, for
// those allowed, a calendar's color for everyone.

const FEATURE = "month-calendar";

export type Screen = "phone" | "large";
export type CalendarViewName = "list" | "day" | "week" | "month";

const FIRST: Record<Screen, CalendarViewName> = {
  phone: "list",
  large: "month",
};

/**
 * The view the member used last on this kind of screen. The first time,
 * List on a phone and Month on a larger screen; Week, which phones don't
 * have, opens as Day there until they pick one on the phone.
 */
export async function getCalendarView(
  db: Database,
  memberId: string,
  screen: Screen,
): Promise<CalendarViewName> {
  const saved = new Map(
    (
      await db
        .select({
          screen: memberCalendarViews.screen,
          view: memberCalendarViews.view,
        })
        .from(memberCalendarViews)
        .where(eq(memberCalendarViews.memberId, memberId))
    ).map((r) => [r.screen, r.view as CalendarViewName]),
  );
  const own = saved.get(screen);
  if (own) return own;
  if (screen === "phone" && saved.get("large") === "week") return "day";
  return FIRST[screen];
}

/** Remembers the view the member picked, for that kind of screen. */
export const saveCalendarView = defineAction({
  name: "calendar.save-view",
  input: z
    .object({
      screen: z.enum(["phone", "large"]),
      view: z.enum(["list", "day", "week", "month"]),
    })
    .refine((v) => !(v.screen === "phone" && v.view === "week"), {
      path: ["view"],
      message: "Phones have no Week view.",
    }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await tx
      .insert(memberCalendarViews)
      .values({ memberId: actor.memberId, ...input })
      .onConflictDoUpdate({
        target: [memberCalendarViews.memberId, memberCalendarViews.screen],
        set: { view: input.view },
      });
    return { memberId: actor.memberId };
  },
  // Where someone left their calendar isn't a change anyone audits.
  audit: () => null,
});

async function calendarOrNotFound(tx: Database, id: string) {
  const [calendar] = await tx
    .select({
      id: calendars.id,
      name: calendars.name,
      requirementId: calendars.requirementId,
    })
    .from(calendars)
    .where(eq(calendars.id, id));
  if (!calendar) throw new NotFound("That calendar");
  return calendar;
}

/** Hides or shows a chapter calendar on the member's own calendar views. */
export const setCalendarHidden = defineAction({
  name: "calendar.set-hidden",
  input: z.object({ calendarId: z.uuid(), hidden: z.boolean() }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    await calendarOrNotFound(tx, input.calendarId);
    if (input.hidden) {
      await tx
        .insert(hiddenChapterCalendars)
        .values({ memberId: actor.memberId, calendarId: input.calendarId })
        .onConflictDoNothing();
    } else {
      await tx
        .delete(hiddenChapterCalendars)
        .where(
          and(
            eq(hiddenChapterCalendars.memberId, actor.memberId),
            eq(hiddenChapterCalendars.calendarId, input.calendarId),
          ),
        );
    }
    return { memberId: actor.memberId };
  },
  audit: () => null,
});

/**
 * Sets a calendar's color for everyone. A requirement's calendar takes it as
 * the requirement's color too, so it's for those who set requirements; any
 * other calendar is for those who manage calendars.
 */
export const setCalendarColor = defineAction({
  name: "calendar.set-color",
  input: z.object({
    calendarId: z.uuid(),
    color: z.enum(REQUIREMENT_COLORS),
  }),
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const calendar = await calendarOrNotFound(tx, input.calendarId);
    const access = await loadAccess(tx, actor.memberId);
    if (
      !can(
        access,
        calendar.requirementId ? "set-requirements" : "manage-calendars",
      )
    ) {
      throw new Forbidden();
    }
    await tx
      .update(calendars)
      .set({ color: input.color })
      .where(eq(calendars.id, calendar.id));
    if (calendar.requirementId) {
      await tx
        .update(requirements)
        .set({ color: input.color })
        .where(eq(requirements.id, calendar.requirementId));
    }
    return { id: calendar.id, name: calendar.name };
  },
  audit: (_input, { id, name }) => ({
    summary: "Changed a calendar's color",
    recordType: "calendar",
    recordId: id,
    recordName: name,
  }),
});
