// What a percentage requirement's progress row and the officer's table say
// before any counted meeting is done: never "0 of 0". Rendered to markup from
// the real progress figures, so the clock can be pinned and the chapter's
// "so far" view turned on without touching anything other tests share.
// Vitest + PGlite.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const DURING = new Date("2027-10-15T00:00:00Z");
const AFTER = new Date("2027-12-20T00:00:00Z");

const words = (html: string) =>
  html
    // The text between the tags.
    .split(/<[^>]*>/)
    .join("")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();

/** Each link's address and accessible name. */
const links = (html: string) =>
  [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
    href: /href="([^"]*)"/.exec(m[1]!)?.[1]?.replaceAll("&amp;", "&"),
    name: words(/aria-label="([^"]*)"/.exec(m[1]!)?.[1] ?? m[2]!),
  }));

async function world({
  percent = 75,
  coming = 0,
  signedUp = 0,
  excused = 0,
  soFar = false,
  now = DURING,
  attended = 0,
  missed = 0,
  waiting = 0,
  startDay = "2027-09-01" as string | null,
} = {}) {
  (await load("server/clock.ts")).pinClock(now);
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Fall 2027",
    startsOn: "2027-09-01",
    requirementsStartOn: startDay,
    endsOn: "2027-12-15",
    isCurrent: true,
  });
  const active = await insert(s.accountTypes, {
    name: "Active",
    pluralName: "Actives",
    sortOrder: 1,
  });
  const me = await insert(s.members, {
    firstName: "Test",
    lastName: "Person",
    email: "person@example.test",
  });
  await db
    .insert(s.memberAccountTypes)
    .values({ memberId: me.id, termId: term.id, accountTypeId: active.id });
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  if (soFar) {
    await db
      .insert(s.chapterSettings)
      .values({ name: "progressSoFar", value: "true" });
  }
  const meetings = await insert(s.requirements, {
    name: "Meetings",
    color: "blue",
    kind: "percentage",
  });
  await db
    .insert(s.requirementTerms)
    .values({ requirementId: meetings.id, termId: term.id });
  await db.insert(s.requirementTargets).values({
    requirementId: meetings.id,
    termId: term.id,
    accountTypeId: active.id,
    amount: percent,
  });

  const event = async (starts: Date, closed: Date | null) => {
    const e = await insert(s.events, {
      title: "Meeting",
      startsAt: starts,
      endsAt: new Date(starts.getTime() + 3_600_000),
      closedAt: closed,
      closeApprovedAt: closed,
    });
    await db.insert(s.eventCredits).values({
      eventId: e.id,
      kind: "attending",
      position: 0,
      requirementId: meetings.id,
      amount: 1,
    });
    return e;
  };
  for (let i = 0; i < coming; i++) {
    const e = await event(new Date(Date.UTC(2027, 10, i + 1, 18)), null);
    if (i < signedUp) {
      await db
        .insert(s.eventSignUps)
        .values({ eventId: e.id, memberId: me.id });
    }
  }
  for (let i = 0; i < excused; i++) {
    const starts = new Date(Date.UTC(2027, 8, i + 1, 18));
    const e = await event(starts, starts);
    await db
      .insert(s.eventAttendanceDecisions)
      .values({ eventId: e.id, memberId: me.id, decision: "excused" });
  }

  // Meetings already closed, and meetings over but not closed that the member
  // was signed up for.
  const past = async (day: number, closed: boolean) => {
    const starts = new Date(Date.UTC(2027, 8, day, 18));
    return event(starts, closed ? starts : null);
  };
  for (let i = 0; i < attended + missed; i++) {
    const e = await past(5 + i, true);
    if (i < attended) {
      await db
        .insert(s.eventAttendanceDecisions)
        .values({ eventId: e.id, memberId: me.id, decision: "approved" });
    }
  }
  for (let i = 0; i < waiting; i++) {
    const e = await past(25 + i, false);
    await db.insert(s.eventSignUps).values({ eventId: e.id, memberId: me.id });
  }

  const { memberProgress, requirementProgress } =
    await load("server/progress.ts");

  /** The member's progress row, on their own screens or an officer's view. */
  const row = async (own: boolean) => {
    const rows = await memberProgress(db, { memberId: me.id, termId: term.id });
    const { ProgressRows } = await load(
      "app/(app)/(shell)/requirements/progress-rows.tsx",
    );
    const html = renderToStaticMarkup(
      createElement("ul", null, createElement(ProgressRows, { rows, own })),
    );
    return {
      status: rows[0].status as string,
      text: words(html),
      // Whether any part of it is in the color for something wrong.
      red: /danger/.test(html),
      links: links(html),
      id: meetings.id,
      bar: /role="img" aria-label="([^"]*)"/.exec(html)?.[1],
    };
  };

  /** The member's cells in the officer's progress table. */
  const cells = async () => {
    const [mine] = await requirementProgress(db, {
      requirementId: meetings.id,
      termId: term.id,
    });
    const { ProgressTable } = await load(
      "app/(app)/(shell)/requirements/[id]/progress.tsx",
    );
    const html = renderToStaticMarkup(
      createElement(ProgressTable, {
        requirement: { id: meetings.id, name: "Meetings", kind: "percentage" },
        members: [
          {
            ...mine,
            name: "Test Person",
            initials: "TP",
            accountTypeId: active.id,
            accountType: "Active",
          },
        ],
        types: [{ id: active.id, name: "Active" }],
        linked: false,
        termId: term.id,
        termName: "Fall 2026",
        totals: {
          members: 1,
          behind: 0,
          cantMeet: 0,
          onPace: 1,
          met: 0,
          creditThisWeek: 0,
          eventsSoFar: 0,
        },
        canDownload: false,
      }),
    );
    const body = /<tbody>([\s\S]*)<\/tbody>/.exec(html)![1]!;
    return [...body.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
      words(m[1]!),
    );
  };

  return { row, cells };
}

describe("A percentage requirement before any meeting is done", () => {
  it("Confirm with meetings planned and none done, a member's row reads 0 of 12 attended and what's left to sign up for", async () => {
    const w = await world({ coming: 12 });
    const own = await w.row(true);
    expect(own.status).toBe("on-pace");
    expect(own.red).toBe(false);
    expect(own.text).toContain("0 of 12 attended");
    expect(own.text).toContain("9 more to sign up for");
    expect(own.bar).toBe("0%, on pace, needs 9 of the 12 left");

    const officers = await w.row(false);
    expect(officers.text).toContain("0 of 12 attended");
    expect(officers.text).toContain("Needs 9 of the 12 left");
  });

  it("Confirm before any meeting is done, sign-ups count down what's left to sign up for until it reads Signed up for enough", async () => {
    const some = await (await world({ coming: 12, signedUp: 2 })).row(true);
    expect(some.text).toContain("0 of 12 attended · 2 signed up");
    expect(some.text).toContain("7 more to sign up for");

    const enough = await (await world({ coming: 12, signedUp: 9 })).row(true);
    expect(enough.text).toContain("Signed up for enough");
    expect(enough.text).not.toContain("more to sign up for");
  });

  it("Confirm every required percentage starts on pace before any meeting is done", async () => {
    for (const [percent, toSignUp] of [
      [50, 6],
      [75, 9],
      [100, 12],
    ] as const) {
      const own = await (await world({ percent, coming: 12 })).row(true);
      expect(own.status, `${percent}%`).toBe("on-pace");
      expect(own.text).toContain(`${toSignUp} more to sign up for`);
    }
  });

  it("Confirm with no counted meetings this term, a member's row reads No events yet, on pace, and never 0 of 0", async () => {
    const w = await world();
    for (const own of [true, false]) {
      const row = await w.row(own);
      expect(row.status).toBe("on-pace");
      expect(row.text).toContain("No events yet");
      expect(row.text).toContain("75% required");
      expect(row.text).toContain("This year no events · All time no events");
      expect(row.text).not.toContain("0 of 0");
      expect(row.text).not.toContain("sign up");
      expect(row.bar).toBe("0%, on pace, no events yet");
    }
  });

  it("Confirm a member excused from the only meeting so far reads No events yet with the excuse noted", async () => {
    const row = await (await world({ excused: 1 })).row(true);
    expect(row.text).toMatch(/No events yet ?· 1 excused/);
  });

  it("Confirm a term that ended with no counted meetings shows as met, with No events this term", async () => {
    const row = await (await world({ now: AFTER })).row(true);
    expect(row.status).toBe("met");
    expect(row.text).toContain("No events this term");
    expect(row.text).toContain("Done for this term");
    expect(row.text).not.toContain("0 of 0");
  });

  it("Confirm the 'so far' view reads None so far with the same status, and never 0 of 0 so far", async () => {
    for (const coming of [12, 0]) {
      const w = await world({ coming, soFar: true });
      const row = await w.row(true);
      expect(row.status).toBe("on-pace");
      expect(row.text).toContain("None so far");
      expect(row.text).toContain("75% required");
      expect(row.text).toContain("This year no events");
      expect(row.text).not.toContain("0 of 0");
    }
  });

  it("Confirm the officer's progress table reads 0 of 12 with what's still needed before any meeting is done", async () => {
    const w = await world({ coming: 12 });
    expect(await w.cells()).toEqual(
      expect.arrayContaining([
        "0 of 12",
        "75% (9)",
        "Needs 9 of the 12 left",
        "On pace",
      ]),
    );
    const soFar = await world({ coming: 12, soFar: true });
    expect(await soFar.cells()).toContain("None so far");
  });

  it("Confirm the officer's progress table reads No events yet and 75% with no counted meetings this term", async () => {
    const cells = await (await world()).cells();
    expect(cells).toEqual(
      expect.arrayContaining(["No events yet", "75%", "–", "On pace"]),
    );
    expect(cells.join(" ")).not.toMatch(/0 of 0|\(0\)/);
  });
});

describe("A percentage requirement before requirements start", () => {
  it("Confirm the row says requirements haven't started, on the member's screens and an officer's, and never Needs", async () => {
    for (const [startDay, now] of [
      // The day is still to come.
      ["2027-09-01", new Date("2027-08-15T00:00:00Z")],
      // Nobody chose it, during the term and after.
      [null, DURING],
      [null, AFTER],
    ] as const) {
      const w = await world({ startDay, now, coming: 12 });
      for (const own of [true, false]) {
        const row = await w.row(own);
        expect(row.status).toBe("not-started");
        expect(row.text).toContain("Requirements haven't started");
        expect(`${row.text} ${row.bar ?? ""}`).not.toMatch(/needs/i);
      }
    }
  });
});

describe("A percentage requirement once meetings are done", () => {
  it("Confirm the member's own row says how many more to sign up for, less those attended, waiting and signed up, and links to the events that count", async () => {
    const w = await world({ attended: 3, missed: 1, coming: 8 });
    const own = await w.row(true);
    expect(own.text).toContain("3 of 12 attended");
    expect(own.text).toContain("6 more to sign up for");
    expect(own.text).not.toContain("of the 8 left");
    expect(own.bar).toBe("33%, needs 6 of the 8 left");
    expect(own.links).toEqual([
      {
        href: `/events?credit=${own.id}`,
        name: "6 more to sign up for, Meetings",
      },
    ]);

    const officers = await w.row(false);
    expect(officers.text).toContain("Needs 6 of the 8 left");
    expect(officers.text).not.toContain("sign up for");
    expect(officers.links).toEqual([]);

    const some = await (
      await world({
        attended: 3,
        missed: 1,
        waiting: 1,
        coming: 7,
        signedUp: 2,
      })
    ).row(true);
    expect(some.text).toContain("3 more to sign up for");
  });

  it("Confirm Signed up for enough links to the member's sign-ups only while behind, and Met, Can't meet and so-far rows link nowhere", async () => {
    // 2 of the 4 held is under 75%; the 7 signed up are all still needed.
    const behind = await (
      await world({ attended: 2, missed: 2, coming: 8, signedUp: 7 })
    ).row(true);
    expect(behind.status).toBe("behind");
    expect(behind.links).toEqual([
      {
        href: "/events?show=signed-up",
        name: "Signed up for enough, Meetings",
      },
    ]);

    const onPace = await (
      await world({
        percent: 50,
        attended: 3,
        missed: 1,
        coming: 8,
        signedUp: 3,
      })
    ).row(true);
    expect(onPace.status).toBe("on-pace");
    expect(onPace.text).toContain("Signed up for enough");
    expect(onPace.links).toEqual([]);

    const cant = await (await world({ missed: 4, coming: 8 })).row(true);
    expect(cant.text).toContain("Needs 9, only 8 left");
    expect(cant.text).not.toContain("sign up");
    expect(cant.links).toEqual([]);

    const met = await (await world({ attended: 9, coming: 3 })).row(true);
    expect(met.text).toContain("Done for this term");
    expect(met.links).toEqual([]);

    const soFar = await (
      await world({ attended: 3, missed: 1, coming: 8, soFar: true })
    ).row(true);
    expect(soFar.text).toContain("75% required");
    expect(soFar.text).not.toContain("sign up");
    expect(soFar.links).toEqual([]);
  });
});

describe("A percentage requirement's row on either side of the target", () => {
  it("Confirm the rows say the same words about what's needed, and turn to Behind only under the required percentage of those held", async () => {
    // 4 meetings held and 8 left, with 75% required: 3 is at it, 2 is under.
    for (const [attended, status, label, needs] of [
      [3, "on-pace", "On pace", "Needs 6 of the 8 left"],
      [2, "behind", "Behind", "Needs 7 of the 8 left"],
    ] as const) {
      const w = await world({ attended, missed: 4 - attended, coming: 8 });
      const officers = await w.row(false);
      expect(officers.status).toBe(status);
      expect(officers.text).toContain(label);
      expect(officers.text).toContain(needs);
      expect(officers.red).toBe(status === "behind");
      expect((await w.row(true)).red).toBe(status === "behind");
      expect(await w.cells()).toEqual(expect.arrayContaining([needs, label]));
    }
  });
});

describe("Meetings waiting to be counted, on the officer's table", () => {
  it("Confirm a meeting over and not closed shows as 1 waiting under the member's figure, and one only signed up for doesn't", async () => {
    const waiting = await (await world({ waiting: 1, coming: 11 })).cells();
    expect(waiting.join(" | ")).toMatch(/0 of 12 ?1 waiting/);

    const signedUp = await (await world({ coming: 12, signedUp: 2 })).cells();
    expect(signedUp.join(" | ")).not.toMatch(/waiting|signed up/);
  });
});
