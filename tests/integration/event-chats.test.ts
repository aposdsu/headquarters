// What an event's chat does in the corners its acceptance tests leave out: a
// repeating event's one chat, a suggested event, and people who left. Vitest +
// PGlite.
import { and, asc, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as viewSeries } from "@/app/(app)/(shell)/events/series/[id]/route.ts";
import { updateEvent } from "@/server/actions/events.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  chatMembers,
  chats,
  events,
  eventSeries,
  eventSignUps,
  memberPreferences,
  members,
  outbox,
  requirements,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { chatPeople } from "@/server/messages/chats.ts";
import {
  dateToView,
  followEventChat,
  keepEventChats,
  makeEventChats,
  renameEventChats,
  sayEventsChanged,
} from "@/server/messages/event-chats.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

const asking = vi.hoisted(() => ({ db: null as unknown, memberId: "" }));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<object>()),
  getDb: () => asking.db,
}));
vi.mock("@/server/actions/actor.ts", () => ({
  getActor: async () => ({ memberId: asking.memberId }),
}));

const TODAY = new Date("2027-03-01T20:00:00Z");
const DAY = 24 * 60 * 60_000;

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("MESSAGES_URL", undefined);
  clearSwitchCache();
  pinClock(TODAY);
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

let n = 0;
async function person(firstName: string): Promise<string> {
  const id = `account-${++n}`;
  const email = `${id}@example.test`;
  await t.db.insert(accounts).values({ id, name: firstName, email });
  const [made] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Stone", email, accountId: id })
    .returning();
  return made!.id;
}

/** A weekly event's dates, the first of them this many days from today. */
async function weekly(organiser: string, firstIn: number, dates = 3) {
  const [series] = await t.db
    .insert(eventSeries)
    .values({ repeat: { every: 1, unit: "week", ends: { after: dates } } })
    .returning();
  const made = await t.db
    .insert(events)
    .values(
      Array.from({ length: dates }, (_, i) => {
        const startsAt = new Date(TODAY.getTime() + (firstIn + i * 7) * DAY);
        return {
          title: "Study night",
          startsAt,
          endsAt: new Date(startsAt.getTime() + 60 * 60_000),
          organiserMemberId: organiser,
          seriesId: series!.id,
        };
      }),
    )
    .returning();
  return { seriesId: series!.id, ids: made.map((e) => e.id) };
}

const make = (by: string, ids: string[]) =>
  t.db.transaction((tx) => makeEventChats(tx, by, ids, "one"));
const signUp = async (eventId: string, memberId: string) => {
  await t.db.insert(eventSignUps).values({ eventId, memberId });
  await t.db.transaction((tx) => followEventChat(tx, eventId, [memberId]));
};
const theChat = async () => {
  const all = await t.db.select().from(chats);
  expect(all).toHaveLength(1);
  return all[0]!;
};
const inIt = async () =>
  (
    await t.db
      .select()
      .from(chatMembers)
      .where(isNull(chatMembers.leftAt))
      .orderBy(asc(chatMembers.joinedAt))
  ).map((row) => row.memberId);

it("takes out who only had a sign-up on a deleted date, and lets the chat go once no date is left", async () => {
  const [olga, pat, sam] = [
    await person("Olga"),
    await person("Pat"),
    await person("Sam"),
  ];
  const { ids } = await weekly(olga, 1);
  await make(olga, ids);
  const { id: chatId } = await theChat();
  await signUp(ids[0]!, pat);
  await signUp(ids[1]!, sam);
  await t.db.transaction((tx) =>
    chatPeople(tx, chatId, { add: [pat, sam], by: null }),
  );

  const remove = (gone: string[]) =>
    t.db.transaction(async (tx) => {
      const keep = await keepEventChats(tx, gone);
      for (const id of gone) await tx.delete(events).where(eq(events.id, id));
      await keep();
    });
  await remove([ids[0]!]);
  expect(new Set(await inIt())).toEqual(new Set([olga, sam]));
  expect((await theChat()).seriesId).not.toBeNull();

  await remove([ids[1]!, ids[2]!]);
  expect(new Set(await inIt())).toEqual(new Set([olga, sam]));
  expect(await theChat()).toMatchObject({ seriesId: null, eventId: null });
});

it("leaves a suggested event's chat empty until it's approved", async () => {
  const olga = await person("Olga");
  const { ids } = await weekly(olga, 1);
  await t.db
    .update(events)
    .set({ suggestionState: "waiting", suggestedByMemberId: olga });
  await make(olga, ids);
  expect((await theChat()).emptiedAt).not.toBeNull();
  expect(await inIt()).toEqual([]);

  await t.db.update(events).set({ suggestionState: null });
  await t.db.transaction((tx) => followEventChat(tx, ids[0]!));
  expect((await theChat()).emptiedAt).toBeNull();
  expect(await t.db.select().from(chatMembers)).toMatchObject([
    { memberId: olga, isAdmin: true, seesFrom: (await theChat()).createdAt },
  ]);
});

it("doesn't put back someone who left when anyone else signs up", async () => {
  const [olga, pat, sam] = [
    await person("Olga"),
    await person("Pat"),
    await person("Sam"),
  ];
  const { ids } = await weekly(olga, 1);
  await make(olga, ids);
  const { id: chatId } = await theChat();
  for (const memberId of [pat, sam])
    await t.db.insert(memberPreferences).values({
      memberId,
      name: "messages",
      value: {
        showSeen: true,
        showOnline: true,
        showBar: true,
        joinEventChats: true,
      },
    });
  await signUp(ids[0]!, pat);
  expect(new Set(await inIt())).toEqual(new Set([olga, pat]));
  for (const memberId of [olga, pat])
    await t.db.transaction((tx) =>
      chatPeople(tx, chatId, {
        remove: { memberIds: [memberId], how: "left" },
        by: memberId,
      }),
    );
  await signUp(ids[0]!, sam);
  expect(await inIt()).toEqual([sam]);
});

it("keeps the shared chat's name when one date alone is renamed", async () => {
  const olga = await person("Olga");
  const { ids } = await weekly(olga, 1);
  await make(olga, ids);
  const rename = (title: string, justOne: boolean) =>
    t.db.transaction((tx) =>
      renameEventChats(tx, [ids[0]!], title, { justOne }),
    );
  await rename("Finals night", true);
  expect((await theChat()).name).toBe("Study night");
  await rename("Study hall", false);
  expect((await theChat()).name).toBe("Study hall");
});

it("says which date changed in a chat for several, and says it once", async () => {
  vi.stubEnv("MESSAGES_URL", "https://messages.test");
  vi.stubEnv("MESSAGES_SECRET", "made-up-secret-".repeat(5));
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("offline");
  });
  const olga = await person("Olga");
  const { ids } = await weekly(olga, 4);
  await make(olga, ids);
  const said = async () =>
    (await t.db.select().from(outbox))
      .flatMap(
        (row) =>
          (row.payload as { lines?: { what: string; day?: string }[] }).lines ??
          [],
      )
      .filter((line) => line.what === "event");
  const one = [{ eventId: ids[0]!, time: true, place: false }];
  for (let i = 0; i < 2; i++)
    await sayEventsChanged(t.db, TODAY.toISOString(), one);
  expect(await said()).toMatchObject([{ value: "time", day: "Fri, Mar 5" }]);

  // All of them at once needs no date, and is one line and not three.
  await sayEventsChanged(
    t.db,
    "2027-03-01T21:00:00.000Z",
    ids.map((eventId, i) => ({ eventId, time: i === 0, place: true })),
  );
  const [, all, ...more] = await said();
  expect(more).toEqual([]);
  expect(all).toMatchObject({ value: "time-and-place" });
  expect(all).not.toHaveProperty("day");
});

it("opens a repeating event at its next date a member may see, or its last", async () => {
  const [olga, pat] = [await person("Olga"), await person("Pat")];
  const { seriesId, ids } = await weekly(olga, -7);
  const view = async (who: string) =>
    dateToView(t.db, await loadAccess(t.db, who), seriesId);
  // The first was a week ago, and the second is about to end.
  expect(await view(pat)).toBe(ids[1]);
  await t.db
    .update(events)
    .set({ whoCanSee: { accountTypeIds: [], groupIds: [], positionIds: [] } })
    .where(and(eq(events.seriesId, seriesId), eq(events.id, ids[1]!)));
  expect(await view(pat)).toBe(ids[2]);
  pinClock(new Date(TODAY.getTime() + 60 * DAY));
  expect(await view(pat)).toBe(ids[2]);
});

it("leads View event to the calendar for someone Messages is off for", async () => {
  const olga = await person("Olga");
  const { seriesId, ids } = await weekly(olga, 1);
  Object.assign(asking, { db: t.db, memberId: olga });
  const leadsTo = async () => {
    const url = `http://localhost:3000/events/series/${seriesId}`;
    const answer = await viewSeries(new Request(url), {
      params: Promise.resolve({ id: seriesId }),
    });
    return answer.headers.get("Location");
  };
  expect(await leadsTo()).toBe(`/events/${ids[0]}`);
  vi.stubEnv("APP_SWITCHES", "on except messages");
  clearSwitchCache();
  expect(await leadsTo()).toBe("/events");
});

it("makes a chat for each date still to come, and for the one being edited", async () => {
  const olga = await person("Olga");
  await t.db.insert(admins).values({ memberId: olga });
  const [service] = await t.db
    .insert(requirements)
    .values({ name: "Service", color: "blue", kind: "count" })
    .returning();
  // A week ago, today and the next two weeks.
  const { ids } = await weekly(olga, -7, 4);
  await t.db
    .update(events)
    .set({ cancelledAt: TODAY })
    .where(eq(events.id, ids[2]!));
  const saved = await updateEvent(
    t.db,
    { memberId: olga },
    {
      id: ids[0],
      title: "Study night",
      starts: "2027-02-22T20:00",
      ends: "2027-02-22T21:00",
      locations: [],
      attendCredit: [{ requirementId: service!.id, credit: "1" }],
      applyTo: "all",
      chat: "each",
    },
  );
  expect(saved).toMatchObject({ ok: true });
  const made = await t.db.select().from(chats);
  expect(made.map((chat) => chat.eventId).sort()).toEqual(
    [ids[0], ids[1], ids[3]].sort(),
  );
});
