// Acceptance tests for the tasks HQ adds on its own: "Submit attendance for …" (for
// members on an event's list who didn't check in) and "Close …". Vitest + PGlite, with
// Gmail and QStash faked. Their screens are in hq-tasks.spec.ts and
// hq-tasks.alone.spec.ts.
//
// The interface these tests build to:
//   server/tasks.ts  listOwnTasks(db, memberId, { termId }) -> { todo, done, closed }
//     also holds HQ's own tasks, each with at least { title, doneAt, state }, titled
//     "Submit attendance for <event>" and "Close <event>". A done one is in `done`
//     with state "done" and doneAt the moment its thing was done.
//   server/actions/chapter-settings.ts  changeChapterSettings accepts
//     { closeTaskTo: "organiser-and-chairs" | "everyone-who-can-close" }
//   The "New task" notice for Submit attendance comes from a scheduled job that
//   runs through server/jobs/routes.ts handleDeliver with HQ's own handlers. Its
//   key is the code's business: these tests deliver whatever is due.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { acceptInvitation } from "./accept-invitation.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const ZONE = "America/Chicago";

// Chicago is UTC-6 in early March. The event is 10:00 AM to 12:00 PM on Tue,
// Mar 2, so it ends at 18:00 UTC.
const BEFORE = "2027-03-01T18:00:00Z";
const DURING = "2027-03-02T16:30:00Z";
const JUST_BEFORE_END = "2027-03-02T17:44:00Z";
const AFTER_END = "2027-03-02T18:16:00Z";
// 11:30 PM on the event's day in Chicago, already Mar 3 in UTC.
const SAME_DAY_NIGHT = "2027-03-03T05:30:00Z";
// 12:30 AM on Mar 3 in Chicago.
const NEXT_DAY = "2027-03-03T06:30:00Z";

const EVENT = "Beach cleanup";
const SUBMIT = `Submit attendance for ${EVENT}`;
const CLOSE = `Close ${EVENT}`;

const saved = {
  APP_SWITCHES: process.env.APP_SWITCHES,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
};
const open: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  delete process.env.APP_SWITCHES;
  // Unsubscribe links in the emails are signed with the secret.
  process.env.BETTER_AUTH_SECRET = "hq-tasks-test-secret-0123456789abcdef";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
});
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  (await load("server/features/check.ts")).clearSwitchCache();
  (await load("server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const must = (r: any) => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r;
};

async function world() {
  const clock = await load("server/clock.ts");
  const at = (when: string) => clock.pinClock(new Date(when));
  at(BEFORE);
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any): Promise<any> =>
    (await db.insert(table).values(values).returning())[0];

  await db.insert(s.chapterSettings).values([
    { name: "timeZone", value: ZONE },
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "contactEmail", value: "contact@example.test" },
  ]);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  for (const name of [
    "events",
    "check-in",
    "requirements",
    "tasks",
    "notifications",
  ]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("server/features/check.ts")).clearSwitchCache();
  const service = await insert(s.requirements, {
    name: "Service",
    color: "blue",
    kind: "hours",
  });
  await db
    .insert(s.requirementTerms)
    .values({ requirementId: service.id, termId: term.id });

  let n = 0;
  const member = async (...permissions: string[]) => {
    n += 1;
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
    });
    await acceptInvitation(db, m);
    if (permissions.length) {
      const role = await insert(s.roles, { name: `Role ${m.id}` });
      for (const permission of permissions) {
        await insert(s.rolePermissions, { roleId: role.id, permission });
      }
      await insert(s.grants, {
        roleId: role.id,
        termId: term.id,
        memberId: m.id,
      });
    }
    return m as { id: string; email: string };
  };
  const creator = await member("edit-all-calendars"); // edits the event
  const organiser = await member();
  const chair = await member(); // a chair without "Close events"
  const holder = await member("close-events");
  const officer = await member("change-chapter-settings");
  const listed = await member(); // signs up and never checks in
  const checkedIn = await member(); // signs up and checks in
  const cancelled = await member(); // signs up, then comes off the list
  const other = await member();

  const events = await load("server/actions/events.ts");
  const checkIns = await load("server/actions/check-in.ts");
  const closing = await load("server/actions/closing.ts");
  const settings = await load("server/actions/chapter-settings.ts");
  const notify = await load("server/actions/notification-settings.ts");
  const tasks = await load("server/tasks.ts");
  const as = (m: { id: string }) => ({ memberId: m.id });

  const fields = {
    title: EVENT,
    starts: "2027-03-02T10:00",
    ends: "2027-03-02T12:00",
    organiserId: organiser.id,
    chairIds: [chair.id],
    attendCredit: [{ requirementId: service.id, credit: "1h" }],
    // These tests are about the tasks an event gives, so it sends no reminder
    // email of its own to the members on the list.
    reminder: "none",
  };
  const eventId: string = must(
    await events.createEvent(db, as(creator), fields),
  ).data.id;
  await db.insert(s.eventSignUps).values([
    { eventId, memberId: listed.id },
    { eventId, memberId: checkedIn.id },
    { eventId, memberId: cancelled.id, cancelledAt: new Date(BEFORE) },
  ]);
  const checkInByHand = async (m: { id: string }) =>
    must(
      await checkIns.checkInByHand(db, as(organiser), {
        eventId,
        memberIds: [m.id],
      }),
    );
  at(DURING);
  await checkInByHand(checkedIn);
  at(AFTER_END);

  // Gmail is faked; so is QStash, which only signs the calls to the route.
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  await (
    await load("server/google/tokens.ts")
  ).saveGoogleConnection(
    db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const qstash = createFakeQstash();
  const routes = await load("server/jobs/routes.ts");
  const handlers = {
    ...(await load("server/jobs/handlers.ts")).handlers,
    "notification-email": (
      await load("server/notifications/email.ts")
    ).createNotificationEmailHandler({
      fetch: google.fetch,
      sleep: async () => {},
      env,
    }),
    "bounce-check": async () => {},
  };

  const lists = (m: { id: string }) =>
    tasks.listOwnTasks(db, m.id, { termId: term.id });
  const titles = (list: any[]) => list.map((x) => x.title).sort();

  return {
    db,
    s,
    at,
    eventId,
    creator,
    organiser,
    chair,
    holder,
    officer,
    listed,
    checkedIn,
    cancelled,
    other,
    as,
    events,
    closing,
    notify,
    fields,
    checkInByHand,
    todo: async (m: { id: string }) => titles((await lists(m)).todo),
    done: async (m: { id: string }) => (await lists(m)).done as any[],
    everything: async (m: { id: string }) => {
      const l = await lists(m);
      return titles([...l.todo, ...l.done, ...l.closed]);
    },
    submit: async (m: { id: string }) =>
      must(
        await events.submitAttendance(db, as(m), {
          id: eventId,
          summary: "Sorted cans",
        }),
      ),
    close: async (m: { id: string }) =>
      must(await closing.closeEvent(db, as(m), { eventId })),
    setting: (m: { id: string }, value: string) =>
      settings.changeChapterSettings(db, as(m), { closeTaskTo: value }),
    /** QStash's call at `when`: the first runs due jobs, the second sends their email. */
    deliver: async (when: string) => {
      at(when);
      for (let call = 0; call < 2; call++) {
        await routes.handleDeliver(qstashRequest("/api/jobs/deliver"), {
          db,
          qstash,
          handlers,
        });
      }
    },
    notices: async (): Promise<any[]> =>
      ((await db.select().from(s.notifications)) as any[]).filter(
        (x) => x.kind === "task-added",
      ),
    subjects: () =>
      google.calls
        .filter((c) => c.url === SEND && c.body)
        .map((c) => {
          const raw = Buffer.from(
            (JSON.parse(c.body!) as { raw: string }).raw,
            "base64url",
          ).toString("utf8");
          return /^Subject:\s*(.*)$/im.exec(raw)?.[1]?.trim();
        }),
  };
}

const textOf = (n: any) =>
  (n.parts as { text: string }[]).map((p) => p.text).join("");
const boldOf = (n: any) =>
  (n.parts as { text: string; bold?: boolean }[])
    .filter((p) => p.bold)
    .map((p) => p.text);

describe("Submit attendance", { timeout: 90_000 }, () => {
  it('Confirm a member on the list who didn\'t check in gets "Submit attendance for" the event once it ends', async () => {
    const w = await world();
    w.at(JUST_BEFORE_END);
    expect(await w.todo(w.listed)).not.toContain(SUBMIT);
    w.at(AFTER_END);
    expect(await w.todo(w.listed)).toContain(SUBMIT);
  });

  it("Confirm a member who checked in, one who cancelled and one who never signed up get no Submit attendance task", async () => {
    const w = await world();
    // The task for the member who didn't check in is there, so HQ is adding them.
    expect(await w.todo(w.listed)).toContain(SUBMIT);
    for (const m of [w.checkedIn, w.cancelled, w.other]) {
      expect(await w.everything(m)).not.toContain(SUBMIT);
    }
  });

  it("Confirm the organiser, a chair and a Close events holder on the list who didn't check in get no Submit attendance task or notice", async () => {
    const w = await world();
    const closers = [w.organiser, w.chair, w.holder];
    await w.db
      .insert(w.s.eventSignUps)
      .values(closers.map((m) => ({ eventId: w.eventId, memberId: m.id })));
    await w.deliver(AFTER_END);
    // Someone on the list who can't close the event still gets both.
    expect(await w.todo(w.listed)).toContain(SUBMIT);
    expect((await w.notices()).map((n) => n.memberId)).toEqual([w.listed.id]);
    for (const m of closers) {
      expect(await w.everything(m)).not.toContain(SUBMIT);
    }
  });

  it("Confirm the Submit attendance task ticks itself off when the member submits", async () => {
    const w = await world();
    w.at("2027-03-02T19:00:00Z");
    await w.submit(w.listed);
    expect(await w.todo(w.listed)).not.toContain(SUBMIT);
    const row = (await w.done(w.listed)).find((t) => t.title === SUBMIT);
    expect(row).toMatchObject({ state: "done" });
    expect(row.doneAt).toEqual(new Date("2027-03-02T19:00:00Z"));
  });

  it("Confirm the Submit attendance task ticks itself off when the member's attendance is decided before they submit", async () => {
    const w = await world();
    w.at("2027-03-02T20:00:00Z");
    must(
      await w.closing.saveDecisions(w.db, w.as(w.holder), {
        eventId: w.eventId,
        decisions: [
          { memberId: w.listed.id, decision: "approved", drove: false },
        ],
      }),
    );
    expect(await w.todo(w.listed)).not.toContain(SUBMIT);
    const row = (await w.done(w.listed)).find((t) => t.title === SUBMIT);
    expect(row?.doneAt).toEqual(new Date("2027-03-02T20:00:00Z"));
  });

  it("Confirm checking the member in by hand after the event takes Submit attendance off To do", async () => {
    const w = await world();
    expect(await w.todo(w.listed)).toContain(SUBMIT);
    await w.checkInByHand(w.listed);
    expect(await w.todo(w.listed)).not.toContain(SUBMIT);
  });

  it("Confirm closing the event takes an unsubmitted Submit attendance task off To do", async () => {
    const w = await world();
    expect(await w.todo(w.listed)).toContain(SUBMIT);
    await w.close(w.holder);
    expect(await w.todo(w.listed)).not.toContain(SUBMIT);
  });

  it("Confirm a cancelled event gives nobody a Submit attendance or Close task, and no notice", async () => {
    // The same event, not cancelled, does give the task.
    const kept = await world();
    expect(await kept.todo(kept.listed)).toContain(SUBMIT);
    const w = await world();
    w.at(BEFORE);
    must(await w.events.cancelEvent(w.db, w.as(w.creator), { id: w.eventId }));
    await w.deliver(NEXT_DAY);
    expect(await w.everything(w.listed)).not.toContain(SUBMIT);
    expect(await w.everything(w.organiser)).not.toContain(CLOSE);
    expect(await w.notices()).toEqual([]);
  });
});

describe("The notice for Submit attendance", { timeout: 90_000 }, () => {
  it('Confirm when the event ends only the member on the list who didn\'t check in gets one "New task" notice for Submit attendance, in HQ only', async () => {
    const w = await world();
    await w.deliver(JUST_BEFORE_END);
    expect(await w.notices()).toEqual([]);
    await w.deliver(AFTER_END);
    await w.deliver(NEXT_DAY);
    const notices = await w.notices();
    expect(notices.map((n) => n.memberId)).toEqual([w.listed.id]);
    expect(textOf(notices[0])).toBe(`New task: ${SUBMIT}.`);
    expect(boldOf(notices[0])).toEqual([SUBMIT]);
    expect(notices[0].href).toBe(`/events/${w.eventId}`);
    expect(w.subjects()).toEqual([]);
  });

  it('Confirm a member who turned on email for new tasks is emailed "New task: Submit attendance for" the event', async () => {
    const w = await world();
    must(
      await w.notify.setNotificationChoice(w.db, w.as(w.listed), {
        kind: "task-added",
        channel: "email",
        on: true,
      }),
    );
    await w.deliver(AFTER_END);
    expect(w.subjects()).toEqual([`New task: ${SUBMIT}`]);
  });

  it("Confirm a member who submits, or is checked in, before the notice goes out isn't told about the task", async () => {
    // Left alone, the member is told.
    const left = await world();
    await left.deliver(AFTER_END);
    expect(await left.notices()).toHaveLength(1);
    for (const settle of ["submit", "checkInByHand"] as const) {
      const w = await world();
      w.at("2027-03-02T18:01:00Z");
      await w[settle](w.listed);
      await w.deliver(AFTER_END);
      expect(await w.notices(), settle).toEqual([]);
    }
  });

  it("Confirm moving an event later moves the Submit attendance notice to its new end", async () => {
    const w = await world();
    w.at(BEFORE);
    must(
      await w.events.updateEvent(w.db, w.as(w.creator), {
        ...w.fields,
        id: w.eventId,
        ends: "2027-03-02T15:00",
      }),
    );
    await w.deliver(AFTER_END);
    expect(await w.notices()).toEqual([]);
    await w.deliver("2027-03-02T21:16:00Z");
    expect((await w.notices()).map((n) => n.memberId)).toEqual([w.listed.id]);
  });
});

describe("Close the event", { timeout: 90_000 }, () => {
  it("Confirm the Close task reaches the organiser and chairs from the day after the event in the chapter's time zone, not before", async () => {
    const w = await world();
    for (const when of [AFTER_END, SAME_DAY_NIGHT]) {
      w.at(when);
      expect(await w.todo(w.organiser), when).not.toContain(CLOSE);
      expect(await w.todo(w.chair), when).not.toContain(CLOSE);
    }
    w.at(NEXT_DAY);
    expect(await w.todo(w.organiser)).toContain(CLOSE);
    expect(await w.todo(w.chair)).toContain(CLOSE);
  });

  it('Confirm no "New task" notice is sent for the Close task', async () => {
    const w = await world();
    await w.deliver(AFTER_END);
    await w.deliver(NEXT_DAY);
    await w.deliver("2027-03-07T18:00:00Z");
    const notices = await w.notices();
    expect(notices.map(textOf)).toEqual([`New task: ${SUBMIT}.`]);
  });

  it("Confirm with the starting setting someone with Close events has no task for another's event, and can still close it from the Closing queue", async () => {
    const w = await world();
    w.at(NEXT_DAY);
    expect(await w.todo(w.organiser)).toContain(CLOSE);
    expect(await w.everything(w.holder)).not.toContain(CLOSE);
    expect(await w.everything(w.other)).not.toContain(CLOSE);
    const { listEventsToClose } = await load("server/closing.ts");
    const { loadAccess } = await load("server/permissions/check.ts");
    const queue = await listEventsToClose(
      w.db,
      await loadAccess(w.db, w.holder.id),
    );
    expect(queue.toClose.map((e: any) => e.id)).toContain(w.eventId);
    await w.close(w.holder);
  });

  it("Confirm choosing everyone who can close the event is saved and gives them the task for events not yet closed, and choosing back takes it away", async () => {
    const w = await world();
    w.at(NEXT_DAY);
    must(await w.setting(w.officer, "everyone-who-can-close"));
    const { getChapterSettings } = await load("server/chapter-settings.ts");
    expect((await getChapterSettings(w.db)).closeTaskTo).toBe(
      "everyone-who-can-close",
    );
    for (const m of [w.organiser, w.chair, w.holder]) {
      expect(await w.todo(m)).toContain(CLOSE);
    }
    expect(await w.everything(w.other)).not.toContain(CLOSE);
    must(await w.setting(w.officer, "organiser-and-chairs"));
    expect(await w.todo(w.holder)).not.toContain(CLOSE);
    expect(await w.todo(w.organiser)).toContain(CLOSE);
  });

  it("Confirm only someone who can change chapter settings can choose who gets the Close task, and only one of the two choices", async () => {
    const w = await world();
    expect(await w.setting(w.holder, "everyone-who-can-close")).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect((await w.setting(w.officer, "everyone")).ok).toBe(false);
    const { getChapterSettings } = await load("server/chapter-settings.ts");
    expect((await getChapterSettings(w.db)).closeTaskTo).toBe(
      "organiser-and-chairs",
    );
  });

  it("Confirm closing the event from the Closing queue ticks off everyone's Close task, and reopening brings it back", async () => {
    const w = await world();
    must(await w.setting(w.officer, "everyone-who-can-close"));
    w.at(NEXT_DAY);
    await w.close(w.holder);
    for (const m of [w.organiser, w.chair, w.holder]) {
      expect(await w.todo(m)).not.toContain(CLOSE);
      const row = (await w.done(m)).find((t) => t.title === CLOSE);
      expect(row).toMatchObject({ state: "done" });
      expect(row.doneAt).toEqual(new Date(NEXT_DAY));
    }
    must(
      await w.closing.reopenEvent(w.db, w.as(w.holder), { eventId: w.eventId }),
    );
    expect(await w.todo(w.organiser)).toContain(CLOSE);
  });

  it("Confirm the Close task ticks off at the close even while the close waits for a second approval", async () => {
    const w = await world();
    await w.db
      .insert(w.s.chapterSettings)
      .values({ name: "closeNeedsApproval", value: "true" });
    w.at(NEXT_DAY);
    await w.close(w.chair);
    expect(await w.todo(w.organiser)).not.toContain(CLOSE);
    expect((await w.done(w.organiser)).map((t) => t.title)).toContain(CLOSE);
  });
});
