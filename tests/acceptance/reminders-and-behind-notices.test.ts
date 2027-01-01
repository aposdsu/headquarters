// Acceptance tests for the reminders before events and tasks and the notices
// to members who are behind, server side. There is no screen here (the event
// form's Reminder field is a browser spec). Vitest + PGlite, with Gmail faked
// (fake-google.ts) and QStash faked (fake-qstash.ts): nothing here calls real
// Gmail or QStash. Project modules are loaded with load() so a missing module
// fails only the test that needs it.
//
// The interface these tests build to (written before any code). The chapter
// is on Los Angeles time in every test, a job is run the way QStash does it
// (the real handleDeliver and the real `handlers`, with only the email
// handler pointed at the fake Gmail and the bounce check made a no-op), and
// the daily sweep is every entry of `dailyTasks`.
//
//   server/notifications/kinds.ts
//     A new setting row, id "event-reminder", group "events", right after the
//     "sign-up" row, covering the notification kind "event-reminder", with push
//     and email both on to start. Falling-behind notices use the existing
//     "behind" row (kind "falling-behind"); task reminders the existing
//     "task-due" row (kinds "task-due" and "task-overdue").
//
//   server/chapter-settings.ts, server/actions/chapter-settings.ts
//     A chapter setting `behindEmailDays`: a whole number of days from 1 to 60,
//     14 until saved. getChapterSettings(db).behindEmailDays is that number (and
//     CHAPTER_SETTING_DEFAULTS has it), and changeChapterSettings accepts it as a
//     number with the rest of its permission rules. Anything else is refused as
//     "invalid-input" on that field and nothing is saved.
//
//   server/actions/events.ts   createEvent and updateEvent
//     Both take `reminder`: "none", "evening-before", "24-hours-before" or
//     "2-hours-before". createEvent saves "evening-before" when it is left out
//     (an update that leaves it out is not tested), and refuses any other value
//     as "invalid-input" on `reminder`. Every save of an event (a new one, or
//     any change that reaches it) makes, re-times or removes that event's one
//     scheduled job: key `event-reminder:<eventId>`, kind "event-reminder",
//     payload { eventId }, run at the reminder time (a 15-minute slot, so the
//     times below sit on one):
//       "evening-before"   6:00 PM on the evening before the event's start date
//                          in the chapter's time zone, or 2 hours before the
//                          start when the start is less than 24 hours after the
//                          event's created_at (exactly 24 hours is not less)
//       "24-hours-before"  exactly 24 hours before the start
//       "2-hours-before"   exactly 2 hours before the start
//       "none"             no job at all
//     An all-day event counts from its midnight start. A reminder time that has
//     already passed when the event is saved gets no job, and a job left from
//     before is removed. An event moved, or its reminder changed, sends nothing
//     at the old time. One moved to another day after its reminder went out is
//     reminded of again before the new date; a new time on the same day never
//     reminds anyone twice, because each notification's key names the day. A repeating event's change reaches the dates it is
//     applied to (applyTo "this", "following" or "all"), like any other field,
//     and each date's job is timed from that date.
//     The handler is registered as "event-reminder" in `handlers`
//     (server/jobs/handlers.ts). When it runs, each member signed up at that
//     moment (not cancelled) gets one notification and nobody else: key
//     `event-reminder:<eventId>:<start day>:<memberId>`, category "events", kind
//     "event-reminder", icon "bell", href `/events/<eventId>`. Text, with the
//     title bold: " is tomorrow at 9:00 AM, at De Anza Cove." for a reminder the
//     evening before or 24 hours before, and " starts at 7:00 PM, in 2 hours, at
//     the Student Union." for one 2 hours before (also when the evening before
//     fell back to 2 hours). The place reads "at " and the location text as it
//     was typed ("De Anza Cove" above, "the Student Union" here, so the tests
//     type exactly that); a call link as the place reads "on Google Meet"
//     (lib/locations.ts's linkKind). Email subject "Tomorrow: <title>, 9:00 AM"
//     or "In 2 hours: <title>, 7:00 PM", sent only when the member's choice for
//     the kind has email on, and its text holds the sentence and the event's date
//     ("Fri, Feb 12"). An event that was cancelled or deleted before its time
//     sends nothing, and the job does not fail.
//
//   Tasks. Two scheduled jobs a task: `task-due:<taskId>` (kind "task-due",
//     payload { taskId }) at 9:00 AM chapter time three days before the due
//     date, and `task-overdue:<taskId>` (kind "task-overdue", payload { taskId })
//     at 9:00 AM the day after it, both timed again, under the same keys, when
//     the due date changes, even when one went out for the old date, and
//     neither made when its time has passed. Whether
//     createTask, updateTask and the dues task's saving schedule them or the daily
//     sweep does is the engineer's choice: every test that waits for a task job
//     runs the daily sweep at 6:00 AM that day first. Handlers "task-due" and
//     "task-overdue" are registered in `handlers`. Each goes to the members the
//     task's audience reaches in its term (never a removed member) who have no
//     task_completions row when it runs:
//       task-due      key `task-due:<taskId>:<due date>:<memberId>`, category "tasks", kind
//                     "task-due", icon "clock", href `/tasks/<taskId>`, text
//                     bold title + " is due in 3 days (Fri, Mar 19).", email subject
//                     "<title> is due Fri, Mar 19"
//       task-overdue  key `task-overdue:<taskId>:<due date>:<memberId>`, kind "task-overdue",
//                     icon "circle-alert", text bold title + " was due Fri, Mar
//                     19.", email subject "Overdue: <title>"
//     A task the member ticks themselves also carries actions ["mark-done"] on
//     both; the dues task (tasks.how "dues") carries none. The dues task gets
//     no "task-due" at all, because the dues reminder already says dues are
//     coming, but it does get "task-overdue", since nothing else tells a member
//     their dues are overdue while late fees are off.
//
//   The daily sweep (an entry in `dailyTasks`, no new job more often than daily
//     and no new QStash schedule). Both notices go to the members of the term
//     that includes the chapter's today (members with an account type that term,
//     never removed ones) who are behind on a requirement, as memberProgress's
//     status "behind" says:
//       weekly summary  one notification per member, listing every requirement
//         they are behind on (its name in the text), key
//         `behind-week:<termId>:<memberId>:<week start>`, kind "falling-behind",
//         icon "circle-alert", email subject mentioning "behind". A week runs
//         Sunday to Saturday in the chapter's time zone and <week start> is its
//         Sunday as yyyy-mm-dd. The first sweep of a week that finds the member
//         behind sends it; the rest of that week send nothing more. A member who
//         has caught up gets none. Never on a day in the term's first three
//         weeks (the tests use days well inside them and one well after).
//       "You're behind" email  on the sweep whose day is `behindEmailDays` days
//         before the term's last day (14 until the chapter changes it), one
//         notification a member a term: key `behind-email:<termId>:<memberId>`,
//         kind "falling-behind", email subject mentioning "behind".
//
//   Everything above is behind the "notifications" feature switch: with it off
//   at the time a job or the sweep runs, no notification is made and no email
//   is sent.
//
// Not pinned: the wording of the weekly summary and of the "You're behind"
// email beyond naming the requirements, and the category of a falling-behind
// notice.
import { readdir, readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { accountSetting } from "../support/google-accounts.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */
type Person = { id: string; email: string };

const open: { close: () => Promise<void> }[] = [];
const saved = {
  APP_SWITCHES: process.env.APP_SWITCHES,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
};
beforeEach(() => {
  delete process.env.APP_SWITCHES;
  // Unsubscribe links in the emails are signed with the secret.
  process.env.BETTER_AUTH_SECRET = "reminders-test-secret-0123456789";
  process.env.BETTER_AUTH_URL = "https://hq.example.test";
});
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const ZONE = "America/Los_Angeles";
const DELIVER = "/api/jobs/deliver";
const H = 60; // minutes in an hour

// Los Angeles is UTC-8 until the clocks move on Sun, Mar 14, then UTC-7.
// Spring 2027 runs Jan 19 (a Tuesday) to May 14.
const NOON = new Date("2027-02-10T20:00:00Z"); // Wed Feb 10, 12:00 PM
const DUE_ON = "2027-03-19"; // a Friday
// 9:00 AM on Tue, Mar 16 (3 days before) and on Sat, Mar 20 (the day after).
const THREE_DAYS = new Date("2027-03-16T16:00:00Z");
const OVERDUE = new Date("2027-03-20T16:00:00Z");

/** The time of the daily sweep, 6:00 AM chapter time, on a "yyyy-mm-dd" day. */
const sweepTime = (day: string) =>
  new Date(`${day}T${day < "2027-03-14" ? "14" : "13"}:00:00Z`);
const iso = (d: Date) => d.toISOString();

// --- reading what the code made ----------------------------------------------

const textOf = (n: Rec) =>
  (n.parts as { text: string }[]).map((p) => p.text).join("");
const boldOf = (n: Rec) =>
  (n.parts as { text: string; bold?: boolean }[])
    .filter((p) => p.bold)
    .map((p) => p.text);
const keyOf = (n: Rec) => n.key as string;

function unquote(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
  if (e === "quoted-printable") {
    const bytes: number[] = [];
    const joined = body.replace(/=\r?\n/g, "");
    for (let i = 0; i < joined.length; i++) {
      if (
        joined[i] === "=" &&
        /^[0-9A-F]{2}$/i.test(joined.slice(i + 1, i + 3))
      ) {
        bytes.push(parseInt(joined.slice(i + 1, i + 3), 16));
        i += 2;
      } else bytes.push(...Buffer.from(joined[i]!, "utf8"));
    }
    return Buffer.from(bytes).toString("utf8");
  }
  return body;
}
function splitHead(raw: string) {
  const i = raw.search(/\r?\n\r?\n/);
  return {
    head: raw.slice(0, i).replace(/\r?\n[ \t]+/g, " "),
    body: raw.slice(i).replace(/^\r?\n\r?\n/, ""),
  };
}
function headersOf(head: string) {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
const decodeWords = (v: string) =>
  v.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, k, t) =>
    k.toLowerCase() === "b"
      ? Buffer.from(t, "base64").toString("utf8")
      : unquote(t.replace(/_/g, " "), "quoted-printable"),
  );

/** What Gmail was asked to send: who to, the subject and the plain-text part. */
function readMail(rawJson: string) {
  const raw = Buffer.from(
    (JSON.parse(rawJson) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const top = splitHead(raw);
  const h = headersOf(top.head);
  let text = "";
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headersOf(p.head), p.body);
      }
    } else if (!type.startsWith("text/html")) {
      text += unquote(body, head["content-transfer-encoding"] ?? "");
    }
  };
  walk(h, top.body);
  const to = /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/.exec(h.to ?? "");
  return {
    to: (to?.[1] ?? to?.[2] ?? "").toLowerCase(),
    subject: decodeWords(h.subject ?? ""),
    text: text.replace(/[  ]/g, " "),
  };
}

const must = (r: Rec): Rec => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r;
};

// --- the world ---------------------------------------------------------------

// The first test in a worker also compiles the database template.
async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOON);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: Rec): Promise<Rec> =>
    (await db.insert(table).values(values).returning())[0];

  await db.insert(s.chapterSettings).values([
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: ZONE },
  ]);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    requirementsStartOn: "2026-08-24",
    endsOn: "2026-12-11",
  });
  for (const name of [
    "events",
    "requirements",
    "tasks",
    "dues",
    "notifications",
  ]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  const checks = await load("@root/server/features/check.ts");
  checks.clearSwitchCache();
  const actives = await insert(s.accountTypes, { name: "Actives" });

  let n = 0;
  const member = async (
    o: { type?: Rec; removed?: boolean } = {},
  ): Promise<Person> => {
    n += 1;
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
      ...(o.removed ? { removedAt: new Date(NOON) } : {}),
    });
    await acceptInvitation(db, m);
    if (o.type) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: o.type.id,
      });
    }
    return m as Person;
  };
  const members = async (count: number): Promise<Person[]> => {
    const all: Person[] = [];
    for (let i = 0; i < count; i++) all.push(await member());
    return all;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return { memberId: m.id };
  };
  const organiser = await grantedOnly("edit-all-calendars");
  const creator = await grantedOnly("create-tasks");
  const treasurer = await grantedOnly("manage-dues-and-fees");
  const settingsOfficer = await grantedOnly("change-chapter-settings");

  const eventActions = await load("@root/server/actions/events.ts");
  const tasksActions = await load("@root/server/actions/tasks.ts");
  const duesActions = await load("@root/server/actions/dues.ts");
  const chapterActions = await load("@root/server/actions/chapter-settings.ts");
  const settings = await load("@root/server/actions/notification-settings.ts");
  const routes = await load("@root/server/jobs/routes.ts");
  const jobsModule = await load("@root/server/jobs/handlers.ts");

  // Gmail is faked; so is QStash, which only signs the calls to the route.
  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  const setting = accountSetting("sending", SENDING, "1//0g-refresh-token");
  Object.assign(env, setting);
  // Pages and actions read the server's own environment.
  for (const [name, value] of Object.entries(setting)) vi.stubEnv(name, value);
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const deps = { fetch: google.fetch, sleep: async () => {}, env };
  const qstash = createFakeQstash();
  // HQ's own handlers, with the email going to the fake Gmail. Sending a batch
  // of email schedules a bounce check, which reads Gmail's failure notices;
  // these tests are about who is told, not about bounces, so it does nothing.
  // Cancelling an event queues its own email, which is not what is read here.
  // Moving one queues a notice for the people signed up, run for real (it makes
  // their "event-moved" notifications) with its one email left unsent: the real
  // sender reads HQ's Google client from the environment, which these
  // tests give only to the fake Gmail's deps, and a reminder test reads the
  // reminder emails alone.
  const real = jobsModule.handlers;
  const changed = await load("@root/server/notifications/event-changed.ts");
  const handlers = {
    ...real,
    "notification-email": (
      await load("@root/server/notifications/email.ts")
    ).createNotificationEmailHandler(deps),
    "bounce-check": async () => {},
    [(await load("@root/server/email/event-cancelled.ts"))
      .EVENT_CANCELLED_KIND]: async () => {},
    [changed.EVENT_CHANGED_KIND]: changed.sendEventChangedNotices(
      async () => {},
    ),
  };

  // -- what exists
  const notices = async (): Promise<Rec[]> =>
    ((await db.select().from(s.notifications)) as Rec[]).sort((a, b) =>
      a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
    );
  const noticesOf = async (kind: string): Promise<Rec[]> =>
    (await notices()).filter((x) => x.kind === kind);
  const sent = () =>
    google.calls
      .filter((c) => c.url === SEND && c.body)
      .map((c) => readMail(c.body!));
  const job = async (key: string): Promise<Rec | undefined> =>
    (
      (await db
        .select()
        .from(s.scheduledJob)
        .where(eq(s.scheduledJob.key, key))) as Rec[]
    )[0];
  /** When the job runs, as an ISO time, or null when there is no such job. */
  const jobTime = async (key: string): Promise<string | null> =>
    (await job(key))?.runAt.toISOString() ?? null;
  const jobsOfKind = async (kind: string): Promise<Rec[]> =>
    ((await db.select().from(s.scheduledJob)) as Rec[])
      .filter((j) => j.kind === kind)
      .sort((a, b) => a.runAt.getTime() - b.runAt.getTime());

  // -- running work, the way QStash does
  /**
   * QStash's call to the delivery route at `at`, for a job's slot when `job`
   * is given. The first call runs what is due, which queues its emails; the
   * next call sends them.
   */
  const deliver = async (at: Date, jobKey?: string) => {
    clock.pinClock(at);
    let failed = false;
    for (let call = 0; call < 2; call++) {
      const res: Response = await routes.handleDeliver(
        qstashRequest(DELIVER, jobKey ? { job: jobKey } : {}),
        { db, qstash, handlers },
      );
      failed ||= res.status !== 200;
    }
    return { failed };
  };
  /**
   * The daily sweep's own work, at `at`: every entry of `dailyTasks`. Tasks that
   * reach outside HQ fail and are ignored, and the global fetch is closed so
   * nothing leaves the process.
   */
  const sweepAt = async (at: Date) => {
    clock.pinClock(at);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("These tests reach nothing outside HQ.");
    }) as typeof fetch;
    try {
      for (const task of jobsModule.dailyTasks) {
        await task({ db, qstash: null }).catch(() => {});
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  };
  /** The sweep on a day, then the delivery that sends the emails it queued. */
  const sweepDay = async (day: string) => {
    const at = sweepTime(day);
    await sweepAt(at);
    return deliver(at);
  };
  /** A task job's slot: the sweep at 6:00 AM that day, then the call for the job. */
  const remindAt = async (at: Date, jobKey: string) => {
    await sweepAt(new Date(at.getTime() - 3 * 60 * 60 * 1000));
    return deliver(at, jobKey);
  };
  /** Forgets that a job finished, as if the delivery died before saying so. */
  const retry = (jobKey: string) =>
    t.client.query(
      "update outbox set done_at = null, done_steps = '{}' where key = $1",
      [`job:${jobKey}`],
    );
  const switchNotifications = async (state: "on" | "off") => {
    await db
      .update(s.featureSwitches)
      .set({ state: state === "on" ? "everyone" : "off" })
      .where(eq(s.featureSwitches.name, "notifications"));
    checks.clearSwitchCache();
  };

  // -- requirements, credit and who is behind
  const requirement = async (
    name: string,
    kind: string,
    target: number | null,
  ): Promise<Rec> => {
    const r = await insert(s.requirements, { name, color: "blue", kind });
    await db
      .insert(s.requirementTerms)
      .values({ requirementId: r.id, termId: term.id });
    if (target !== null) {
      await insert(s.requirementTargets, {
        requirementId: r.id,
        termId: term.id,
        accountTypeId: actives.id,
        amount: target,
      });
    }
    return r;
  };
  const credit = (r: Rec, m: Person, amount: number) =>
    insert(s.credits, {
      requirementId: r.id,
      termId: term.id,
      memberId: m.id,
      amount,
      createdAt: new Date("2027-01-20T00:00:00Z"),
    });
  /**
   * Three requirements Actives owe, and the members the sweep must tell apart.
   * Whatever the day of the term, ana is behind on Service and Chapter meetings,
   * ben only on Fundraising, and the rest on none.
   */
  const behindCast = async () => {
    const service = await requirement("Service", "hours", 100 * H);
    const meetings = await requirement("Chapter meetings", "count", 10);
    const fundraising = await requirement("Fundraising", "hours", 40 * H);
    const ana = await member({ type: actives });
    await credit(fundraising, ana, 40 * H);
    const ben = await member({ type: actives });
    await credit(service, ben, 100 * H);
    await credit(meetings, ben, 10);
    const cy = await member({ type: actives });
    await credit(service, cy, 100 * H);
    await credit(meetings, cy, 10);
    await credit(fundraising, cy, 40 * H);
    const dee = await member({ type: actives, removed: true }); // behind, but gone
    const eve = await member(); // owes nothing
    return { service, meetings, fundraising, ana, ben, cy, dee, eve };
  };
  const behindWeek = (m: Person, weekStart: string) =>
    `behind-week:${term.id}:${m.id}:${weekStart}`;
  const behindEmail = (m: Person) => `behind-email:${term.id}:${m.id}`;
  const behindNotices = async (prefix: "behind-week" | "behind-email") =>
    (await noticesOf("falling-behind")).filter((x) =>
      keyOf(x).startsWith(`${prefix}:`),
    );

  // -- events
  let eventRequirement: Rec | null = null;
  const inputs = new Map<string, Rec>();
  const eventInput = async (over: Rec = {}) => {
    eventRequirement ??= await requirement("Service", "hours", null);
    return {
      title: "Beach cleanup at Mission Bay",
      starts: "2027-02-12T09:00",
      ends: "2027-02-12T11:00",
      locations: [{ text: "De Anza Cove" }],
      attendCredit: [{ requirementId: eventRequirement.id, credit: "2h" }],
      ...over,
    };
  };
  const makeEvent = async (over: Rec = {}): Promise<string> => {
    const input = await eventInput(over);
    const made = must(await eventActions.createEvent(db, organiser, input));
    const { repeat, ...rest } = input as Rec;
    inputs.set(made.data.id, rest);
    if (repeat) {
      // Every date of a series is saved again with the fields it was made with.
      const { seriesId } = await eventRow(made.data.id);
      const dates = (await db
        .select()
        .from(s.events)
        .where(eq(s.events.seriesId, seriesId))) as Rec[];
      for (const e of dates) inputs.set(e.id, rest);
    }
    return made.data.id;
  };
  /** Saves an event again, as its form does: everything it had, with `over` changed. */
  const changeEvent = async (
    id: string,
    over: Rec = {},
    applyTo = "this",
  ): Promise<Rec> => {
    const next = { ...inputs.get(id), ...over };
    const r = must(
      await eventActions.updateEvent(db, organiser, { ...next, id, applyTo }),
    );
    inputs.set(id, next);
    return r;
  };
  const eventRow = async (id: string): Promise<Rec> =>
    (
      (await db.select().from(s.events).where(eq(s.events.id, id))) as Rec[]
    )[0]!;
  const signUp = async (eventId: string, m: Person) =>
    must(
      await eventActions.signUpForEvent(
        db,
        { memberId: m.id },
        { id: eventId },
      ),
    );
  const leave = async (eventId: string, m: Person) =>
    must(
      await eventActions.cancelEventSignUp(
        db,
        { memberId: m.id },
        { id: eventId },
      ),
    );
  const reminderKey = (eventId: string) => `event-reminder:${eventId}`;

  // -- tasks and dues
  const taskInput = (over: Rec = {}) => ({
    title: "Sign the risk waiver",
    termId: term.id,
    dueOn: DUE_ON,
    audience: { accountTypeIds: [actives.id] },
    ...over,
  });
  const madeTask = async (over: Rec = {}): Promise<string> =>
    must(await tasksActions.createTask(db, creator, taskInput(over))).data.id;
  const changeTask = async (id: string, over: Rec = {}): Promise<Rec> =>
    must(
      await tasksActions.updateTask(db, creator, {
        id,
        ...taskInput(),
        ...over,
      }),
    );
  const done = (taskId: string, m: Person) =>
    insert(s.taskCompletions, { taskId, memberId: m.id });
  const setDues = (over: Rec = {}): Promise<Rec> =>
    duesActions.setDues(db, treasurer, {
      termId: term.id,
      dueOn: DUE_ON,
      amounts: [{ accountTypeId: actives.id, amount: "85.00" }],
      ...over,
    });
  const payDues = (m: Person): Promise<Rec> =>
    duesActions.recordPayment(db, treasurer, {
      memberId: m.id,
      charge: { kind: "dues", termId: term.id },
      amount: "85.00",
      paidOn: "2027-02-10",
    });
  const duesTask = async (): Promise<Rec> =>
    ((await db.select().from(s.tasks)) as Rec[]).find((x) => x.how === "dues")!;

  return {
    client: t.client,
    s,
    db,
    clock,
    term,
    actives,
    member,
    members,
    organiser,
    settingsOfficer,
    settings,
    eventActions,
    chapterActions,
    real,
    // what exists
    notices,
    noticesOf,
    sent,
    job,
    jobTime,
    jobsOfKind,
    // running work
    deliver,
    sweepAt,
    sweepDay,
    remindAt,
    retry,
    switchNotifications,
    // behind
    requirement,
    credit,
    behindCast,
    behindWeek,
    behindEmail,
    behindNotices,
    // events
    eventInput,
    makeEvent,
    changeEvent,
    eventRow,
    signUp,
    leave,
    reminderKey,
    // tasks
    tasksActions,
    creator,
    grantedOnly,
    insert,
    madeTask,
    changeTask,
    done,
    setDues,
    payDues,
    duesTask,
  };
}
type World = Awaited<ReturnType<typeof world>>;

/** The events of a series, earliest first. */
async function datesOf(w: World, anyId: string): Promise<string[]> {
  const { seriesId } = await w.eventRow(anyId);
  return (
    (await w.db
      .select()
      .from(w.s.events)
      .where(eq(w.s.events.seriesId, seriesId))) as Rec[]
  )
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((e) => e.id as string);
}

// --- the setting row ----------------------------------------------------------

describe("The event reminder in notification settings", () => {
  it("Confirm there is an event reminder setting in the Events group, right after the sign-up row", async () => {
    const { settingFor, SETTING_KINDS } = await load(
      "@root/server/notifications/kinds.ts",
    );
    expect(settingFor("event-reminder")).toMatchObject({
      id: "event-reminder",
      group: "events",
      push: true,
      email: true,
    });
    const ids = SETTING_KINDS.map((r: Rec) => r.id);
    expect(ids.indexOf("event-reminder")).toBe(ids.indexOf("sign-up") + 1);
  });
});

// --- reminding members of an event ------------------------------------------

describe(
  "Reminding the members signed up for an event",
  { timeout: 120_000 },
  () => {
    it("Confirm an event whose reminder is the evening before reminds the members signed up at 6 PM that evening in the chapter's time zone, in HQ and by email as each member's choices say", async () => {
      const w = await world();
      const [ana, ben, , dee, eve, quiet] = await w.members(6);
      // Email off for this kind: the notification still shows in HQ.
      must(
        await w.settings.setNotificationChoice(
          w.db,
          { memberId: quiet!.id },
          { kind: "event-reminder", channel: "email", on: false },
        ),
      );

      const id = await w.makeEvent(); // the reminder is left out
      expect((await w.eventRow(id)).reminder).toBe("evening-before");
      const key = w.reminderKey(id);
      const job = await w.job(key);
      expect(job).toMatchObject({
        kind: "event-reminder",
        payload: { eventId: id },
      });
      // 6:00 PM Thu, Feb 11 for an event on Fri, Feb 12 at 9:00 AM.
      expect(iso(job!.runAt)).toBe("2027-02-12T02:00:00.000Z");

      for (const m of [ana!, ben!, dee!, quiet!]) await w.signUp(id, m);
      await w.leave(id, dee!);
      // Signed up after the job was made, and still before it runs.
      w.clock.pinClock(new Date("2027-02-11T20:00:00Z"));
      await w.signUp(id, eve!);

      const early = await w.deliver(new Date("2027-02-12T01:45:00Z"), key);
      expect(early.failed).toBe(false);
      expect(await w.noticesOf("event-reminder")).toEqual([]);
      expect(w.sent()).toEqual([]);

      const run = await w.deliver(new Date("2027-02-12T02:00:00Z"), key);
      expect(run.failed).toBe(false);
      const notices = await w.noticesOf("event-reminder");
      expect(notices.map((x) => x.memberId).sort()).toEqual(
        [ana!, ben!, eve!, quiet!].map((m) => m.id).sort(),
      );
      for (const x of notices) {
        expect(x).toMatchObject({
          category: "events",
          kind: "event-reminder",
          icon: "bell",
          href: `/events/${id}`,
          key: `event-reminder:${id}:2027-02-12:${x.memberId}`,
        });
        expect(textOf(x)).toBe(
          "Beach cleanup at Mission Bay is tomorrow at 9:00 AM, at De Anza Cove.",
        );
        expect(boldOf(x)).toEqual(["Beach cleanup at Mission Bay"]);
      }

      const mail = w.sent();
      expect(mail.map((m) => m.to).sort()).toEqual(
        [ana!, ben!, eve!].map((m) => m.email).sort(),
      );
      for (const m of mail) {
        expect(m.subject).toBe(
          "Tomorrow: Beach cleanup at Mission Bay, 9:00 AM",
        );
        expect(m.text).toContain(
          "Beach cleanup at Mission Bay is tomorrow at 9:00 AM, at De Anza Cove.",
        );
        expect(m.text).toContain("Fri, Feb 12");
      }
    });

    it("Confirm an event made less than a day ahead with the evening before chosen is reminded 2 hours before instead, and one made exactly a day ahead still gets the evening", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      // Made at noon on Feb 10: 23 hours 45 minutes ahead, and exactly 24.
      const soon = await w.makeEvent({
        title: "Trivia night",
        starts: "2027-02-11T11:45",
        ends: "2027-02-11T13:00",
        locations: [{ text: "the Student Union" }],
        reminder: "evening-before",
      });
      const day = await w.makeEvent({
        title: "Quiz night",
        starts: "2027-02-11T12:00",
        ends: "2027-02-11T13:00",
        locations: [{ text: "the Student Union" }],
        reminder: "evening-before",
      });
      for (const id of [soon, day]) await w.signUp(id, ana!);

      // 9:45 AM Thu, Feb 11 is 17:45 UTC; 6:00 PM Wed, Feb 10 is 02:00 UTC.
      expect(await w.jobTime(w.reminderKey(soon))).toBe(
        "2027-02-11T17:45:00.000Z",
      );
      expect(await w.jobTime(w.reminderKey(day))).toBe(
        "2027-02-11T02:00:00.000Z",
      );

      expect(
        (await w.deliver(new Date("2027-02-11T02:00:00Z"), w.reminderKey(day)))
          .failed,
      ).toBe(false);
      expect(
        (await w.noticesOf("event-reminder")).map((x) => textOf(x)),
      ).toEqual(["Quiz night is tomorrow at 12:00 PM, at the Student Union."]);

      expect(
        (await w.deliver(new Date("2027-02-11T17:45:00Z"), w.reminderKey(soon)))
          .failed,
      ).toBe(false);
      const notices = await w.noticesOf("event-reminder");
      const trivia = notices.find((x) => keyOf(x).includes(soon))!;
      expect(textOf(trivia)).toBe(
        "Trivia night starts at 11:45 AM, in 2 hours, at the Student Union.",
      );
      expect(w.sent().map((m) => m.subject)).toEqual([
        "Tomorrow: Quiz night, 12:00 PM",
        "In 2 hours: Trivia night, 11:45 AM",
      ]);
    });

    it("Confirm 24 hours before and 2 hours before remind at exactly those times, a call link reads as its service, and an event whose reminder is none reminds nobody", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const day = await w.makeEvent({
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
        reminder: "24-hours-before",
      });
      const two = await w.makeEvent({
        title: "Trivia night",
        starts: "2027-02-20T19:00",
        ends: "2027-02-20T21:00",
        locations: [{ text: "the Student Union" }],
        reminder: "2-hours-before",
      });
      const call = await w.makeEvent({
        title: "Game night online",
        starts: "2027-02-20T19:00",
        ends: "2027-02-20T21:00",
        locations: [{ text: "https://meet.google.com/abc-defg-hij" }],
        reminder: "2-hours-before",
      });
      const none = await w.makeEvent({
        title: "Movie night",
        starts: "2027-02-20T19:00",
        ends: "2027-02-20T21:00",
        reminder: "none",
      });
      // The default would have gone 6 PM the evening before; none has no job.
      expect(await w.job(w.reminderKey(none))).toBeUndefined();
      for (const id of [day, two, call, none]) await w.signUp(id, ana!);

      expect(await w.jobTime(w.reminderKey(day))).toBe(
        "2027-02-19T17:00:00.000Z",
      );
      for (const id of [two, call]) {
        expect(await w.jobTime(w.reminderKey(id))).toBe(
          "2027-02-21T01:00:00.000Z",
        );
      }

      await w.deliver(new Date("2027-02-19T16:45:00Z"));
      expect(await w.noticesOf("event-reminder")).toEqual([]);
      await w.deliver(new Date("2027-02-19T17:00:00Z"), w.reminderKey(day));
      expect(
        (await w.noticesOf("event-reminder")).map((x) => textOf(x)),
      ).toEqual([
        "Beach cleanup at Mission Bay is tomorrow at 9:00 AM, at De Anza Cove.",
      ]);

      // 6:00 PM Fri, Feb 19: the evening before, when the none event would
      // have been reminded had it kept the starting choice.
      await w.deliver(new Date("2027-02-20T02:00:00Z"));
      expect(await w.noticesOf("event-reminder")).toHaveLength(1);

      await w.deliver(new Date("2027-02-21T01:00:00Z"));
      const texts = (await w.noticesOf("event-reminder")).map((x) => textOf(x));
      expect(texts.sort()).toEqual(
        [
          "Beach cleanup at Mission Bay is tomorrow at 9:00 AM, at De Anza Cove.",
          "Game night online starts at 7:00 PM, in 2 hours, on Google Meet.",
          "Trivia night starts at 7:00 PM, in 2 hours, at the Student Union.",
        ].sort(),
      );
      expect(
        w
          .sent()
          .map((m) => m.subject)
          .sort(),
      ).toEqual(
        [
          "Tomorrow: Beach cleanup at Mission Bay, 9:00 AM",
          "In 2 hours: Game night online, 7:00 PM",
          "In 2 hours: Trivia night, 7:00 PM",
        ].sort(),
      );
    });

    it("Confirm an all-day event is reminded from its midnight start, and the evening before follows the chapter's clock across a daylight saving change", async () => {
      const w = await world();
      const allDay = (over: Rec) =>
        w.makeEvent({
          starts: "2027-03-05T00:00",
          ends: "2027-03-05T00:00",
          allDay: true,
          ...over,
        });
      const evening = await allDay({ title: "Evening one" });
      const dayBefore = await allDay({
        title: "Day one",
        reminder: "24-hours-before",
      });
      const twoHours = await allDay({
        title: "Two one",
        reminder: "2-hours-before",
      });
      // Tomorrow, from a clock at noon: 12 hours after made, counted from midnight.
      const tomorrow = await allDay({
        title: "Tomorrow one",
        starts: "2027-02-11T00:00",
        ends: "2027-02-11T00:00",
        reminder: "evening-before",
      });
      // Mon, Mar 15 at 9:00 AM: the evening before is Sun, Mar 14 at 6:00 PM,
      // after the clocks moved that morning.
      const clocks = await w.makeEvent({
        title: "Clocks one",
        starts: "2027-03-15T09:00",
        ends: "2027-03-15T10:00",
      });

      const at = async (id: string) => await w.jobTime(w.reminderKey(id));
      // 6:00 PM Mar 4, midnight Mar 4 and 10:00 PM Mar 4 in UTC-8.
      expect(await at(evening)).toBe("2027-03-05T02:00:00.000Z");
      expect(await at(dayBefore)).toBe("2027-03-04T08:00:00.000Z");
      expect(await at(twoHours)).toBe("2027-03-05T06:00:00.000Z");
      // 10:00 PM Wed, Feb 10: 2 hours before Thursday's midnight.
      expect(await at(tomorrow)).toBe("2027-02-11T06:00:00.000Z");
      // 6:00 PM in UTC-7.
      expect(await at(clocks)).toBe("2027-03-15T01:00:00.000Z");
    });

    it("Confirm a reminder time that has already passed when the event is saved gets no job, so nothing is sent late", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      // Made at noon for 8:00 AM tomorrow: 24 hours before was this morning.
      const early = await w.makeEvent({
        title: "Early bird",
        starts: "2027-02-11T08:00",
        ends: "2027-02-11T09:00",
        reminder: "24-hours-before",
      });
      await w.signUp(early, ana!);
      expect(await w.job(w.reminderKey(early))).toBeUndefined();
      expect((await w.eventRow(early)).reminder).toBe("24-hours-before");

      // Made at 7:00 PM for 8:00 PM tomorrow: 25 hours ahead, so the evening
      // before is 6:00 PM today, which has gone.
      w.clock.pinClock(new Date("2027-02-11T03:00:00Z"));
      const late = await w.makeEvent({
        title: "Late planner",
        starts: "2027-02-11T20:00",
        ends: "2027-02-11T21:00",
        reminder: "evening-before",
      });
      await w.signUp(late, ana!);
      expect(await w.job(w.reminderKey(late))).toBeUndefined();

      // The same clock does make a job for a time still ahead.
      const ahead = await w.makeEvent({
        title: "Control",
        starts: "2027-02-12T20:00",
        ends: "2027-02-12T21:00",
        reminder: "2-hours-before",
      });
      expect(await w.jobTime(w.reminderKey(ahead))).toBe(
        "2027-02-13T02:00:00.000Z",
      );

      const run = await w.deliver(new Date("2027-02-12T00:00:00Z"));
      expect(run.failed).toBe(false);
      expect(await w.noticesOf("event-reminder")).toEqual([]);
      expect(w.sent()).toEqual([]);
    });

    it("Confirm each choice is saved on the event it was made or changed on, a new event with none given gets the evening before, and an unknown choice is refused", async () => {
      const w = await world();
      for (const reminder of [
        "none",
        "evening-before",
        "24-hours-before",
        "2-hours-before",
      ]) {
        const id = await w.makeEvent({ reminder });
        expect((await w.eventRow(id)).reminder).toBe(reminder);
      }
      const plain = await w.makeEvent({ title: "Plain" });
      expect((await w.eventRow(plain)).reminder).toBe("evening-before");

      await w.changeEvent(plain, { reminder: "24-hours-before" });
      expect((await w.eventRow(plain)).reminder).toBe("24-hours-before");
      await w.changeEvent(plain, { reminder: "none" });
      expect((await w.eventRow(plain)).reminder).toBe("none");

      const before = (await w.db.select().from(w.s.events)).length;
      const bad = await w.eventActions.createEvent(
        w.db,
        w.organiser,
        await w.eventInput({ reminder: "weekly" }),
      );
      expect(bad).toMatchObject({ ok: false, error: "invalid-input" });
      expect(Object.keys(bad.fieldErrors)).toEqual(["reminder"]);
      expect((await w.db.select().from(w.s.events)).length).toBe(before);
      const badChange = await w.eventActions.updateEvent(w.db, w.organiser, {
        ...(await w.eventInput({ reminder: "weekly" })),
        id: plain,
        applyTo: "this",
      });
      expect(badChange).toMatchObject({ ok: false, error: "invalid-input" });
      expect((await w.eventRow(plain)).reminder).toBe("none");
    });

    it("Confirm moving an event times its reminder again and nothing goes at the old time, and the reminder follows the new date", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const id = await w.makeEvent({
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
      });
      await w.signUp(id, ana!);
      expect(await w.jobTime(w.reminderKey(id))).toBe(
        "2027-02-20T02:00:00.000Z",
      );

      await w.changeEvent(id, {
        starts: "2027-02-24T10:00",
        ends: "2027-02-24T12:00",
      });
      // One job, moved: 6:00 PM Tue, Feb 23.
      const jobs = await w.jobsOfKind("event-reminder");
      expect(jobs.map((j) => [j.key, iso(j.runAt)])).toEqual([
        [w.reminderKey(id), "2027-02-24T02:00:00.000Z"],
      ]);

      const old = await w.deliver(
        new Date("2027-02-20T02:00:00Z"),
        w.reminderKey(id),
      );
      expect(old.failed).toBe(false);
      expect(await w.noticesOf("event-reminder")).toEqual([]);
      expect(w.sent()).toEqual([]);

      const moved = await w.deliver(
        new Date("2027-02-24T02:00:00Z"),
        w.reminderKey(id),
      );
      expect(moved.failed).toBe(false);
      const [notice, ...rest] = await w.noticesOf("event-reminder");
      expect(rest).toEqual([]);
      expect(textOf(notice!)).toBe(
        "Beach cleanup at Mission Bay is tomorrow at 10:00 AM, at De Anza Cove.",
      );
    });

    it("Confirm an event postponed after its reminder went out is reminded of again before its new date, once each time", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const id = await w.makeEvent({
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
      });
      await w.signUp(id, ana!);
      const key = w.reminderKey(id);
      await w.deliver(new Date("2027-02-20T02:00:00Z"), key);
      expect(await w.noticesOf("event-reminder")).toHaveLength(1);

      // That night it's put off to Sat, Feb 27.
      w.clock.pinClock(new Date("2027-02-20T05:00:00Z"));
      await w.changeEvent(id, {
        starts: "2027-02-27T10:00",
        ends: "2027-02-27T12:00",
      });
      expect(await w.jobTime(key)).toBe("2027-02-27T02:00:00.000Z");
      expect(await w.noticesOf("event-reminder")).toHaveLength(1);

      await w.deliver(new Date("2027-02-27T02:00:00Z"), key);
      await w.deliver(new Date("2027-02-27T02:15:00Z"), key);
      expect((await w.noticesOf("event-reminder")).map(textOf)).toEqual([
        "Beach cleanup at Mission Bay is tomorrow at 9:00 AM, at De Anza Cove.",
        "Beach cleanup at Mission Bay is tomorrow at 10:00 AM, at De Anza Cove.",
      ]);
      expect(
        w
          .sent()
          .filter((m) => m.subject.startsWith("Tomorrow:"))
          .map((m) => m.subject),
      ).toEqual([
        "Tomorrow: Beach cleanup at Mission Bay, 9:00 AM",
        "Tomorrow: Beach cleanup at Mission Bay, 10:00 AM",
      ]);
    });

    it("Confirm a later time on the same day reminds nobody twice, and still reaches someone who signed up since", async () => {
      const w = await world();
      const [ana, ben] = await w.members(2);
      const id = await w.makeEvent({
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
      });
      await w.signUp(id, ana!);
      const key = w.reminderKey(id);
      await w.deliver(new Date("2027-02-20T02:00:00Z"), key);

      w.clock.pinClock(new Date("2027-02-20T05:00:00Z"));
      await w.signUp(id, ben!);
      await w.changeEvent(id, {
        starts: "2027-02-20T15:00",
        ends: "2027-02-20T17:00",
        reminder: "2-hours-before",
      });
      await w.deliver(new Date("2027-02-20T21:00:00Z"), key);
      expect(
        (await w.noticesOf("event-reminder")).map((x) => x.memberId).sort(),
      ).toEqual([ana!.id, ben!.id].sort());
    });

    it("Confirm a reminder still on its way when its event is postponed goes before the new date instead, and still goes when the change leaves it no later time", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const put = async (title: string) => {
        const id = await w.makeEvent({
          title,
          starts: "2027-02-20T09:00",
          ends: "2027-02-20T11:00",
        });
        await w.signUp(id, ana!);
        // Its slot came, and its delivery hasn't got through yet.
        const key = w.reminderKey(id);
        await w.db
          .update(w.s.scheduledJob)
          .set({ queuedAt: new Date("2027-02-20T02:00:00Z") })
          .where(eq(w.s.scheduledJob.key, key));
        await w.insert(w.s.outbox, {
          key: `job:${key}`,
          kind: "event-reminder",
          payload: { eventId: id },
        });
        return id;
      };
      const postponed = await put("Postponed run");
      const later = await put("Later run");
      w.clock.pinClock(new Date("2027-02-20T02:01:00Z"));
      await w.changeEvent(postponed, {
        starts: "2027-02-27T09:00",
        ends: "2027-02-27T11:00",
      });
      await w.changeEvent(later, {
        starts: "2027-02-20T10:00",
        ends: "2027-02-20T12:00",
      });

      await w.deliver(new Date("2027-02-20T02:05:00Z"));
      expect((await w.noticesOf("event-reminder")).map(textOf)).toEqual([
        "Later run is tomorrow at 10:00 AM, at De Anza Cove.",
      ]);
      await w.deliver(new Date("2027-02-27T02:00:00Z"));
      expect((await w.noticesOf("event-reminder")).map(textOf).sort()).toEqual([
        "Later run is tomorrow at 10:00 AM, at De Anza Cove.",
        "Postponed run is tomorrow at 9:00 AM, at De Anza Cove.",
      ]);
    });

    it("Confirm changing an event's reminder times it again, none takes the job away, and nothing goes at the old time", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const sooner = await w.makeEvent({
        title: "Changed one",
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
      });
      const off = await w.makeEvent({
        title: "Switched off",
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
      });
      for (const id of [sooner, off]) await w.signUp(id, ana!);

      await w.changeEvent(sooner, { reminder: "2-hours-before" });
      await w.changeEvent(off, { reminder: "none" });
      // 7:00 AM Sat, Feb 20, and no job at all.
      expect(await w.jobTime(w.reminderKey(sooner))).toBe(
        "2027-02-20T15:00:00.000Z",
      );
      expect(await w.job(w.reminderKey(off))).toBeUndefined();

      // The evening before is the old time for both.
      const old = await w.deliver(new Date("2027-02-20T02:00:00Z"));
      expect(old.failed).toBe(false);
      expect(await w.noticesOf("event-reminder")).toEqual([]);

      await w.deliver(new Date("2027-02-20T15:00:00Z"), w.reminderKey(sooner));
      const notices = await w.noticesOf("event-reminder");
      expect(notices.map((x) => textOf(x))).toEqual([
        "Changed one starts at 9:00 AM, in 2 hours, at De Anza Cove.",
      ]);
    });

    it("Confirm moving an event so that its new reminder time has already passed takes its reminder away, and nothing is sent at all", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const id = await w.makeEvent({
        starts: "2027-02-20T09:00",
        ends: "2027-02-20T11:00",
      });
      await w.signUp(id, ana!);
      expect(await w.job(w.reminderKey(id))).toBeDefined();

      // Today at 1:00 PM, an hour from now: 2 hours before was 11:00 AM.
      await w.changeEvent(id, {
        starts: "2027-02-10T13:00",
        ends: "2027-02-10T14:00",
      });
      expect(await w.job(w.reminderKey(id))).toBeUndefined();

      for (const at of ["2027-02-10T20:30:00Z", "2027-02-20T02:00:00Z"]) {
        expect((await w.deliver(new Date(at))).failed).toBe(false);
      }
      expect(await w.noticesOf("event-reminder")).toEqual([]);
      expect(w.sent()).toEqual([]);
    });

    it("Confirm changing a repeating event's reminder applies to this date, this and following dates, or all of them, and each date is timed from its own start", async () => {
      const w = await world();
      const first = await w.makeEvent({
        starts: "2027-02-16T09:00",
        ends: "2027-02-16T11:00",
        repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 4 } },
      });
      const dates = await datesOf(w, first);
      expect(dates).toHaveLength(4);
      const day = ["2027-02-16", "2027-02-23", "2027-03-02", "2027-03-09"];
      const shape = async () => {
        const out: [string, string | null][] = [];
        for (const id of dates) {
          const j = await w.job(w.reminderKey(id));
          out.push([(await w.eventRow(id)).reminder, j ? iso(j.runAt) : null]);
        }
        return out;
      };
      // Each date's evening before is 6:00 PM on the Monday, UTC-8 all the way.
      expect(await shape()).toEqual(
        day.map((d) => ["evening-before", `${d}T02:00:00.000Z`]),
      );
      // Each date after the first carries the same fields, moved to its date.
      const edit = (index: number, over: Rec, applyTo: string) =>
        w.changeEvent(
          dates[index]!,
          {
            starts: `${day[index]}T09:00`,
            ends: `${day[index]}T11:00`,
            ...over,
          },
          applyTo,
        );

      await edit(1, { reminder: "2-hours-before" }, "this");
      expect(await shape()).toEqual([
        ["evening-before", "2027-02-16T02:00:00.000Z"],
        ["2-hours-before", "2027-02-23T15:00:00.000Z"],
        ["evening-before", "2027-03-02T02:00:00.000Z"],
        ["evening-before", "2027-03-09T02:00:00.000Z"],
      ]);

      await edit(2, { reminder: "24-hours-before" }, "following");
      expect(await shape()).toEqual([
        ["evening-before", "2027-02-16T02:00:00.000Z"],
        ["2-hours-before", "2027-02-23T15:00:00.000Z"],
        ["24-hours-before", "2027-03-01T17:00:00.000Z"],
        ["24-hours-before", "2027-03-08T17:00:00.000Z"],
      ]);

      await edit(0, { reminder: "none" }, "all");
      expect(await shape()).toEqual(dates.map(() => ["none", null]));
    });

    it("Confirm an event cancelled or deleted before its reminder time sends nothing, and the job does not fail", async () => {
      const w = await world();
      const [ana] = await w.members(1);
      const cancelled = await w.makeEvent({ title: "Cancelled run" });
      const deleted = await w.makeEvent({ title: "Deleted run" });
      const kept = await w.makeEvent({ title: "Kept run" });
      for (const id of [cancelled, deleted, kept]) await w.signUp(id, ana!);

      must(
        await w.eventActions.cancelEvent(w.db, w.organiser, {
          id: cancelled,
          applyTo: "this",
          message: "Rain.",
        }),
      );
      must(
        await w.eventActions.cancelEvent(w.db, w.organiser, {
          id: deleted,
          applyTo: "this",
          message: "Rain.",
        }),
      );
      must(
        await w.eventActions.deleteEvent(w.db, w.organiser, {
          id: deleted,
          applyTo: "this",
        }),
      );

      const run = await w.deliver(new Date("2027-02-12T02:00:00Z"));
      expect(run.failed).toBe(false);
      // Only the event that still stands is reminded of.
      expect((await w.noticesOf("event-reminder")).map(textOf)).toEqual([
        "Kept run is tomorrow at 9:00 AM, at De Anza Cove.",
      ]);
      // A deleted event tells its members it was deleted; no reminder goes for it.
      expect(
        w
          .sent()
          .filter((m) => /^(Tomorrow|In 2 hours):/.test(m.subject))
          .map((m) => m.subject),
      ).toEqual(["Tomorrow: Kept run, 9:00 AM"]);
    });
  },
);

// --- reminding members about a task ------------------------------------------

describe(
  "Reminding members about a task before it is due and when it is overdue",
  { timeout: 120_000 },
  () => {
    it("Confirm 3 days before a task is due, at 9:00 AM chapter time, each member it reaches who hasn't done it is reminded in HQ and by email", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const ben = await w.member({ type: w.actives }); // already did it
      const dee = await w.member({ type: w.actives }); // does it before the reminder
      await w.member({ type: w.actives, removed: true });
      await w.member(); // the task isn't for them
      const id = await w.madeTask();
      await w.done(id, ben);
      await w.done(id, dee);

      await w.sweepAt(new Date("2027-03-16T13:00:00Z"));
      expect(await w.jobTime(`task-due:${id}`)).toBe(iso(THREE_DAYS));
      expect(await w.job(`task-due:${id}`)).toMatchObject({
        kind: "task-due",
        payload: { taskId: id },
      });
      expect(await w.jobTime(`task-overdue:${id}`)).toBe(iso(OVERDUE));
      expect(await w.job(`task-overdue:${id}`)).toMatchObject({
        kind: "task-overdue",
        payload: { taskId: id },
      });

      const early = await w.deliver(new Date("2027-03-16T15:45:00Z"));
      expect(early.failed).toBe(false);
      expect(await w.noticesOf("task-due")).toEqual([]);

      const run = await w.deliver(THREE_DAYS, `task-due:${id}`);
      expect(run.failed).toBe(false);
      const [notice, ...rest] = await w.noticesOf("task-due");
      expect(rest).toEqual([]);
      expect(notice).toMatchObject({
        memberId: ana.id,
        key: `task-due:${id}:${DUE_ON}:${ana.id}`,
        category: "tasks",
        kind: "task-due",
        icon: "clock",
        href: `/tasks/${id}`,
        actions: ["mark-done"],
      });
      expect(textOf(notice!)).toBe(
        "Sign the risk waiver is due in 3 days (Fri, Mar 19).",
      );
      expect(boldOf(notice!)).toEqual(["Sign the risk waiver"]);
      expect(w.sent().map((m) => [m.to, m.subject])).toEqual([
        [ana.email, "Sign the risk waiver is due Fri, Mar 19"],
      ]);
    });

    it("Confirm marking a task done on its page uses up the button on the member's reminders about it, and marking it not done gives it back", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const ben = await w.member({ type: w.actives });
      const id = await w.madeTask();
      expect((await w.remindAt(THREE_DAYS, `task-due:${id}`)).failed).toBe(
        false,
      );
      expect((await w.remindAt(OVERDUE, `task-overdue:${id}`)).failed).toBe(
        false,
      );
      const used = async (m: { id: string }) =>
        Object.fromEntries(
          (await w.notices())
            .filter((x) => x.memberId === m.id && x.href === `/tasks/${id}`)
            .map((x) => [x.kind, x.actionDone]),
        );
      const all = (value: string | null) => ({
        "task-added": value,
        "task-due": value,
        "task-overdue": value,
      });
      expect(await used(ana)).toEqual(all(null));

      const { markTaskDone, markTaskNotDone } = await load(
        "@root/server/actions/tasks.ts",
      );
      const actor = { memberId: ana.id };
      expect(await markTaskDone(w.db, actor, { id })).toMatchObject({
        ok: true,
      });
      expect(await used(ana)).toEqual(all("mark-done"));
      expect(await used(ben)).toEqual(all(null));

      expect(await markTaskNotDone(w.db, actor, { id })).toMatchObject({
        ok: true,
      });
      expect(await used(ana)).toEqual(all(null));
    });

    it("Confirm changing a task members tick off themselves into a form task takes the button off everyone's rows about it, used or not, and off no other task's", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "form-builder",
        state: "everyone",
      });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      const ana = await w.member({ type: w.actives }); // uses a button
      const ben = await w.member({ type: w.actives }); // uses none
      const id = await w.madeTask();
      const other = await w.madeTask({ title: "Another task" });
      expect((await w.remindAt(THREE_DAYS, `task-due:${id}`)).failed).toBe(
        false,
      );
      expect((await w.remindAt(OVERDUE, `task-overdue:${id}`)).failed).toBe(
        false,
      );
      const rowsAbout = async (taskId: string) =>
        (await w.notices()).filter((x) => x.href === `/tasks/${taskId}`);
      const buttons = (rows: Rec[]) =>
        rows.map((x) => ({
          memberId: x.memberId,
          kind: x.kind,
          actions: x.actions,
          actionDone: x.actionDone,
        }));
      const added = (await rowsAbout(id)).find(
        (x) => x.memberId === ana.id && x.kind === "task-added",
      )!;
      const { actOnNotification } = await load(
        "@root/server/actions/notifications.ts",
      );
      expect(
        await actOnNotification(
          w.db,
          { memberId: ana.id },
          { id: added.id, action: "mark-done" },
        ),
      ).toMatchObject({ ok: true });
      const before = await rowsAbout(id);
      expect(new Set(before.map((x) => x.memberId))).toEqual(
        new Set([ana.id, ben.id]),
      );
      // The other task is due the same day, so its reminders have gone out
      // too: one row of each kind for each member, and no more.
      const untouched = buttons(await rowsAbout(other));
      const each = (rows: { memberId: unknown; kind: unknown }[]) =>
        rows.map((x) => `${x.memberId} ${x.kind}`).sort();
      expect(each(untouched)).toEqual(
        each(
          [ana, ben].flatMap((m) =>
            ["task-added", "task-due", "task-overdue"].map((kind) => ({
              memberId: m.id,
              kind,
            })),
          ),
        ),
      );
      for (const row of untouched) {
        expect(row.actions, `${row.kind}`).toEqual(["mark-done"]);
      }

      await w.changeTask(id, { how: "form" });

      expect(buttons(await rowsAbout(id))).toEqual(
        buttons(before).map((x) => ({ ...x, actions: [], actionDone: null })),
      );
      expect(buttons(await rowsAbout(other))).toEqual(untouched);
    });

    /** A task for these members, each with its new-task row and due-soon reminder. */
    async function remindedOf(
      w: Awaited<ReturnType<typeof world>>,
      members: { id: string }[],
    ) {
      const id = await w.madeTask({
        audience: { memberIds: members.map((m) => m.id) },
      });
      expect((await w.remindAt(THREE_DAYS, `task-due:${id}`)).failed).toBe(
        false,
      );
      return id;
    }
    const rowsOf = async (
      w: Awaited<ReturnType<typeof world>>,
      taskId: string,
      m: { id: string },
    ) =>
      Object.fromEntries(
        (await w.notices())
          .filter((x) => x.memberId === m.id && x.href === `/tasks/${taskId}`)
          .map((x) => [x.kind, { actions: x.actions, done: x.actionDone }]),
      );
    const both = (actions: string[], done: string | null) => ({
      "task-added": { actions, done },
      "task-due": { actions, done },
    });
    const ready = both(["mark-done"], null);
    const used = both(["mark-done"], "mark-done");
    const none = both([], null);

    const press = async (
      w: Awaited<ReturnType<typeof world>>,
      taskId: string,
      m: { id: string },
      kind: string,
      as: { id: string } = m,
    ) => {
      const { actOnNotification } = await load(
        "@root/server/actions/notifications.ts",
      );
      const row = (await w.notices()).find(
        (x) =>
          x.memberId === m.id &&
          x.kind === kind &&
          x.href === `/tasks/${taskId}`,
      )!;
      return actOnNotification(
        w.db,
        { memberId: as.id },
        { id: row.id, action: "mark-done" },
      );
    };
    /** Everything a press could change. */
    const state = async (w: Awaited<ReturnType<typeof world>>) => ({
      rows: (await w.notices()).map((x) => [x.id, x.actions, x.actionDone]),
      done: (await w.db.select().from(w.s.taskCompletions)) as Rec[],
      audits: ((await w.db.select().from(w.s.auditLog)) as Rec[]).length,
    });

    it("Confirm pressing Mark as done on one row about a task uses up the others, and pressing one of them, or the same one again, answers ok and changes nothing", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const ben = await w.member({ type: w.actives });
      const id = await remindedOf(w, [ana, ben]);

      expect(await press(w, id, ana, "task-added")).toMatchObject({ ok: true });
      expect(await rowsOf(w, id, ana)).toEqual(used);
      expect(await rowsOf(w, id, ben)).toEqual(ready);

      const after = await state(w);
      for (const kind of ["task-due", "task-added"]) {
        expect(await press(w, id, ana, kind), kind).toMatchObject({ ok: true });
        expect(await state(w), kind).toEqual(after);
      }
      // Someone else's row is still refused, used or not.
      expect(await press(w, id, ana, "task-added", ben)).toMatchObject({
        ok: false,
      });
      expect(await state(w)).toEqual(after);
    });

    it("Confirm a task marked done on its page leaves its rows' buttons answering ok and changing nothing", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const id = await remindedOf(w, [ana]);
      expect(
        await w.tasksActions.markTaskDone(w.db, { memberId: ana.id }, { id }),
      ).toMatchObject({ ok: true });
      expect(await rowsOf(w, id, ana)).toEqual(used);

      const after = await state(w);
      for (const kind of ["task-added", "task-due"]) {
        expect(await press(w, id, ana, kind), kind).toMatchObject({ ok: true });
        expect(await state(w), kind).toEqual(after);
      }
    });

    it("Confirm deleting a task takes the button off every row about it, used or not, and off no other task's", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives }); // does it
      const ben = await w.member({ type: w.actives });
      const id = await remindedOf(w, [ana, ben]);
      const other = await w.madeTask({
        title: "Another task",
        audience: { memberIds: [ana.id] },
      });
      expect(await press(w, id, ana, "task-added")).toMatchObject({ ok: true });

      expect(
        await w.tasksActions.deleteTask(w.db, w.creator, { id }),
      ).toMatchObject({ ok: true });

      expect(await rowsOf(w, id, ana)).toEqual(none);
      expect(await rowsOf(w, id, ben)).toEqual(none);
      expect(await rowsOf(w, other, ana)).toEqual({
        "task-added": { actions: ["mark-done"], done: null },
      });
    });

    it("Confirm changing who a task is for takes the button off the members it no longer reaches, and gives it back to one added again as used or ready by whether they have done it", async () => {
      const w = await world();
      const [ana, ben, cy, dee] = [
        await w.member({ type: w.actives }), // does it, dropped
        await w.member({ type: w.actives }), // hasn't, dropped
        await w.member({ type: w.actives }), // does it, stays
        await w.member({ type: w.actives }), // hasn't, stays
      ];
      const id = await remindedOf(w, [ana, ben, cy, dee]);
      for (const m of [ana, cy]) {
        expect(await press(w, id, m, "task-added")).toMatchObject({ ok: true });
      }
      const all = async () => ({
        ana: await rowsOf(w, id, ana),
        ben: await rowsOf(w, id, ben),
        cy: await rowsOf(w, id, cy),
        dee: await rowsOf(w, id, dee),
      });

      await w.changeTask(id, { audience: { memberIds: [cy.id, dee.id] } });
      expect(await all()).toEqual({
        ana: none,
        ben: none,
        cy: used,
        dee: ready,
      });

      await w.changeTask(id, {
        audience: { memberIds: [ana.id, ben.id, cy.id, dee.id] },
      });
      expect(await all()).toEqual({
        ana: used,
        ben: ready,
        cy: used,
        dee: ready,
      });
      expect(await press(w, id, ben, "task-due")).toMatchObject({ ok: true });
      expect(await rowsOf(w, id, ben)).toEqual(used);
    });

    it("Confirm a task changed to a form task and back to one members tick off has its buttons again, ready to press", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "form-builder",
        state: "everyone",
      });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      const ana = await w.member({ type: w.actives }); // had ticked it
      const ben = await w.member({ type: w.actives });
      const id = await remindedOf(w, [ana, ben]);
      expect(await press(w, id, ana, "task-added")).toMatchObject({ ok: true });
      const audience = { memberIds: [ana.id, ben.id] };

      await w.changeTask(id, { audience, how: "form" });
      expect(await rowsOf(w, id, ana)).toEqual(none);
      expect(await rowsOf(w, id, ben)).toEqual(none);

      // A tick doesn't count once the task is a form, so neither has done it.
      await w.changeTask(id, { audience, how: "tick" });
      expect(await rowsOf(w, id, ana)).toEqual(ready);
      expect(await rowsOf(w, id, ben)).toEqual(ready);
    });

    /** A task for every member of the account type, with another left alone. */
    async function twoTasks() {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const ben = await w.member({ type: w.actives });
      const audience = { accountTypeIds: [w.actives.id] };
      const id = await w.madeTask({ audience });
      expect((await w.remindAt(THREE_DAYS, `task-due:${id}`)).failed).toBe(
        false,
      );
      const other = await w.madeTask({
        title: "Another task",
        audience: { memberIds: [ana.id, ben.id] },
      });
      return { w, ana, ben, id, other, audience };
    }
    /**
     * Pressing either of Ana's rows about the task answers why it can't be
     * done, ticks and records nothing, and leaves her no button for it.
     */
    async function expectGone(
      { w, ana, ben, id, other }: Awaited<ReturnType<typeof twoTasks>>,
      reason: string,
    ) {
      const before = await state(w);
      const others = async () => [
        await rowsOf(w, id, ben),
        await rowsOf(w, other, ana),
      ];
      const kept = await others();
      for (const kind of ["task-due", "task-added"]) {
        expect(await press(w, id, ana, kind), kind).toMatchObject({
          ok: true,
          data: { gone: reason },
        });
        expect(await rowsOf(w, id, ana), kind).toEqual(none);
      }
      const after = await state(w);
      expect(after.done).toEqual(before.done);
      expect(after.audits).toBe(before.audits);
      expect(await others()).toEqual(kept);
    }

    it("Confirm pressing Mark as done for a task that isn't the member's anymore, their account type having changed, says so and takes their buttons away", async () => {
      const t = await twoTasks();
      const { eq } = await load("drizzle-orm");
      await t.w.db
        .delete(t.w.s.memberAccountTypes)
        .where(eq(t.w.s.memberAccountTypes.memberId, t.ana.id));
      await expectGone(t, "not-for-you");
    });

    it("Confirm pressing Mark as done for a task that has closed says so and takes the member's buttons away", async () => {
      const t = await twoTasks();
      t.w.clock.pinClock(new Date("2027-06-01T15:00:00Z"));
      await expectGone(t, "closed");
    });

    it("Confirm a button pressed from a page loaded before the task was deleted answers that it was deleted", async () => {
      const t = await twoTasks();
      expect(
        await t.w.tasksActions.deleteTask(t.w.db, t.w.creator, { id: t.id }),
      ).toMatchObject({ ok: true });
      // Deleting already took everyone's buttons, so Ben has none to keep.
      await expectGone(t, "deleted");
    });

    it("Confirm a button pressed from a page loaded before the task stopped reaching the member answers that it isn't for them", async () => {
      const t = await twoTasks();
      await t.w.changeTask(t.id, { audience: { memberIds: [t.ben.id] } });
      await expectGone(t, "not-for-you");
    });

    it("Confirm a button pressed from a page loaded before the task became a form task answers that it changed", async () => {
      const t = await twoTasks();
      await t.w.insert(t.w.s.featureSwitches, {
        name: "form-builder",
        state: "everyone",
      });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      await t.w.changeTask(t.id, { audience: t.audience, how: "form" });
      await expectGone(t, "changed");
    });

    it("Confirm a used button stays Marked as done after its task closes, and pressing it still answers ok without saying it's gone", async () => {
      const t = await twoTasks();
      expect(await press(t.w, t.id, t.ana, "task-added")).toMatchObject({
        ok: true,
      });
      t.w.clock.pinClock(new Date("2027-06-01T15:00:00Z"));
      const before = await state(t.w);
      for (const kind of ["task-added", "task-due"]) {
        const r = await press(t.w, t.id, t.ana, kind);
        expect(r, kind).toMatchObject({ ok: true });
        expect(r.data?.gone, kind).toBeUndefined();
        expect(await rowsOf(t.w, t.id, t.ana), kind).toEqual(used);
      }
      expect(await state(t.w)).toEqual(before);
    });

    it("Confirm the day after a task is due, members who still haven't done it are told it is overdue, once, and members who did it since are not", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives }); // never does it
      const ben = await w.member({ type: w.actives }); // does it after the reminder
      const id = await w.madeTask();

      expect((await w.remindAt(THREE_DAYS, `task-due:${id}`)).failed).toBe(
        false,
      );
      expect(
        (await w.noticesOf("task-due")).map((x) => x.memberId).sort(),
      ).toEqual([ana.id, ben.id].sort());
      await w.done(id, ben);

      expect((await w.remindAt(OVERDUE, `task-overdue:${id}`)).failed).toBe(
        false,
      );
      const [notice, ...rest] = await w.noticesOf("task-overdue");
      expect(rest).toEqual([]);
      expect(notice).toMatchObject({
        memberId: ana.id,
        key: `task-overdue:${id}:${DUE_ON}:${ana.id}`,
        category: "tasks",
        kind: "task-overdue",
        icon: "circle-alert",
        href: `/tasks/${id}`,
        actions: ["mark-done"],
      });
      expect(textOf(notice!)).toBe("Sign the risk waiver was due Fri, Mar 19.");
      expect(boldOf(notice!)).toEqual(["Sign the risk waiver"]);
      expect(
        w
          .sent()
          .filter((m) => m.subject.startsWith("Overdue"))
          .map((m) => [m.to, m.subject]),
      ).toEqual([[ana.email, "Overdue: Sign the risk waiver"]]);
    });

    it("Confirm a member whose form is waiting for approval is reminded of nothing, and one whose form was sent back is reminded again", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "form-builder",
        state: "everyone",
      });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      const waits = await w.member({ type: w.actives });
      const sentBack = await w.member({ type: w.actives });
      const unsent = await w.member({ type: w.actives });
      const reviewer = await w.grantedOnly("approve-form-answers");
      const id = await w.madeTask({ how: "form" });
      const ok = (r: Rec) => {
        expect(r.ok, JSON.stringify(r)).toBe(true);
        return r;
      };
      ok(
        await w.tasksActions.saveForm(w.db, w.creator, {
          taskId: id,
          questions: [{ kind: "short", label: "Full name", required: true }],
        }),
      );
      const [question] = await w.db.select().from(w.s.taskQuestions);
      for (const m of [waits, sentBack]) {
        ok(
          await w.tasksActions.submitForm(
            w.db,
            { memberId: m.id },
            { taskId: id, answers: { [question.id]: "Test" } },
          ),
        );
      }
      const toldOf = async (kind: string) =>
        (await w.noticesOf(kind)).map((x) => x.memberId).sort();

      expect((await w.remindAt(THREE_DAYS, `task-due:${id}`)).failed).toBe(
        false,
      );
      expect(await toldOf("task-due")).toEqual([unsent.id]);

      ok(
        await w.tasksActions.sendBackSubmission(w.db, reviewer, {
          taskId: id,
          memberId: sentBack.id,
          note: "Sign page 2.",
        }),
      );
      expect((await w.remindAt(OVERDUE, `task-overdue:${id}`)).failed).toBe(
        false,
      );
      expect(await toldOf("task-overdue")).toEqual(
        [sentBack.id, unsent.id].sort(),
      );
      expect(
        w
          .sent()
          .filter((m) => m.subject.startsWith("Overdue"))
          .map((m) => m.to)
          .sort(),
      ).toEqual([sentBack.email, unsent.email].sort());
    });

    it("Confirm the dues task gets no 3 day reminder, only the notice that it is overdue, and not for a member whose dues are paid", async () => {
      const w = await world();
      const jordan = await w.member({ type: w.actives }); // owes
      const riley = await w.member({ type: w.actives }); // paid
      must(await w.setDues());
      const task = await w.duesTask();
      // A real payment: the daily sweep reopens a dues task nothing covers.
      must(await w.payDues(riley));
      // An ordinary task, so the 3 day reminder is seen to go to someone.
      const other = await w.madeTask({ title: "Sign the risk waiver" });

      expect((await w.remindAt(THREE_DAYS, `task-due:${other}`)).failed).toBe(
        false,
      );
      // Only the ordinary task is reminded of: nothing for the dues task.
      expect((await w.noticesOf("task-due")).map(keyOf)).toEqual(
        [jordan, riley]
          .map((m) => `task-due:${other}:${DUE_ON}:${m.id}`)
          .sort(),
      );

      expect(
        (await w.remindAt(OVERDUE, `task-overdue:${task.id}`)).failed,
      ).toBe(false);
      const overdue = (await w.noticesOf("task-overdue")).filter((x) =>
        keyOf(x).startsWith(`task-overdue:${task.id}:`),
      );
      expect(overdue).toHaveLength(1);
      expect(overdue[0]).toMatchObject({
        memberId: jordan.id,
        key: `task-overdue:${task.id}:${DUE_ON}:${jordan.id}`,
        kind: "task-overdue",
        href: `/tasks/${task.id}`,
        actions: [],
      });
      expect(textOf(overdue[0]!)).toBe(
        "Pay Spring 2027 dues was due Fri, Mar 19.",
      );
    });

    it("Confirm a task made too late for its 3 day reminder gets none, and still gets the overdue notice", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      // Made on Feb 10 and due Fri, Feb 12: 3 days before was Feb 9.
      const id = await w.madeTask({ dueOn: "2027-02-12" });

      const run = await w.remindAt(
        new Date("2027-02-13T17:00:00Z"),
        `task-overdue:${id}`,
      );
      expect(run.failed).toBe(false);
      expect(await w.noticesOf("task-due")).toEqual([]);
      expect(
        (await w.noticesOf("task-overdue")).map((x) => x.memberId),
      ).toEqual([ana.id]);
    });

    it("Confirm moving a task's due date moves its reminders with it, and nothing goes at the old times", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const id = await w.madeTask();
      await w.changeTask(id, { dueOn: "2027-03-26" });

      // The old 3 day and overdue slots, then the new ones.
      for (const [at, key] of [
        [THREE_DAYS, `task-due:${id}`],
        [OVERDUE, `task-overdue:${id}`],
      ] as const) {
        expect((await w.remindAt(at, key)).failed).toBe(false);
      }
      expect(await w.noticesOf("task-due")).toEqual([]);
      expect(await w.noticesOf("task-overdue")).toEqual([]);

      expect(
        (await w.remindAt(new Date("2027-03-23T16:00:00Z"), `task-due:${id}`))
          .failed,
      ).toBe(false);
      const [due] = await w.noticesOf("task-due");
      expect(due).toMatchObject({ memberId: ana.id });
      expect(textOf(due!)).toBe(
        "Sign the risk waiver is due in 3 days (Fri, Mar 26).",
      );

      expect(
        (
          await w.remindAt(
            new Date("2027-03-27T16:00:00Z"),
            `task-overdue:${id}`,
          )
        ).failed,
      ).toBe(false);
      const [overdue] = await w.noticesOf("task-overdue");
      expect(textOf(overdue!)).toBe(
        "Sign the risk waiver was due Fri, Mar 26.",
      );
    });

    it("Confirm a task whose due date is put off after its reminder and its overdue notice went out gets both again for the new date, and saving it with the same date sends neither again", async () => {
      const w = await world();
      await w.member({ type: w.actives });
      const id = await w.madeTask();
      await w.remindAt(THREE_DAYS, `task-due:${id}`);
      await w.remindAt(OVERDUE, `task-overdue:${id}`);
      await w.changeTask(id, { title: "Sign the waiver" });
      await w.remindAt(new Date("2027-03-21T16:00:00Z"), `task-overdue:${id}`);
      expect(await w.noticesOf("task-due")).toHaveLength(1);
      expect(await w.noticesOf("task-overdue")).toHaveLength(1);

      await w.changeTask(id, { dueOn: "2027-03-26" });
      expect(await w.jobTime(`task-due:${id}`)).toBe(
        "2027-03-23T16:00:00.000Z",
      );
      await w.remindAt(new Date("2027-03-23T16:00:00Z"), `task-due:${id}`);
      await w.remindAt(new Date("2027-03-27T16:00:00Z"), `task-overdue:${id}`);
      expect((await w.noticesOf("task-due")).map(textOf)).toEqual([
        "Sign the risk waiver is due in 3 days (Fri, Mar 19).",
        "Sign the risk waiver is due in 3 days (Fri, Mar 26).",
      ]);
      expect((await w.noticesOf("task-overdue")).map(textOf)).toEqual([
        "Sign the risk waiver was due Fri, Mar 19.",
        "Sign the risk waiver was due Fri, Mar 26.",
      ]);
    });
  },
);

// --- members who are behind -------------------------------------------------

describe("Telling members they are behind", { timeout: 120_000 }, () => {
  it("Confirm the sweep sends each member who is behind one notification listing every requirement they are behind on, and none to members on pace, who owe nothing or have left", async () => {
    const w = await world();
    const { ana, ben, cy, dee, eve } = await w.behindCast();

    // Wed, Feb 17: the week began Sun, Feb 14.
    expect((await w.sweepDay("2027-02-17")).failed).toBe(false);
    const notices = await w.noticesOf("falling-behind");
    expect(notices.map(keyOf)).toEqual(
      [ana, ben].map((m) => w.behindWeek(m, "2027-02-14")).sort(),
    );
    for (const x of notices) {
      expect(x).toMatchObject({ kind: "falling-behind", icon: "circle-alert" });
    }
    const forAna = textOf(notices.find((x) => x.memberId === ana.id)!);
    expect(forAna).toContain("Service");
    expect(forAna).toContain("Chapter meetings");
    expect(forAna).not.toContain("Fundraising");
    const forBen = textOf(notices.find((x) => x.memberId === ben.id)!);
    expect(forBen).toContain("Fundraising");
    expect(forBen).not.toContain("Service");
    expect(forBen).not.toContain("Chapter meetings");
    for (const left of [cy, dee, eve]) {
      expect(notices.filter((x) => x.memberId === left.id)).toEqual([]);
    }

    // The emails go with them, one each.
    expect(
      w
        .sent()
        .map((m) => m.to)
        .sort(),
    ).toEqual([ana, ben].map((m) => m.email).sort());
    for (const m of w.sent()) expect(m.subject).toMatch(/behind/i);
  });

  it("Confirm a member who is still behind gets one summary every week, with only what they are still behind on, and none once they have caught up", async () => {
    const w = await world();
    const { service, meetings, fundraising, ana, ben } = await w.behindCast();
    const countFor = async (m: Person) =>
      (await w.behindNotices("behind-week")).filter((x) => x.memberId === m.id)
        .length;

    await w.sweepDay("2027-02-17");
    // Later in the same week, the same members are still behind: nothing more.
    await w.sweepDay("2027-02-19");
    expect(await countFor(ana)).toBe(1);
    expect(await countFor(ben)).toBe(1);

    // Ana makes up her service, so only the meetings remain.
    await w.credit(service, ana, 100 * H);
    // Mon, Feb 22: a new week began Sun, Feb 21.
    await w.sweepDay("2027-02-22");
    await w.sweepDay("2027-02-24");
    const second = (await w.behindNotices("behind-week")).filter(
      (x) => x.memberId === ana.id,
    );
    expect(second.map(keyOf).sort()).toEqual(
      ["2027-02-14", "2027-02-21"].map((d) => w.behindWeek(ana, d)),
    );
    const latest = textOf(
      second.find((x) => keyOf(x) === w.behindWeek(ana, "2027-02-21"))!,
    );
    expect(latest).toContain("Chapter meetings");
    expect(latest).not.toContain("Service");
    expect(await countFor(ben)).toBe(2);

    // Both catch up: no summary the weeks after.
    await w.credit(meetings, ana, 10);
    await w.credit(fundraising, ben, 40 * H);
    await w.sweepDay("2027-03-01");
    await w.sweepDay("2027-03-08");
    expect(await countFor(ana)).toBe(2);
    expect(await countFor(ben)).toBe(2);
  });

  it("Confirm no summary goes in the first three weeks of the term, and the first goes after them", async () => {
    const w = await world();
    const { ana, ben } = await w.behindCast();

    // The first day of the term, then the second and the third week.
    for (const day of ["2027-01-19", "2027-01-26", "2027-02-03"]) {
      expect((await w.sweepDay(day)).failed).toBe(false);
    }
    expect(await w.noticesOf("falling-behind")).toEqual([]);
    expect(w.sent()).toEqual([]);

    // Fri, Feb 12: the week began Sun, Feb 7.
    await w.sweepDay("2027-02-12");
    expect((await w.noticesOf("falling-behind")).map(keyOf)).toEqual(
      [ana, ben].map((m) => w.behindWeek(m, "2027-02-07")).sort(),
    );
  });

  it('Confirm a member who is behind gets one "You\'re behind" email 14 days before the term ends, and none on another day or a second time', async () => {
    const w = await world();
    const { ana, ben, cy, dee, eve } = await w.behindCast();

    // Mon, Apr 26: the week's summary goes now, so the day's email stands alone.
    await w.sweepDay("2027-04-26");
    const mailBefore = w.sent().length;
    // The term ends Fri, May 14. Thu, Apr 29 is 15 days before.
    await w.sweepDay("2027-04-29");
    expect(await w.behindNotices("behind-email")).toEqual([]);

    // Fri, Apr 30 is 14 days before.
    expect((await w.sweepDay("2027-04-30")).failed).toBe(false);
    const emails = await w.behindNotices("behind-email");
    expect(emails.map(keyOf)).toEqual(
      [ana, ben].map((m) => w.behindEmail(m)).sort(),
    );
    for (const x of emails) {
      expect(x).toMatchObject({ kind: "falling-behind" });
      expect(textOf(x).length).toBeGreaterThan(0);
    }
    for (const left of [cy, dee, eve]) {
      expect(emails.filter((x) => x.memberId === left.id)).toEqual([]);
    }
    const mail = w.sent().slice(mailBefore);
    expect(mail.map((m) => m.to).sort()).toEqual(
      [ana, ben].map((m) => m.email).sort(),
    );
    for (const m of mail) expect(m.subject).toMatch(/behind/i);

    // The days after: still behind, but already told. Those are new weeks, so
    // their summaries still go; only the "You're behind" email must not repeat.
    const emailsOf = (ns: Rec[]) =>
      w
        .sent()
        .filter((m) =>
          ns.some((x) => m.text.includes(`/notifications/open/${x.id}`)),
        );
    expect(emailsOf(emails)).toHaveLength(2);
    await w.sweepDay("2027-05-03");
    await w.sweepDay("2027-05-10");
    const told = await w.behindNotices("behind-email");
    expect(told.map((x) => x.id).sort()).toEqual(
      emails.map((x) => x.id).sort(),
    );
    expect(emailsOf(told)).toHaveLength(2);
  });

  it("Confirm the weekly summary and the \"You're behind\" email both open the member's own Requirements page", async () => {
    const w = await world();
    const { ana, ben } = await w.behindCast();

    // 14 days before the term ends, so both kinds of notice go.
    await w.sweepDay("2027-04-30");
    for (const kind of ["behind-week", "behind-email"] as const) {
      const made = await w.behindNotices(kind);
      expect(made.map((x) => x.memberId).sort(), kind).toEqual(
        [ana.id, ben.id].sort(),
      );
      expect(
        made.map((x) => x.href),
        kind,
      ).toEqual(["/tasks", "/tasks"]);
    }
  });

  it("Confirm a member whose hours waiting to be counted bring them to what's needed by now gets neither notice", async () => {
    const w = await world();
    const service = await w.requirement("Service", "hours", 20 * H);
    // About 17h 30m is needed 14 days before the end. Both have 16h counted.
    const ana = await w.member({ type: w.actives });
    const ben = await w.member({ type: w.actives });
    await w.credit(service, ana, 16 * H);
    await w.credit(service, ben, 16 * H);
    // Ana signed up for a 2h event that has since ended and isn't closed.
    const eventId = await w.makeEvent({
      attendCredit: [{ requirementId: service.id, credit: "2h" }],
    });
    await w.signUp(eventId, ana);

    await w.sweepDay("2027-04-30");
    expect((await w.noticesOf("falling-behind")).map(keyOf).sort()).toEqual(
      [w.behindEmail(ben), w.behindWeek(ben, "2027-04-25")].sort(),
    );
    // She may get the event's own reminder, but no email about being behind.
    expect(
      w.sent().filter((m) => m.to === ana.email && /behind/i.test(m.subject)),
    ).toEqual([]);
    // Her own row still goes by what's counted.
    const { memberProgress } = await load("@root/server/progress.ts");
    const rows = await memberProgress(w.db, {
      memberId: ana.id,
      termId: w.term.id,
    });
    expect(rows.find((r: Rec) => r.requirementId === service.id)).toMatchObject(
      { term: 16 * H, waiting: 2 * H, status: "behind" },
    );
  });

  it("Confirm a percentage requirement the member can't meet is named only once a later meeting that counts is scheduled or two weeks or less are left", async () => {
    const CANT =
      "You can't meet Meetings this term. Ask an officer what you can do.";
    /** Four missed meetings; ana is also behind on Service, ben isn't. */
    const cast = async () => {
      const w = await world();
      const service = await w.requirement("Service", "hours", 100 * H);
      const meetings = await w.requirement("Meetings", "percentage", 75);
      const ana = await w.member({ type: w.actives });
      const ben = await w.member({ type: w.actives });
      await w.credit(service, ben, 100 * H);
      const meeting = async (day: string, closed: boolean) => {
        const startsAt = new Date(`${day}T20:00:00Z`);
        const at = closed ? startsAt : null;
        const [e] = await w.db
          .insert(w.s.events)
          .values({
            title: "Weekly sit-down",
            startsAt,
            endsAt: new Date(startsAt.getTime() + 3_600_000),
            closedAt: at,
            closeApprovedAt: at,
          })
          .returning();
        await w.db.insert(w.s.eventCredits).values({
          eventId: e.id,
          kind: "attending",
          position: 0,
          requirementId: meetings.id,
          amount: 1,
        });
      };
      for (const day of ["25", "26", "27", "28"]) {
        await meeting(`2027-01-${day}`, true);
      }
      const textFor = async (key: string) => {
        const notice = (await w.noticesOf("falling-behind")).find(
          (x) => keyOf(x) === key,
        );
        expect(notice, key).toBeDefined();
        return textOf(notice!);
      };
      return { ...w, ana, ben, meeting, textFor };
    };

    // 21 days before the end, so both kinds of notice go, with nothing more
    // scheduled that counts: more meetings may still be.
    const early = await cast();
    must(
      await early.chapterActions.changeChapterSettings(
        early.db,
        early.settingsOfficer,
        { behindEmailDays: 21 },
      ),
    );
    await early.sweepDay("2027-04-23");
    expect((await early.noticesOf("falling-behind")).map(keyOf).sort()).toEqual(
      [
        early.behindEmail(early.ana),
        early.behindWeek(early.ana, "2027-04-18"),
      ].sort(),
    );
    for (const x of await early.noticesOf("falling-behind")) {
      expect(textOf(x)).toContain("Service");
      expect(textOf(x)).not.toContain("Meetings");
    }
    expect(early.sent().filter((m) => m.text.includes("Meetings"))).toEqual([]);

    // A later meeting is scheduled, and attending it wouldn't be enough.
    await early.meeting("2027-05-05", false);
    await early.sweepDay("2027-04-26");
    const anas = await early.textFor(early.behindWeek(early.ana, "2027-04-25"));
    expect(anas).toContain(CANT);
    expect(anas).toContain("Service");
    expect(
      await early.textFor(early.behindWeek(early.ben, "2027-04-25")),
    ).toContain(CANT);

    // Two weeks left and still nothing scheduled: both notices name it.
    const late = await cast();
    await late.sweepDay("2027-04-30");
    for (const key of [
      late.behindWeek(late.ana, "2027-04-25"),
      late.behindEmail(late.ana),
    ]) {
      const text = await late.textFor(key);
      expect(text, key).toContain(CANT);
      expect(text, key).toContain("Service");
    }
    for (const key of [
      late.behindWeek(late.ben, "2027-04-25"),
      late.behindEmail(late.ben),
    ]) {
      expect(await late.textFor(key), key).toContain(CANT);
    }
  });

  /**
   * Four meetings missed and one still to come, so 75% is out of reach: ben is
   * behind on nothing else, ana also on Service.
   */
  async function outOfReach() {
    const w = await world();
    const service = await w.requirement("Service", "hours", 100 * H);
    const meetings = await w.requirement("Meetings", "percentage", 75);
    const ana = await w.member({ type: w.actives });
    const ben = await w.member({ type: w.actives });
    await w.credit(service, ben, 100 * H);
    for (const day of [
      "2027-01-25",
      "2027-01-26",
      "2027-01-27",
      "2027-01-28",
      "2027-05-05",
    ]) {
      const startsAt = new Date(`${day}T20:00:00Z`);
      const closed = day < "2027-02" ? startsAt : null;
      const [e] = await w.db
        .insert(w.s.events)
        .values({
          title: "Weekly sit-down",
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          closedAt: closed,
          closeApprovedAt: closed,
        })
        .returning();
      await w.db.insert(w.s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position: 0,
        requirementId: meetings.id,
        amount: 1,
      });
    }
    /** The subjects sent to a member since the first `from` emails. */
    const subjects = (m: Person, from = 0) =>
      w
        .sent()
        .slice(from)
        .filter((x) => x.to === m.email)
        .map((x) => x.subject);
    return { ...w, ana, ben, subjects };
  }

  it("Confirm the subjects name a requirement the member can't meet only when there's nothing they're still just behind on", async () => {
    const w = await outOfReach();

    await w.sweepDay("2027-04-26");
    expect(w.subjects(w.ben)).toEqual(["You can't meet Meetings this term"]);
    expect(w.subjects(w.ana)).toEqual(["You're behind on Service"]);

    // 14 days before the end, in the same week, so this email goes alone.
    const before = w.sent().length;
    await w.sweepDay("2027-04-30");
    expect(w.subjects(w.ben, before)).toEqual([
      "You can't meet Meetings, and Spring 2027 ends in 14 days",
    ]);
    expect(w.subjects(w.ana, before)).toEqual([
      "You're behind, and Spring 2027 ends in 14 days",
    ]);
  });

  it("Confirm an end-of-term email about only what can't be met, sent on a later day than it was made, counts the days again", async () => {
    const w = await outOfReach();
    await w.sweepDay("2027-04-26");
    const before = w.sent().length;

    await w.sweepAt(sweepTime("2027-04-30"));
    await w.deliver(new Date("2027-05-02T19:00:00Z"));

    expect(w.subjects(w.ben, before)).toContain(
      "You can't meet Meetings, and Spring 2027 ends in 12 days",
    );
  });

  /** Meetings requiring 75%, and a way to add one with who attended it. */
  async function percentageCast() {
    const w = await world();
    const meetings = await w.requirement("Meetings", "percentage", 75);
    const meeting = async (
      day: string,
      { closed = false, attended = [] as Person[], signedUp = [] as Person[] },
    ) => {
      const startsAt = new Date(`${day}T20:00:00Z`);
      const at = closed ? startsAt : null;
      const [e] = await w.db
        .insert(w.s.events)
        .values({
          title: "Weekly sit-down",
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          closedAt: at,
          closeApprovedAt: at,
        })
        .returning();
      await w.db.insert(w.s.eventCredits).values({
        eventId: e.id,
        kind: "attending",
        position: 0,
        requirementId: meetings.id,
        amount: 1,
      });
      for (const m of attended) {
        await w.db
          .insert(w.s.eventAttendanceDecisions)
          .values({ eventId: e.id, memberId: m.id, decision: "approved" });
      }
      for (const m of signedUp) {
        await w.db
          .insert(w.s.eventSignUps)
          .values({ eventId: e.id, memberId: m.id });
      }
    };
    /** Eight more, after the day the notices go. */
    const stillToCome = async () => {
      for (let day = 3; day <= 10; day++) {
        await meeting(`2027-05-${String(day).padStart(2, "0")}`, {});
      }
    };
    const toldBy = async (prefix: "behind-week" | "behind-email") =>
      (await w.behindNotices(prefix)).map((x) => x.memberId).sort();
    return { ...w, meeting, stillToCome, toldBy };
  }

  it('Confirm the weekly summary and the "You\'re behind" email go to a member under a percentage over the meetings held so far, not to one at or above it', async () => {
    const w = await percentageCast();
    const all = await w.member({ type: w.actives });
    const at = await w.member({ type: w.actives });
    const under = await w.member({ type: w.actives });
    // Of the 4 held: all of them, 3 (the required 75%) and 2.
    for (const [i, day] of ["25", "26", "27", "28"].entries()) {
      await w.meeting(`2027-01-${day}`, {
        closed: true,
        attended: [all, ...(i < 3 ? [at] : []), ...(i < 2 ? [under] : [])],
      });
    }
    await w.stillToCome();

    // 14 days before the end, so both kinds of notice go.
    await w.sweepDay("2027-04-30");

    expect(await w.toldBy("behind-week")).toEqual([under.id]);
    expect(await w.toldBy("behind-email")).toEqual([under.id]);
    const mail = w.sent().filter((m) => /behind/i.test(m.subject));
    expect([...new Set(mail.map((m) => m.to))]).toEqual([under.email]);
  });

  it("Confirm nobody is told they're behind on a percentage before the first meeting is done", async () => {
    const w = await percentageCast();
    await w.member({ type: w.actives });
    await w.stillToCome();

    await w.sweepDay("2027-04-30");

    expect(await w.noticesOf("falling-behind")).toEqual([]);
  });

  it("Confirm meetings waiting to be counted that bring a member to the percentage of those held keep both notices from them", async () => {
    const w = await percentageCast();
    const enough = await w.member({ type: w.actives });
    const short = await w.member({ type: w.actives });
    // Each went to 1 of the 2 held.
    await w.meeting("2027-01-25", { closed: true, attended: [enough, short] });
    await w.meeting("2027-01-26", { closed: true });
    // Over and not closed. Counting them, one has 3 of 4 (75%) and the other,
    // signed up for only one, 2 of 3.
    await w.meeting("2027-04-27", { signedUp: [enough, short] });
    await w.meeting("2027-04-28", { signedUp: [enough] });
    await w.stillToCome();

    await w.sweepDay("2027-04-30");

    expect(await w.toldBy("behind-week")).toEqual([short.id]);
    expect(await w.toldBy("behind-email")).toEqual([short.id]);
    // The row still goes by what's counted.
    const { memberProgress } = await load("@root/server/progress.ts");
    const [row] = await memberProgress(w.db, {
      memberId: enough.id,
      termId: w.term.id,
    });
    expect(row).toMatchObject({ term: 1, waiting: 2, status: "behind" });
  });

  it("Confirm the chapter's number of days is saved, applies from then on, and the email goes that many days before the term ends", async () => {
    const w = await world();
    const { ana, ben } = await w.behindCast();
    const { getChapterSettings } = await load(
      "@root/server/chapter-settings.ts",
    );

    // Mon, Apr 19: this week's summary goes first.
    await w.sweepDay("2027-04-19");
    const mailBefore = w.sent().length;
    // Fri, Apr 23 is 21 days before the end: not yet, with the starting 14.
    await w.sweepDay("2027-04-23");
    expect(await w.behindNotices("behind-email")).toEqual([]);

    must(
      await w.chapterActions.changeChapterSettings(w.db, w.settingsOfficer, {
        behindEmailDays: 21,
      }),
    );
    expect((await getChapterSettings(w.db)).behindEmailDays).toBe(21);

    await w.sweepDay("2027-04-23");
    expect((await w.behindNotices("behind-email")).map(keyOf)).toEqual(
      [ana, ben].map((m) => w.behindEmail(m)).sort(),
    );
    expect(
      w
        .sent()
        .slice(mailBefore)
        .map((m) => m.to)
        .sort(),
    ).toEqual([ana, ben].map((m) => m.email).sort());

    // 14 days before is no second email: they were told.
    await w.sweepDay("2027-04-30");
    expect((await w.behindNotices("behind-email")).length).toBe(2);
  });

  it("Confirm changing the chapter settings accepts the number of days, starts at 14, and refuses anything but a whole number from 1 to 60 or a member without the permission", async () => {
    const w = await world();
    const { getChapterSettings, CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );
    expect(CHAPTER_SETTING_DEFAULTS.behindEmailDays).toBe(14);
    expect((await getChapterSettings(w.db)).behindEmailDays).toBe(14);

    for (const days of [1, 21, 60]) {
      must(
        await w.chapterActions.changeChapterSettings(w.db, w.settingsOfficer, {
          behindEmailDays: days,
        }),
      );
      expect((await getChapterSettings(w.db)).behindEmailDays).toBe(days);
    }

    for (const days of [0, 61, -3, 2.5, "soon"]) {
      const bad = await w.chapterActions.changeChapterSettings(
        w.db,
        w.settingsOfficer,
        { behindEmailDays: days },
      );
      expect(bad, String(days)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(Object.keys(bad.fieldErrors)).toEqual(["behindEmailDays"]);
    }
    expect((await getChapterSettings(w.db)).behindEmailDays).toBe(60);

    const [plain] = await w.members(1);
    expect(
      await w.chapterActions.changeChapterSettings(
        w.db,
        { memberId: plain!.id },
        { behindEmailDays: 7 },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
    expect((await getChapterSettings(w.db)).behindEmailDays).toBe(60);
  });
});

// --- retries, the switch and the daily sweep -----------------------------------

describe(
  "Reminders sent once, behind the notifications switch",
  { timeout: 120_000 },
  () => {
    it("Confirm a reminder job that runs again, as a retry, notifies and emails nobody twice, for events and for tasks", async () => {
      const w = await world();
      const ana = await w.member({ type: w.actives });
      const event = await w.makeEvent();
      await w.signUp(event, ana);
      const task = await w.madeTask();

      const jobs: [Date, string, string][] = [
        [
          new Date("2027-02-12T02:00:00Z"),
          w.reminderKey(event),
          "event-reminder",
        ],
        [THREE_DAYS, `task-due:${task}`, "task-due"],
        [OVERDUE, `task-overdue:${task}`, "task-overdue"],
      ];
      for (const [at, key, kind] of jobs) {
        expect((await w.remindAt(at, key)).failed).toBe(false);
        expect(await w.noticesOf(kind), key).toHaveLength(1);
        const mailed = w.sent().length;
        expect(mailed, key).toBeGreaterThan(0);

        await w.retry(key);
        expect((await w.deliver(at, key)).failed).toBe(false);
        expect(await w.noticesOf(kind), key).toHaveLength(1);
        expect(w.sent().length, key).toBe(mailed);
      }
    });

    it('Confirm the daily sweep run again sends the summary and the "You\'re behind" email to nobody twice', async () => {
      const w = await world();
      const { ana, ben } = await w.behindCast();

      await w.sweepDay("2027-04-30");
      const weekly = await w.behindNotices("behind-week");
      const email = await w.behindNotices("behind-email");
      expect(weekly.map((x) => x.memberId).sort()).toEqual(
        [ana, ben].map((m) => m.id).sort(),
      );
      expect(email.map((x) => x.memberId).sort()).toEqual(
        [ana, ben].map((m) => m.id).sort(),
      );
      const mailed = w.sent().length;
      expect(mailed).toBeGreaterThan(0);

      await w.sweepDay("2027-04-30");
      await w.sweepDay("2027-04-30");
      expect((await w.noticesOf("falling-behind")).map(keyOf)).toEqual(
        [...weekly, ...email].map(keyOf).sort(),
      );
      expect(w.sent().length).toBe(mailed);
    });

    it("Confirm with the notifications switch off no reminder, summary or email is made or sent, and the same sweep sends once it is on", async () => {
      const w = await world();
      const { ana, ben } = await w.behindCast();
      const event = await w.makeEvent();
      await w.signUp(event, ana);
      const task = await w.madeTask();

      await w.switchNotifications("off");
      for (const [at, key] of [
        [new Date("2027-02-12T02:00:00Z"), w.reminderKey(event)],
        [THREE_DAYS, `task-due:${task}`],
        [OVERDUE, `task-overdue:${task}`],
      ] as const) {
        expect((await w.remindAt(at, key)).failed).toBe(false);
      }
      await w.sweepDay("2027-04-30");

      const kinds = [
        "event-reminder",
        "task-due",
        "task-overdue",
        "falling-behind",
      ];
      for (const kind of kinds) {
        expect(await w.noticesOf(kind), kind).toEqual([]);
      }
      expect(w.sent()).toEqual([]);

      await w.switchNotifications("on");
      await w.sweepDay("2027-04-30");
      expect(
        (await w.behindNotices("behind-week")).map((x) => x.memberId).sort(),
      ).toEqual([ana, ben].map((m) => m.id).sort());
      expect((await w.behindNotices("behind-email")).length).toBe(2);
    });
  },
);

describe("Where the new work runs", () => {
  it("Confirm the reminder jobs are registered handlers, and the sweep adds no QStash schedule of its own", async () => {
    const { handlers, dailyTasks } = await load(
      "@root/server/jobs/handlers.ts",
    );
    for (const kind of ["event-reminder", "task-due", "task-overdue"]) {
      expect(typeof handlers[kind], kind).toBe("function");
    }
    expect(dailyTasks.length).toBeGreaterThan(0);

    // QStash schedules are made in one place, for the one daily sweep.
    const root = new URL("../../server/", import.meta.url);
    // server/mocks/ stands in for outside services, so it is not HQ's own code.
    const files = (await readdir(root, { recursive: true })).filter(
      (f) => f.endsWith(".ts") && !/^mocks[\\/]/.test(f),
    );
    const naming: string[] = [];
    for (const file of files) {
      if (/scheduleId/.test(await readFile(new URL(file, root), "utf8"))) {
        naming.push(file.replaceAll("\\", "/"));
      }
    }
    expect(naming.sort()).toEqual(["jobs/qstash.ts", "jobs/sweep-schedule.ts"]);
  });
});
