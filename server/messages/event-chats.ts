import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  or,
  sql,
} from "drizzle-orm";
import type { EventChat } from "../../lib/messages/shared-event.ts";
import { LIMITS, type Line } from "../../lib/messages/shapes.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  chatMembers,
  chats,
  eventChairs,
  events,
  eventSignUps,
  memberPreferences,
} from "../db/schema.ts";
import { canSeeEvent, getEvent, notSuggested } from "../events.ts";
import { isOn } from "../features/check.ts";
import {
  stopIfOutOfTime,
  transactionThenDeliver,
  type Handler,
} from "../jobs/outbox.ts";
import { holdMembership } from "../members/lock.ts";
import { loadAccess, type Access } from "../permissions/check.ts";
import { whoMayUse } from "./access.ts";
import { chatPeople, lockPeople, refuseTooLarge, saveChat } from "./chats.ts";
import { serviceNow } from "./jobs.ts";
import {
  eventFollowPayload,
  queueArchive,
  queueChat,
  queueEventFollow,
} from "./queue.ts";
import { callMessages } from "./service.ts";

// The chats of events: one for an event, or for all of a repeating one's dates.
// The organiser and chairs run it, and people signed up join it themselves.
// `followEventChats` takes out whoever has no place there any more, and runs in
// the same transaction as whatever changed the event's list or who runs it.

type Chat = typeof chats.$inferSelect;

/** Which events a chat is for. */
const serves = or(
  eq(chats.eventId, events.id),
  eq(chats.seriesId, events.seriesId),
);

/** The chats these events have, each once, always in the same order. */
async function chatsOf(
  db: Database,
  eventIds: readonly string[],
): Promise<{ chat: Chat; eventIds: string[] }[]> {
  if (eventIds.length === 0) return [];
  const rows = await db
    .select({ chat: chats, eventId: events.id })
    .from(chats)
    .innerJoin(events, serves)
    .where(inArray(events.id, [...eventIds]))
    .orderBy(chats.id);
  return [...Map.groupBy(rows, (row) => row.chat.id).values()].map((same) => ({
    chat: same[0]!.chat,
    eventIds: same.map((row) => row.eventId),
  }));
}

/** The dates of an event's chat that are on the calendar. */
const datesOf = (db: Database, chat: Pick<Chat, "eventId" | "seriesId">) =>
  db
    .select({ id: events.id, organiserId: events.organiserMemberId })
    .from(events)
    .where(
      and(
        chat.eventId
          ? eq(events.id, chat.eventId)
          : eq(events.seriesId, chat.seriesId!),
        notSuggested,
      ),
    );

/** Who runs these events: their organisers and chairs. */
async function whoRuns(
  db: Database,
  dates: readonly { id: string; organiserId: string | null }[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const chairs = await db
    .selectDistinct({ id: eventChairs.memberId })
    .from(eventChairs)
    .where(
      inArray(
        eventChairs.eventId,
        dates.map((date) => date.id),
      ),
    );
  return new Set([
    ...dates.flatMap((date) => date.organiserId ?? []),
    ...chairs.map((chair) => chair.id),
  ]);
}

const signUpsFor = (db: Database, eventIds: readonly string[]) =>
  db
    .select({ eventId: eventSignUps.eventId, memberId: eventSignUps.memberId })
    .from(eventSignUps)
    .where(
      and(
        inArray(eventSignUps.eventId, [...eventIds]),
        isNull(eventSignUps.cancelledAt),
      ),
    );

/** The ones who chose to join an event's chat by signing up. */
async function joinBySigningUp(
  db: Database,
  memberIds: readonly string[],
): Promise<string[]> {
  if (memberIds.length === 0) return [];
  const rows = await db
    .select({ id: memberPreferences.memberId })
    .from(memberPreferences)
    .where(
      and(
        inArray(memberPreferences.memberId, [...memberIds]),
        eq(memberPreferences.name, "messages"),
        sql`${memberPreferences.value} -> 'joinEventChats' = 'true'::jsonb`,
      ),
    );
  return rows.map((row) => row.id);
}

/** An event whose list or organisers changed, and who has just been signed up for it. */
export type ListChange = { eventId: string; signedUp: readonly string[] };

type Found = Awaited<ReturnType<typeof chatsOf>>;

type Step = {
  chat: Chat;
  eventIds: string[];
  admins: Set<string>;
  remove: string[];
  /** Who runs it and isn't in it. */
  running: string[];
  /** Who joins it by signing up. */
  joining: string[];
};

/** Who has to come into these chats and who has to go, as things are now. */
async function planSteps(
  tx: Database,
  found: Found,
  changes: readonly ListChange[],
): Promise<Step[]> {
  const joiners = await joinBySigningUp(
    tx,
    changes.flatMap((change) => change.signedUp),
  );
  const approved = [];
  for (const one of found) {
    const dates = await datesOf(tx, one.chat);
    // Still waiting to be approved.
    if (dates.length === 0) continue;
    approved.push({ ...one, dates, admins: await whoRuns(tx, dates) });
  }
  const canJoin = await whoMayUse(tx, {
    memberIds: [
      ...new Set([...approved.flatMap((one) => [...one.admins]), ...joiners]),
    ],
  });
  const steps: Step[] = [];
  for (const { chat, eventIds, dates, admins } of approved) {
    const signedUp = new Set(
      changes.flatMap((change) =>
        eventIds.includes(change.eventId) ? change.signedUp : [],
      ),
    );
    const onList = new Set(
      (
        await signUpsFor(
          tx,
          dates.map((date) => date.id),
        )
      ).map((signUp) => signUp.memberId),
    );
    const rows = await tx
      .select()
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chat.id))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.id));
    const last = new Map(rows.map((row) => [row.memberId, row]));
    const inIt = rows.flatMap((row) => (row.leftAt ? [] : row.memberId));
    // An organiser who left by themselves stays out until they join again.
    const chose = (id: string) =>
      last.get(id)?.leftHow === "left" && last.get(id)!.isAdmin;

    const remove = inIt.filter((id) => !admins.has(id) && !onList.has(id));
    let room = LIMITS.people - (inIt.length - remove.length);
    const fits = (ids: string[]) => {
      const all = ids.filter((id) => canJoin.has(id) && !inIt.includes(id));
      const taken = all.slice(0, Math.max(0, room));
      room -= taken.length;
      return taken;
    };
    const running = fits([...admins].filter((id) => !chose(id)));
    const joining = fits(
      joiners.filter(
        (id) => signedUp.has(id) && onList.has(id) && !running.includes(id),
      ),
    );
    steps.push({ chat, eventIds, admins, remove, running, joining });
  }
  return steps;
}

/**
 * Holds the rows of whoever is about to be added. A sign-up holds the member's
 * own row already, and an edit those of its chairs, so waiting here for someone
 * with a lower id could deadlock with a change that locks many members in id
 * order. So it never waits: `followLater` adds whoever was busy.
 */
const holdFree = async (tx: Database, memberIds: readonly string[]) =>
  new Set(
    memberIds.length > 0
      ? await holdMembership(tx, [...new Set(memberIds)], { skipBusy: true })
      : [],
  );

const coming = (steps: readonly Step[]) =>
  steps.flatMap((step) => [...step.running, ...step.joining]);

/**
 * Brings the chats of these events in step with who's signed up and who runs
 * them. Call it once in a transaction, after every other change: it holds the
 * lock on who's in chats until the end.
 */
export async function followEventChats(
  tx: Database,
  changes: readonly ListChange[],
): Promise<void> {
  const found = await chatsOf(
    tx,
    changes.map((change) => change.eventId),
  );
  if (found.length === 0) return;
  // The members' rows before the lock on who's in chats, as removing a member
  // takes them. What was read before the lock is read again under it.
  const held = await holdFree(tx, coming(await planSteps(tx, found, changes)));
  await followHolding(tx, found, changes, held);
}

/** The rest of `followEventChats`, once the rows of whoever may be added are held. */
async function followHolding(
  tx: Database,
  found: Found,
  changes: readonly ListChange[],
  held: ReadonlySet<string>,
): Promise<void> {
  await lockPeople(tx);
  const later: ListChange[] = [];
  for (const step of await planSteps(tx, found, changes)) {
    const { chat, admins } = step;
    const isHeld = (id: string) => held.has(id);
    await chatPeople(tx, chat.id, {
      add: step.running.filter(isHeld),
      remove: { memberIds: step.remove, how: "cancelled" },
      by: null,
      admins,
    });
    // Apart from the others, since these joined by themselves.
    const joining = step.joining.filter(isHeld);
    await chatPeople(tx, chat.id, {
      add: joining,
      by: joining.length === 1 ? joining[0]! : null,
      admins,
    });
    if (!coming([step]).every(isHeld))
      later.push({
        eventId: step.eventIds[0]!,
        signedUp: step.joining.filter((id) => !isHeld(id)),
      });
  }
  await followLater(tx, later);
}

/** `followEventChats` for one event. */
export const followEventChat = (
  tx: Database,
  eventId: string,
  signedUp: readonly string[] = [],
) => followEventChats(tx, [{ eventId, signedUp }]);

/** Adds whoever another change was holding, as soon as this one is saved. */
async function followLater(tx: Database, changes: ListChange[]) {
  if (changes.length === 0) return;
  await queueEventFollow(tx, changes, (db) => followAlone(db, changes));
}

/** `followEventChats` in a transaction that holds nothing yet, so it can wait for the members' rows in id order. */
const followAlone = (db: Database, changes: readonly ListChange[]) =>
  transactionThenDeliver(db, async (tx) => {
    const found = await chatsOf(
      tx,
      changes.map((change) => change.eventId),
    );
    if (found.length === 0) return;
    const ids = coming(await planSteps(tx, found, changes));
    const held = ids.length > 0 ? await holdMembership(tx, ids) : [];
    await followHolding(tx, found, changes, new Set(held));
  });

export const followJob: Handler = ({ payload, db }) =>
  followAlone(db, eventFollowPayload.parse(payload).changes);

// ---- Making one ----

/** A chat's name is shorter than an event's title can be. */
const nameFrom = (title: string) =>
  title
    .slice(0, LIMITS.chatName)
    // Never half of an emoji.
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();

/**
 * Makes the chat of an event, or of these dates of a repeating one: one for all
 * its dates, or one for each. A date that has a chat keeps it and gets no other.
 * When the event was there already, `editing` is the date being edited, and the
 * others that are over or cancelled get no chat of their own.
 * Someone Messages is off for makes none. A suggested event's chat waits, with
 * nobody in it, until the event is approved.
 */
export async function makeEventChats(
  tx: Database,
  startedBy: string,
  eventIds: readonly string[],
  wanted: "one" | "each",
  { editing }: { editing?: string } = {},
): Promise<void> {
  if (!(await isOn(tx, "messages", await loadAccess(tx, startedBy)))) return;
  const having = new Set(
    (await chatsOf(tx, eventIds)).flatMap((one) => one.eventIds),
  );
  const dates = await tx
    .select({
      id: events.id,
      title: events.title,
      seriesId: events.seriesId,
      organiserId: events.organiserMemberId,
      endsAt: events.endsAt,
      cancelledAt: events.cancelledAt,
      suggested: sql<boolean>`${events.suggestionState} is not null`,
    })
    .from(events)
    .where(inArray(events.id, [...eventIds]))
    .orderBy(asc(events.startsAt), asc(events.id));
  const without = dates.filter((date) => !having.has(date.id));
  if (without.length === 0) return;
  const { seriesId } = without[0]!;
  // One for all the dates only while none of them has one of its own.
  const shared =
    wanted === "one" && seriesId !== null && !(await hasOwn(tx, seriesId));
  const at = now();
  const isDone = (date: (typeof dates)[number]) =>
    editing !== undefined &&
    date.id !== editing &&
    (date.cancelledAt !== null || date.endsAt <= at);
  const making = shared
    ? [{ ...without[0]!, eventId: null, seriesId, dates }]
    : without
        .filter((date) => !isDone(date))
        .map((date) => ({
          ...date,
          eventId: date.id,
          seriesId: null,
          dates: [date],
        }));
  if (making.length === 0) return;

  const running: Awaited<ReturnType<typeof whoRuns>>[] = [];
  for (const one of making) {
    running.push(
      await whoRuns(
        tx,
        one.dates.filter((date) => !date.suggested),
      ),
    );
  }
  const everyone = [...new Set(running.flatMap((ids) => [...ids]))];
  const held = await holdFree(tx, everyone);
  await lockPeople(tx);
  const may = await whoMayUse(tx, { memberIds: everyone });
  const later: ListChange[] = [];
  for (const [i, one] of making.entries()) {
    const allowed = [...running[i]!].filter((id) => may.has(id));
    const memberIds = allowed.filter((id) => held.has(id));
    if (memberIds.length < allowed.length)
      later.push({ eventId: one.id, signedUp: [] });
    refuseTooLarge(memberIds.length);
    const [chat] = await tx
      .insert(chats)
      .values({
        kind: "event",
        name: nameFrom(one.title),
        eventId: one.eventId,
        seriesId: one.seriesId,
        startedByMemberId: startedBy,
        createdAt: at,
        emptiedAt: memberIds.length === 0 ? at : null,
      })
      .returning();
    if (memberIds.length === 0) continue;
    await tx.insert(chatMembers).values(
      memberIds.map((memberId) => ({
        chatId: chat!.id,
        memberId,
        joinedAt: at,
        seesFrom: at,
        addedByMemberId: startedBy,
        isAdmin: true,
      })),
    );
    // Many at once are left to one delivery.
    await queueChat(tx, chat!, [], { tryNow: making.length === 1 });
  }
  await followLater(tx, later);
}

/** Whether any date of a repeating event has a chat of its own. */
async function hasOwn(db: Database, seriesId: string): Promise<boolean> {
  const [own] = await db
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(events, eq(chats.eventId, events.id))
    .where(eq(events.seriesId, seriesId))
    .limit(1);
  return own !== undefined;
}

/** What the event's form shows: whether it has a chat, and whether one for all its dates can still be made. */
export async function chatChoice(
  db: Database,
  event: { id: string; seriesId: string | null } | null,
): Promise<{ made: boolean; canShare: boolean }> {
  if (!event) return { made: false, canShare: true };
  return {
    made: (await chatsOf(db, [event.id])).length > 0,
    canShare: event.seriesId !== null && !(await hasOwn(db, event.seriesId)),
  };
}

/**
 * Gives these events' chats the title they have now. A chat for all the dates
 * takes it only when the change was to more than one date.
 */
export async function renameEventChats(
  tx: Database,
  eventIds: readonly string[],
  title: string,
  { justOne }: { justOne: boolean },
): Promise<void> {
  const name = nameFrom(title);
  const changing = (await chatsOf(tx, eventIds)).filter(
    ({ chat }) => chat.name !== name && !(chat.seriesId && justOne),
  );
  if (changing.length === 0) return;
  await lockPeople(tx);
  for (const { chat } of changing) await saveChat(tx, chat.id, { name });
}

/**
 * Before these events are deleted. Their chats stay, and what this answers with
 * brings them in step once the events are gone: no event to view, or for a
 * repeating event's chat, only the people with a place on the dates left.
 */
export async function keepEventChats(
  tx: Database,
  eventIds: readonly string[],
): Promise<() => Promise<void>> {
  const found = await chatsOf(tx, eventIds);
  if (found.length === 0) return async () => {};
  const changes = eventIds.map((eventId) => ({ eventId, signedUp: [] }));
  const held = await holdFree(tx, coming(await planSteps(tx, found, changes)));
  // Deleting the events changes the chats, which is only done holding this.
  await lockPeople(tx);
  return async () => {
    const kept: Found = [];
    for (const { chat } of found) {
      const [left] = chat.seriesId
        ? await tx
            .select({ id: events.id })
            .from(events)
            .where(eq(events.seriesId, chat.seriesId))
            .limit(1)
        : [];
      if (left) kept.push({ chat, eventIds: [left.id] });
      else await saveChat(tx, chat.id, { eventId: null, seriesId: null });
    }
    if (kept.length > 0) await followHolding(tx, kept, [], held);
  };
}

// ---- Where a member stands ----

/**
 * The chats of these events that this member is in or may join: they're signed
 * up, on any of its dates, or run one. Nothing is said of any other. While
 * Messages is off for them, it reads nothing and answers with none.
 */
export async function eventChatsFor(
  db: Database,
  access: Access,
  eventIds: readonly string[],
): Promise<Map<string, EventChat>> {
  if (!(await isOn(db, "messages", access))) return new Map();
  const { memberId } = access;
  const found = await chatsOf(db, eventIds);
  if (found.length === 0) return new Map();
  const inside = new Set(
    (
      await db
        .select({ chatId: chatMembers.chatId })
        .from(chatMembers)
        .where(
          and(
            inArray(
              chatMembers.chatId,
              found.map(({ chat }) => chat.id),
            ),
            eq(chatMembers.memberId, memberId),
            isNull(chatMembers.leftAt),
          ),
        )
    ).map((row) => row.chatId),
  );
  const theirs: [string, EventChat][] = [];
  for (const { chat, eventIds: ids } of found) {
    const isIn = inside.has(chat.id);
    if (!isIn && !(await hasPlace(db, chat, memberId)).has) continue;
    for (const id of ids) theirs.push([id, { id: chat.id, isIn }]);
  }
  return new Map(theirs);
}

/** The date of a repeating event to show a member: the next one they may see, or the last. */
export async function dateToView(
  db: Database,
  access: Access,
  seriesId: string,
): Promise<string | null> {
  const dates = await db
    .select({ id: events.id, endsAt: events.endsAt })
    .from(events)
    .where(and(eq(events.seriesId, seriesId), notSuggested))
    .orderBy(asc(events.startsAt), asc(events.id));
  const at = now();
  const coming = dates.filter((date) => date.endsAt > at);
  const passed = dates.filter((date) => date.endsAt <= at).reverse();
  for (const { id } of [...coming, ...passed]) {
    const event = await getEvent(db, id);
    if (event && canSeeEvent(access, event)) return id;
  }
  return null;
}

/** Whether a member may be in an event's chat, and who runs it. */
async function hasPlace(db: Database, chat: Chat, memberId: string) {
  const dates = await datesOf(db, chat);
  const admins = await whoRuns(db, dates);
  if (admins.has(memberId)) return { has: true, admins };
  const [signUp] =
    dates.length === 0
      ? []
      : await db
          .select({ eventId: eventSignUps.eventId })
          .from(eventSignUps)
          .where(
            and(
              inArray(
                eventSignUps.eventId,
                dates.map((date) => date.id),
              ),
              eq(eventSignUps.memberId, memberId),
              isNull(eventSignUps.cancelledAt),
            ),
          )
          .limit(1);
  return { has: signUp !== undefined, admins };
}

export type Joined =
  | { is: "no-chat" | "no-place" | "full" }
  | { is: "in"; chat: Pick<Chat, "id" | "version"> };

/** Puts a member in an event's chat, if they have a place there. In it already, nothing changes. */
export async function joinChatOf(
  tx: Database,
  eventId: string,
  memberId: string,
): Promise<Joined> {
  await holdMembership(tx, [memberId]);
  await lockPeople(tx);
  const [found] = await chatsOf(tx, [eventId]);
  if (!found) return { is: "no-chat" };
  const { chat } = found;
  const { has, admins } = await hasPlace(tx, chat, memberId);
  if (!has) return { is: "no-place" };
  const inIt = await tx
    .select({ id: chatMembers.memberId })
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, chat.id), isNull(chatMembers.leftAt)));
  if (inIt.some((one) => one.id === memberId)) return { is: "in", chat };
  if (inIt.length >= LIMITS.people) return { is: "full" };
  return {
    is: "in",
    chat: await chatPeople(tx, chat.id, {
      add: [memberId],
      by: memberId,
      admins,
      tryNow: false,
    }),
  };
}

// ---- Saying what happened to the event ----

type EventLine = Extract<Line, { what: "event" }>;

/**
 * One gray line in the chat of each of these events. `change` names what
 * happened, so a job that runs again says it once.
 */
async function sayInChats(
  db: Database,
  change: string,
  at: number,
  happened: ReadonlyMap<string, EventLine["value"]>,
): Promise<void> {
  const found = await chatsOf(db, [...happened.keys()]);
  if (found.length === 0) return;
  await transactionThenDeliver(db, async (tx) => {
    for (const { chat, eventIds } of found) {
      const key = `${chat.id}:${change}`;
      const day = await whichDay(tx, chat, eventIds);
      const values = new Set(eventIds.map((id) => happened.get(id)!));
      const [value] = values.size === 1 ? values : ["time-and-place" as const];
      await queueChat(
        tx,
        chat,
        [{ key, at, what: "event", value: value!, ...(day && { day }) }],
        { key },
      );
    }
  });
}

/** "Sat, Mar 20", when a chat for several dates has news of only one of them. */
async function whichDay(
  db: Database,
  chat: Chat,
  eventIds: readonly string[],
): Promise<string | null> {
  if (!chat.seriesId || eventIds.length > 1) return null;
  const dates = await db
    .select({ id: events.id, startsAt: events.startsAt })
    .from(events)
    .where(eq(events.seriesId, chat.seriesId));
  const one = dates.find((date) => date.id === eventIds[0]);
  if (!one || dates.length === 1) return null;
  const { timeZone } = await getChapterSettings(db);
  return formatChapterTime(one.startsAt, timeZone, "EEE, MMM d");
}

/** Says in their chats that these events' times or places changed. `at` names the save. */
export const sayEventsChanged = (
  db: Database,
  at: string,
  changes: readonly { eventId: string; time: boolean; place: boolean }[],
) =>
  sayInChats(
    db,
    `changed:${at}`,
    Date.parse(at),
    new Map(
      changes.map(({ eventId, time, place }) => [
        eventId,
        time ? (place ? "time-and-place" : "time") : "place",
      ]),
    ),
  );

/** Says in their chats that these events were cancelled, all in one press. */
export async function sayEventsCancelled(
  db: Database,
  eventIds: readonly string[],
): Promise<void> {
  const [cancelled] = await db
    .select({ at: events.cancelledAt })
    .from(events)
    .where(
      and(inArray(events.id, [...eventIds]), isNotNull(events.cancelledAt)),
    )
    .limit(1);
  if (!cancelled?.at) return;
  await sayInChats(
    db,
    `cancelled:${[...eventIds].sort()[0]}`,
    cancelled.at.getTime(),
    new Map(eventIds.map((id) => [id, "cancelled"])),
  );
}

// ---- A week after ----

const WEEK = 7 * 24 * 60 * 60_000;

/** The chats not archived yet whose last date ended a week ago or more. */
async function overAWeek(db: Database): Promise<string[]> {
  const rows = await db
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(events, serves)
    .where(and(eq(chats.kind, "event"), isNull(chats.archivedAt)))
    .groupBy(chats.id)
    .having(lte(max(events.endsAt), new Date(now().getTime() - WEEK)))
    .orderBy(chats.id)
    .limit(LIMITS.people);
  return rows.map((row) => row.id);
}

/** Queues the day's one job for the chats whose event was a week ago, if there are any. */
export async function queueArchiving(tx: Database): Promise<void> {
  if ((await overAWeek(tx)).length === 0) return;
  const { timeZone } = await getChapterSettings(tx);
  await queueArchive(tx, chapterToday(timeZone));
}

/** Moves them to Archived for everyone in them who hasn't pinned them, all in one call. */
export const archiveJob: Handler = async ({ db }) => {
  const service = serviceNow();
  for (;;) {
    stopIfOutOfTime();
    const chatIds = await overAWeek(db);
    if (chatIds.length === 0) return;
    await callMessages(service, "archive-chats", { body: { chatIds } });
    await db
      .update(chats)
      .set({ archivedAt: now() })
      .where(inArray(chats.id, chatIds));
  }
};
