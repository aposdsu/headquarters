import { afterEach, beforeEach, expect, it } from "vitest";
import { closeEvent, saveDecisions } from "@/server/actions/closing.ts";
import { createEvent, updateEvent } from "@/server/actions/events.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  credits,
  eventAttendanceDecisions,
  events,
  eventSignUps,
  featureSwitches,
  members,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// Amounts a closer changed belong to a requirement. Saving the event numbers
// its credits again, and each amount has to follow its requirement, through
// to the credit closing gives.

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-13T20:00:00Z"));
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db.insert(featureSwitches).values(
    ["requirements", "events"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

const NAMES = ["Service", "Fellowship", "Leadership", "Scholarship"] as const;
type Name = (typeof NAMES)[number];

/** Ana, approved with 15 minutes of Fellowship and 45 of Leadership, at an ended event that gives an hour of each. */
async function world(repeat?: object) {
  const [officer, ana] = await t.db
    .insert(members)
    .values(
      ["Olive", "Ana"].map((firstName) => ({ firstName, lastName: "Test" })),
    )
    .returning();
  await t.db.insert(admins).values({ memberId: officer.id });
  const as = { memberId: officer.id };
  const ids = {} as Record<Name, string>;
  for (const name of NAMES) {
    const r = await createRequirement(t.db, as, { name, kind: "hours" });
    if (!r.ok) throw new Error(JSON.stringify(r));
    ids[name] = r.data.id;
  }
  const fields = (names: Name[]) => ({
    title: "Beach cleanup",
    starts: "2027-02-02T14:00",
    ends: "2027-02-02T16:00",
    attendCredit: names.map((n) => ({ requirementId: ids[n], credit: "1h" })),
  });
  const made = await createEvent(t.db, as, {
    ...fields(["Service", "Fellowship", "Leadership"]),
    ...(repeat && { repeat }),
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const id = made.data.id;
  const dates = (await t.db.select().from(events)).sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );
  const decide = (eventId: string, part: object) =>
    saveDecisions(t.db, as, {
      eventId,
      decisions: [{ memberId: ana.id, ...part }],
    });
  for (const { id: eventId } of dates) {
    await t.db.insert(eventSignUps).values({ eventId, memberId: ana.id });
    const r = await decide(eventId, {
      decision: "approved",
      amounts: { "attending:1": 15, "attending:2": 45 },
    });
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
  const give = async (names: Name[], more = {}) => {
    const r = await updateEvent(t.db, as, { id, ...fields(names), ...more });
    if (!r.ok) throw new Error(JSON.stringify(r));
  };
  /** Closes it, and says how many minutes of each requirement Ana got. */
  const closed = async (eventId = id) => {
    const r = await closeEvent(t.db, as, { eventId });
    if (!r.ok) throw new Error(JSON.stringify(r));
    const got = (await t.db.select().from(credits)).filter(
      (c) => c.eventId === eventId && c.memberId === ana.id,
    );
    return Object.fromEntries(
      NAMES.flatMap((n) => {
        const row = got.find((c) => c.requirementId === ids[n]);
        return row ? [[n, row.amount]] : [];
      }),
    );
  };
  return { as, ana, ids, dates, decide, give, closed };
}

it.each<[string, Name[], Partial<Record<Name, number>>]>([
  [
    "taking off the first credit",
    ["Fellowship", "Leadership"],
    { Fellowship: 15, Leadership: 45 },
  ],
  [
    "taking off the middle credit",
    ["Service", "Leadership"],
    { Service: 60, Leadership: 45 },
  ],
  [
    "putting them in another order",
    ["Leadership", "Service", "Fellowship"],
    { Leadership: 45, Service: 60, Fellowship: 15 },
  ],
  [
    "swapping one for another",
    ["Service", "Scholarship", "Leadership"],
    { Service: 60, Scholarship: 60, Leadership: 45 },
  ],
])("keeps each amount with its requirement after %s", async (_, now, got) => {
  const w = await world();
  await w.give(now);
  // A later save for the same person leaves the amounts as they are.
  expect((await w.decide(w.dates[0]!.id, { drove: false })).ok).toBe(true);
  expect(await w.closed()).toEqual(got);
});

it("does the same on a repeating event's other dates", async () => {
  const w = await world({
    every: 1,
    unit: "week",
    days: ["TU"],
    ends: { after: 2 },
  });
  expect(w.dates).toHaveLength(2);
  await w.give(["Service", "Leadership"], { applyTo: "all" });
  expect(await w.closed(w.dates[1]!.id)).toEqual({
    Service: 60,
    Leadership: 45,
  });
});

it("follows the event's own amount where nobody changed it", async () => {
  const w = await world();
  // As pages used to send it: every amount, the unchanged one included.
  await w.decide(w.dates[0]!.id, {
    amounts: { "attending:0": 60, "attending:1": 15, "attending:2": 45 },
  });
  await w.give(["Service", "Fellowship", "Leadership"], {
    attendCredit: [
      { requirementId: w.ids.Service, credit: "2h" },
      { requirementId: w.ids.Fellowship, credit: "1h" },
    ],
  });
  expect(await w.closed()).toEqual({ Service: 120, Fellowship: 15 });
});

it("refuses an amount from a page that shows another requirement in that place", async () => {
  const w = await world();
  await w.give(["Service", "Leadership"]);
  const [before] = await t.db.select().from(eventAttendanceDecisions);
  const refused = {
    ok: false,
    fieldErrors: {
      "": ["This has changed since you opened it. Reload the page to see it."],
    },
  };
  expect(
    await w.decide(w.dates[0]!.id, {
      amounts: { "attending:1": 20 },
      requirements: { "attending:1": w.ids.Fellowship },
    }),
  ).toMatchObject(refused);
  expect((await t.db.select().from(eventAttendanceDecisions))[0]).toEqual(
    before,
  );
});

it("refuses any save from a page that shows other credits", async () => {
  const w = await world();
  const shown = (...credits: [Name, number][]) =>
    credits.map(([name, amount], i) => ({
      key: `attending:${i}`,
      requirementId: w.ids[name],
      amount,
    }));
  const save = (credits: object[]) =>
    saveDecisions(t.db, w.as, {
      eventId: w.dates[0]!.id,
      credits,
      decisions: [{ memberId: w.ana.id, decision: "excused" }],
    });
  const service: [Name, number] = ["Service", 60];
  const fellowship: [Name, number] = ["Fellowship", 60];
  const leadership: [Name, number] = ["Leadership", 60];
  const stale: [string, object[]][] = [
    ["one added since", shown(service, fellowship)],
    [
      "one taken off since",
      shown(service, fellowship, leadership, ["Scholarship", 60]),
    ],
    ["two in another order", shown(fellowship, service, leadership)],
    ["another amount", shown(service, fellowship, ["Leadership", 30])],
  ];
  for (const [what, credits] of stale) {
    expect(await save(credits), what).toMatchObject({
      ok: false,
      fieldErrors: {
        "": [
          "This has changed since you opened it. Reload the page to see it.",
        ],
      },
    });
  }
  expect((await save(shown(service, fellowship, leadership))).ok).toBe(true);
});
