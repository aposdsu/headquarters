import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { suggestableCalendarIds } from "../calendar-suggesters.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import {
  eventChairs,
  eventMinutes,
  events,
  members,
  notificationChoices,
} from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { handlesReports } from "../messages/reports.ts";
import { can, editsACalendar, type Access } from "../permissions/check.ts";
import {
  CHANNELS,
  isInHqOnly,
  SETTING_KINDS,
  settingFor,
  type Channel,
  type Choices,
  type SettingKind,
} from "./kinds.ts";
import { allIn } from "../in-turn.ts";

// What a member chose for each kind. Only what they changed is stored; the
// rest starts from the kind's own default. Every notification shows in HQ
// whatever is chosen.

export async function loadChoices(
  db: Database,
  memberId: string,
): Promise<Choices> {
  const rows = await db
    .select()
    .from(notificationChoices)
    .where(eq(notificationChoices.memberId, memberId));
  const choices = Object.fromEntries(
    SETTING_KINDS.map((k) => [k.id, { push: k.push, email: k.email }]),
  ) as Choices;
  for (const row of rows) {
    const choice = choices[row.kind as SettingKind];
    const channel = CHANNELS.find((c) => c === row.channel);
    if (choice && channel) choice[channel] = row.enabled;
  }
  return choices;
}

/**
 * Whether the member gets this kind of notification over this channel. Nobody
 * does before they've accepted their invitation: it shows in HQ once they have.
 */
export async function wants(
  db: Database,
  memberId: string,
  kind: string,
  channel: Channel,
): Promise<boolean> {
  return (await whoWants(db, [memberId], kind, channel)).has(memberId);
}

/** Which of these members get this kind over this channel. */
export async function whoWants(
  db: Database,
  memberIds: string[],
  kind: string,
  channel: Channel,
): Promise<Set<string>> {
  if (memberIds.length === 0 || isInHqOnly(kind)) return new Set();
  const joined = (
    await db
      .select({ id: members.id })
      .from(members)
      .where(and(inArray(members.id, memberIds), isNotNull(members.accountId)))
  ).map((m) => m.id);
  const setting = settingFor(kind);
  // A kind with no row can't be turned off.
  if (!setting || joined.length === 0) return new Set(joined);
  const rows = await db
    .select({
      memberId: notificationChoices.memberId,
      enabled: notificationChoices.enabled,
    })
    .from(notificationChoices)
    .where(
      and(
        inArray(notificationChoices.memberId, joined),
        eq(notificationChoices.kind, setting.id),
        eq(notificationChoices.channel, channel),
      ),
    );
  const chosen = new Map(rows.map((r) => [r.memberId, r.enabled]));
  return new Set(joined.filter((id) => chosen.get(id) ?? setting[channel]));
}

/**
 * The rows this member's settings page lists: not those of a switched-off
 * feature, and the officer's ones only when they can receive them.
 */
export async function shownKinds(
  db: Database,
  access: Access,
): Promise<SettingKind[]> {
  const [
    eventsOn,
    minutesOn,
    requirementsOn,
    subscribedOn,
    googleOn,
    blogOn,
    duesOn,
    startsTerms,
    messagesOn,
  ] = await allIn(db, [
    async () => isOn(db, "events", access),
    async () => isOn(db, "minutes", access),
    async () => isOn(db, "requirements", access),
    async () => isOn(db, "subscribed-calendars", access),
    // HQ keeps the chapter's calendars in Google for everyone or not at all.
    async () => isOn(db, "google-calendars", null),
    async () => isOn(db, "blog", access),
    async () => isOn(db, "dues", access),
    async () => isOn(db, "start-a-term", null),
    async () => isOn(db, "messages", access),
  ]);
  const featureOn = {
    events: eventsOn,
    minutes: minutesOn && eventsOn,
    requirements: requirementsOn,
    "subscribed-calendars": subscribedOn,
    "google-calendars": googleOn,
    blog: blogOn,
    dues: duesOn,
    // Nothing is sent while it's on for some people only.
    "start-a-term": startsTerms,
    messages: messagesOn,
  };
  const runs = eventsOn ? await organisesOrChairs(db, access) : null;
  // Whoever can suggest on some calendar hears whether it was approved.
  const suggests =
    eventsOn && (await suggestableCalendarIds(db, access)).size > 0;
  const linkedMinutes =
    featureOn.minutes && (await hasLinkedMinutes(db, access));
  // Closes wait for approval only while the chapter asks for a second one.
  const approving = (await getChapterSettings(db)).closeNeedsApproval;
  return SETTING_KINDS.filter((k) => {
    if (k.feature && !featureOn[k.feature]) return false;
    if (k.id === "event-to-approve" && !approving) return false;
    if (k.id === "suggestion-answered") return suggests;
    if (k.boardOnly && !handlesReports(access)) return false;
    if (!k.permission || can(access, k.permission)) return true;
    // Also whoever hears that minutes they linked stopped opening.
    if (k.id === "file-broken") return linkedMinutes;
    // Whoever can close an event: also its organiser and chairs, and anyone
    // who can edit a calendar, since they organise its events. An event's
    // organiser approves its close too, but never a chair.
    if (k.id === "event-to-close") {
      return runs !== null || editsACalendar(access);
    }
    // Every editor of a calendar approves what's suggested for it.
    if (k.id === "event-suggested") return editsACalendar(access);
    return k.id === "event-to-approve" && runs === "organiser";
  }).map((k) => k.id);
}

/** Whether minutes the member linked are on an event now. */
async function hasLinkedMinutes(
  db: Database,
  { memberId }: Access,
): Promise<boolean> {
  const [linked] = await db
    .select({ eventId: eventMinutes.eventId })
    .from(eventMinutes)
    .where(eq(eventMinutes.linkedByMemberId, memberId))
    .limit(1);
  return linked !== undefined;
}

/** Whether the member organises an event, else chairs one, else neither. */
async function organisesOrChairs(
  db: Database,
  { memberId }: Access,
): Promise<"organiser" | "chair" | null> {
  const [organised] = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.organiserMemberId, memberId),
        isNull(events.suggestionState),
      ),
    )
    .limit(1);
  if (organised) return "organiser";
  const [chaired] = await db
    .select({ id: eventChairs.eventId })
    .from(eventChairs)
    .where(eq(eventChairs.memberId, memberId))
    .limit(1);
  return chaired ? "chair" : null;
}
