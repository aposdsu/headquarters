import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { listAnnouncements } from "@/server/announcements.ts";
import { loadCalendarView } from "@/server/calendar-view.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  announcements,
  calendars,
  eventCredits,
  events,
  eventSignUps,
  featureSwitches,
  memberAccountTypes,
  members,
  requirements,
  requirementTerms,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { homeEvents } from "@/server/home-events.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// How much Home and Events read from the database for one visit. Every member
// opens them, and the database's plan counts what it sends out, so what they
// read mustn't grow with how many people sign up, or with text neither shows.

const KB = 1024;
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2027-03-02T20:00:00Z");
const EVENTS = 60;

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;
beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  pinClock(NOW);
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

/**
 * 150 members and the rest of a term, 60 events, each with this many signed up
 * and a description of this many letters. Answers with a member signed up for
 * some of them.
 */
async function chapter({ signUps = 20, letters = 600 } = {}) {
  await t.db.insert(featureSwitches).values(
    ["events", "requirements", "announcements", "waiting-list"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  clearSwitchCache();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  const people = Array.from({ length: 150 }, () => randomUUID());
  await t.db.insert(members).values(
    people.map((id, i) => ({
      id,
      firstName: "Test",
      lastName: `Person${i}`,
      email: `person${i}@example.test`,
    })),
  );
  await t.db.insert(memberAccountTypes).values(
    people.map((memberId) => ({
      memberId,
      termId: term!.id,
      accountTypeId: type!.id,
    })),
  );
  const [service] = await t.db
    .insert(requirements)
    .values({ name: "Service", color: "blue", kind: "hours" })
    .returning();
  await t.db
    .insert(requirementTerms)
    .values({ requirementId: service!.id, termId: term!.id });
  await t.db
    .insert(calendars)
    .values({ name: "Service", color: "blue", requirementId: service!.id });
  const made = Array.from({ length: EVENTS }, (_, i) => ({
    id: randomUUID(),
    title: `Beach cleanup at Mission Bay ${i}`,
    startsAt: new Date(NOW.getTime() + (i + 1) * DAY),
    endsAt: new Date(NOW.getTime() + (i + 1) * DAY + DAY / 12),
    description: `<p>${"x".repeat(letters)}</p>`,
    locations: [{ text: "Mission Bay, De Anza Cove", note: "By the gate" }],
    organiserMemberId: people[i]!,
    attendanceLimit: 100,
  }));
  await t.db.insert(events).values(made);
  await t.db.insert(eventCredits).values(
    made.map((e) => ({
      eventId: e.id,
      requirementId: service!.id,
      kind: "attending",
      amount: 120,
      position: 0,
    })),
  );
  // The member looking is signed up for every third, however many others are.
  const me = people[149]!;
  await t.db.insert(eventSignUps).values(
    made.flatMap((e, i) =>
      Array.from({ length: signUps }, (_, k) => ({
        eventId: e.id,
        memberId: k === 0 && i % 3 === 0 ? me : people[(i + k) % 149]!,
      })),
    ),
  );
  return { me, poster: people[0]! };
}

/** The size of what the database answers with while `read` runs. */
async function bytesRead(read: () => Promise<unknown>): Promise<number> {
  const { client } = t;
  const query = client.query;
  let bytes = 0;
  client.query = async function (this: unknown, ...args: unknown[]) {
    const answer = await (
      query as (...a: unknown[]) => Promise<{ rows: unknown[] }>
    ).apply(client, args);
    bytes += Buffer.byteLength(JSON.stringify(answer.rows));
    return answer;
  } as typeof query;
  try {
    await read();
  } finally {
    client.query = query;
  }
  return bytes;
}

const month = (memberId: string) =>
  loadCalendarView(t.db, memberId, {
    from: new Date(NOW.getTime() - 2 * DAY),
    to: new Date(NOW.getTime() + 40 * DAY),
  });
const list = (memberId: string) =>
  loadCalendarView(t.db, memberId, {
    from: NOW,
    to: new Date(NOW.getTime() + 75 * DAY),
  });
const home = async (memberId: string) =>
  homeEvents(t.db, (await loadAccess(t.db, memberId))!);

const PAGES = { "Events, month": month, "Events, list": list, Home: home };
const LIMIT = 45 * KB;

it.each(Object.entries(PAGES))(
  "%s reads a small, set amount for a full term of events",
  async (_, page) => {
    const { me } = await chapter();
    const bytes = await bytesRead(() => page(me));
    expect(bytes).toBeGreaterThan(5 * KB);
    expect(bytes).toBeLessThan(LIMIT);
  },
);

it.each(Object.entries(PAGES))(
  "%s reads about the same with twice the sign-ups and longer descriptions",
  async (_, page) => {
    const few = await chapter({ signUps: 20 });
    const before = await bytesRead(() => page(few.me));
    await t.close();
    t = await createTestDb();
    const many = await chapter({ signUps: 40, letters: 6000 });
    const after = await bytesRead(() => page(many.me));
    expect(after).toBeLessThan(before * 1.02);
  },
);

it("counts everyone signed up, and knows which are the member's own", async () => {
  const { me } = await chapter({ signUps: 20 });
  const { entries, counts } = await list(me);
  expect(entries).toHaveLength(EVENTS);
  for (const [i, e] of entries.entries()) {
    expect(e).toMatchObject({
      kind: "chapter",
      signedUp: i % 3 === 0,
      spotsTaken: 20,
      place: "Mission Bay, De Anza Cove",
    });
  }
  expect(counts.signedUp).toBe(EVENTS / 3);
});

it("reads whole only the announcements Home shows, however many there are", async () => {
  const { me, poster } = await chapter({ signUps: 1 });
  const text = "Something every member should know this week. ".repeat(20);
  const post = (count: number, from: number) =>
    t.db.insert(announcements).values(
      Array.from({ length: count }, (_, i) => ({
        postedBy: poster,
        text,
        audience: { kind: "everyone" as const },
        postedAt: new Date(NOW.getTime() - (from + i) * 60_000),
      })),
    );
  const read = () => listAnnouncements(t.db, me, { limit: 3 });
  await post(3, 1);
  const three = await bytesRead(read);
  await post(97, 4);
  const hundred = await bytesRead(read);
  expect(await read()).toHaveLength(3);
  // The other 97 are 87 KB of text. All that's added is who a few are for.
  expect(hundred - three).toBeLessThan(2 * KB);
});

it("finds the newest announcements a member may read past many they may not", async () => {
  const { me, poster } = await chapter({ signUps: 1 });
  const post = (text: string, minutesAgo: number, forMe: boolean) => ({
    postedBy: poster,
    text,
    audience: forMe
      ? { kind: "everyone" as const }
      : { kind: "executive-board" as const },
    postedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
  });
  await t.db
    .insert(announcements)
    .values([
      ...Array.from({ length: 25 }, (_, i) => post(`Board ${i}`, i + 1, false)),
      post("Third", 80, true),
      post("First", 40, true),
      post("Second", 60, true),
      post("Fourth", 90, true),
    ]);
  const shown = async (limit: number) =>
    (await listAnnouncements(t.db, me, { limit })).map((v) => v.text);
  expect(await shown(3)).toEqual(["First", "Second", "Third"]);
  expect(await shown(10)).toEqual(["First", "Second", "Third", "Fourth"]);
});
