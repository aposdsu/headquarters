/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for the day a term's requirements start: nobody is behind
// before officers choose it, or before it arrives. Server side, on Vitest +
// PGlite with Gmail faked (fake-google.ts) and QStash faked (fake-qstash.ts).
import { randomBytes } from "node:crypto";
import Papa from "papaparse";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const CHANGED = ["APP_SWITCHES", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(CHANGED.map((name) => [name, process.env[name]]));
  delete process.env.APP_SWITCHES;
  // Unsubscribe links in the emails are signed with the secret.
  process.env.BETTER_AUTH_SECRET = "start-day-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
});
const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const H = 60; // minutes in an hour
const FIRST = "2027-01-19";
const LAST = "2027-05-14";
/** An instant on a day, chapter time (Los Angeles). */
const at = (day: string, time = "09:00") =>
  new Date(`${day}T${time}:00${day < "2027-03-14" ? "-08:00" : "-07:00"}`);
const daysFrom = (day: string, to: string) => {
  const all: string[] = [];
  const d = new Date(`${day}T12:00:00Z`);
  for (; d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    all.push(d.toISOString().slice(0, 10));
  }
  return all;
};

/**
 * Spring 2027, running and current, with no day chosen unless given. An admin,
 * and three members owing 100 hours, 10 meetings and 80% attendance: Zed has
 * done nothing and Dot has done all the hours.
 */
async function world({
  startDay,
  off = [],
}: { startDay?: string; off?: string[] } = {}) {
  const clock = await load("@root/server/clock.ts");
  const pin = (instant: Date) => clock.pinClock(instant);
  pin(at("2027-02-10"));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0];

  await db.insert(s.chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  for (const name of [
    "events",
    "requirements",
    "tasks",
    "dues",
    "notifications",
    "reports",
    "start-a-term",
  ]) {
    await insert(s.featureSwitches, {
      name,
      state: off.includes(name) ? "off" : "everyone",
      changedAt: clock.now(),
    });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: FIRST,
    endsOn: LAST,
    requirementsStartOn: startDay ?? null,
    isCurrent: true,
  });

  let n = 0;
  const person = async (first: string, last: string, typeId?: string) => {
    n += 1;
    const email = `${first.toLowerCase()}@example.test`;
    const account = await insert(s.accounts, {
      id: `account-${n}`,
      name: first,
      email,
    });
    const member = await insert(s.members, {
      firstName: first,
      lastName: last,
      email,
      accountId: account.id,
    });
    if (typeId) {
      await insert(s.memberAccountTypes, {
        memberId: member.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    }
    return { id: member.id as string, memberId: member.id as string };
  };
  const actives = await insert(s.accountTypes, { name: "Actives" });
  const admin = await person("Ada", "Admin");
  await insert(s.admins, { memberId: admin.id });
  const zed = await person("Zed", "Zero", actives.id);
  const dot = await person("Dot", "Done", actives.id);

  const requirement = async (name: string, kind: string, amount: number) => {
    const r = await insert(s.requirements, { name, color: "blue", kind });
    await insert(s.requirementTerms, { requirementId: r.id, termId: term.id });
    await insert(s.requirementTargets, {
      requirementId: r.id,
      termId: term.id,
      accountTypeId: actives.id,
      amount,
    });
    return r.id as string;
  };
  const hours = await requirement("Service", "hours", 100 * H);
  const count = await requirement("Meetings", "count", 10);
  const percentage = await requirement("Attendance", "percentage", 80);
  await insert(s.credits, {
    requirementId: hours,
    termId: term.id,
    memberId: dot.id,
    amount: 100 * H,
    createdAt: at(FIRST),
  });
  /** A meeting that counts toward the percentage, and Zed's part in it. */
  const meeting = async (
    day: string,
    time = "18:00",
    {
      closed = true,
      decision,
    }: { closed?: boolean; decision?: "approved" | "excused" } = {},
  ) => {
    const startsAt = at(day, time);
    const event = await insert(s.events, {
      title: "Chapter meeting",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      closedAt: closed ? startsAt : null,
      closeApprovedAt: closed ? startsAt : null,
    });
    await db.insert(s.eventCredits).values({
      eventId: event.id,
      kind: "attending",
      position: 0,
      requirementId: percentage,
      amount: 1,
    });
    if (decision) {
      await db
        .insert(s.eventAttendanceDecisions)
        .values({ eventId: event.id, memberId: zed.id, decision });
    }
  };
  // One closed meeting nobody attended, so the percentage can be behind.
  await meeting("2027-02-03");
  // Enough meetings still to come that missing one or two can be made up.
  for (let day = 1; day <= 9; day++) {
    await meeting(`2027-05-0${day}`, "18:00", { closed: false });
  }

  /** Gives someone one permission and nothing else, in the current term. */
  const grant = async (memberId: string, permission: string) => {
    const role = await insert(s.roles, { name: `Only ${permission}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, { roleId: role.id, termId: term.id, memberId });
  };

  const { memberProgress } = await load("@root/server/progress.ts");
  /** One member's standing on each of the three requirements. */
  const standings = async (memberId: string) => {
    const rows = (await memberProgress(db, {
      memberId,
      termId: term.id,
    })) as any[];
    const by = (id: string) => rows.find((r) => r.requirementId === id);
    return { hours: by(hours), count: by(count), percentage: by(percentage) };
  };

  const routes = await load("@root/server/jobs/routes.ts");
  const jobs = await load("@root/server/jobs/handlers.ts");
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  await (
    await load("@root/server/google/tokens.ts")
  ).saveGoogleConnection(
    db,
    {
      account: "sending",
      email: SENDING,
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const qstash = createFakeQstash();
  const handlers = {
    ...jobs.handlers,
    // Pushes are only counted as queued, never sent.
    push: async () => {},
    "notification-email": (
      await load("@root/server/notifications/email.ts")
    ).createNotificationEmailHandler({
      fetch: google.fetch,
      sleep: async () => {},
      env,
    }),
    "bounce-check": async () => {},
  };
  /** Sends the emails waiting, at this moment. */
  const deliver = async (when: Date) => {
    pin(when);
    for (let call = 0; call < 2; call++) {
      await routes.handleDeliver(qstashRequest("/api/jobs/deliver", {}), {
        db,
        qstash,
        handlers,
      });
    }
  };
  /** Every daily task on a day, then the emails it queued. */
  const sweep = async (day: string) => {
    pin(at(day, "06:00"));
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("These tests reach nothing outside HQ.");
    }) as typeof fetch;
    try {
      for (const task of jobs.dailyTasks) {
        await task({ db, qstash: null }).catch(() => {});
      }
    } finally {
      globalThis.fetch = realFetch;
    }
    await deliver(at(day, "06:00"));
  };
  const notices = async (kind: string) =>
    (await db.select().from(s.notifications)).filter(
      (x: any) => x.kind === kind,
    ) as any[];
  const subjects = () =>
    google.calls
      .filter((c: any) => c.url === SEND && c.body)
      .map((c: any) => {
        const raw = Buffer.from(
          (JSON.parse(c.body) as { raw: string }).raw,
          "base64url",
        ).toString("utf8");
        return /^subject:\s*(.*)$/im.exec(raw)?.[1]?.trim() ?? "";
      });

  const terms = await load("@root/server/actions/terms.ts");
  const setDay = (
    requirementsStartOn: string | null,
    over: Record<string, unknown> = {},
    actor: { memberId: string } = admin,
  ) =>
    terms.changeTermDates(db, actor, {
      termId: term.id,
      startsOn: FIRST,
      endsOn: LAST,
      requirementsStartOn,
      confirmed: true,
      ...over,
    });
  const savedDay = async () =>
    (await db.select().from(s.terms)).find((x: any) => x.id === term.id)
      .requirementsStartOn as string | null;

  return {
    db,
    s,
    pin,
    insert,
    term,
    person,
    meeting,
    grant,
    actives,
    percentage,
    count,
    admin,
    zed,
    dot,
    standings,
    sweep,
    notices,
    subjects,
    terms,
    setDay,
    savedDay,
  };
}

const NOT_STARTED = { status: "not-started", neededByNow: null };

describe("Before the day requirements start", () => {
  it("Confirm with no day chosen nobody is behind on hours, a count or a percentage late in the term, and nobody is told they are", async () => {
    const w = await world();
    w.pin(at("2027-05-01"));
    const zed = await w.standings(w.zed.id);
    for (const row of [zed.hours, zed.count, zed.percentage]) {
      expect(row).toMatchObject({ ...NOT_STARTED, startsOn: null });
    }
    // No meeting counts, for or against.
    expect(zed.percentage.attendance).toMatchObject({
      total: 0,
      done: 0,
      excused: 0,
    });
    const dot = await w.standings(w.dot.id);
    expect(dot.hours).toMatchObject({ status: "met", term: 100 * H });

    // A weekly summary day, then 14 days before the end.
    await w.sweep("2027-04-26");
    await w.sweep("2027-04-30");
    expect(await w.notices("falling-behind")).toEqual([]);

    // Over with no day ever chosen: a percentage still isn't met.
    w.pin(at("2027-06-01"));
    expect((await w.standings(w.zed.id)).percentage).toMatchObject({
      ...NOT_STARTED,
      startsOn: null,
    });
  });

  it("Confirm nothing is expected until the chosen day, then hours are expected evenly from it, and only meetings from that day on count toward a percentage", async () => {
    const w = await world({ startDay: "2027-03-01" });
    await w.meeting("2027-02-10", "18:00", { decision: "excused" });
    // The last evening before the day, already March in UTC.
    await w.meeting("2027-02-28", "22:00", { decision: "approved" });
    await w.insert(w.s.credits, {
      requirementId: w.count,
      termId: w.term.id,
      memberId: w.dot.id,
      amount: 3,
      createdAt: at(FIRST),
    });
    w.pin(at("2027-02-28", "23:00"));
    const before = await w.standings(w.zed.id);
    for (const row of [before.hours, before.count, before.percentage]) {
      expect(row).toMatchObject({ ...NOT_STARTED, startsOn: "2027-03-01" });
    }
    // Only the nine meetings in May: none of the three before the day.
    expect(before.percentage.term).toBe(0);
    expect(before.percentage.attendance).toMatchObject({
      total: 9,
      done: 0,
      left: 9,
      excused: 0,
    });
    // Hours and counts earned before the day are kept.
    const dot = await w.standings(w.dot.id);
    expect(dot.hours).toMatchObject({ status: "met", term: 100 * H });
    expect(dot.count.term).toBe(3);

    w.pin(at("2027-03-01", "12:00"));
    const first = await w.standings(w.zed.id);
    for (const row of [first.hours, first.count, first.percentage]) {
      expect(row.status).not.toBe("not-started");
      expect(row.startsOn).toBeUndefined();
    }
    expect(first.hours.neededByNow).toBeLessThan(2 * H);
    expect(first.percentage.status).toBe("on-pace");

    // Missed, as the day begins.
    await w.meeting("2027-03-01", "00:00");

    // 31 of the 75 days from March 1 have gone: about 31h of 75h, so about
    // 41h of 100h. Counted from the first day of the term it would be 62h.
    w.pin(at("2027-04-01", "00:00"));
    const later = await w.standings(w.zed.id);
    expect(later.hours.status).toBe("behind");
    expect(later.hours.neededByNow).toBeGreaterThan(40 * H);
    expect(later.hours.neededByNow).toBeLessThan(43 * H);
    // 80% of the ten meetings from the day on, one of them missed.
    expect(later.percentage).toMatchObject({
      status: "behind",
      target: 8,
      term: 0,
      year: 0,
      allTime: 0,
    });
    expect(later.percentage.attendance).toMatchObject({
      total: 10,
      done: 1,
      left: 9,
      excused: 0,
      yearTotal: 10,
      allTimeTotal: 10,
    });
  });

  it("Confirm this year and all time count each term's meetings from that term's own day, and none from a term with no day", async () => {
    const w = await world({ startDay: "2027-03-01" });
    for (const [name, startsOn, endsOn, requirementsStartOn] of [
      ["Fall 2026", "2026-08-24", "2026-12-18", null],
      ["Winter 2027", "2027-01-04", "2027-01-15", "2027-01-11"],
    ] as const) {
      const earlier = await w.insert(w.s.terms, {
        name,
        startsOn,
        endsOn,
        requirementsStartOn,
      });
      await w.db
        .insert(w.s.requirementTerms)
        .values({ requirementId: w.percentage, termId: earlier.id });
      await w.db.insert(w.s.memberAccountTypes).values({
        memberId: w.zed.id,
        termId: earlier.id,
        accountTypeId: w.actives.id,
      });
    }
    // All attended: one in the term with no day, then one on each side of
    // Winter's day.
    for (const day of ["2026-09-01", "2027-01-05", "2027-01-12"]) {
      await w.meeting(day, "18:00", { decision: "approved" });
    }

    w.pin(at("2027-04-01"));
    const { percentage } = await w.standings(w.zed.id);
    // This term has nine meetings from its day on; Winter adds the one.
    expect(percentage).toMatchObject({ term: 0, year: 1, allTime: 1 });
    expect(percentage.attendance).toMatchObject({
      total: 9,
      yearTotal: 10,
      allTimeTotal: 10,
    });
  });

  it("Confirm the weekly summary starts 21 days after the chosen day, not before", async () => {
    const w = await world({ startDay: "2027-03-01" });
    await w.sweep("2027-03-15");
    await w.sweep("2027-03-21");
    expect(await w.notices("falling-behind")).toEqual([]);
    await w.sweep("2027-03-22");
    expect(
      (await w.notices("falling-behind")).map((x) => x.memberId),
    ).toContain(w.zed.id);
  });
});

describe("Choosing the day", () => {
  it("Confirm only someone with Change term dates can choose it, only inside the term, and the change is in the audit log", async () => {
    const w = await world();
    const other = await w.person("Otto", "Other");
    const refused = await w.setDay("2027-02-01", {}, other);
    expect(refused.ok).toBe(false);
    expect(await w.savedDay()).toBeNull();

    const outside = async (result: Promise<any>) => {
      const r = await result;
      expect(r.ok).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect([r.fieldErrors.requirementsStartOn].flat()).toContain(
        "Choose a day from the first day to the last.",
      );
    };
    await outside(w.setDay("2027-01-18"));
    await outside(w.setDay("2027-05-15"));
    await outside(
      w.terms.createTerm(w.db, w.admin, {
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-17",
        requirementsStartOn: "2027-08-22",
      }),
    );
    expect(await w.savedDay()).toBeNull();

    const saved = await w.setDay("2027-02-01");
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    expect(await w.savedDay()).toBe("2027-02-01");
    const summaries = async () =>
      ((await w.db.select().from(w.s.auditLog)) as any[]).map((a) => a.summary);
    expect(await summaries()).toContain(
      "Changed when a term's requirements start, from not chosen to Feb 1, 2027",
    );

    // New dates that would leave the saved day outside are refused.
    await outside(
      w.terms.changeTermDates(w.db, w.admin, {
        termId: w.term.id,
        startsOn: "2027-02-05",
        endsOn: LAST,
        confirmed: true,
      }),
    );
    expect(await w.savedDay()).toBe("2027-02-01");

    const ok = async (result: Promise<any>) => {
      const r = await result;
      expect(r.ok, JSON.stringify(r)).toBe(true);
    };
    const longer = { endsOn: "2027-05-15" };
    await ok(w.setDay("2027-03-01", longer));
    await ok(w.setDay(null, longer));
    await ok(w.setDay(null));
    for (const [name, startsOn, endsOn, requirementsStartOn] of [
      ["Fall 2027", "2027-08-23", "2027-12-17", "2027-09-13"],
      ["Spring 2028", "2028-01-18", "2028-05-12", undefined],
    ]) {
      await ok(
        w.terms.createTerm(w.db, w.admin, {
          name,
          startsOn,
          endsOn,
          requirementsStartOn,
        }),
      );
    }
    expect(await summaries()).toEqual(
      expect.arrayContaining([
        "Changed a term's dates and when its requirements start, from Feb 1, 2027 to Mar 1, 2027",
        "Changed when a term's requirements start, from Mar 1, 2027 to not chosen",
        "Changed a term's dates",
        "Created a term whose requirements start on Sep 13, 2027",
        "Created a term",
      ]),
    );
  });

  it("Confirm someone with Change chapter settings but not Change term dates can create a term, but not with the day its requirements start", async () => {
    const w = await world();
    const officer = await w.person("Sam", "Settings");
    await w.grant(officer.id, "change-chapter-settings");
    const fall = {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
    };
    const names = async () =>
      ((await w.db.select().from(w.s.terms)) as any[]).map((t) => t.name);

    const refused = await w.terms.createTerm(w.db, officer, {
      ...fall,
      requirementsStartOn: "2027-09-13",
    });
    expect(refused).toMatchObject({ ok: false, error: "forbidden" });
    expect(await names()).toEqual(["Spring 2027"]);

    const made = await w.terms.createTerm(w.db, officer, fall);
    expect(made.ok, JSON.stringify(made)).toBe(true);
    expect(await names()).toContain("Fall 2027");
  });

  it("Confirm the reminder to choose the day goes by the requirements switch, not the one for starting terms with a review", async () => {
    for (const [off, sent] of [
      ["start-a-term", true],
      ["requirements", false],
    ] as const) {
      const w = await world({ startDay: FIRST, off: [off] });
      await w.insert(w.s.terms, {
        name: "Summer 2027",
        startsOn: "2027-05-17",
        endsOn: "2027-07-30",
      });
      // 14 days before the first day.
      await w.sweep("2027-05-03");
      expect(await w.notices("requirements-start-due"), off).toHaveLength(
        sent ? 1 : 0,
      );
      expect(
        w.subjects().includes("Choose when requirements start in Summer 2027"),
        off,
      ).toBe(sent);
    }
  });

  it("Confirm the reminder has its own notification setting for Change term dates, and turning it off stops its push and email", async () => {
    const w = await world({ startDay: FIRST });
    const { SETTING_KINDS } = await load("@root/server/notifications/kinds.ts");
    const kind = (id: string) => SETTING_KINDS.find((k: any) => k.id === id);
    expect(kind("requirements-start-due")).toMatchObject({
      group: "officers",
      push: true,
      email: true,
      permission: "change-term-dates",
      feature: "requirements",
      happenings: ["requirements-start-due"],
    });
    expect(kind("new-term").happenings).not.toContain("requirements-start-due");

    const officer = await w.person("Dee", "Dates");
    await w.grant(officer.id, "change-term-dates");
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const { shownKinds } = await load(
      "@root/server/notifications/preferences.ts",
    );
    const shown = await shownKinds(w.db, await loadAccess(w.db, officer.id));
    expect(shown).toContain("requirements-start-due");
    expect(shown).not.toContain("new-term");

    const { setNotificationChoice } = await load(
      "@root/server/actions/notification-settings.ts",
    );
    for (const channel of ["push", "email"]) {
      const off = await setNotificationChoice(w.db, officer, {
        kind: "requirements-start-due",
        channel,
        on: false,
      });
      expect(off.ok, JSON.stringify(off)).toBe(true);
    }
    // The admin, who changed nothing, is the one who shows both do go out.
    for (const { id } of [w.admin, officer]) {
      await w.insert(w.s.pushSubscriptions, {
        memberId: id,
        endpoint: `https://push.example.test/${id}`,
        p256dh: "key",
        auth: "auth",
      });
    }
    await w.insert(w.s.terms, {
      name: "Summer 2027",
      startsOn: "2027-05-17",
      endsOn: "2027-07-30",
    });
    await w.sweep("2027-05-03");

    const notices = await w.notices("requirements-start-due");
    expect(notices.map((n) => n.memberId).sort()).toEqual(
      [w.admin.id, officer.id].sort(),
    );
    const queued = ((await w.db.select().from(w.s.outbox)) as any[]).map(
      (row) => row.key,
    );
    for (const n of notices) {
      const wanted = n.memberId === w.admin.id;
      expect(queued.includes(`push:${n.id}`)).toBe(wanted);
      expect(queued.includes(`notification-email:${n.id}`)).toBe(wanted);
    }
  });

  it("Confirm whoever can choose it is reminded 14 and 3 days before the first day and then weekly, until it's chosen", async () => {
    const w = await world({ startDay: FIRST });
    const fall = await w.insert(w.s.terms, {
      name: "Fall 2027",
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
    });
    const reminded: string[] = [];
    let count = 0;
    for (const day of daysFrom("2027-08-01", "2027-09-06")) {
      await w.sweep(day);
      const now = (await w.notices("requirements-start-due")).length;
      if (now > count) reminded.push(day);
      count = now;
    }
    expect(reminded).toEqual([
      "2027-08-09",
      "2027-08-20",
      "2027-08-23",
      "2027-08-30",
      "2027-09-06",
    ]);
    const [notice] = await w.notices("requirements-start-due");
    expect(notice.memberId).toBe(w.admin.id);
    const parts = notice.parts as { text: string; bold?: boolean }[];
    expect(parts.map((p) => p.text).join("")).toBe(
      "Fall 2027 needs the day its requirements start. Until someone chooses it, nobody is behind.",
    );
    expect(parts.filter((p) => p.bold).map((p) => p.text)).toEqual([
      "Fall 2027",
    ]);
    expect(notice.href).toBe(
      `/settings/chapter/terms/${fall.id}#term-requirementsStartOn`,
    );
    expect(w.subjects()).toContain(
      "Choose when requirements start in Fall 2027",
    );

    const chosen = await w.terms.changeTermDates(w.db, w.admin, {
      termId: fall.id,
      startsOn: "2027-08-23",
      endsOn: "2027-12-17",
      requirementsStartOn: "2027-09-13",
      confirmed: true,
    });
    expect(chosen.ok, JSON.stringify(chosen)).toBe(true);
    for (const day of daysFrom("2027-09-07", "2027-09-20")) await w.sweep(day);
    expect(await w.notices("requirements-start-due")).toHaveLength(count);
  });

  it("Confirm Home lists a running or soon term with no day chosen, for someone who can choose it", async () => {
    const w = await world();
    const { termsToReady } = await load("@root/server/setup.ts");
    const { readyRows } = await load("@root/app/(app)/(shell)/setup/steps.ts");
    const may = { roles: false, positions: false, settings: false };
    const titles = async (dates: boolean) =>
      ((await termsToReady(w.db)) as any[])
        .filter((x) => x.id === w.term.id)
        .flatMap((x) => readyRows(x, { ...may, dates }))
        .map((r: any) => r.title);
    const title = "Nobody has chosen when requirements start";

    expect(await termsToReady(w.db)).toContainEqual(
      expect.objectContaining({ id: w.term.id, noStartDay: true }),
    );
    expect(await titles(true)).toContain(title);
    expect(await titles(false)).not.toContain(title);

    await w.setDay("2027-02-15");
    expect(await titles(true)).not.toContain(title);
  });
});

describe("Reports before the day", () => {
  it("Confirm before requirements start, Overview counts members not started and the Member progress file says Not started, never Needs", async () => {
    // Meetings after the day, so there's something a cell could ask for.
    const w = await world({ startDay: "2027-03-01" });
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const { progressReport } = await load("@root/server/progress.ts");
    const { chapterProgress } = await load("@root/lib/chapter-progress.ts");
    const report = await progressReport(
      w.db,
      await loadAccess(w.db, w.admin.id),
      w.term.id,
    );
    const summed = chapterProgress(report);
    // Dot has all the hours, so is met there and not started on the rest.
    expect(summed.members).toEqual({
      owing: 2,
      behind: 0,
      onPace: 0,
      met: 0,
      notStarted: 2,
    });
    expect(
      summed.requirements.find((r: any) => r.name === "Service"),
    ).toMatchObject({ owing: 2, met: 1, behind: 0, onPace: 0, notStarted: 1 });

    const { downloadProgress } = await load("@root/server/actions/reports.ts");
    const file = await downloadProgress(w.db, w.admin, { termId: w.term.id });
    expect(file.ok, JSON.stringify(file)).toBe(true);
    const rows = Papa.parse<Record<string, string>>(
      (file.data.csv as string).replace(/^\uFEFF/, ""),
      { header: true, delimiter: ",", skipEmptyLines: true },
    ).data;
    const zed = rows.find((r) => r.Member === "Zed Zero")!;
    for (const name of ["Service", "Meetings", "Attendance"]) {
      expect(zed[name]).toContain("Not started");
      expect(zed[name]).not.toContain("Behind");
      expect(zed[name]).not.toContain("Needs");
      expect(zed[name]).not.toContain("Can't meet");
    }
    expect(zed["Behind on"]).toBe("0");
  });
});
