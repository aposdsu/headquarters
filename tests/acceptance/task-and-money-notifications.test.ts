// Acceptance tests for the notifications about tasks and money, server side.
// There is no screen. Vitest + PGlite, with Gmail faked (fake-google.ts) and
// QStash faked (fake-qstash.ts): nothing here calls real Gmail or QStash.
// Project modules are loaded with load() so a missing module fails only the
// test that needs it.
//
// The interface these tests build to (written before any code):
//
//   server/task-notices.ts
//     notifyTaskAdded(tx, { id, title, dueOn, how }, memberIds: string[])
//       For each member, sendNotification(tx, { key: `task-added:<task id>:<member id>`,
//       memberId, category: "tasks", kind: "task-added", icon: "list-checks",
//       href: `/tasks/<task id>`, email: { subject: "New task: <title>" },
//       text: "New task: " + bold <title> + ", due Fri, Mar 19." }) with the due
//       date as "EEE, MMM d". It sends nothing for a task whose `how` is "dues" or
//       "transition": HQ adds those itself and something else already tells the
//       member (the dues reminder, the handover). It sends for "tick" and "form".
//       A "tick" task's notice also carries actions ["mark-done"]; a "form"
//       task's carries none.
//   A row with that button, new task or reminder, keeps in step with the member's
//   task: once they mark it done, by the row's button or on the task's page
//   (markTaskDone), their rows about it read as used (actionDone "mark-done");
//   markTaskNotDone gives the button back. Nobody else's rows, and no other
//   task's, change.
//   When a "tick" task is changed to a "form" task (updateTask), the button could
//   only be refused, so every member's rows about it lose it, used or not
//   (actions [], actionDone null).
//       Whether an email is queued is sendNotification's business: it asks the
//       member's choice for task-added (email off to start). Senders never look
//       at choices themselves.
//   server/actions/tasks.ts
//     createTask: after it saves, notifyTaskAdded for every member the task's
//       audience reaches in the task's term (reachedMembers, so never removed
//       members). The same id sent twice notifies each member once.
//     updateTask: notifyTaskAdded only for the members the new audience reaches
//       that the old one didn't. Members reached before and after get nothing
//       new, dropped members get nothing, a member added, removed and added
//       again is not told twice (same key). Changing only the title or the due
//       date notifies nobody.
//   HQ's own to-dos ("Submit attendance", "Close this event") are not rows in
//   tasks. A task-added notice for "Submit attendance" is built with the
//   attendance work, so nothing here tests it.
//
//   server/dues-reminders.ts, called by `setDues` (server/actions/dues.ts) in its transaction
//     Saves a scheduled job (scheduleJob, timing "reminder"): key
//       `dues-reminder:<termId>:<dueOn>`, kind "dues-reminder", payload
//       { termId, dueOn }, run at the 15-minute slot before 9:00 AM chapter time
//       (the chapter's time zone setting) on the day 7 days before the term's due
//       date. When that time has already passed when dues are set, no job is
//       made. Setting the same dues again makes no second job. Changing the due
//       date makes a job under the new key, and the old job, when it runs, finds
//       the due date changed and sends nothing.
//     The handler is registered as "dues-reminder" in `handlers` (server/jobs/handlers.ts).
//       Each member who still owes that term's dues gets one notification: key
//       `dues:<termId>:<dueOn>:<memberId>`, category "money", kind "dues", icon
//       "wallet", href "/owe", text "You owe $85.00 for <Term name> dues, due Fri,
//       Mar 19." (what the member has left to pay; only "<Term name> dues" is
//       bold), email subject
//       "<Term name> dues are due Fri, Mar 19". "Still owes" is `loadAccounts`
//       (server/dues.ts): a charge of kind "dues" for that term with paidCents <
//       amountCents. Removed members and members with no dues amount get
//       nothing, and a retried job tells nobody twice.
//
//   server/late-fees.ts (already built): adding a late fee sends the member a
//     "late-fee" notification, in category "money", icon "wallet", href "/owe".
//
//   Money notifications always show in HQ: sendNotification makes the row
//   whatever the member chose, and queues the email only when their choice for
//   the dues row (dues and late fees share it) has email on, which it does to start.
//   Push isn't built, so only email is checked. The dues task's own "task-overdue"
//   notice (it is due on the same date, and nothing else tells a member their dues are
//   overdue) follows the "task-due" row instead, so turning the dues row off leaves it.
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";
import { acceptInvitation } from "./accept-invitation.ts";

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
  process.env.BETTER_AUTH_SECRET = "task-and-money-test-secret-0123456789";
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
const ZONE = "America/Chicago";
const DELIVER = "/api/jobs/deliver";

// Spring 2027 runs Jan 19 to May 14 and its dues are due Fri, Mar 19. The
// chapter is on Chicago time, which is UTC-6 until the clocks move on Sun,
// Mar 14, so 9:00 AM on Fri, Mar 12 is 15:00 UTC.
const SET_AT = "2027-02-10T20:00:00Z";
const DUE_ON = "2027-03-19";
const REMINDER_AT = new Date("2027-03-12T15:00:00Z");
// With 7 days' grace the late fee is added on Sat, Mar 27.
const FEE_DAY = new Date("2027-03-27T20:00:00Z");

// --- reading what the code made ----------------------------------------------

const textOf = (n: Rec) =>
  (n.parts as { text: string }[]).map((p) => p.text).join("");
const boldOf = (n: Rec) =>
  (n.parts as { text: string; bold?: boolean }[])
    .filter((p) => p.bold)
    .map((p) => p.text);

/** What Gmail was asked to send: who to, and the subject line. */
function readMail(rawJson: string) {
  const raw = Buffer.from(
    (JSON.parse(rawJson) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const head = raw
    .slice(0, raw.search(/\r?\n\r?\n/))
    .replace(/\r?\n[ \t]+/g, " ");
  const header = (name: string) =>
    new RegExp(`^${name}:\\s*(.*)$`, "im").exec(head)?.[1]?.trim() ?? "";
  const to = /<([^>]+)>|(\S+@\S+)/.exec(header("to"));
  return {
    to: (to?.[1] ?? to?.[2] ?? "").toLowerCase(),
    subject: header("subject"),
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
  clock.pinClock(new Date(SET_AT));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: Rec): Promise<Rec> =>
    (await db.insert(table).values(values).returning())[0];

  await db.insert(s.chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: ZONE },
  ]);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const lastTerm = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-11",
  });
  for (const name of ["tasks", "dues", "notifications"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const actives = await insert(s.accountTypes, { name: "Actives" });
  const alumni = await insert(s.accountTypes, { name: "Alumni" });

  let n = 0;
  const member = async (
    o: {
      type?: Rec;
      earlierType?: Rec;
      removed?: boolean;
    } = {},
  ): Promise<Person> => {
    n += 1;
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
      ...(o.removed ? { removedAt: new Date(SET_AT) } : {}),
    });
    await acceptInvitation(db, m);
    if (o.type) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: o.type.id,
      });
    }
    if (o.earlierType) {
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: lastTerm.id,
        accountTypeId: o.earlierType.id,
      });
    }
    return m as Person;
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
  const creator = await grantedOnly("create-tasks");
  const treasurer = await grantedOnly("manage-dues-and-fees");

  const tasksActions = await load("@root/server/actions/tasks.ts");
  const duesActions = await load("@root/server/actions/dues.ts");
  const settings = await load("@root/server/actions/notification-settings.ts");
  const lateFees = await load("@root/server/late-fees.ts");
  const routes = await load("@root/server/jobs/routes.ts");

  // Gmail is faked; so is QStash, which only signs the calls to the route.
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
  const deps = { fetch: google.fetch, sleep: async () => {}, env };
  const qstash = createFakeQstash();
  // HQ's own handlers, with the email going to the fake Gmail. Sending a batch
  // of email schedules a bounce check 30 minutes later, which reads Gmail's
  // failure notices; these tests are about who is told, not about bounces, so
  // that check does nothing (the fake would answer its mailbox search with a 404
  // and fail every later delivery once it is overdue).
  const real = (await load("@root/server/jobs/handlers.ts")).handlers;
  const handlers = {
    ...real,
    "notification-email": (
      await load("@root/server/notifications/email.ts")
    ).createNotificationEmailHandler(deps),
    "bounce-check": async () => {},
  };

  const taskInput = (over: Rec = {}) => ({
    title: "Sign the risk waiver",
    termId: term.id,
    dueOn: DUE_ON,
    audience: { memberIds: [] as string[] },
    ...over,
  });
  const notices = async (): Promise<Rec[]> =>
    // Code-unit order, the same as the plain .sort() the expectations use.
    ((await db.select().from(s.notifications)) as Rec[]).sort((a, b) =>
      a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
    );
  /** A payment toward one charge: the term's dues, or one fee. */
  const pay = (m: Person, cents: number, charge: Rec): Promise<Rec> =>
    insert(s.duesPayments, {
      id: randomUUID(),
      memberId: m.id,
      cents,
      paidOn: "2027-02-10",
      recordedByMemberId: treasurer.memberId,
      ...charge,
    });

  const w = {
    client: t.client,
    s,
    db,
    clock,
    term,
    actives,
    alumni,
    member,
    insert,
    creator,
    treasurer,
    tasksActions,
    duesActions,
    settings,
    lateFees,
    real,
    taskInput,
    notices,
    pay,

    // -- tasks
    made: async (over: Rec = {}): Promise<string> =>
      must(await tasksActions.createTask(db, creator, taskInput(over))).data.id,
    change: async (id: string, over: Rec = {}): Promise<Rec> =>
      must(
        await tasksActions.updateTask(db, creator, {
          id,
          ...taskInput(),
          ...over,
        }),
      ),
    /** Who has a task-added notification for the task, one entry each. */
    told: async (taskId: string): Promise<string[]> =>
      (await notices())
        .filter((x) => x.key.startsWith(`task-added:${taskId}:`))
        .map((x) => x.memberId as string)
        .sort(),

    // -- dues
    setDues: (over: Rec = {}): Promise<Rec> =>
      duesActions.setDues(db, treasurer, {
        termId: term.id,
        dueOn: DUE_ON,
        amounts: [{ accountTypeId: actives.id, amount: "85.00" }],
        ...over,
      }),
    jobKey: (dueOn = DUE_ON) => `dues-reminder:${term.id}:${dueOn}`,
    jobs: async (): Promise<Rec[]> =>
      ((await db.select().from(s.scheduledJob)) as Rec[])
        .filter((j) => j.kind === "dues-reminder")
        .sort((a, b) => a.runAt.getTime() - b.runAt.getTime()),
    payDues: (m: Person, cents = 8500): Promise<Rec> =>
      pay(m, cents, { duesTermId: term.id }),
    lateFeesOn: async (): Promise<Rec> =>
      must(
        await duesActions.setLateFees(db, treasurer, {
          enabled: true,
          amount: "10.00",
          graceDays: 7,
        }),
      ),

    // -- what exists
    noticesFor: async (m: Person, kind?: string): Promise<Rec[]> =>
      (await notices()).filter(
        (x) => x.memberId === m.id && (!kind || x.kind === kind),
      ),
    outboxRows: async (kind: string): Promise<Rec[]> =>
      ((await db.select().from(s.outbox)) as Rec[]).filter(
        (r) => r.kind === kind,
      ),
    sent: () =>
      google.calls
        .filter((c) => c.url === SEND && c.body)
        .map((c) => readMail(c.body!)),

    /**
     * QStash's call to the delivery route at `at`, for a job's slot when `job`
     * is given. The first call runs the job, which queues its emails; the next
     * call sends them.
     */
    deliver: async (at: Date, job?: string) => {
      clock.pinClock(at);
      let failed = false;
      for (let call = 0; call < 2; call++) {
        const res: Response = await routes.handleDeliver(
          qstashRequest(DELIVER, job ? { job } : {}),
          { db, qstash, handlers },
        );
        failed ||= res.status !== 200;
      }
      return { failed };
    },
  };
  return w;
}

// --- a task is added --------------------------------------------------------

describe("Telling members about a new task", { timeout: 90_000 }, () => {
  it("Confirm saving a task notifies each member its audience reaches in the task's term, once, and emails only the members who turned that on", async () => {
    const w = await world();
    const ana = await w.member({ type: w.actives });
    const ben = await w.member({ type: w.actives });
    const cy = await w.member();
    // Not reached: in no audience, removed from the chapter, and in Actives
    // only in the term before.
    await w.member();
    await w.member({ type: w.actives, removed: true });
    await w.member({ earlierType: w.actives });
    must(
      await w.settings.setNotificationChoice(
        w.db,
        { memberId: ben.id },
        { kind: "task-added", channel: "email", on: true },
      ),
    );

    const id = randomUUID();
    const input = w.taskInput({
      id,
      audience: { accountTypeIds: [w.actives.id], memberIds: [cy.id] },
    });
    expect(
      must(await w.tasksActions.createTask(w.db, w.creator, input)).data,
    ).toMatchObject({ id, created: true });
    // A double submit makes the same task and tells nobody twice.
    expect(
      must(await w.tasksActions.createTask(w.db, w.creator, input)).data,
    ).toMatchObject({ id, created: false });

    const notices = await w.notices();
    expect(notices.map((x) => x.key)).toEqual(
      [ana, ben, cy].map((m) => `task-added:${id}:${m.id}`).sort(),
    );
    for (const x of notices) {
      expect(x).toMatchObject({
        category: "tasks",
        kind: "task-added",
        icon: "list-checks",
        href: `/tasks/${id}`,
      });
      expect(textOf(x)).toBe(
        "New task: Sign the risk waiver, due Fri, Mar 19.",
      );
      expect(boldOf(x)).toEqual(["Sign the risk waiver"]);
    }

    expect((await w.deliver(new Date(SET_AT))).failed).toBe(false);
    expect(w.sent()).toEqual([
      { to: ben.email, subject: "New task: Sign the risk waiver" },
    ]);
  });

  it("Confirm changing a task's audience notifies only the members it newly reaches, and a member added, removed and added again is told once", async () => {
    const w = await world();
    const ana = await w.member();
    const ben = await w.member();
    const cy = await w.member();
    const told = (...who: Person[]) => who.map((m) => m.id).sort();

    const id = await w.made({ audience: { memberIds: [ana.id] } });
    expect(await w.told(id)).toEqual(told(ana));

    // Ana is reached before and after: nothing new for her.
    await w.change(id, { audience: { memberIds: [ana.id, ben.id] } });
    expect(await w.told(id)).toEqual(told(ana, ben));

    // Ana dropped: nobody is told anything.
    await w.change(id, { audience: { memberIds: [ben.id] } });
    expect(await w.told(id)).toEqual(told(ana, ben));

    // Ana added again: her notice has the same key, so no second one. Cy is new.
    await w.change(id, { audience: { memberIds: [ana.id, ben.id, cy.id] } });
    expect(await w.told(id)).toEqual(told(ana, ben, cy));
  });

  it("Confirm changing only a task's title or due date notifies nobody, not even a member who has joined its audience since", async () => {
    const w = await world();
    const ana = await w.member({ type: w.actives });
    const ben = await w.member({ type: w.actives });
    const id = await w.made({ audience: { accountTypeIds: [w.actives.id] } });
    expect(await w.told(id)).toEqual([ana.id, ben.id].sort());

    // Dee becomes an Active after the task was made.
    const dee = await w.member({ type: w.actives });
    await w.change(id, {
      title: "Sign the new waiver",
      audience: { accountTypeIds: [w.actives.id] },
    });
    await w.change(id, {
      title: "Sign the new waiver",
      dueOn: "2027-03-26",
      audience: { accountTypeIds: [w.actives.id] },
    });
    expect(await w.told(id)).toEqual([ana.id, ben.id].sort());

    // Adding Cy tells Cy and still not Dee, whom the audience reached before.
    const cy = await w.member();
    await w.change(id, {
      audience: { accountTypeIds: [w.actives.id], memberIds: [cy.id] },
    });
    expect(await w.told(id)).toEqual([ana.id, ben.id, cy.id].sort());
    expect(await w.told(id)).not.toContain(dee.id);
  });

  it("Confirm a task HQ adds itself, for dues or a handover, sends no new-task notice, and a tick or form task does", async () => {
    const w = await world();
    const ana = await w.member();
    const task = (how: string, over: Rec = {}) =>
      w.insert(w.s.tasks, {
        title: `A ${how} task`,
        termId: w.term.id,
        dueOn: DUE_ON,
        how,
        ...over,
      });
    const rows = {
      tick: await task("tick"),
      form: await task("form"),
      dues: await task("dues", { duesTermId: w.term.id }),
      transition: await task("transition"),
    };
    const { notifyTaskAdded } = await load("@root/server/task-notices.ts");
    for (const [how, row] of Object.entries(rows)) {
      await w.db.transaction((tx: unknown) =>
        notifyTaskAdded(
          tx,
          { id: row.id, title: `A ${how} task`, dueOn: DUE_ON, how },
          [ana.id],
        ),
      );
    }

    expect((await w.notices()).map((x) => x.key)).toEqual(
      [rows.tick, rows.form].map((r) => `task-added:${r.id}:${ana.id}`).sort(),
    );
  });
});

// --- the new task's Mark as done button -------------------------------------

/** A member's new-task row for a task. */
const rowFor = async (
  w: Awaited<ReturnType<typeof world>>,
  m: Person,
  id: string,
) => (await w.notices()).find((x) => x.key === `task-added:${id}:${m.id}`)!;

/** The ids of the member's rows that "Needs something from me" lists. */
async function needing(db: unknown, m: Person): Promise<string[]> {
  const { listNotifications, filtersFromParams } = await load(
    "@root/server/notifications/read.ts",
  );
  const { items } = await listNotifications(db, m.id, {
    filters: filtersFromParams(new URLSearchParams("needs=1")),
    timeZone: ZONE,
  });
  return (items as Rec[]).map((x) => x.id as string).sort();
}

describe("The new task's Mark as done button", { timeout: 90_000 }, () => {
  it("Confirm the notice for a task members tick off themselves has a Mark as done button, and one for a form task has none", async () => {
    const w = await world();
    const ana = await w.member();
    const id = await w.made({ audience: { memberIds: [ana.id] } });
    expect((await rowFor(w, ana, id)).actions).toEqual(["mark-done"]);

    const form = await w.insert(w.s.tasks, {
      title: "A form task",
      termId: w.term.id,
      dueOn: DUE_ON,
      how: "form",
    });
    const { notifyTaskAdded } = await load("@root/server/task-notices.ts");
    await w.db.transaction((tx: unknown) =>
      notifyTaskAdded(
        tx,
        { id: form.id, title: "A form task", dueOn: DUE_ON, how: "form" },
        [ana.id],
      ),
    );
    expect((await rowFor(w, ana, form.id)).actions).toEqual([]);
  });

  it("Confirm the button on a new task's notice marks the task done and reads as used, and marking the task not done brings it back", async () => {
    const w = await world();
    const ana = await w.member();
    const id = await w.made({ audience: { memberIds: [ana.id] } });
    const actor = { memberId: ana.id };
    const { actOnNotification } = await load(
      "@root/server/actions/notifications.ts",
    );

    must(
      await actOnNotification(w.db, actor, {
        id: (await rowFor(w, ana, id)).id,
        action: "mark-done",
      }),
    );
    expect(
      ((await w.db.select().from(w.s.taskCompletions)) as Rec[]).map((c) => [
        c.taskId,
        c.memberId,
      ]),
    ).toEqual([[id, ana.id]]);
    expect((await rowFor(w, ana, id)).actionDone).toBe("mark-done");

    must(await w.tasksActions.markTaskNotDone(w.db, actor, { id }));
    expect((await rowFor(w, ana, id)).actionDone).toBeNull();
  });

  it("Confirm marking a task done on its page uses up only that member's button for that task, and marking it not done gives it back", async () => {
    const w = await world();
    const ana = await w.member();
    const ben = await w.member();
    const audience = { memberIds: [ana.id, ben.id] };
    const id = await w.made({ audience });
    const other = await w.made({ audience, title: "Another task" });
    const actor = { memberId: ana.id };
    const rows = async () => ({
      ana: (await rowFor(w, ana, id)).actionDone,
      anaOther: (await rowFor(w, ana, other)).actionDone,
      ben: (await rowFor(w, ben, id)).actionDone,
    });

    must(await w.tasksActions.markTaskDone(w.db, actor, { id }));
    expect(await rows()).toEqual({
      ana: "mark-done",
      anaOther: null,
      ben: null,
    });
    expect(await needing(w.db, ana)).toEqual([
      (await rowFor(w, ana, other)).id,
    ]);

    must(await w.tasksActions.markTaskNotDone(w.db, actor, { id }));
    expect(await rows()).toEqual({ ana: null, anaOther: null, ben: null });
    expect(await needing(w.db, ana)).toEqual(
      [(await rowFor(w, ana, id)).id, (await rowFor(w, ana, other)).id].sort(),
    );
  });
});

// --- the dues reminder's job ------------------------------------------------

describe("Scheduling the dues reminder", { timeout: 90_000 }, () => {
  it("Confirm setting dues saves one reminder 7 days before the due date at 9:00 AM chapter time, and setting them again saves no second one", async () => {
    const w = await world();
    must(await w.setDues());
    const [job, ...others] = await w.jobs();
    expect(others).toEqual([]);
    expect(job).toMatchObject({
      key: w.jobKey(),
      kind: "dues-reminder",
      payload: { termId: w.term.id, dueOn: DUE_ON },
    });
    expect(job.runAt.toISOString()).toBe("2027-03-12T15:00:00.000Z");

    must(await w.setDues());
    must(
      await w.setDues({
        amounts: [{ accountTypeId: w.actives.id, amount: "90.00" }],
      }),
    );
    expect(await w.jobs()).toHaveLength(1);
  });

  it("Confirm no reminder is saved when its time has already passed", async () => {
    const w = await world();
    // The slot for dues due Mar 19 was 9:00 AM that morning; the one for Mar 26 is a week away.
    w.clock.pinClock(new Date("2027-03-12T16:00:00Z"));
    must(await w.setDues({ dueOn: "2027-03-26" }));
    must(await w.setDues({ dueOn: DUE_ON }));
    expect((await w.jobs()).map((j) => j.key)).toEqual([
      w.jobKey("2027-03-26"),
    ]);
  });

  it("Confirm changing the due date saves a reminder under the new date, and the old one sends nothing when it runs", async () => {
    const w = await world();
    const jordan = await w.member({ type: w.actives });
    must(await w.setDues());
    must(await w.setDues({ dueOn: "2027-03-26" }));

    // Mar 19 is after the clocks moved, so 9:00 AM is 14:00 UTC.
    expect((await w.jobs()).map((j) => [j.key, j.runAt.toISOString()])).toEqual(
      [
        [w.jobKey(DUE_ON), "2027-03-12T15:00:00.000Z"],
        [w.jobKey("2027-03-26"), "2027-03-19T14:00:00.000Z"],
      ],
    );

    const old = await w.deliver(REMINDER_AT, w.jobKey(DUE_ON));
    expect(old.failed).toBe(false);
    expect(await w.notices()).toEqual([]);
    expect(w.sent()).toEqual([]);

    const moved = await w.deliver(
      new Date("2027-03-19T14:00:00Z"),
      w.jobKey("2027-03-26"),
    );
    expect(moved.failed).toBe(false);
    const [notice, ...rest] = await w.notices();
    expect(rest).toEqual([]);
    expect(notice.key).toBe(`dues:${w.term.id}:2027-03-26:${jordan.id}`);
    expect(textOf(notice)).toBe(
      "You owe $85.00 for Spring 2027 dues, due Fri, Mar 26.",
    );
  });
});

// --- the dues reminder goes out ---------------------------------------------

describe(
  "Reminding members whose dues are still owed",
  { timeout: 90_000 },
  () => {
    it("Confirm at the reminder's slot each member who still owes the term's dues is notified and emailed, and no payment toward a fee counts as paying dues", async () => {
      const w = await world();
      const jordan = await w.member({ type: w.actives }); // owes it all
      const casey = await w.member({ type: w.actives }); // dues lowered to $60
      const riley = await w.member({ type: w.actives }); // paid the dues
      const dana = await w.member({ type: w.actives }); // paid the dues, owes a later fee
      const pat = await w.member({ type: w.actives }); // paid only a fee due earlier
      const wes = await w.member({ type: w.actives }); // dues lowered to nothing
      const gone = await w.member({ type: w.actives, removed: true });
      const alum = await w.member({ type: w.alumni }); // pays no dues
      const sam = await w.member({ type: w.actives }); // paid part of the dues

      must(await w.setDues());
      for (const [m, amount] of [
        [casey, "60.00"],
        [wes, "0.00"],
      ] as const) {
        must(
          await w.duesActions.changeDues(w.db, w.treasurer, {
            memberId: m.id,
            termId: w.term.id,
            amount,
            note: "Scholarship",
          }),
        );
      }
      await w.payDues(riley);
      const retreat = randomUUID();
      must(
        await w.duesActions.addFee(w.db, w.treasurer, {
          id: retreat,
          name: "Retreat",
          amount: "40.00",
          dueOn: "2027-04-30",
          memberIds: [dana.id],
        }),
      );
      await w.payDues(dana);
      await w.payDues(sam, 4500);
      // The fee is due before the dues, and the payment covers it and no more.
      const formal = randomUUID();
      must(
        await w.duesActions.addFee(w.db, w.treasurer, {
          id: formal,
          name: "Spring formal",
          amount: "40.00",
          dueOn: "2027-03-01",
          memberIds: [pat.id],
        }),
      );
      await w.pay(pat, 4000, { feeId: formal });

      expect(typeof w.real["dues-reminder"]).toBe("function");
      // Nothing goes before the slot.
      const early = await w.deliver(
        new Date("2027-03-12T14:45:00Z"),
        w.jobKey(),
      );
      expect(early.failed).toBe(false);
      expect(await w.notices()).toEqual([]);

      const run = await w.deliver(REMINDER_AT, w.jobKey());
      expect(run.failed).toBe(false);

      const told = [jordan, casey, pat, sam];
      const notices = await w.notices();
      expect(notices.map((x) => x.memberId).sort()).toEqual(
        told.map((m) => m.id).sort(),
      );
      for (const x of notices) {
        expect(x).toMatchObject({
          category: "money",
          kind: "dues",
          icon: "wallet",
          href: "/owe",
          key: `dues:${w.term.id}:${DUE_ON}:${x.memberId}`,
        });
        expect(boldOf(x)).toEqual(["Spring 2027 dues"]);
      }
      const amountFor = async (m: Person) =>
        textOf((await w.noticesFor(m, "dues"))[0]);
      expect(await amountFor(jordan)).toBe(
        "You owe $85.00 for Spring 2027 dues, due Fri, Mar 19.",
      );
      expect(await amountFor(casey)).toBe(
        "You owe $60.00 for Spring 2027 dues, due Fri, Mar 19.",
      );
      expect(await amountFor(pat)).toBe(
        "You owe $85.00 for Spring 2027 dues, due Fri, Mar 19.",
      );
      expect(await amountFor(sam)).toBe(
        "You owe $40.00 for Spring 2027 dues, due Fri, Mar 19.",
      );
      for (const left of [riley, dana, wes, gone, alum]) {
        expect(await w.noticesFor(left)).toEqual([]);
      }

      expect(w.sent().sort((a, b) => a.to.localeCompare(b.to))).toEqual(
        told
          .map((m) => ({
            to: m.email,
            subject: "Spring 2027 dues are due Fri, Mar 19",
          }))
          .sort((a, b) => a.to.localeCompare(b.to)),
      );
    });

    it("Confirm the reminder job run again, as a retry, tells and emails nobody twice", async () => {
      const w = await world();
      const jordan = await w.member({ type: w.actives });
      must(await w.setDues());
      expect((await w.deliver(REMINDER_AT, w.jobKey())).failed).toBe(false);
      expect(await w.noticesFor(jordan, "dues")).toHaveLength(1);
      expect(w.sent()).toHaveLength(1);

      // Forget that the job finished, as if the delivery died before saying so.
      await w.client.query(
        "update outbox set done_at = null, done_steps = '{}' where key = $1",
        [`job:${w.jobKey()}`],
      );
      expect((await w.deliver(REMINDER_AT, w.jobKey())).failed).toBe(false);
      expect(await w.notices()).toHaveLength(1);
      expect(w.sent()).toHaveLength(1);
    });
  },
);

// --- a late fee --------------------------------------------------------------

describe("Telling a member about a late fee", { timeout: 90_000 }, () => {
  it("Confirm a member who is charged a late fee is notified and emailed, and one who paid their dues is not", async () => {
    const w = await world();
    const jordan = await w.member({ type: w.actives });
    const riley = await w.member({ type: w.actives });
    must(await w.setDues());
    await w.payDues(riley);
    await w.lateFeesOn();

    w.clock.pinClock(FEE_DAY);
    expect(await w.lateFees.addLateFees(w.db)).toBe(1);

    const notices = (await w.notices()).filter((x) => x.kind === "late-fee");
    expect(notices).toHaveLength(1);
    const [notice] = notices;
    expect(notice).toMatchObject({
      memberId: jordan.id,
      key: `late-fee:${jordan.id}:${w.term.id}`,
      category: "money",
      icon: "wallet",
      href: "/owe",
    });
    expect(textOf(notice)).toBe(
      "A $10.00 late fee was added to Spring 2027 dues.",
    );
    expect(boldOf(notice)).toEqual(["$10.00 late fee"]);
    expect(await w.noticesFor(riley, "late-fee")).toEqual([]);

    // A dues reminder still waiting may also run in this delivery; only the late fee's email is read.
    expect((await w.deliver(FEE_DAY)).failed).toBe(false);
    expect(
      w.sent().filter((m) => m.subject === "A late fee was added"),
    ).toEqual([{ to: jordan.email, subject: "A late fee was added" }]);
  });
});

// --- money notifications always show ----------------------------------------

describe(
  "Money notifications and the member's choices",
  { timeout: 90_000 },
  () => {
    it("Confirm dues and late fee notifications always show in HQ, and are emailed only to a member whose choice for them has email on, while the dues task's overdue notice follows the task choice instead", async () => {
      const w = await world();
      const keeps = await w.member({ type: w.actives }); // the starting choices
      const quiet = await w.member({ type: w.actives }); // push and email off
      for (const channel of ["push", "email"]) {
        must(
          await w.settings.setNotificationChoice(
            w.db,
            { memberId: quiet.id },
            { kind: "dues", channel, on: false },
          ),
        );
      }
      must(await w.setDues());
      await w.lateFeesOn();

      expect((await w.deliver(REMINDER_AT, w.jobKey())).failed).toBe(false);
      w.clock.pinClock(FEE_DAY);
      expect(await w.lateFees.addLateFees(w.db)).toBe(2);
      expect((await w.deliver(FEE_DAY)).failed).toBe(false);

      // The dues task itself is overdue by the fee day (it was due Mar 19), so
      // each member who still owes also has its "task-overdue" notice. That kind
      // shares the "task-due" row of the settings, not the "dues" row.
      for (const m of [keeps, quiet]) {
        expect(
          (await w.noticesFor(m)).map((x) => x.kind).sort(),
          "all three are in HQ whatever the member chose",
        ).toEqual(["dues", "late-fee", "task-overdue"]);
      }

      // One email per notification for the member who left email on. The other
      // turned off only the dues row, so only the overdue notice is emailed.
      const queued = (await w.outboxRows("notification-email")).map(
        (r) => r.payload.notificationId as string,
      );
      expect(queued.sort()).toEqual(
        [
          ...(await w.noticesFor(keeps)),
          ...(await w.noticesFor(quiet, "task-overdue")),
        ]
          .map((x) => x.id as string)
          .sort(),
      );
      const byMail = (
        a: { to: string; subject: string },
        b: { to: string; subject: string },
      ) => (a.subject + a.to).localeCompare(b.subject + b.to);
      expect(w.sent().sort(byMail)).toEqual(
        [
          { to: keeps.email, subject: "A late fee was added" },
          { to: keeps.email, subject: "Overdue: Pay Spring 2027 dues" },
          { to: quiet.email, subject: "Overdue: Pay Spring 2027 dues" },
          { to: keeps.email, subject: "Spring 2027 dues are due Fri, Mar 19" },
        ].sort(byMail),
      );
    });
  },
);
