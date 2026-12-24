/* eslint-disable @typescript-eslint/no-explicit-any */
// Acceptance tests for what officers are told about a new term, server side:
// the reminder to review it, that it started without a review, and that nothing
// comes after the last term. The screens' warnings are in the specs.
// Vitest + PGlite, with Gmail faked (fake-google.ts) and QStash faked.
//
// The interface these tests build to:
//   server/notifications/kinds.ts  a setting "new-term" under For officers,
//       push and email on, for people with change-chapter-settings, behind
//       start-a-term. Its kinds: "term-review-due",
//       "term-started-unreviewed", "no-next-term".
//   server/term-notices.ts  remindAboutTerms({ db, qstash }), a daily task:
//       14 and 3 days before a term nobody has reviewed, and 30 and 7 days
//       before the last term ends. Each goes once, to whoever has Change
//       chapter settings that day. A missed day is caught up, with the right
//       number of days, and never both at once.
//   "Started without a review" is sent as the term starts, in the same
//   transaction, once. All of it only while the switch is on for everyone.
//   An email that goes late counts its days from when it goes, and isn't sent
//   once there's nothing left to do.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash, qstashRequest } from "./fake-qstash.ts";

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const CHANGED = [
  "APP_SWITCHES",
  "QSTASH_URL",
  "QSTASH_TOKEN",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(CHANGED.map((name) => [name, process.env[name]]));
  for (const name of CHANGED) delete process.env[name];
  // Unsubscribe links in the emails are signed with the secret.
  process.env.BETTER_AUTH_SECRET = "term-notices-test-secret-0123456789abc";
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

/** 9 in the morning, chapter time, on a day in 2027 (all in summer time). */
const on = (day: string) => new Date(`${day}T09:00:00-07:00`);
const NIGHT_BEFORE = new Date("2027-08-22T23:45:00-07:00");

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

/**
 * April 2027, Spring running and the last term there is. An admin, an officer
 * with Change chapter settings, an officer without it and a plain member.
 */
async function world() {
  const clock = await load("@root/server/clock.ts");
  const at = (instant: Date) => clock.pinClock(instant);
  at(on("2027-04-01"));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0];
  const sql = async (text: string, values: unknown[] = []) =>
    (await t.client.query(text, values)).rows as any[];

  await db.insert(s.chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  for (const name of [
    "chapter-setup",
    "roster",
    "remove-members",
    "groups-and-positions",
    "roles-and-grants",
    "graduation-order",
    "notifications",
    "start-a-term",
  ]) {
    await insert(s.featureSwitches, {
      name,
      state: "everyone",
      changedAt: clock.now(),
    });
  }
  const older = await insert(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    requirementsStartOn: "2026-08-24",
    endsOn: "2026-12-18",
  });
  const spring = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    requirementsStartOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });

  let n = 0;
  const person = async (name: string, ...permissions: string[]) => {
    n += 1;
    const email = `${name.toLowerCase()}@example.test`;
    const account = await insert(s.accounts, {
      id: `account-${n}`,
      name,
      email,
    });
    const member = await insert(s.members, {
      firstName: name,
      lastName: "Person",
      email,
      accountId: account.id,
    });
    if (permissions.length) {
      const role = await insert(s.roles, { name: `Told ${n}` });
      for (const permission of permissions) {
        await insert(s.rolePermissions, { roleId: role.id, permission });
      }
      await insert(s.grants, {
        roleId: role.id,
        termId: spring.id,
        memberId: member.id,
      });
    }
    return { id: member.id as string, memberId: member.id as string, email };
  };
  const admin = await person("Ada");
  await insert(s.admins, { memberId: admin.id });
  const officer = await person("Olive", "change-chapter-settings");
  const other = await person(
    "Otto",
    "manage-groups-and-positions",
    "change-term-dates",
  );
  const plain = await person("Pia");
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const ok = async (result: Promise<any>) => {
    const r = await result;
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  };
  const terms = await load("@root/server/actions/terms.ts");
  const add = async (
    name = "Fall 2027",
    startsOn = "2027-08-23",
    endsOn = "2027-12-17",
    starts?: boolean,
  ) =>
    (
      await ok(
        terms.createTerm(db, admin, {
          name,
          startsOn,
          requirementsStartOn: startsOn,
          endsOn,
          starts,
        }),
      )
    ).id as string;
  const review = async (termId: string) => {
    const { reviewStart } = await load("@root/server/actions/term-start.ts");
    await ok(
      reviewStart(db, admin, { termId, seenReviewedAt: null, choices: [] }),
    );
  };

  const routes = await load("@root/server/jobs/routes.ts");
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
  const real = (await load("@root/server/jobs/handlers.ts")).handlers;
  const handlers = {
    ...real,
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
    at(when);
    for (let call = 0; call < 2; call++) {
      const res: Response = await routes.handleDeliver(
        qstashRequest("/api/jobs/deliver", {}),
        { db, qstash, handlers },
      );
      expect(res.status).toBe(200);
    }
  };
  const sent = () =>
    google.calls
      .filter((c: any) => c.url === SEND && c.body)
      .map((c: any) => readMail(c.body))
      .sort((a: any, b: any) =>
        (a.subject + a.to).localeCompare(b.subject + b.to),
      );

  /** The daily check of a day. */
  const remind = async (day: string) => {
    at(on(day));
    const { remindAboutTerms } = await load("@root/server/term-notices.ts");
    await remindAboutTerms({ db, qstash });
  };
  const job = async (termId: string) => {
    await real["term-start"]({
      payload: { termId },
      step: async (_name: string, fn: () => Promise<void>) => fn(),
      db,
    });
  };
  /** The notices of one kind, oldest first. */
  const notices = async (kind: string) =>
    (
      await sql(
        `select member_id as "memberId", parts, href, icon from notifications
          where kind = $1 order by created_at, member_id`,
        [kind],
      )
    ).map((r) => ({
      memberId: r.memberId as string,
      text: (r.parts as { text: string }[]).map((p) => p.text).join(""),
      bold: (r.parts as { text: string; bold?: boolean }[])
        .filter((p) => p.bold)
        .map((p) => p.text),
      href: r.href as string,
      icon: r.icon as string,
    }));
  const told = async (kind: string) =>
    (await notices(kind)).map((x) => x.memberId).sort();
  const startRow = async (termId: string) =>
    (await db.select().from(s.termStarts)).find(
      (r: any) => r.termId === termId,
    ) as any;

  return {
    ...t,
    s,
    db,
    at,
    sql,
    insert,
    older,
    spring,
    admin,
    officer,
    other,
    plain,
    add,
    review,
    remind,
    job,
    deliver,
    sent,
    notices,
    told,
    startRow,
  };
}

const ids = (...who: { id: string }[]) => who.map((p) => p.id).sort();
const ALL = ["term-review-due", "term-started-unreviewed", "no-next-term"];

describe("The notification setting", () => {
  it("Confirm 'A new term needs you' is an officers' setting for Change chapter settings, push and email on, behind the switch", async () => {
    const { SETTING_KINDS } = await load("@root/server/notifications/kinds.ts");
    expect(SETTING_KINDS.find((k: any) => k.id === "new-term")).toMatchObject({
      group: "officers",
      label: "A new term needs you",
      push: true,
      email: true,
      permission: "change-chapter-settings",
      feature: "start-a-term",
      happenings: expect.arrayContaining(ALL),
    });
  });

  it("Confirm the reminders are one of HQ's daily tasks", async () => {
    const { dailyTasks } = await load("@root/server/jobs/handlers.ts");
    const { remindAboutTerms } = await load("@root/server/term-notices.ts");
    expect(dailyTasks).toContain(remindAboutTerms);
  });
});

describe("The reminder to review a new term", () => {
  it("Confirm it goes 14 days and 3 days before the first day, once each, and only to who has Change chapter settings, which in a break is admins", async () => {
    const w = await world();
    const fall = await w.add();
    await w.remind("2027-08-08");
    expect(await w.notices("term-review-due")).toEqual([]);

    await w.remind("2027-08-09");
    await w.remind("2027-08-09");
    await w.remind("2027-08-10");
    expect(await w.notices("term-review-due")).toEqual([
      {
        memberId: w.admin.id,
        text: "Fall 2027 starts on Mon, Aug 23. Review what carries over from Spring 2027.",
        bold: ["Fall 2027"],
        href: `/settings/chapter/terms/${fall}/start`,
        icon: "calendar-range",
      },
    ]);
    await w.deliver(on("2027-08-10"));
    expect(w.sent().map((m: any) => m.to)).toEqual([w.admin.email]);

    await w.remind("2027-08-20");
    await w.remind("2027-08-21");
    expect(await w.told("term-review-due")).toEqual(ids(w.admin, w.admin));
  });

  it("Confirm the subjects count the days left", async () => {
    const w = await world();
    await w.add();
    await w.remind("2027-08-09");
    await w.deliver(on("2027-08-09"));
    await w.remind("2027-08-20");
    await w.deliver(on("2027-08-20"));
    expect(w.sent().map((m: any) => m.subject)).toEqual([
      "Fall 2027 starts in 14 days: review what carries over",
      "Fall 2027 starts in 3 days: review what carries over",
    ]);
  });

  it("Confirm while a term is running, officers with Change chapter settings are reminded with the admins, and nobody else", async () => {
    const w = await world();
    await w.add("Summer 2027", "2027-05-17", "2027-07-30");
    await w.remind("2027-05-03");
    expect(await w.told("term-review-due")).toEqual(ids(w.admin, w.officer));
  });

  it("Confirm someone who turned the kind off gets no email, and the others still do", async () => {
    const w = await world();
    const settings = await load(
      "@root/server/actions/notification-settings.ts",
    );
    const result = await settings.setNotificationChoice(w.db, w.officer, {
      kind: "new-term",
      channel: "email",
      on: false,
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    await w.add("Summer 2027", "2027-05-17", "2027-07-30");
    await w.remind("2027-05-03");
    await w.deliver(on("2027-05-03"));
    expect(w.sent().map((m: any) => m.to)).toEqual([w.admin.email]);
  });

  for (const [first, days, again] of [
    ["2027-08-13", 10, 1],
    ["2027-08-21", 2, 0],
  ] as const) {
    it(`Confirm a check first run ${days} days before sends one reminder with that number, not two`, async () => {
      const w = await world();
      await w.add();
      await w.remind(first);
      await w.deliver(on(first));
      expect(w.sent().map((m: any) => m.subject)).toEqual([
        `Fall 2027 starts in ${days} days: review what carries over`,
      ]);
      await w.remind("2027-08-20");
      await w.remind("2027-08-22");
      expect(await w.notices("term-review-due")).toHaveLength(1 + again);
    });
  }

  it("Confirm a term someone has reviewed gets no more reminders", async () => {
    const w = await world();
    const fall = await w.add();
    await w.remind("2027-08-09");
    await w.review(fall);
    await w.remind("2027-08-20");
    expect(await w.notices("term-review-due")).toHaveLength(1);
  });

  it("Confirm there's no reminder for a term HQ leaves alone or one that has started", async () => {
    const w = await world();
    const fall = await w.add();
    await w.sql(
      "update term_starts set left_alone_because = 'chosen' where term_id = $1",
      [fall],
    );
    await w.remind("2027-08-09");
    await w.remind("2027-08-20");
    expect(await w.notices("term-review-due")).toEqual([]);

    const started = await world();
    started.at(on("2027-08-09"));
    await started.add("Fall 2027", "2027-08-09", "2027-12-17", true);
    await started.remind("2027-08-09");
    expect(await started.notices("term-review-due")).toEqual([]);
  });

  for (const [when, arrange, deliverOn] of [
    [
      "it has been reviewed",
      async (w: any, fall: string) => w.review(fall),
      on("2027-08-14"),
    ],
    [
      "the term has started",
      async (w: any, fall: string) => {
        w.at(NIGHT_BEFORE);
        await w.job(fall);
      },
      on("2027-08-23"),
    ],
  ] as const) {
    it(`Confirm a reminder held up until ${when} isn't sent`, async () => {
      const w = await world();
      const fall = await w.add();
      await w.remind("2027-08-09");
      await arrange(w, fall);
      await w.deliver(deliverOn);
      expect(
        w.sent().filter((m: any) => m.subject.includes("review what")),
      ).toEqual([]);
    });
  }

  it("Confirm a reminder that goes late counts the days from when it goes", async () => {
    const w = await world();
    await w.add();
    await w.remind("2027-08-09");
    await w.deliver(on("2027-08-14"));
    expect(w.sent().map((m: any) => m.subject)).toEqual([
      "Fall 2027 starts in 9 days: review what carries over",
    ]);
  });
});

describe("Nothing after the last term", () => {
  it("Confirm it goes 30 days and 7 days before the last day, once each, to who has Change chapter settings", async () => {
    const w = await world();
    await w.remind("2027-04-13");
    expect(await w.notices("no-next-term")).toEqual([]);

    await w.remind("2027-04-14");
    await w.remind("2027-04-15");
    expect(await w.told("no-next-term")).toEqual(ids(w.admin, w.officer));
    expect((await w.notices("no-next-term"))[0]).toMatchObject({
      text: "Spring 2027 ends on Fri, May 14, and there's no term after it. Add the next one.",
      bold: ["Spring 2027"],
      href: "/settings/chapter/terms",
      icon: "calendar-range",
    });
    await w.deliver(on("2027-04-15"));
    const subject = "Spring 2027 ends in 30 days, and there's no term after it";
    // Made on Apr 14 and sent a day later, it counts from the day it goes.
    expect(w.sent()).toEqual(
      [w.admin, w.officer].map((p) => ({
        to: p.email,
        subject: subject.replace("30", "29"),
      })),
    );

    await w.remind("2027-05-07");
    await w.remind("2027-05-08");
    expect(await w.notices("no-next-term")).toHaveLength(4);
    await w.deliver(on("2027-05-07"));
    expect(
      w.sent().filter((m: any) => m.subject.includes("in 7 days")),
    ).toHaveLength(2);
  });

  it("Confirm a check first run 10 days before the end sends one, saying 10 days, then the 7 day one", async () => {
    const w = await world();
    await w.remind("2027-05-04");
    await w.deliver(on("2027-05-04"));
    expect(w.sent().map((m: any) => m.subject)).toEqual(
      Array(2).fill(
        "Spring 2027 ends in 10 days, and there's no term after it",
      ),
    );
    await w.remind("2027-05-07");
    expect(await w.notices("no-next-term")).toHaveLength(4);
  });

  it("Confirm once a next term is added, nothing more is said, and one still waiting to be emailed isn't sent", async () => {
    const w = await world();
    await w.remind("2027-04-14");
    await w.add();
    await w.deliver(on("2027-04-23"));
    expect(w.sent()).toEqual([]);
    await w.remind("2027-05-07");
    expect(await w.notices("no-next-term")).toHaveLength(2);
  });
});

describe("Started without a review", () => {
  it("Confirm the night a term nobody reviewed starts, the admins are told once, with a link to Assign positions, and members hear nothing", async () => {
    const w = await world();
    const fall = await w.add();
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    await w.job(fall);

    const notices = await w.notices("term-started-unreviewed");
    expect(notices.filter((x: any) => x.memberId === w.admin.id)).toEqual([
      {
        memberId: w.admin.id,
        text: "Fall 2027 started without a review, so last term's officers carried on. Check who holds each position.",
        bold: ["Fall 2027"],
        href: `/groups/assign?term=${fall}`,
        icon: "calendar-range",
      },
    ]);
    const told = await w.told("term-started-unreviewed");
    expect(told).not.toContain(w.plain.id);
    expect(told).not.toContain(w.other.id);
    expect(
      await w.sql("select id from notifications where member_id = $1", [
        w.plain.id,
      ]),
    ).toEqual([]);

    await w.deliver(NIGHT_BEFORE);
    expect(w.sent()).toContainEqual({
      to: w.admin.email,
      subject: "Fall 2027 started with last term's officers",
    });
  });

  it("Confirm a term added late, so it starts at once, says so to everyone else with Change chapter settings, not to whoever added it", async () => {
    const w = await world();
    // In the break only admins have the permission, so there's a second one.
    await w.insert(w.s.admins, { memberId: w.officer.id });
    w.at(on("2027-08-30"));
    const fall = await w.add("Fall 2027", "2027-08-23", "2027-12-17", true);
    expect(await w.told("term-started-unreviewed")).toEqual([w.officer.id]);
    expect((await w.notices("term-started-unreviewed"))[0]!.href).toBe(
      `/groups/assign?term=${fall}`,
    );
  });

  it("Confirm a term someone reviewed starts without saying anything", async () => {
    const w = await world();
    const fall = await w.add();
    await w.review(fall);
    w.at(NIGHT_BEFORE);
    await w.job(fall);
    expect((await w.startRow(fall)).carriedAt).not.toBeNull();
    expect(await w.notices("term-started-unreviewed")).toEqual([]);
  });

  it("Confirm the notice is part of the start: if it can't be written, nothing starts, and the next run does both", async () => {
    const w = await world();
    const fall = await w.add();
    await w.client.exec(
      `create function boom() returns trigger language plpgsql
         as $$ begin raise exception 'boom'; end $$;
       create trigger boom before insert on notifications
         for each row when (new.kind = 'term-started-unreviewed')
         execute function boom();`,
    );
    w.at(NIGHT_BEFORE);
    await expect(w.job(fall)).rejects.toThrow();
    expect((await w.startRow(fall)).carriedAt).toBeNull();

    await w.client.exec("drop trigger boom on notifications");
    await w.job(fall);
    expect((await w.startRow(fall)).carriedAt).not.toBeNull();
    expect(await w.told("term-started-unreviewed")).toContain(w.admin.id);
  });
});

describe("Only while the switch is on for everyone", () => {
  for (const state of ["off", "some"] as const) {
    it(`Confirm with the switch ${state === "off" ? "off" : "on for some people only"}, no notice of any kind is sent`, async () => {
      const w = await world();
      const fall = await w.add();
      await w.sql(
        "update feature_switch set state = $1 where name = 'start-a-term'",
        [state],
      );
      if (state === "some") {
        await w.insert(w.s.featureSwitchAudience, {
          switchName: "start-a-term",
          memberId: w.admin.id,
        });
      }
      (await load("@root/server/features/check.ts")).clearSwitchCache();

      await w.remind("2027-08-09");
      await w.remind("2027-08-20");
      w.at(NIGHT_BEFORE);
      await w.job(fall);
      // Fall 2027 is the last term, and about to end.
      await w.remind("2027-11-17");
      await w.remind("2027-12-10");
      expect(
        await w.sql("select id from notifications where kind = any($1)", [ALL]),
      ).toEqual([]);
    });
  }
});
