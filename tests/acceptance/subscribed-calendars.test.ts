// Acceptance tests for calendars from outside HQ, server side (Vitest + PGlite,
// a fake Google at the fetch edge). The screens are in
// subscribed-calendars.spec.ts and subscribed-calendars.alone.spec.ts.
//
// The interface these tests build to (written before any code):
//   feature switch "subscribed-calendars", covering the paths under
//     /settings/chapter/calendars/subscribe and .../subscribed/{id}
//   server/actions/calendars.ts   (permission "manage-calendars", that switch)
//     findSubscribedCalendar(db, actor, { idOrLink })
//       -> data { googleId, name, eventCount }   eventCount: the next 6 months
//       Every refusal is invalid-input on "idOrLink" with the words shown.
//     subscribeCalendar(db, actor, { id?, googleId, name, color, audience })
//       -> data { id, name }; queues the first full read
//     readCalendarNow(db, actor, { calendarId })    queues a read
//     unsubscribeCalendar(db, actor, { calendarId })
//     updateCalendar (as for a chapter calendar) also takes a subscribed one
//   server/jobs/handlers.ts   an outbox kind "subscribed-calendar-read" with
//     payload { calendarId }; dailyTasks reads or queues every subscribed one
//   server/google/connect.ts   the calendar account is asked for
//     calendar.events.readonly too
//   server/calendar-view.ts   loadCalendarView's entries include
//     { kind: "subscribed", calendarId, calendarName, color, title, starts,
//       ends, allDay, place } with no eventId and no action
// The address to share with is the chapter's "calendarEmail" setting.
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeCalendarApi,
  type FakeCalendarApi,
  type SharedEvent,
} from "./fake-google-calendar-api.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { readMessage } from "./mail-reading.ts";
import { acceptInvitation } from "./accept-invitation.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: Opened[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

// Wednesday, February 10, 2027, noon in the chapter's time zone.
const PINNED = new Date("2027-02-10T20:00:00Z");
const HQ_ADDRESS = "calendar@example.test";
const GAMMA = "gamma123@group.calendar.google.com";
const GOOGLE_NAME = "Gamma Omicron Chapter Calendar";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

const on = (id: string, date: string, title = id): SharedEvent => ({
  id,
  summary: title,
  start: `${date}T18:00:00-08:00`,
  end: `${date}T20:00:00-08:00`,
});

const EVENTS: SharedEvent[] = [
  on("longago", "2027-01-02", "Long ago"),
  on("lately", "2027-01-20", "Lately"),
  on("soon", "2027-02-18", "Gamma mixer"),
  on("summer", "2027-07-20", "Summer picnic"),
  on("toofar", "2027-09-15", "Too far off"),
];

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    BETTER_AUTH_SECRET: "subscribed-calendars-test-secret",
    BETTER_AUTH_URL: "https://hq.example.test",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
  vi.stubGlobal("fetch", api.fetch);
  // Two events to a page, so a read has to follow Google's pages.
  api.shared(GAMMA, GOOGLE_NAME, EVENTS, 2);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await db.insert(s.chapterSettings).values([
    { name: "calendarEmail", value: HQ_ADDRESS },
    { name: "sendingEmail", value: "notifications@example.test" },
  ]);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const type = await insert(s.accountTypes, {
    name: "Active",
    pluralName: "Actives",
    sortOrder: 1,
  });
  const person = async (firstName: string) => {
    const m = await insert(s.members, {
      firstName,
      lastName: "Tester",
      email: `${firstName.toLowerCase()}@example.test`,
    });
    await acceptInvitation(db, m);
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId: term.id,
      accountTypeId: type.id,
    });
    return m;
  };
  const granted = async (name: string, permission: string) => {
    const m = await person(name);
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  for (const name of [
    "requirements",
    "events",
    "month-calendar",
    "google-calendars",
    "notifications",
    "subscribed-calendars",
  ])
    await insert(s.featureSwitches, { name, state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const tokens = await load("@root/server/google/tokens.ts");
  for (const account of ["calendar", "sending"])
    await tokens.saveGoogleConnection(
      db,
      {
        account,
        email: `${account}@example.test`,
        refreshToken: `${account}-refresh-token`,
        scopes: [],
      },
      env,
    );

  const cal = await load("@root/server/actions/calendars.ts");
  const reqActions = await load("@root/server/actions/requirements.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const jobs = await load("@root/server/jobs/handlers.ts");

  const manager = await granted("Manager", "manage-calendars");
  const creator = await granted("Creator", "edit-all-calendars");
  const setter = await granted("Setter", "set-requirements");
  const plain = await person("Plain");
  const as = { memberId: manager.id };

  const find = (idOrLink: string, actor = as) =>
    cal.findSubscribedCalendar(db, actor, { idOrLink });
  const subscribe = (over = {}, actor = as) =>
    cal.subscribeCalendar(db, actor, {
      googleId: GAMMA,
      name: "Gamma Omicron",
      color: "green",
      audience: { kind: "everyone" },
      ...over,
    });
  const deliver = () => outbox.processOutbox(db, jobs.handlers);
  /** Subscribed and read for the first time. */
  const added = async (over = {}) => {
    const r = await subscribe(over);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deliver();
    return r.data.id as string;
  };
  const readNow = async (calendarId: string) => {
    const r = await cal.readCalendarNow(db, as, { calendarId });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    await deliver();
  };
  const row = async (id: string) =>
    (await db.select().from(s.calendars).where(eq(s.calendars.id, id)))[0];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const copies = async (calendarId: string): Promise<any[]> =>
    db
      .select()
      .from(s.subscribedCalendarEvents)
      .where(eq(s.subscribedCalendarEvents.calendarId, calendarId));
  const titles = async (calendarId: string) =>
    (await copies(calendarId))
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.title);
  const view = async (memberId: string, show = "all") => {
    const { loadCalendarView } = await load("@root/server/calendar-view.ts");
    return loadCalendarView(db, memberId, {
      from: new Date("2027-01-01T08:00:00Z"),
      to: new Date("2027-09-01T07:00:00Z"),
      show,
    });
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const subscribedIn = (entries: any[]) =>
    entries.filter((e) => e.kind === "subscribed");

  return {
    ...t,
    s,
    api,
    env,
    insert,
    cal,
    reqActions,
    evActions,
    jobs,
    manager,
    creator,
    setter,
    plain,
    person,
    granted,
    as,
    find,
    subscribe,
    added,
    deliver,
    readNow,
    row,
    copies,
    titles,
    view,
    subscribedIn,
  };
}

const ID_ERROR =
  "That isn't a Google calendar ID or link. An ID looks like name@group.calendar.google.com.";
const UNSEEN_ERROR = `HQ can't see this calendar yet. Ask its owner to share it with ${HQ_ADDRESS}, or to make it public, then try again.`;

describe("Finding a calendar", () => {
  const src = encodeURIComponent(GAMMA);
  const embed = `https://calendar.google.com/calendar/embed?src=${src}&ctz=America%2FLos_Angeles`;
  for (const [form, pasted] of [
    ["calendar ID", `  ${GAMMA}  `],
    ["public link", embed],
    [
      "embed code",
      `<iframe src="${embed.replaceAll("&", "&amp;")}" style="border: 0" width="800" height="600" frameborder="0" scrolling="no"></iframe>`,
    ],
    [
      "iCal address",
      `https://calendar.google.com/calendar/ical/${src}/public/basic.ics`,
    ],
  ] as const) {
    it(`Confirm pasting a ${form} shows the calendar's name in Google and how many events it has in the next 6 months, and adds nothing`, async () => {
      const w = await world();
      const r = await w.find(pasted);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.data).toMatchObject({
        googleId: GAMMA,
        name: GOOGLE_NAME,
        eventCount: 2,
      });
      expect(await w.db.select().from(w.s.calendars)).toEqual([]);
      expect(w.api.changes()).toEqual([]);
    });
  }

  it("Confirm something that isn't a calendar ID or link is refused without asking Google", async () => {
    const w = await world();
    for (const pasted of ["", "our calendar", "https://example.com/events"]) {
      const r = await w.find(pasted);
      expect(r.fieldErrors?.idOrLink, pasted).toEqual([ID_ERROR]);
    }
    expect(w.api.calls).toEqual([]);
  });

  it("Confirm a calendar HQ's calendar account can't see says to share it with HQ or make it public, and nothing is added", async () => {
    const w = await world();
    const unknown = await w.find("private@group.calendar.google.com");
    expect(unknown.fieldErrors?.idOrLink).toEqual([UNSEEN_ERROR]);
    w.api.fail(GAMMA, 403);
    expect((await w.find(GAMMA)).fieldErrors?.idOrLink).toEqual([UNSEEN_ERROR]);
    expect(await w.db.select().from(w.s.calendars)).toEqual([]);
  });

  it("Confirm Google not answering says to try again, and nothing is added", async () => {
    const w = await world();
    w.api.fail(GAMMA, "timeout");
    const r = await w.find(GAMMA);
    expect(r.fieldErrors?.idOrLink).toEqual([
      "Couldn't reach Google. Try again.",
    ]);
    expect(await w.db.select().from(w.s.calendars)).toEqual([]);
  });

  it("Confirm a calendar already in HQ is refused by its name in HQ", async () => {
    const w = await world();
    await w.added();
    const r = await w.find(GAMMA);
    expect(r.fieldErrors?.idOrLink).toEqual([
      "Gamma Omicron is already in HQ.",
    ]);
  });

  it("Confirm the calendar account is asked for the read-only permission that reading a shared calendar needs", async () => {
    const { GOOGLE_ACCOUNTS } = await load("@root/server/google/connect.ts");
    expect(GOOGLE_ACCOUNTS.calendar.scopes).toContain(
      "https://www.googleapis.com/auth/calendar.events.readonly",
    );
  });
});

describe("Adding a calendar", () => {
  it("Confirm adding it keeps its events from 30 days ago to 6 months ahead, and nothing is written to Google", async () => {
    const w = await world();
    const id = await w.added();
    expect(await w.titles(id)).toEqual([
      "Lately",
      "Gamma mixer",
      "Summer picnic",
    ]);
    expect(await w.row(id)).toMatchObject({
      name: "Gamma Omicron",
      color: "green",
      subscribedGoogleId: GAMMA,
      googleName: GOOGLE_NAME,
      googleCalendarId: null,
      syncToken: expect.any(String),
      readAt: PINNED,
      readFailedAt: null,
    });
    expect(w.api.changes()).toEqual([]);
  });

  it("Confirm each date of a repeating event and an all-day event are kept, and a description keeps its links but no script", async () => {
    const w = await world();
    w.api.shared(GAMMA, GOOGLE_NAME, [
      {
        ...on("weekly", "2027-02-11", "Weekly meeting"),
        recurring: [
          ["2027-02-11T18:00:00-08:00", "2027-02-11T19:00:00-08:00"],
          ["2027-02-18T18:00:00-08:00", "2027-02-18T19:00:00-08:00"],
        ],
      },
      {
        id: "retreat",
        summary: "Retreat",
        start: "2027-03-05",
        end: "2027-03-07",
        location: "Big Bear",
        description:
          'Pack warm. <a href="https://example.com/list">List</a><script>alert(1)</script>',
      },
    ]);
    const id = await w.added();
    expect(await w.titles(id)).toEqual([
      "Weekly meeting",
      "Weekly meeting",
      "Retreat",
    ]);
    const retreat = (await w.copies(id)).find((e) => e.title === "Retreat");
    expect(retreat).toMatchObject({
      allDay: true,
      location: "Big Bear",
      htmlLink: expect.stringContaining("google.com"),
    });
    expect(retreat.description).toContain("https://example.com/list");
    expect(retreat.description).not.toContain("script");
  });

  it("Confirm the people it's for see its events on Events, read only, and others don't see it at all", async () => {
    const w = await world();
    const id = await w.added({
      audience: {
        kind: "custom",
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [w.plain.id],
      },
    });
    const other = await w.person("Otto");

    const seen = await w.view(w.plain.id);
    const entries = w.subscribedIn(seen.entries);
    expect(entries.map((e) => e.title)).toEqual([
      "Lately",
      "Gamma mixer",
      "Summer picnic",
    ]);
    expect(entries[1]).toMatchObject({
      calendarId: id,
      calendarName: "Gamma Omicron",
      color: "green",
      starts: new Date("2027-02-19T02:00:00Z"),
      ends: new Date("2027-02-19T04:00:00Z"),
      allDay: false,
    });
    expect(entries[1].eventId).toBeUndefined();
    expect(entries[1].action ?? null).toBeNull();
    expect(seen.calendars).toContainEqual(
      expect.objectContaining({ id, name: "Gamma Omicron" }),
    );

    const unseen = await w.view(other.id);
    expect(w.subscribedIn(unseen.entries)).toEqual([]);
    expect(unseen.calendars).toEqual([]);
  });

  it("Confirm renaming it in HQ changes HQ only, and the daily Google check never makes a calendar for it", async () => {
    const w = await world();
    const id = await w.added();
    const saved = await w.cal.updateCalendar(w.db, w.as, {
      calendarId: id,
      name: "Our neighbours",
      color: "pink",
      audience: { kind: "everyone" },
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    const { checkGoogleCalendarsDaily } = await load(
      "@root/server/google/calendar-sync.ts",
    );
    await checkGoogleCalendarsDaily()({ db: w.db, qstash: null });
    await w.deliver();
    await w.readNow(id);

    expect(await w.row(id)).toMatchObject({
      name: "Our neighbours",
      color: "pink",
      googleName: GOOGLE_NAME,
      googleCalendarId: null,
    });
    expect(w.api.changes()).toEqual([]);
  });

  it("Confirm nobody can put an HQ event on a subscribed calendar", async () => {
    const w = await world();
    const id = await w.added();
    const requirement = await w.reqActions.createRequirement(
      w.db,
      { memberId: w.setter.id },
      { name: "Service", kind: "hours" },
    );
    const r = await w.evActions.createEvent(
      w.db,
      { memberId: w.creator.id },
      {
        title: "Beach cleanup",
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId: requirement.data.id, credit: "2h" }],
        calendarId: id,
      },
    );
    expect(r.ok).toBe(false);
    expect(await w.db.select().from(w.s.events)).toEqual([]);
  });

  it("Confirm without Manage calendars, or with the switch off, nothing can be found, added, read or removed", async () => {
    const w = await world();
    const id = await w.added();
    const attempts = async (actor: { memberId: string }) => [
      await w.find(GAMMA, actor),
      await w.subscribe({ name: "Again" }, actor),
      await w.cal.readCalendarNow(w.db, actor, { calendarId: id }),
      await w.cal.unsubscribeCalendar(w.db, actor, { calendarId: id }),
    ];
    expect(
      (await attempts({ memberId: w.plain.id })).map((r) => r.error),
    ).toEqual(Array(4).fill("forbidden"));

    // A feature with no switch row is on outside production, so say "off".
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where(eq(w.s.featureSwitches.name, "subscribed-calendars"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    expect((await attempts(w.as)).map((r) => r.error)).toEqual(
      Array(4).fill("not-found"),
    );
    expect(w.subscribedIn((await w.view(w.plain.id)).entries)).toEqual([]);
    expect(await w.row(id)).toBeDefined();
  });

  it("Confirm the pages for adding and editing a subscribed calendar are behind its switch", async () => {
    const { featureForPath } = await load("@root/server/features/list.ts");
    for (const path of [
      "/settings/chapter/calendars/subscribe",
      "/settings/chapter/calendars/subscribed/abc",
    ])
      expect(featureForPath(path), path).toBe("subscribed-calendars");
  });
});

describe("Keeping the copy up to date", () => {
  it("Confirm a later read brings only what changed, using the sync token", async () => {
    const w = await world();
    const id = await w.added();
    const before = w.api.readsOf(GAMMA).length;
    w.api.theirEvent(GAMMA, on("soon", "2027-02-19", "Gamma mixer, moved"));
    w.api.theirEvent(GAMMA, on("new", "2027-03-01", "New social"));
    w.api.theirEvent(GAMMA, on("later", "2027-10-01", "Beyond the window"));
    w.api.theirDelete(GAMMA, "summer");
    await w.readNow(id);

    expect(await w.titles(id)).toEqual([
      "Lately",
      "Gamma mixer, moved",
      "New social",
    ]);
    const reads = w.api.readsOf(GAMMA).slice(before);
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) expect(read.query.syncToken).toBeDefined();
  });

  it("Confirm an expired sync token reads the whole calendar again, dropping what's gone", async () => {
    const w = await world();
    const id = await w.added();
    w.api.theirDelete(GAMMA, "soon");
    w.api.expireSyncTokens(GAMMA);
    await w.readNow(id);
    // In case the full read is queued as work of its own.
    await w.deliver();
    expect(await w.titles(id)).toEqual(["Lately", "Summer picnic"]);
    expect((await w.row(id)).readFailedAt).toBeNull();

    w.api.theirEvent(GAMMA, on("new", "2027-03-01", "New social"));
    await w.readNow(id);
    expect(await w.titles(id)).toEqual([
      "Lately",
      "New social",
      "Summer picnic",
    ]);
  });

  it("Confirm the daily sweep reads every subscribed calendar", async () => {
    const w = await world();
    const id = await w.added();
    w.api.theirEvent(GAMMA, on("new", "2027-03-01", "New social"));
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-02-11T14:00:00Z"),
    );
    const { handleSweep } = await load("@root/server/jobs/routes.ts");
    await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: w.db,
      qstash: createFakeQstash(),
      handlers: w.jobs.handlers,
      tasks: w.jobs.dailyTasks,
    });
    await w.deliver();
    expect(await w.titles(id)).toContain("New social");
  });
});

/** A notification's text part, plain or bold. */
function partText(part: unknown): string {
  if (typeof part === "string") return part;
  return Object.values(part as Record<string, unknown>)
    .filter((v) => typeof v === "string")
    .join("");
}

describe("When HQ can't read a calendar", () => {
  for (const status of [404, 403] as const) {
    it(`Confirm after Google answers ${status} members still see the last copy, and the people with Manage calendars are told once`, async () => {
      const w = await world();
      const second = await w.granted("Second", "manage-calendars");
      const id = await w.added();
      const told = async (memberId: string) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ((await w.db.select().from(w.s.notifications)) as any[])
          .filter((n) => n.memberId === memberId)
          .map((n) => n.parts.map(partText).join(""));

      (await load("@root/server/clock.ts")).pinClock(
        new Date("2027-02-11T20:00:00Z"),
      );
      w.api.fail(GAMMA, status);
      await w.readNow(id);

      const row = await w.row(id);
      expect(row.readFailedAt).toEqual(new Date("2027-02-11T20:00:00Z"));
      expect(row.readAt).toEqual(PINNED);
      expect(await w.titles(id)).toHaveLength(3);
      expect(w.subscribedIn((await w.view(w.plain.id)).entries)).toHaveLength(
        3,
      );

      // It waits for the next scheduled read, not every delivery.
      const reads = w.api.readsOf(GAMMA).length;
      await w.deliver();
      expect(w.api.readsOf(GAMMA)).toHaveLength(reads);
      await w.readNow(id);

      const message =
        "HQ can't read Gamma Omicron anymore. Members see its events as of Wed, Feb 10.";
      expect(await told(w.manager.id)).toEqual([message]);
      expect(await told(second.id)).toEqual([message]);
      expect(await told(w.plain.id)).toEqual([]);

      w.api.fail(GAMMA, null);
      await w.readNow(id);
      expect((await w.row(id)).readFailedAt).toBeNull();
    });
  }
});

describe("Removing a calendar", () => {
  it("Confirm removing it deletes HQ's record and copy and changes nothing in Google", async () => {
    const w = await world();
    const id = await w.added();
    // A read still waiting when it's removed does no harm.
    await w.cal.readCalendarNow(w.db, w.as, { calendarId: id });
    const r = await w.cal.unsubscribeCalendar(w.db, w.as, { calendarId: id });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.deliver()).failed).toBe(0);
    expect(await w.row(id)).toBeUndefined();
    expect(await w.copies(id)).toEqual([]);
    expect(w.api.changes()).toEqual([]);
  });
});

describe("Where subscribed events never show", () => {
  it("Confirm Search, Your sign-ups, Fits your free time, the heat map and clashes leave them out", async () => {
    const w = await world();
    await w.added();
    expect(w.subscribedIn((await w.view(w.plain.id)).entries)).not.toEqual([]);

    const { search } = await load("@root/server/search.ts");
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const found = await search(w.db, await loadAccess(w.db, w.manager.id), {
      q: "Gamma mixer",
      types: ["events"],
    });
    expect(found.flatMap((g: { rows: unknown[] }) => g.rows)).toEqual([]);

    for (const show of ["signed-up", "fits"]) {
      const view = await w.view(w.plain.id, show);
      expect(w.subscribedIn(view.entries), show).toEqual([]);
      expect(w.subscribedIn(view.lists.signedUp)).toEqual([]);
      expect(w.subscribedIn(view.lists.fits ?? [])).toEqual([]);
      expect(view.counts.signedUp).toBe(0);
    }

    // An HQ event at the same time as a subscribed one isn't a clash.
    await w.insert(w.s.events, {
      title: "Chapter meeting",
      startsAt: new Date("2027-02-19T02:00:00Z"),
      endsAt: new Date("2027-02-19T04:00:00Z"),
    });
    const chapter = (await w.view(w.plain.id)).entries.find(
      (e: { kind: string }) => e.kind === "chapter",
    );
    expect(chapter).toMatchObject({ clash: false, clashWith: null });

    const { countFree } = await load("@root/server/free-time.ts");
    const cells = await countFree(
      w.db,
      [w.plain.id],
      "2027-02-14",
      "America/Los_Angeles",
    );
    expect(cells.filter((c: { free: number | null }) => c.free === 0)).toEqual(
      [],
    );
  });

  it("Confirm the Sunday email of the week's events leaves them out", async () => {
    const w = await world();
    await w.added();
    await w.insert(w.s.events, {
      title: "Chapter meeting",
      startsAt: new Date("2027-02-17T02:00:00Z"),
      endsAt: new Date("2027-02-17T04:00:00Z"),
    });
    const sent: string[] = [];
    const gmail = (async (url: string, init?: RequestInit) => {
      if (String(url) !== SEND) return w.api.fetch(url, init);
      sent.push(String(init!.body));
      return new Response(JSON.stringify({ id: "m", threadId: "t" }));
    }) as typeof fetch;
    const { weeklyEventsHandlers } = await load(
      "@root/server/email/weekly-events.ts",
    );
    const sendAt = "2027-02-15T02:00:00.000Z";
    (await load("@root/server/clock.ts")).pinClock(new Date(sendAt));
    await weeklyEventsHandlers({
      google: { fetch: gmail, sleep: async () => {}, env: w.env },
    })["weekly-events"]({
      db: w.db,
      payload: { sendAt },
      step: async (_name: string, fn: () => Promise<void>) => fn(),
    });
    expect(sent.length).toBeGreaterThan(0);
    for (const raw of sent) {
      const body = JSON.stringify(readMessage(raw));
      expect(body).toContain("Chapter meeting");
      expect(body).not.toContain("Gamma mixer");
    }
  });
});
