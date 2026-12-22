// Acceptance tests for sharing calendars and events: who HQ lets share a
// calendar, what Google is asked to do through the outbox, the people a
// calendar is shared with, and the public addresses HQ offers. Vitest + PGlite
// with a fake Google (fake-google-calendar-api.ts) at the fetch edge. The
// screens are in calendar-sharing.spec.ts.
//
// The interface these tests build to (written before any code):
//   server/features/entries/calendar-sharing.ts   the "calendar-sharing" switch
//   server/actions/calendars.ts   (permission "share-calendars", feature
//                                  "calendar-sharing")
//     shareCalendar(db, actor, { calendarId, email })     queues "calendar-share"
//     unshareCalendar(db, actor, { calendarId, email })   queues "calendar-unshare"
//   server/google/calendar-share.ts
//     calendarShareHandlers({ fetch?, sleep? })   the handlers of those two kinds
//   server/calendar-sharing.ts
//     calendarSharing(db, calendarId, { fetch?, sleep? }?)
//       -> { publicUrl: string | null, icalUrl: string | null, people: string[] }
//     eventPublicLink(db, access, eventId) -> string | null
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeCalendarApi,
  type FakeCalendarApi,
} from "./fake-google-calendar-api.ts";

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
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const CALENDAR_REFRESH = "calendar-refresh-token";
const SAM = "sam@example.com";
const RIA = "ria@example.com";
const noWait = { sleep: async () => {} };

async function world({ sharing = true } = {}) {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    BETTER_AUTH_URL: "https://hq.example.test",
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const api: FakeCalendarApi = createFakeCalendarApi();
  vi.stubGlobal("fetch", api.fetch);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions)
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
    "subscribed-calendars",
  ])
    await insert(s.featureSwitches, { name, state: "everyone" });
  await insert(s.featureSwitches, {
    name: "calendar-sharing",
    state: sharing ? "everyone" : "off",
  });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const tokens = await load("@root/server/google/tokens.ts");
  await tokens.saveGoogleConnection(
    db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: CALENDAR_REFRESH,
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
  );

  const calActions = await load("@root/server/actions/calendars.ts");
  const evActions = await load("@root/server/actions/events.ts");
  const reqActions = await load("@root/server/actions/requirements.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");

  const admin = await member();
  await insert(s.admins, { memberId: admin.id });

  /** What QStash's delivery does: carry out every pending outbox row. */
  const deliver = async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    return outbox.processOutbox(db, handlers) as Promise<{
      processed: number;
      failed: number;
    }>;
  };

  const googleIdOf = async (id: string) =>
    (await db.select().from(s.calendars).where(eq(s.calendars.id, id)))[0]
      .googleCalendarId as string;
  const calendarInGoogle = async (id: string) => {
    const googleId = await googleIdOf(id);
    return api.calendars().find((c) => c.id === googleId)!;
  };

  let made = 0;
  /**
   * A chapter calendar, made in Google unless `delivered` is false. With
   * `only`, it's private: seen by those members alone.
   */
  const calendar = async ({
    only,
    delivered = true,
  }: { only?: string[]; delivered?: boolean } = {}) => {
    const r = await calActions.createCalendar(
      db,
      { memberId: admin.id },
      {
        name: `Socials ${++made}`,
        ...(only
          ? {
              audience: {
                kind: "custom",
                accountTypeIds: [],
                groupIds: [],
                positionIds: [],
                memberIds: only,
              },
            }
          : {}),
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (delivered) await deliver();
    return r.data.id as string;
  };

  const share = (calendarId: string, email: string, by = admin.id) =>
    calActions.shareCalendar(db, { memberId: by }, { calendarId, email });
  const unshare = (calendarId: string, email: string, by = admin.id) =>
    calActions.unshareCalendar(db, { memberId: by }, { calendarId, email });

  /** The outbox rows sharing queued. */
  const queued = async () =>
    (
      (await db.select().from(s.outbox)) as { kind: string; payload: unknown }[]
    ).filter(
      (r) => r.kind === "calendar-share" || r.kind === "calendar-unshare",
    );

  /** The people Google has as readers of the calendar. */
  const readers = async (id: string) =>
    (await calendarInGoogle(id)).acl
      .filter((r) => r.scope.type === "user" && r.role === "reader")
      .map((r) => r.scope.value as string)
      .sort();

  const whoHas = async (calendarId: string, deps?: object) => {
    const { calendarSharing } = await load("@root/server/calendar-sharing.ts");
    const found = await calendarSharing(db, calendarId, deps);
    return { ...found, people: [...found.people].sort() } as {
      publicUrl: string | null;
      icalUrl: string | null;
      people: string[];
    };
  };

  const link = async (memberId: string, eventId: string) => {
    const { eventPublicLink } = await load("@root/server/calendar-sharing.ts");
    return eventPublicLink(
      db,
      await loadAccess(db, memberId),
      eventId,
    ) as Promise<string | null>;
  };

  const requirement = async (name: string) =>
    (
      await reqActions.createRequirement(
        db,
        { memberId: admin.id },
        { name, kind: "hours" },
      )
    ).data.id as string;
  let events = 0;
  const event = async (requirementId: string, over = {}) => {
    const r = await evActions.createEvent(
      db,
      { memberId: admin.id },
      {
        title: `Beach cleanup ${++events}`,
        starts: "2027-03-02T14:00",
        ends: "2027-03-02T16:00",
        attendCredit: [{ requirementId, credit: "2h" }],
        ...over,
      },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };

  return {
    db,
    s,
    api,
    insert,
    member,
    grantedOnly,
    admin,
    deliver,
    calendar,
    googleIdOf,
    calendarInGoogle,
    share,
    unshare,
    queued,
    readers,
    sharing: whoHas,
    link,
    requirement,
    event,
  };
}

/** Google, except that reading who a calendar is shared with goes wrong. */
function unreadable(api: FakeCalendarApi, how: "500" | "timeout") {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" && /\/acl(\?|$)/.test(url)) {
      if (how === "timeout")
        throw new DOMException("The operation timed out.", "TimeoutError");
      return new Response("{}", { status: 500 });
    }
    return api.fetch(input, init);
  }) as typeof fetch;
}

describe("Sharing a calendar with people", () => {
  it("Confirm sharing a calendar with an email address makes Google share it with that person as a reader, once the outbox delivers", async () => {
    const w = await world();
    const id = await w.calendar();
    const before = w.api.changes().length;

    expect((await w.share(id, SAM)).ok).toBe(true);
    expect((await w.queued()).map((r) => r.kind)).toEqual(["calendar-share"]);
    expect(w.api.changes()).toHaveLength(before); // it waits for the outbox

    expect((await w.deliver()).failed).toBe(0);
    const calls = w.api.changes().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "POST",
      body: { role: "reader", scope: { type: "user", value: SAM } },
      authorization: `Bearer access-${CALENDAR_REFRESH}`,
    });
    expect(decodeURIComponent(calls[0]!.path)).toBe(
      `/calendars/${await w.googleIdOf(id)}/acl`,
    );
    expect(await w.readers(id)).toEqual([SAM]);
  });

  it("Confirm removing a person stops Google sharing the calendar with them and leaves everyone else", async () => {
    const w = await world();
    const id = await w.calendar();
    await w.share(id, SAM);
    await w.share(id, RIA);
    await w.deliver();

    expect((await w.unshare(id, SAM)).ok).toBe(true);
    expect((await w.deliver()).failed).toBe(0);

    const last = w.api.changes().at(-1)!;
    expect(last.method).toBe("DELETE");
    expect(decodeURIComponent(last.path)).toBe(
      `/calendars/${await w.googleIdOf(id)}/acl/user:${SAM}`,
    );
    expect(await w.readers(id)).toEqual([RIA]);
    // The calendar stays public.
    expect((await w.calendarInGoogle(id)).acl.map((r) => r.id)).toContain(
      "default",
    );
  });

  it("Confirm a person removed and then added again is shared with again", async () => {
    const w = await world();
    const id = await w.calendar();
    for (const step of [w.share, w.unshare, w.share]) {
      expect((await step(id, SAM)).ok).toBe(true);
      await w.deliver();
    }
    expect(await w.readers(id)).toEqual([SAM]);
  });

  it("Confirm removing someone Google no longer shares the calendar with is finished, not tried again", async () => {
    const w = await world();
    const id = await w.calendar();
    await w.unshare(id, SAM);
    const { calendarShareHandlers } = await load(
      "@root/server/google/calendar-share.ts",
    );
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    const handlers = calendarShareHandlers({ fetch: w.api.fetch, ...noWait });

    expect(await processOutbox(w.db, handlers)).toEqual({
      processed: 1,
      failed: 0,
    });
    expect(await processOutbox(w.db, handlers)).toEqual({
      processed: 0,
      failed: 0,
    });
  });

  it("Confirm sharing is allowed for admins and for a member given Share calendars", async () => {
    const w = await world();
    const id = await w.calendar();
    const sharer = await w.grantedOnly("share-calendars");

    expect((await w.share(id, SAM)).ok).toBe(true);
    expect((await w.share(id, RIA, sharer.id)).ok).toBe(true);
    expect((await w.unshare(id, SAM, sharer.id)).ok).toBe(true);
    const { defaultPermissions } = await load(
      "@root/server/permissions/list.ts",
    );
    expect(defaultPermissions("executive-board")).not.toContain(
      "share-calendars",
    );
  });

  it("Confirm a member without Share calendars is refused, even one who manages and edits every calendar", async () => {
    const w = await world();
    const id = await w.calendar();
    const officer = await w.grantedOnly(
      "manage-calendars",
      "edit-all-calendars",
    );
    const plain = await w.member();

    for (const who of [officer.id, plain.id]) {
      expect(await w.share(id, SAM, who)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await w.unshare(id, SAM, who)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.queued()).toEqual([]);
  });

  it("Confirm Share calendars doesn't let someone share a private calendar they can't see in HQ", async () => {
    const w = await world();
    const inside = await w.grantedOnly("share-calendars");
    const outside = await w.grantedOnly("share-calendars");
    const id = await w.calendar({ only: [inside.id] });

    expect(await w.share(id, SAM, outside.id)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.unshare(id, SAM, outside.id)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.queued()).toEqual([]);

    expect((await w.share(id, RIA, inside.id)).ok).toBe(true);
    await w.deliver();
    expect(await w.readers(id)).toEqual([RIA]);
  });

  it("Confirm a calendar that isn't in Google yet, and a subscribed calendar, can't be shared", async () => {
    const w = await world();
    const waiting = await w.calendar({ delivered: false });
    const theirs = await w.insert(w.s.calendars, {
      name: "Gamma Omicron",
      color: "purple",
      subscribedGoogleId: "gamma@group.calendar.google.com",
    });

    for (const id of [waiting, theirs.id])
      expect((await w.share(id, SAM)).ok).toBe(false);
    expect(await w.queued()).toEqual([]);
  });

  it("Confirm something that isn't an email address is refused and nothing is queued", async () => {
    const w = await world();
    const id = await w.calendar();
    for (const email of ["", "sam", "sam@", `${SAM}, ${RIA}`]) {
      const r = await w.share(id, email);
      expect(r, email).toMatchObject({ ok: false, error: "invalid-input" });
      expect(r.fieldErrors.email, email).toBeTruthy();
    }
    expect(await w.queued()).toEqual([]);
  });
});

describe("Who a calendar is shared with", () => {
  it("Confirm the list is the people Google shares it with, not the owner or the public", async () => {
    const w = await world();
    const id = await w.calendar();
    await w.share(id, SAM);
    await w.deliver();
    const google = await w.calendarInGoogle(id);
    google.acl.push(
      {
        id: "user:calendar@example.test",
        role: "owner",
        scope: { type: "user", value: "calendar@example.test" },
      },
      // Added in Google itself.
      {
        id: `user:${RIA}`,
        role: "reader",
        scope: { type: "user", value: RIA },
      },
    );
    expect((await w.sharing(id)).people).toEqual([RIA, SAM]);

    // Removed in Google itself.
    google.acl.splice(
      google.acl.findIndex((r) => r.id === `user:${SAM}`),
      1,
    );
    expect((await w.sharing(id)).people).toEqual([RIA]);
  });

  it("Confirm the list shows a share that's still on its way to Google and leaves out a removal that is", async () => {
    const w = await world();
    const id = await w.calendar();
    await w.share(id, SAM);
    expect((await w.sharing(id)).people).toEqual([SAM]);

    await w.deliver();
    await w.share(id, RIA);
    await w.unshare(id, SAM);
    expect((await w.sharing(id)).people).toEqual([RIA]);
  });

  it.each(["500", "timeout"] as const)(
    "Confirm when Google can't be read (%s) the list is the one HQ last knew from its own shares and removals",
    async (how) => {
      const w = await world();
      const id = await w.calendar();
      await w.share(id, SAM);
      await w.share(id, RIA);
      await w.deliver();
      await w.unshare(id, SAM);
      await w.deliver();

      const found = await w.sharing(id, {
        fetch: unreadable(w.api, how),
        ...noWait,
      });
      expect(found.people).toEqual([RIA]);
    },
  );
});

describe("Subscribe addresses", () => {
  it("Confirm a requirement's calendar has a public address and an iCal address for that calendar", async () => {
    const w = await world();
    await w.requirement("Service");
    await w.deliver();
    const [row] = await w.db
      .select()
      .from(w.s.calendars)
      .where(eq(w.s.calendars.name, "Service"));

    const found = await w.sharing(row.id);
    expect(new URL(found.publicUrl!).origin).toBe(
      "https://calendar.google.com",
    );
    expect(decodeURIComponent(found.publicUrl!)).toContain(
      row.googleCalendarId,
    );
    expect(decodeURIComponent(found.icalUrl!)).toBe(
      `https://calendar.google.com/calendar/ical/${row.googleCalendarId}/public/basic.ics`,
    );
    expect(found.people).toEqual([]);
  });

  it("Confirm a private calendar has no public or iCal address, though it can still be shared with people", async () => {
    const w = await world();
    const inside = await w.member();
    const id = await w.calendar({ only: [inside.id] });
    await w.share(id, SAM);
    await w.deliver();

    expect(await w.sharing(id)).toEqual({
      publicUrl: null,
      icalUrl: null,
      people: [SAM],
    });
  });

  it("Confirm a calendar that isn't in Google yet has no addresses", async () => {
    const w = await world();
    const id = await w.calendar({ delivered: false });
    expect(await w.sharing(id)).toEqual({
      publicUrl: null,
      icalUrl: null,
      people: [],
    });
  });
});

/** What a public Google event link names: the event, then its calendar. */
const named = (link: string) =>
  Buffer.from(new URL(link).searchParams.get("eid") ?? "", "base64").toString();

describe("An event's public Google link", () => {
  it("Confirm someone who can edit an event on a calendar everyone can see gets the Google link to that event", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const first = await w.event(service);
    const second = await w.event(service);
    await w.deliver();
    const [calendar] = await w.db
      .select()
      .from(w.s.calendars)
      .where(eq(w.s.calendars.name, "Service"));
    const editor = await w.member();
    await w.insert(w.s.calendarEditors, {
      calendarId: calendar.id,
      memberId: editor.id,
    });

    for (const who of [w.admin.id, editor.id]) {
      const link = await w.link(who, first);
      expect(new URL(link!).origin).toBe("https://calendar.google.com");
      const [eventId, calendarId] = named(link!).split(" ");
      expect(eventId).toBe(first.replaceAll("-", ""));
      expect(calendarId!.split("@")[0]).toBe(
        calendar.googleCalendarId.split("@")[0],
      );
    }
    expect(await w.link(w.admin.id, second)).not.toBe(
      await w.link(w.admin.id, first),
    );
  });

  it("Confirm someone who can't edit the event gets no public link, even with Share calendars", async () => {
    const w = await world();
    const event = await w.event(await w.requirement("Service"));
    await w.deliver();
    const plain = await w.member();
    const sharer = await w.grantedOnly("share-calendars", "manage-calendars");

    expect(await w.link(w.admin.id, event)).not.toBeNull();
    expect(await w.link(plain.id, event)).toBeNull();
    expect(await w.link(sharer.id, event)).toBeNull();
  });

  it("Confirm an event on a private calendar has no public link for anyone", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    const inside = await w.member();
    const id = await w.calendar({ only: [inside.id] });
    const event = await w.event(service, { calendarId: id });
    await w.deliver();
    // It's in Google, on the private calendar.
    expect(Object.keys(w.api.eventsIn("Socials 1"))).toHaveLength(1);

    expect(await w.link(w.admin.id, event)).toBeNull();
  });

  it("Confirm an event that isn't in Google yet has no public link", async () => {
    const w = await world();
    const service = await w.requirement("Service");
    await w.deliver();
    const event = await w.event(service);

    expect(await w.link(w.admin.id, event)).toBeNull();
  });
});

describe("The calendar sharing switch", () => {
  it("Confirm calendar sharing is on the list of feature switches", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    expect(FEATURES.map((f: { name: string }) => f.name)).toContain(
      "calendar-sharing",
    );
  });

  it("Confirm with calendar sharing off, sharing and removing answer not found, even for an admin, and nothing is queued", async () => {
    const w = await world({ sharing: false });
    const id = await w.calendar();

    expect(await w.share(id, SAM)).toEqual({ ok: false, error: "not-found" });
    expect(await w.unshare(id, SAM)).toEqual({
      ok: false,
      error: "not-found",
    });
    expect(await w.queued()).toEqual([]);
  });
});
