// Acceptance tests for the notifications about events, sign-ups, attendance and
// credit. Vitest + PGlite, through the real actions, the real outbox handlers and
// the real daily sweep; only Gmail, QStash and R2 are fakes, so nothing is sent.
//
// What they build to (no particular job kinds or keys are assumed):
//   - a saved time or place change queues one outbox row for the whole save, and
//     that row's work makes each signed-up member's notification;
//   - a cancellation keeps its one outbox row, which now also makes the HQ
//     notifications;
//   - the prompts to close an event come from the daily sweep, the day after the
//     event and again on day 5.
// Rows for Google's calendars are queued by the same saves and aren't counted.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { readMessage } from "../support/mail-reading.ts";
import { createFakeR2 } from "./support/fake-r2.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { accountSetting } from "../support/google-accounts.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const ZONE = "America/Los_Angeles";
const ENV = [
  "APP_SWITCHES",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_SECRET",
  "GOOGLE_SENDING_ACCOUNT",
  "GOOGLE_INTERNAL_CLIENT_ID",
  "GOOGLE_INTERNAL_CLIENT_SECRET",
] as const;

let savedEnv: Record<string, string | undefined> = {};
const open: { close: () => Promise<void> }[] = [];

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64");
  process.env.GOOGLE_INTERNAL_CLIENT_ID = "internal-client-id";
  process.env.GOOGLE_INTERNAL_CLIENT_SECRET = "internal-client-secret";
});

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const k of ENV) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  (await load("server/clock.ts")).unpinClock();
  (await load("server/storage/client.ts")).resetStorage();
  while (open.length) await open.pop()!.close();
});

type Person = { id: string; email: string };

async function world() {
  const clock = await load("server/clock.ts");
  const { TZDate } = await import("@date-fns/tz");
  /** The instant a wall-clock time is in the chapter's time zone. */
  const at = (wall: string): Date => {
    const [d, t] = wall.split("T");
    const [y, mo, da] = d!.split("-").map(Number);
    const [h, mi] = t!.split(":").map(Number);
    return new Date(new TZDate(y, mo! - 1, da, h, mi, 0, ZONE).getTime());
  };
  clock.pinClock(at("2027-02-10T12:00"));

  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as any;

  const clearSwitches = async () =>
    (await load("server/features/check.ts")).clearSwitchCache();
  for (const name of ["events", "requirements", "notifications"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  await insert(s.featureSwitches, { name: "google-calendars", state: "off" });
  await clearSwitches();

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = (name?: string): Promise<Person> => {
    n++;
    const [firstName, lastName] = name?.split(" ") ?? ["Test", `Person${n}`];
    return insert(s.members, {
      firstName,
      lastName,
      email: `person${n}@example.test`,
    }).then((m: any) => acceptInvitation(db, m));
  };
  const granted = async (permission: string, name?: string) => {
    const m = await member(name);
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const as = (m: { id: string }) => ({ memberId: m.id });

  // The chapter's sending account, so HQ's email goes to the fake Gmail.
  await insert(s.chapterSettings, { name: "timeZone", value: ZONE });
  const storage = await load("server/storage/client.ts");
  storage.setStorage(createFakeR2({ now: () => clock.now() }).storage);
  const settings = await load("server/actions/chapter-settings.ts");
  const admin = await member();
  await insert(s.admins, { memberId: admin.id });
  const changed = await settings.changeChapterSettings(db, as(admin), {
    name: "APO",
    contactEmail: "contact@example.test",
    senderName: null,
  });
  expect(changed.ok, JSON.stringify(changed)).toBe(true);
  // An admin can do everything, so would be told about every close.
  await db.delete(s.admins);
  Object.assign(
    process.env,
    accountSetting("sending", SENDING, "1//0g-refresh-token"),
  );

  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m-1", threadId: "t-1" } });
  /** The messages Gmail accepted, in order. */
  const mails: ReturnType<typeof readMessage>[] = [];
  /** Gmail stops answering once it has accepted this many messages. */
  const gmail = { downAfter: Infinity };
  vi.stubGlobal("fetch", async (url: any, init?: RequestInit) => {
    if (String(url) === SEND && mails.length >= gmail.downAfter) {
      return new Response("{}", { status: 500 });
    }
    const res = await google.fetch(url, init);
    if (String(url) === SEND && res.status === 200) {
      mails.push(readMessage(init?.body as string));
    }
    return res;
  });

  const requirements = await load("server/actions/requirements.ts");
  const setter = await granted("set-requirements");
  const made = await requirements.createRequirement(db, as(setter), {
    name: "Service",
    kind: "hours",
  });
  const service = made.data.id as string;

  const organiser = await granted("edit-all-calendars");
  const events = await load("server/actions/events.ts");
  const closing = await load("server/actions/closing.ts");
  const creditActions = await load("server/actions/credit.ts");
  const outbox = await load("server/jobs/outbox.ts");
  const jobs = await load("server/jobs/handlers.ts");
  const routes = await load("server/jobs/routes.ts");
  const qstash = createFakeQstash();

  const fields = (over: Record<string, unknown> = {}) => ({
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    locations: [{ text: "Mission Bay" }],
    attendCredit: [{ requirementId: service, credit: "3h" }],
    // These tests read the notices an event's changes, cancelling and closing
    // make, so it has no reminder of its own to add notices and emails to them.
    reminder: "none",
    ...over,
  });
  const create = async (over: Record<string, unknown> = {}) => {
    const r = await events.createEvent(db, as(organiser), fields(over));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data.id as string;
  };
  const update = async (id: string, over: Record<string, unknown> = {}) => {
    const r = await events.updateEvent(db, as(organiser), {
      id,
      ...fields(over),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const cancel = async (id: string) => {
    const r = await events.cancelEvent(db, as(organiser), {
      id,
      message: "Rain.",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const signUp = (eventId: string, ...people: Person[]) =>
    db
      .insert(s.eventSignUps)
      .values(people.map((m) => ({ eventId, memberId: m.id })));
  const dropSignUp = (m: Person) =>
    db
      .update(s.eventSignUps)
      .set({ cancelledAt: clock.now() })
      .where(eq(s.eventSignUps.memberId, m.id));

  const choose = (m: Person, kind: string, enabled: boolean) =>
    db
      .insert(s.notificationChoices)
      .values({ memberId: m.id, kind, channel: "email", enabled });

  /** Carries out the outbox, including rows that the work itself queues. */
  const deliver = async () => {
    for (let i = 0; i < 3; i++) await outbox.processOutbox(db, jobs.handlers);
  };
  /** The daily sweep at 6:00 am chapter time on a day, then its email. */
  const sweep = async (day: string) => {
    clock.pinClock(at(`${day}T06:00`));
    await routes.handleSweep(qstashRequest("/api/jobs/sweep"), {
      db,
      qstash,
      handlers: jobs.handlers,
      tasks: jobs.dailyTasks,
    });
    await deliver();
  };

  // An ended event also gives whoever hasn't sent attendance a task, with a
  // notice of its own. Only that one is left out (it is the only "New task"
  // notice these tests expect); any other task notice still shows up.
  const allNotifications = async (): Promise<any[]> =>
    ((await db.select().from(s.notifications)) as any[]).filter(
      (n) =>
        !(n.kind === "task-added" && /^task-added:attendance:/.test(n.key)),
    );
  const notificationsOf = async (m: Person): Promise<any[]> =>
    (await allNotifications()).filter((n) => n.memberId === m.id);
  /** The outbox rows that aren't about Google's calendars. */
  const rows = async (): Promise<any[]> =>
    ((await db.select().from(s.outbox)) as any[]).filter(
      (r) => !/^(google|member-event)/.test(r.kind),
    );
  const mailTo = (m: Person) => mails.filter((mail) => mail.to === m.email);
  /** Forgets what setting up queued, so a test counts only its own rows. */
  const forget = () => db.delete(s.outbox);

  const needApproval = async () => {
    const officer = await granted("change-chapter-settings");
    const r = await settings.changeChapterSettings(db, as(officer), {
      closeNeedsApproval: true,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const decide = async (
    who: Person,
    eventId: string,
    decisions: [Person, "approved" | "rejected" | "excused"][],
  ) => {
    const r = await closing.saveDecisions(db, as(who), {
      eventId,
      decisions: decisions.map(([m, decision]) => ({
        memberId: m.id,
        decision,
        drove: false,
      })),
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const act = async (name: string, who: Person, eventId: string) => {
    const r = await closing[name](db, as(who), { eventId });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };

  return {
    db,
    s,
    at,
    clock,
    clearSwitches,
    insert,
    member,
    granted,
    as,
    organiser,
    service,
    events,
    closing,
    creditActions,
    mails,
    gmail,
    create,
    update,
    cancel,
    signUp,
    dropSignUp,
    choose,
    deliver,
    sweep,
    notificationsOf,
    allNotifications,
    rows,
    mailTo,
    forget,
    needApproval,
    decide,
    close: (who: Person, id: string) => act("closeEvent", who, id),
    approve: (who: Person, id: string) => act("approveClose", who, id),
    reopen: (who: Person, id: string) => act("reopenEvent", who, id),
  };
}

const sentence = (n: any) => n.parts.map((p: any) => p.text).join("");
const bold = (n: any) =>
  n.parts.filter((p: any) => p.bold).map((p: any) => p.text);
const ofKind = (list: any[], kind: string) =>
  list.filter((n) => n.kind === kind);

/** The member's only notification. */
async function only(w: Awaited<ReturnType<typeof world>>, m: Person) {
  const list = await w.notificationsOf(m);
  expect(list.map(sentence)).toHaveLength(1);
  return list[0];
}

// The first test pays for loading the real handlers and Google client.
describe("Notifications about events", { timeout: 120_000 }, () => {
  it("Confirm a new time, a new place, or both in one save tells everyone signed up and nobody else, in HQ and by email, through one outbox job for each save", async () => {
    const w = await world();
    const [a, b, left, outsider] = [
      await w.member(),
      await w.member(),
      await w.member(),
      await w.member(),
    ];
    const changes = [
      {
        over: { starts: "2027-03-06T09:00", ends: "2027-03-06T12:00" },
        icon: "calendar-clock",
        text: "Beach cleanup moved to Sat, Mar 6, 9:00 AM–12:00 PM.",
        subject: "Beach cleanup moved to Sat, Mar 6",
      },
      {
        over: {
          starts: "2027-03-06T09:00",
          ends: "2027-03-06T12:00",
          locations: [{ text: "De Anza Cove" }],
        },
        icon: "map-pin",
        text: "Beach cleanup is now at De Anza Cove.",
        subject: "Beach cleanup has a new place",
      },
      {
        over: {
          starts: "2027-03-07T10:00",
          ends: "2027-03-07T13:00",
          locations: [{ text: "Ski Beach" }],
        },
        icon: "calendar-clock",
        text: "Beach cleanup moved to Sun, Mar 7, 10:00 AM–1:00 PM, at Ski Beach.",
        subject: "Beach cleanup moved to Sun, Mar 7, at a new place",
      },
    ];
    const id = await w.create();
    await w.signUp(id, a, b, left);
    await w.dropSignUp(left);

    const told = new Set<string>();
    for (const [i, change] of changes.entries()) {
      // Each save is made at its own moment, as real saves are.
      w.clock.pinClock(w.at(`2027-02-1${i + 1}T12:00`));
      await w.forget();
      w.mails.length = 0;
      await w.update(id, change.over);
      expect(await w.rows(), "one job for the save").toHaveLength(1);
      await w.deliver();

      for (const m of [a, b]) {
        const list = await w.notificationsOf(m);
        expect(list).toHaveLength(i + 1);
        const n = list.find((x) => !told.has(x.id));
        told.add(n.id);
        expect(sentence(n)).toBe(change.text);
        expect(bold(n)).toEqual(["Beach cleanup"]);
        expect(n).toMatchObject({
          kind: "event-moved",
          icon: change.icon,
          href: `/events/${id}`,
        });
        const sent = w.mailTo(m);
        expect(sent.map((x) => x.subject)).toEqual([change.subject]);
        expect(sent[0]!.plain).toContain(change.text);
      }
      expect(w.mails).toHaveLength(2);
      expect(await w.notificationsOf(left)).toEqual([]);
      expect(await w.notificationsOf(outsider)).toEqual([]);
    }
  });

  it("Confirm any change other than the time or the place sends nothing, while a new time does", async () => {
    const w = await world();
    const a = await w.member();
    const chair = await w.member();
    const id = await w.create();
    await w.signUp(id, a);
    await w.forget();

    const others: Record<string, unknown> = {};
    for (const [field, value] of Object.entries({
      title: "Beach cleanup and picnic",
      description: "<p>Bring water.</p>",
      attendanceLimit: 30,
      volunteerChairs: 2,
      chairIds: [chair.id],
      attendCredit: [{ requirementId: w.service, credit: "4h" }],
    })) {
      others[field] = value;
      await w.update(id, others);
      expect(await w.rows(), `changing ${field}`).toEqual([]);
    }
    // Saving with nothing changed.
    await w.update(id, others);
    await w.deliver();
    expect(await w.rows()).toEqual([]);
    expect(await w.allNotifications()).toEqual([]);
    expect(w.mails).toEqual([]);

    await w.update(id, {
      ...others,
      starts: "2027-03-02T15:00",
      ends: "2027-03-02T17:00",
    });
    await w.deliver();
    expect(await w.notificationsOf(a)).toHaveLength(1);
  });

  it("Confirm a time change to every date of a series is one outbox job that tells everyone signed up to any of them", async () => {
    const w = await world();
    const times = { starts: "2027-03-02T18:00", ends: "2027-03-02T20:00" };
    const first = await w.create({
      ...times,
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
    });
    const dates = ((await w.db.select().from(w.s.events)) as any[])
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.id as string);
    expect(dates).toHaveLength(3);
    expect(dates[0]).toBe(first);
    const [every, second, outsider] = [
      await w.member(),
      await w.member(),
      await w.member(),
    ];
    for (const date of dates) await w.signUp(date, every);
    await w.signUp(dates[1]!, second);
    await w.forget();

    await w.update(first, {
      starts: "2027-03-02T19:00",
      ends: "2027-03-02T21:00",
      applyTo: "all",
    });
    expect(await w.rows(), "one job for the save").toHaveLength(1);
    await w.deliver();

    expect((await w.notificationsOf(every)).length).toBeGreaterThan(0);
    const n = await only(w, second);
    expect(sentence(n)).toBe(
      "Beach cleanup moved to Tue, Mar 9, 7:00 PM–9:00 PM.",
    );
    expect(n.href).toBe(`/events/${dates[1]}`);
    expect(await w.notificationsOf(outsider)).toEqual([]);
  });

  it("Confirm cancelling an event tells everyone signed up in HQ, and by email unless they turned that email off", async () => {
    const w = await world();
    const [a, quiet, noAddress, left, outsider] = [
      await w.member(),
      await w.member(),
      await w.member(),
      await w.member(),
      await w.member(),
    ];
    await w.db
      .update(w.s.members)
      .set({ email: null })
      .where(eq(w.s.members.id, noAddress.id));
    await w.choose(quiet, "event-cancelled", false);
    const id = await w.create();
    await w.signUp(id, a, quiet, noAddress, left);
    await w.dropSignUp(left);
    await w.forget();

    await w.cancel(id);
    await w.deliver();

    for (const m of [a, quiet, noAddress]) {
      const n = await only(w, m);
      expect(sentence(n)).toBe(
        "Beach cleanup on Tue, Mar 2 is cancelled.\nReason: Rain.",
      );
      expect(bold(n)).toEqual(["Beach cleanup"]);
      expect(n).toMatchObject({
        kind: "event-cancelled",
        icon: "calendar-x",
        href: `/events/${id}`,
      });
    }
    expect(w.mails.map((m) => [m.to, m.subject])).toEqual([
      [a.email, "Cancelled: Beach cleanup, Tue, Mar 2"],
    ]);
    expect(await w.notificationsOf(left)).toEqual([]);
    expect(await w.notificationsOf(outsider)).toEqual([]);
  });

  it("Confirm cancelling with 60 people signed up is one outbox job for all of them, and a retry skips those already done", async () => {
    const w = await world();
    const people: Person[] = [];
    for (let i = 0; i < 60; i++) people.push(await w.member());
    const id = await w.create();
    await w.signUp(id, ...people);
    await w.forget();
    await w.cancel(id);
    expect(await w.rows()).toHaveLength(1);

    w.gmail.downAfter = 30;
    await w.deliver();
    expect(w.mails).toHaveLength(30);
    expect((await w.rows())[0].doneAt).toBeNull();

    w.gmail.downAfter = Infinity;
    await w.deliver();

    const [row, ...more] = await w.rows();
    expect(more, "no job per person").toEqual([]);
    expect(row.doneAt).toBeInstanceOf(Date);
    const everyone = people.map((p) => p.id).sort();
    expect(
      ofKind(await w.allNotifications(), "event-cancelled")
        .map((n) => n.memberId)
        .sort(),
    ).toEqual(everyone);
    expect(w.mails.map((m) => m.to).sort()).toEqual(
      people.map((p) => p.email).sort(),
    );
  });

  it("Confirm the notifications switch decides for each member: on it, a turned-off cancel email is skipped and a change is emailed; off it, the cancel email goes as before and a change sends no email", async () => {
    const w = await world();
    const [on, off] = [await w.member(), await w.member()];
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "some" })
      .where(eq(w.s.featureSwitches.name, "notifications"));
    await w.insert(w.s.featureSwitchAudience, {
      switchName: "notifications",
      memberId: on.id,
    });
    await w.clearSwitches();
    await w.choose(on, "event-cancelled", false);
    await w.choose(off, "event-cancelled", false);
    const moved = await w.create();
    const cancelled = await w.create({ title: "Trivia night" });
    await w.signUp(moved, on, off);
    await w.signUp(cancelled, on, off);
    await w.forget();

    await w.update(moved, { locations: [{ text: "De Anza Cove" }] });
    await w.cancel(cancelled);
    await w.deliver();

    expect(w.mailTo(on).map((m) => m.subject)).toEqual([
      "Beach cleanup has a new place",
    ]);
    expect(w.mailTo(off).map((m) => m.subject)).toEqual([
      "Cancelled: Trivia night, Tue, Mar 2",
    ]);
  });
});

describe(
  "Notifications about attendance and credit",
  { timeout: 120_000 },
  () => {
    it("Confirm closing an event tells each member whose attendance was approved, rejected or excused", async () => {
      const w = await world();
      const [approved, rejected, excused, undecided] = [
        await w.member(),
        await w.member(),
        await w.member(),
        await w.member(),
      ];
      await w.choose(approved, "credit", true);
      const id = await w.create();
      await w.signUp(id, approved, rejected, excused, undecided);
      w.clock.pinClock(w.at("2027-03-02T20:00"));
      await w.decide(w.organiser, id, [
        [approved, "approved"],
        [rejected, "rejected"],
        [excused, "excused"],
      ]);
      await w.deliver();
      expect(await w.allNotifications(), "saving a decision").toEqual([]);

      await w.close(w.organiser, id);
      await w.deliver();

      const expected = [
        [
          approved,
          "attendance-approved",
          "circle-check",
          "Your attendance at Beach cleanup was approved: Service 3h.",
        ],
        [
          rejected,
          "attendance-rejected",
          "circle-alert",
          "Your attendance at Beach cleanup wasn't approved.",
        ],
        [
          excused,
          "attendance-excused",
          "circle-check",
          "You were excused from Beach cleanup on Tue, Mar 2.",
        ],
      ] as const;
      for (const [m, kind, icon, text] of expected) {
        const n = await only(w, m);
        expect(sentence(n)).toBe(text);
        expect(bold(n)).toContain("Beach cleanup");
        expect(n).toMatchObject({ kind, icon, href: `/events/${id}` });
      }
      expect(await w.notificationsOf(undecided)).toEqual([]);
      expect(w.mails.map((m) => [m.to, m.subject])).toEqual([
        [approved.email, "Attendance approved: Beach cleanup"],
      ]);
    });

    it("Confirm with the second approval on, closing asks whoever can approve other than the closer, and members hear about attendance only at the approval", async () => {
      const w = await world();
      await w.needApproval();
      const closer = await w.granted("close-events", "Priya Raman");
      const holder = await w.granted("close-events");
      const [a, b] = [await w.member(), await w.member()];
      const id = await w.create();
      await w.signUp(id, a, b);
      w.clock.pinClock(w.at("2027-03-02T20:00"));
      await w.decide(closer, id, [
        [a, "approved"],
        [b, "rejected"],
      ]);

      await w.close(closer, id);
      await w.deliver();
      for (const m of [w.organiser, holder]) {
        const n = await only(w, m);
        expect(sentence(n)).toBe(
          "Priya Raman closed Beach cleanup. It's waiting for your approval.",
        );
        expect(n).toMatchObject({
          kind: "event-to-approve",
          icon: "check-check",
          href: `/events/${id}/close`,
        });
      }
      expect(await w.notificationsOf(closer)).toEqual([]);
      expect(await w.notificationsOf(a), "not at the close").toEqual([]);
      expect(await w.notificationsOf(b), "not at the close").toEqual([]);
      expect(w.mails, "this kind's email is off to start").toEqual([]);

      await w.approve(holder, id);
      await w.deliver();
      expect((await only(w, a)).kind).toBe("attendance-approved");
      expect((await only(w, b)).kind).toBe("attendance-rejected");
    });

    it("Confirm reopening a closed event tells each member who loses credit that it was removed, and closing again tells them it was approved", async () => {
      const w = await world();
      const [approved, rejected] = [await w.member(), await w.member()];
      const id = await w.create();
      await w.signUp(id, approved, rejected);
      w.clock.pinClock(w.at("2027-03-02T20:00"));
      await w.decide(w.organiser, id, [
        [approved, "approved"],
        [rejected, "rejected"],
      ]);
      await w.close(w.organiser, id);
      await w.deliver();

      w.clock.pinClock(w.at("2027-03-03T09:00"));
      await w.reopen(w.organiser, id);
      await w.deliver();
      expect(
        ofKind(await w.notificationsOf(approved), "credit-removed"),
      ).toHaveLength(1);
      expect(
        ofKind(await w.notificationsOf(rejected), "credit-removed"),
      ).toEqual([]);

      w.clock.pinClock(w.at("2027-03-03T10:00"));
      await w.close(w.organiser, id);
      await w.deliver();
      expect(
        ofKind(await w.notificationsOf(approved), "attendance-approved"),
      ).toHaveLength(2);
    });

    it("Confirm reopening one part of a closed linked set tells a member who held the set's linked credit once, with the credit of both parts added together, and tells a member who never had it nothing", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "linked-events",
        state: "everyone",
      });
      await w.clearSwitches();
      const [kept, rejected] = [await w.member(), await w.member()];
      const credit = (hours: string) => ({
        attendCredit: [{ requirementId: w.service, credit: hours }],
      });
      const first = await w.create(credit("1h"));
      const second = await w.create(credit("2h"));
      const linked = await w.events.linkEvents(w.db, w.as(w.organiser), {
        eventIds: [first, second],
        name: "Beach weekend",
      });
      expect(linked.ok, JSON.stringify(linked)).toBe(true);
      w.clock.pinClock(w.at("2027-03-02T20:00"));
      for (const id of [first, second]) {
        await w.signUp(id, kept, rejected);
        await w.decide(w.organiser, id, [
          [kept, "approved"],
          [rejected, "rejected"],
        ]);
        await w.close(w.organiser, id);
      }
      await w.deliver();
      const held = (await w.db.select().from(w.s.credits)).filter(
        (c: any) => c.memberId === kept.id && c.source === "linked",
      );
      expect(held).toHaveLength(2);

      w.clock.pinClock(w.at("2027-03-03T09:00"));
      await w.reopen(w.organiser, first);
      await w.deliver();
      const [removed, ...more] = ofKind(
        await w.notificationsOf(kept),
        "credit-removed",
      );
      expect(more).toEqual([]);
      expect(sentence(removed)).toContain("Service 3h");
      expect(
        ofKind(await w.notificationsOf(rejected), "credit-removed"),
      ).toEqual([]);
    });

    it("Confirm closing the last part of a linked set tells a member given the set's linked credit once, with both parts added together, a new notice after a reopening, and a member rejected on both nothing", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "linked-events",
        state: "everyone",
      });
      await w.clearSwitches();
      const [kept, rejected] = [await w.member(), await w.member()];
      const credit = (hours: string) => ({
        attendCredit: [{ requirementId: w.service, credit: hours }],
      });
      const first = await w.create(credit("1h"));
      const second = await w.create(credit("2h"));
      const linked = await w.events.linkEvents(w.db, w.as(w.organiser), {
        eventIds: [first, second],
        name: "Beach weekend",
      });
      expect(linked.ok, JSON.stringify(linked)).toBe(true);
      w.clock.pinClock(w.at("2027-03-02T20:00"));
      for (const id of [first, second]) {
        await w.signUp(id, kept, rejected);
        await w.decide(w.organiser, id, [
          [kept, "approved"],
          [rejected, "rejected"],
        ]);
      }
      const added = async (m: Person) =>
        ofKind(await w.notificationsOf(m), "credit-added");

      await w.close(w.organiser, first);
      await w.deliver();
      expect(await added(kept), "one part closed").toEqual([]);

      await w.close(w.organiser, second);
      await w.deliver();
      const [notice, ...more] = await added(kept);
      expect(more).toEqual([]);
      expect(sentence(notice)).toContain("Service 3h");
      expect(await added(rejected)).toEqual([]);

      w.clock.pinClock(w.at("2027-03-03T09:00"));
      await w.reopen(w.organiser, second);
      await w.close(w.organiser, second);
      await w.deliver();
      expect(await added(kept)).toHaveLength(2);
    });

    it("Confirm removing the part of a linked set that was approved last does not tell a member again about the set's linked credit they already held", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "linked-events",
        state: "everyone",
      });
      await w.clearSwitches();
      const kept = await w.member();
      const ids: string[] = [];
      for (const hours of ["1h", "2h", "3h"]) {
        ids.push(
          await w.create({
            attendCredit: [{ requirementId: w.service, credit: hours }],
          }),
        );
      }
      const linked = await w.events.linkEvents(w.db, w.as(w.organiser), {
        eventIds: ids,
        name: "Beach weekend",
      });
      expect(linked.ok, JSON.stringify(linked)).toBe(true);
      w.clock.pinClock(w.at("2027-03-02T20:00"));
      for (const id of ids) {
        await w.signUp(id, kept);
        await w.decide(w.organiser, id, [[kept, "approved"]]);
      }
      for (const [i, id] of ids.entries()) {
        w.clock.pinClock(
          w.at(`2027-03-02T20:${String(i * 5).padStart(2, "0")}`),
        );
        await w.close(w.organiser, id);
      }
      await w.deliver();
      const added = async () =>
        ofKind(await w.notificationsOf(kept), "credit-added");
      expect(await added(), "once the set is complete").toHaveLength(1);

      w.clock.pinClock(w.at("2027-03-03T09:00"));
      // It has started and has participants, so it is cancelled first.
      await w.insert(w.s.chapterSettings, {
        name: "cancelAfterStart",
        value: "true",
      });
      const called = await w.events.cancelEvent(w.db, w.as(w.organiser), {
        id: ids[2],
        message: "Rain.",
      });
      expect(called.ok, JSON.stringify(called)).toBe(true);
      const deleted = await w.events.deleteEvent(w.db, w.as(w.organiser), {
        id: ids[2],
        applyTo: "this",
      });
      expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
      await w.deliver();

      expect(await added(), "after the last part is deleted").toHaveLength(1);
      const held = (await w.db.select().from(w.s.credits)).filter(
        (c: any) => c.memberId === kept.id && c.source === "linked",
      );
      expect(held).toHaveLength(2);
    });

    it("Confirm credit added or removed by hand tells the member who it is for, once", async () => {
      const w = await world();
      const officer = await w.granted("add-credit-by-hand", "Priya Raman");
      const m = await w.member();
      await w.choose(m, "credit", true);
      const input = {
        id: randomUUID(),
        requirementId: w.service,
        memberId: m.id,
        amount: "2h",
        note: "Book drive",
      };
      // The form sends the same id when it is sent twice.
      for (let i = 0; i < 2; i++) {
        const r = await w.creditActions.addCredit(w.db, w.as(officer), input);
        expect(r.ok, JSON.stringify(r)).toBe(true);
      }
      await w.deliver();
      const added = await only(w, m);
      expect(sentence(added)).toBe("Priya Raman added Service 2h: Book drive.");
      expect(bold(added)).toEqual(["Priya Raman", "Service 2h"]);
      expect(added).toMatchObject({
        kind: "credit-added",
        icon: "circle-check",
      });
      expect(added.href).toContain(w.service);
      expect(w.mailTo(m).map((x) => x.subject)).toEqual([
        "Credit added: Service 2h",
      ]);

      const removedBy = await w.creditActions.deleteCredit(
        w.db,
        w.as(officer),
        {
          id: input.id,
        },
      );
      expect(removedBy.ok, JSON.stringify(removedBy)).toBe(true);
      await w.deliver();
      const [removed, ...more] = ofKind(
        await w.notificationsOf(m),
        "credit-removed",
      );
      expect(more).toEqual([]);
      expect(sentence(removed)).toBe(
        "Priya Raman removed Service 2h: Book drive.",
      );
      expect(removed).toMatchObject({ icon: "circle-check" });
      expect(removed.href).toContain(w.service);
      expect(await w.notificationsOf(officer)).toEqual([]);
    });
  },
);

describe("Events waiting to be closed", { timeout: 120_000 }, () => {
  const prompts = async (w: Awaited<ReturnType<typeof world>>, m: Person) =>
    ofKind(await w.notificationsOf(m), "event-to-close");

  it("Confirm whoever can close an event is told the day after it, and again on day 5 if it is still open", async () => {
    const w = await world();
    const holder = await w.granted("close-events");
    const [chair, other] = [await w.member(), await w.member()];
    const id = await w.create({ chairIds: [chair.id] });
    await w.signUp(id, other);
    await w.choose(holder, "event-to-close", true);
    const closers = [w.organiser, chair, holder];
    const counts = async () => {
      const out: number[] = [];
      for (const m of closers) out.push((await prompts(w, m)).length);
      return out;
    };

    await w.sweep("2027-03-02");
    expect(await counts(), "the event's own day").toEqual([0, 0, 0]);
    await w.sweep("2027-03-03");
    expect(await counts(), "the day after").toEqual([1, 1, 1]);
    // QStash may repeat a sweep.
    await w.sweep("2027-03-03");
    for (const day of ["2027-03-04", "2027-03-05", "2027-03-06"]) {
      await w.sweep(day);
    }
    expect(await counts(), "before day 5").toEqual([1, 1, 1]);
    await w.sweep("2027-03-07");
    expect(await counts(), "day 5").toEqual([2, 2, 2]);
    for (const day of ["2027-03-08", "2027-03-09", "2027-03-12"]) {
      await w.sweep(day);
    }
    expect(await counts(), "no more after day 5").toEqual([2, 2, 2]);
    expect(await prompts(w, other)).toEqual([]);

    for (const n of await prompts(w, holder)) {
      expect(sentence(n)).toBe("Beach cleanup is waiting for you to close it.");
      expect(bold(n)).toEqual(["Beach cleanup"]);
      expect(n).toMatchObject({ icon: "inbox", href: `/events/${id}/close` });
    }
    const subjects = w.mailTo(holder).map((m) => m.subject);
    expect(subjects).toEqual(["Close Beach cleanup", "Close Beach cleanup"]);
    expect(w.mailTo(w.organiser), "email is off to start").toEqual([]);
  });

  it("Confirm nothing more is sent about closing an event once it is closed or cancelled", async () => {
    const w = await world();
    const early = await w.create({ title: "Closed at once" });
    const late = await w.create({ title: "Closed after a prompt" });
    const gone = await w.create({ title: "Cancelled" });
    await w.cancel(gone);
    w.clock.pinClock(w.at("2027-03-02T20:00"));
    await w.close(w.organiser, early);

    await w.sweep("2027-03-03");
    const titles = async () => (await prompts(w, w.organiser)).map(bold).flat();
    expect(await titles()).toEqual(["Closed after a prompt"]);

    w.clock.pinClock(w.at("2027-03-04T12:00"));
    await w.close(w.organiser, late);
    for (const day of ["2027-03-07", "2027-03-08"]) await w.sweep(day);
    expect(await titles()).toEqual(["Closed after a prompt"]);
  });

  it("Confirm moving an event moves its prompts to the day after and day 5 of the new date", async () => {
    const w = await world();
    const id = await w.create();
    await w.update(id, {
      starts: "2027-03-09T14:00",
      ends: "2027-03-09T16:00",
    });

    for (const day of ["2027-03-03", "2027-03-07", "2027-03-09"]) {
      await w.sweep(day);
    }
    expect(await prompts(w, w.organiser)).toEqual([]);
    await w.sweep("2027-03-10");
    expect(await prompts(w, w.organiser)).toHaveLength(1);
    for (const day of ["2027-03-11", "2027-03-12", "2027-03-13"]) {
      await w.sweep(day);
    }
    expect(await prompts(w, w.organiser)).toHaveLength(1);
    await w.sweep("2027-03-14");
    expect(await prompts(w, w.organiser)).toHaveLength(2);
  });
});
