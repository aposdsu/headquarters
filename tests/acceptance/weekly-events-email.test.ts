// Acceptance tests for the Sunday email of the coming week's events. Vitest
// (PGlite) with Gmail faked (fake-google.ts) and QStash faked (fake-qstash.ts):
// nothing here calls real Gmail or QStash. Project modules are loaded with
// load() so a missing module fails only the test that needs it.
//
// The email is sent every Sunday at 6:00 PM in the chapter's time zone, to each
// member who can sign up for at least one event in the coming week, with the
// subject "This week: 4 events" ("This week: 1 event" for one). It is one
// line per event in day order, "Thu, Feb 18 · 7:00 PM · Trivia night · 6 spots
// left", the title a link to the event, and a member's own sign-ups start with
// "Signed up ·". A spot held for them starts "Spot held until 6:15 PM Mon, Mar
// 15 ·" and a waiting-list place "Waiting list ·"; an event they are on the list
// for but may no longer sign up for is left out, unless a spot is held. The
// spots part is left out for their own, and when the event has no limit. It is
// "1 spot left" for one, and a spot held for someone isn't left. A full event
// says "Full · 3 waiting", or only "Full" when nobody is waiting or waiting
// lists are off. It is
// a notification email kind a member can turn off ("This week's events", email
// only, on to start), behind the `notifications` feature switch. It is never a
// row in HQ's notifications list.
//
// The interface these tests build to:
//   server/email/weekly-events.ts
//     WEEKLY_EVENTS_KIND: string          the `kind` of the scheduled job and its outbox row
//     createWeeklyEventsTask(): DailyTask the daily sweep's task. It only schedules
//       (scheduleJob, timing "reminder") one job of that kind for the next Sunday
//       6:00 PM chapter time, keyed by that Sunday's date so every day's sweep of
//       the week finds it already there; it never sends anything itself.
//       Nothing polls: the job carries out the send.
//     weeklyEventsHandlers({ google?: GoogleDeps }): Handlers
//       the outbox handler for the job. It reads the events and members when it
//       runs, sends through sendEmails() (one job key, so a retry skips the people
//       already emailed), and passes `google` on.
//   server/notifications/kinds.ts   a settings row { id: "weekly-events",
//       group: "events", label: "This week's events", detail: "Every Sunday at
//       6:00 PM, your events in the coming week and others you can sign up for.",
//       push: false, email: true } that is email only (setNotificationChoice
//       refuses its push channel) and is the last row of the Events group.
//   server/jobs/handlers.ts   `...weeklyEventsHandlers()` in `handlers` and
//       `createWeeklyEventsTask()` in `dailyTasks`.
//
// "Can sign up for" is the event audience rules: the member can see the event
// and is in who can sign up. An event that is full still counts (it has a waiting
// list), one whose sign-ups are already locked does not. "The coming week" is
// from the Sunday 6:00 PM send time to the end of the following Saturday.
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { createFakeQstash } from "./fake-qstash.ts";
import { jobWorkSource } from "./job-work-source.ts";
import { acceptInvitation } from "./accept-invitation.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
const saved = {
  VERCEL_ENV: process.env.VERCEL_ENV,
  APP_SWITCHES: process.env.APP_SWITCHES,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
};
afterEach(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const ZONE = "America/Chicago";
const SITE = "https://hq.example.test";

// Sunday Feb 14 2027, 6:00 PM in Chicago (UTC-6 until the clocks move on Mar 14).
const SUNDAY_6PM = new Date("2027-02-15T00:00:00Z");
const SUNDAY_5_45PM = new Date("2027-02-14T23:45:00Z");
const MONDAY_BEFORE = new Date("2027-02-08T12:00:00Z"); // Mon Feb 8, 6:00 AM
const A_ADDRESS = "ada@example.test"; // an Active
const B_ADDRESS = "ben@example.test"; // a Pledge
const C_ADDRESS = "cy@example.test"; // neither
const ALL = [A_ADDRESS, B_ADDRESS, C_ADDRESS].sort();

// --- reading what Gmail got --------------------------------------------------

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
function headers(head: string) {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
function decodeWords(v: string) {
  return v.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, k, t) =>
    k.toLowerCase() === "b"
      ? Buffer.from(t, "base64").toString("utf8")
      : unquote(t.replace(/_/g, " "), "quoted-printable"),
  );
}
type Mail = {
  to: string;
  subject: string;
  listUnsubscribe: string;
  /** The plain-text part, spaces normalised. */
  text: string;
  html: string;
};
function readMessage(rawJson: string): Mail {
  const raw = Buffer.from(
    (JSON.parse(rawJson) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const top = splitHead(raw);
  const h = headers(top.head);
  const out = { text: "", html: "" };
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headers(p.head), p.body);
      }
    } else {
      const decoded = unquote(body, head["content-transfer-encoding"] ?? "");
      if (type.startsWith("text/html")) out.html += decoded;
      else out.text += decoded;
    }
  };
  walk(h, top.body);
  const to = /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/.exec(h.to ?? "");
  return {
    to: (to?.[1] ?? to?.[2] ?? "").toLowerCase(),
    subject: decodeWords(h.subject ?? ""),
    listUnsubscribe: h["list-unsubscribe"] ?? "",
    text: out.text.replace(/[  ]/g, " "),
    html: out.html,
  };
}
const linesOf = (m: Mail) =>
  m.text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

// --- the world ---------------------------------------------------------------

type SwitchState = "off" | "some" | "everyone" | null;

async function world(opts: { notifications?: SwitchState } = {}) {
  delete process.env.APP_SWITCHES;
  process.env.BETTER_AUTH_SECRET = "weekly-events-test-secret";
  process.env.BETTER_AUTH_URL = SITE;
  const clock = await load("@root/server/clock.ts");
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const mod = await load("@root/server/email/weekly-events.ts");
  const { TZDate } = await load("@date-fns/tz");
  clock.pinClock(SUNDAY_6PM);
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await db.insert(s.chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: ZONE },
  ]);
  await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const term = (await db.select().from(s.terms))[0] as { id: string };

  await db
    .insert(s.featureSwitches)
    .values({ name: "events", state: "everyone" });
  const notifications =
    opts.notifications === undefined ? "everyone" : opts.notifications;
  if (notifications)
    await db
      .insert(s.featureSwitches)
      .values({ name: "notifications", state: notifications });

  const accountType = async (name: string) =>
    (await insert(s.accountTypes, { name, pluralName: `${name}s` })).id;
  const active = await accountType("Active");
  const pledge = await accountType("Pledge");
  let n = 0;
  const member = async (
    email: string | null,
    typeId: string | null,
    extra: Record<string, unknown> = {},
  ) => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email,
      ...extra,
    });
    await acceptInvitation(db, m);
    if (typeId)
      await insert(s.memberAccountTypes, {
        memberId: m.id,
        termId: term.id,
        accountTypeId: typeId,
      });
    return m;
  };

  // Google, for the sending account.
  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
  };
  await tokens.saveGoogleConnection(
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
  const accepted: string[] = [];
  /** Addresses Gmail answers 503 for until removed: a send that fails midway. */
  const flaky = new Set<string>();
  const gmailFetch = (async (url: string, init?: RequestInit) => {
    if (url === SEND && init?.body) {
      const to = readMessage(init.body as string).to;
      if (flaky.has(to)) return new Response("{}", { status: 503 });
    }
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) accepted.push(init!.body as string);
    return response;
  }) as typeof globalThis.fetch;
  const handlers = mod.weeklyEventsHandlers({
    google: { fetch: gmailFetch, sleep: async () => {}, env },
  });

  const qstash = createFakeQstash();
  const at = (wall: string) => {
    const [d, tm] = wall.split("T");
    const [y, mo, da] = d!.split("-").map(Number);
    const [h, mi] = tm!.split(":").map(Number);
    return new Date(new TZDate(y, mo - 1, da, h, mi, 0, ZONE).getTime());
  };

  const w = {
    db,
    s,
    client: t.client,
    term,
    active,
    pledge,
    member,
    insert,
    qstash,
    flaky,
    at,
    /** An event in the chapter's time zone; everyone sees it and can sign up unless said. */
    event: async (
      title: string,
      start: string,
      over: Record<string, unknown> = {},
    ) => {
      const startsAt = at(start);
      return insert(s.events, {
        title,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
        ...over,
      });
    },
    signUp: (eventId: string, memberId: string, over = {}) =>
      insert(s.eventSignUps, { eventId, memberId, ...over }),
    /** The daily sweep's task, run at `when`. */
    async sweep(when: Date) {
      clock.pinClock(when);
      await mod.createWeeklyEventsTask()({ db, qstash });
    },
    /** QStash's call (or any delivery) at `when`: due jobs move to the outbox and run. */
    async deliver(when: Date) {
      clock.pinClock(when);
      return outbox.processOutbox(db, handlers);
    },
    /** The ordinary week: the sweep earlier in the week, then Sunday's delivery. */
    async sunday() {
      await w.sweep(MONDAY_BEFORE);
      return w.deliver(SUNDAY_6PM);
    },
    sent: () => accepted.map(readMessage),
    sentTo: () => accepted.map((b) => readMessage(b).to).sort(),
    to: (address: string) =>
      accepted.map(readMessage).filter((m) => m.to === address),
    jobs: async () =>
      (
        (await db.select().from(s.scheduledJob)) as {
          kind: string;
          key: string;
          runAt: Date;
        }[]
      )
        .filter((j) => j.kind === mod.WEEKLY_EVENTS_KIND)
        .sort((a, b) => a.runAt.getTime() - b.runAt.getTime()),
  };
  return w;
}

/**
 * Next week (Feb 15 to 21) as three members see it. Ada is an Active, Ben a
 * Pledge, Cy neither. Ada signed up for the movie night and for trivia.
 */
async function standardWeek() {
  const w = await world();
  const ada = await w.member(A_ADDRESS, w.active);
  const ben = await w.member(B_ADDRESS, w.pledge);
  await w.member(C_ADDRESS, null);
  const fillers = [];
  for (let i = 0; i < 5; i++) fillers.push(await w.member(null, null));
  const actives = { accountTypeIds: [w.active], groupIds: [], positionIds: [] };
  const pledges = { accountTypeIds: [w.pledge], groupIds: [], positionIds: [] };

  const movie = await w.event("Movie night", "2027-02-16T18:00");
  await w.signUp(movie.id, ada.id);
  const dinner = await w.event("Actives only dinner", "2027-02-17T18:00", {
    whoCanSee: actives,
  });
  const trivia = await w.event("Trivia night", "2027-02-18T19:00", {
    attendanceLimit: 12,
  });
  await w.signUp(trivia.id, ada.id);
  for (const f of fillers) await w.signUp(trivia.id, f.id);
  const retreat = await w.event("Pledge retreat", "2027-02-19T17:00", {
    whoCanSignUp: pledges,
  });
  const full = await w.event("Service day", "2027-02-20T09:00", {
    attendanceLimit: 2,
  });
  await w.signUp(full.id, fillers[0]!.id);
  await w.signUp(full.id, fillers[1]!.id);

  // Not in the coming week, or no longer open for sign-up.
  await w.event("Earlier on Sunday", "2027-02-14T10:00");
  await w.event("Next month gala", "2027-02-25T19:00");
  await w.event("Long ago", "2027-02-01T19:00");
  await w.event("Locked already", "2027-02-17T20:00", {
    signUpsLockAt: w.at("2027-02-14T12:00"),
  });
  await w.event("Called off", "2027-02-18T20:00", {
    cancelledAt: w.at("2027-02-13T10:00"),
  });
  return { w, ada, ben, movie, dinner, trivia, retreat, full };
}

// --- the email ---------------------------------------------------------------

// The first test in a worker also compiles the database template.
describe(
  "The Sunday email of the coming week's events",
  { timeout: 90_000 },
  () => {
    it("Confirm each member who can sign up for events next week gets one email at Sunday 6:00 PM listing them by day", async () => {
      const { w } = await standardWeek();
      await w.sweep(MONDAY_BEFORE);
      const early = await w.deliver(SUNDAY_5_45PM);
      expect(early.failed).toBe(0);
      expect(w.sent(), "nothing goes before 6:00 PM").toHaveLength(0);

      await w.deliver(SUNDAY_6PM);
      expect(w.sentTo()).toEqual(ALL);

      const ada = w.to(A_ADDRESS)[0]!;
      expect(ada.subject).toBe("This week: 4 events");
      const lines = linesOf(ada);
      const at = (title: string) => lines.findIndex((l) => l.includes(title));
      const order = [
        "Movie night",
        "Actives only dinner",
        "Trivia night",
        "Service day",
      ];
      expect(order.map(at).every((i) => i >= 0)).toBe(true);
      expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
      expect(lines[at("Actives only dinner")]).toContain(
        "Wed, Feb 17 · 6:00 PM · Actives only dinner",
      );

      expect(w.to(C_ADDRESS)[0]!.subject).toBe("This week: 3 events");
      // Six of trivia's 12 spots are taken.
      expect(
        linesOf(w.to(C_ADDRESS)[0]!).find((l) => l.includes("Trivia night")),
      ).toContain("Thu, Feb 18 · 7:00 PM · Trivia night · 6 spots left");
    });

    it("Confirm a member's own sign-ups start with Signed up and the others don't, and a cancelled sign-up isn't marked", async () => {
      const { w, ada } = await standardWeek();
      const dinner = (await w.db.select().from(w.s.events)).find(
        (e: { title: string }) => e.title === "Actives only dinner",
      );
      await w.signUp(dinner.id, ada.id, {
        cancelledAt: w.at("2027-02-13T10:00"),
      });
      await w.sunday();

      const lines = linesOf(w.to(A_ADDRESS)[0]!);
      const line = (title: string) => lines.find((l) => l.includes(title))!;
      expect(line("Movie night")).toContain(
        "Signed up · Tue, Feb 16 · 6:00 PM · Movie night",
      );
      expect(line("Trivia night")).toContain(
        "Signed up · Thu, Feb 18 · 7:00 PM · Trivia night",
      );
      expect(line("Actives only dinner")).not.toContain("Signed up");
      expect(line("Service day")).not.toContain("Signed up");

      // Someone who signed up for nothing sees no mark at all.
      expect(w.to(C_ADDRESS)[0]!.text).not.toContain("Signed up");
    });

    it("Confirm each event's title links to the event and the spots show only when the event has a limit and it isn't the member's own", async () => {
      const { w, movie, trivia, full } = await standardWeek();
      await w.insert(w.s.featureSwitches, {
        name: "waiting-list",
        state: "everyone",
      });
      /** Puts a new member, who gets no email, on the event's list. */
      const onList = async (eventId: string, holdUntil: Date | null = null) =>
        w.insert(w.s.eventWaitlist, {
          eventId,
          memberId: (await w.member(null, null)).id,
          joinedAt: w.at("2027-02-13T10:00"),
          offeredAt: holdUntil && SUNDAY_6PM,
          holdUntil,
        });
      // One of trivia's six open spots is held for someone, so five are left.
      await onList(trivia.id, w.at("2027-02-15T18:15"));
      for (let i = 0; i < 3; i++) await onList(full.id);
      const nearly = await w.event("Nearly full", "2027-02-19T09:00", {
        attendanceLimit: 2,
      });
      const quiet = await w.event("Nobody in line", "2027-02-19T12:00", {
        attendanceLimit: 1,
      });
      for (const event of [nearly, quiet])
        await w.signUp(event.id, (await w.member(null, null)).id);
      await w.sunday();

      const ada = w.to(A_ADDRESS)[0]!;
      const lines = linesOf(ada);
      const line = (title: string) => lines.find((l) => l.includes(title))!;
      // Ada signed up for trivia; Ben didn't.
      expect(
        linesOf(w.to(B_ADDRESS)[0]!).find((l) => l.includes("Trivia night")),
      ).toContain("Thu, Feb 18 · 7:00 PM · Trivia night · 5 spots left");
      expect(line("Trivia night")).not.toMatch(/spots?|left|Full/);
      expect(line("Service day")).toContain(
        "Sat, Feb 20 · 9:00 AM · Service day · Full · 3 waiting",
      );
      expect(line("Nearly full")).toContain("Nearly full · 1 spot left");
      expect(line("Nobody in line")).toContain("Nobody in line · Full");
      expect(line("Nobody in line")).not.toMatch(/waiting/);
      expect(line("Movie night")).not.toMatch(/spots?|left|Full/);
      for (const [id, title] of [
        [movie.id, "Movie night"],
        [trivia.id, "Trivia night"],
        [full.id, "Service day"],
      ]) {
        expect(ada.html).toMatch(
          new RegExp(`href="${SITE}/events/${id}"[^>]*>[^<]*${title}[^<]*<`),
        );
      }
    });

    it("Confirm a held spot and a waiting-list place are marked and leave out the spots, a held one is listed even when they may no longer sign up, and one they're passed over for isn't", async () => {
      const w = await world();
      await w.insert(w.s.featureSwitches, {
        name: "waiting-list",
        state: "everyone",
      });
      const ada = await w.member(A_ADDRESS, w.active);
      const other = await w.member(null, null);
      const pledges = {
        accountTypeIds: [w.pledge],
        groupIds: [],
        positionIds: [],
      };
      const limited = { attendanceLimit: 2 };
      const narrowed = { ...limited, whoCanSignUp: pledges };
      const until = w.at("2027-02-15T18:15");
      const onList = async (
        title: string,
        day: number,
        over: Record<string, unknown>,
        holdUntil: Date | null = null,
      ) => {
        const event = await w.event(title, `2027-02-${day}T18:00`, over);
        await w.signUp(event.id, other.id);
        await w.insert(w.s.eventWaitlist, {
          eventId: event.id,
          memberId: ada.id,
          joinedAt: w.at("2027-02-13T10:00"),
          offeredAt: holdUntil && SUNDAY_6PM,
          holdUntil,
        });
      };
      await onList("Held one", 16, limited, until);
      await onList("Held though narrowed", 17, narrowed, until);
      await onList("Waiting one", 18, { attendanceLimit: 1 });
      await onList("Passed over", 19, narrowed);
      await w.sunday();

      const lines = linesOf(w.to(A_ADDRESS)[0]!);
      const line = (title: string) => lines.find((l) => l.includes(title));
      const held = "Spot held until 6:15 PM Mon, Feb 15 · ";
      for (const [title, start] of [
        ["Held one", `${held}Tue, Feb 16 · 6:00 PM · `],
        ["Held though narrowed", `${held}Wed, Feb 17 · 6:00 PM · `],
        ["Waiting one", "Waiting list · Thu, Feb 18 · 6:00 PM · "],
      ] as const) {
        expect(line(title)).toContain(start + title);
        expect(line(title)).not.toMatch(/spots?|left|Full|\d+ waiting/);
      }
      expect(line("Passed over")).toBeUndefined();
    });

    it("Confirm only events the member can see and sign up for are listed, and full events still are", async () => {
      const { w, full } = await standardWeek();
      // With waiting lists off, a place left on one isn't counted out. A switch
      // with no row counts as on here, so it needs one that says off.
      await w.insert(w.s.featureSwitches, {
        name: "waiting-list",
        state: "off",
      });
      (await load("@root/server/features/check.ts")).clearSwitchCache();
      await w.insert(w.s.eventWaitlist, {
        eventId: full.id,
        memberId: (await w.member(null, null)).id,
        joinedAt: w.at("2027-02-13T10:00"),
      });
      await w.sunday();
      const service = linesOf(w.to(C_ADDRESS)[0]!).find((l) =>
        l.includes("Service day"),
      );
      expect(service).toContain("Service day · Full");
      expect(service).not.toMatch(/waiting/);

      const titles = (address: string) =>
        linesOf(w.to(address)[0]!)
          .join("\n")
          .match(
            /Movie night|Actives only dinner|Trivia night|Pledge retreat|Service day|Earlier on Sunday|Next month gala|Long ago|Locked already/g,
          );
      // Ada: not the pledge retreat (she may see it but not sign up).
      expect(titles(A_ADDRESS)).toEqual([
        "Movie night",
        "Actives only dinner",
        "Trivia night",
        "Service day",
      ]);
      // Ben: not the Actives-only dinner (he can't see it).
      expect(titles(B_ADDRESS)).toEqual([
        "Movie night",
        "Trivia night",
        "Pledge retreat",
        "Service day",
      ]);
      // Cy: neither restricted event.
      expect(titles(C_ADDRESS)).toEqual([
        "Movie night",
        "Trivia night",
        "Service day",
      ]);
    });

    it("Confirm events outside the coming week and events whose sign-ups are locked or that are cancelled are left out", async () => {
      const { w } = await standardWeek();
      await w.sunday();
      for (const m of w.sent()) {
        for (const left of [
          "Earlier on Sunday",
          "Next month gala",
          "Long ago",
          "Locked already",
          "Called off",
        ]) {
          expect(m.text, left).not.toContain(left);
        }
      }
    });

    it("Confirm the email carries the unsubscribe link and never shows up in HQ's notifications list", async () => {
      const { w, ada } = await standardWeek();
      await w.sunday();

      const mail = w.to(A_ADDRESS)[0]!;
      expect(mail.listUnsubscribe).toMatch(
        /\/unsubscribe\/[^/>\s]+\/one-click/,
      );
      expect(mail.text).toContain("Turn off these emails");
      expect(mail.html).toContain("Turn off these emails");

      const { readUnsubscribeToken } = await load(
        "@root/server/notifications/unsubscribe.ts",
      );
      const token = /\/unsubscribe\/([^/>\s]+)\/one-click/.exec(
        mail.listUnsubscribe,
      )![1];
      expect(readUnsubscribeToken(token)).toEqual({
        memberId: ada.id,
        kind: "weekly-events",
      });
      expect(await w.db.select().from(w.s.notifications)).toHaveLength(0);
    });

    it("Confirm a removed member and a member with no email address get nothing", async () => {
      const { w } = await standardWeek();
      await w.member("gone@example.test", w.active, {
        removedAt: w.at("2027-02-01T10:00"),
      });
      await w.sunday();
      expect(w.sentTo()).toEqual(ALL);
    });
  },
);

describe("When there is nothing to send", () => {
  it("Confirm no events next week means no email to anyone", async () => {
    const w = await world();
    await w.member(A_ADDRESS, w.active);
    await w.member(B_ADDRESS, w.pledge);
    await w.event("Next month gala", "2027-02-25T19:00");
    const result = await w.sunday();
    expect(result.failed).toBe(0);
    expect(w.sent()).toHaveLength(0);
    expect(w.sentTo()).toEqual([]);
  });

  it("Confirm a member who can't sign up for any event next week gets no email while others do", async () => {
    const w = await world();
    await w.member(A_ADDRESS, w.active);
    await w.member(B_ADDRESS, w.pledge);
    await w.event("Actives only dinner", "2027-02-17T18:00", {
      whoCanSee: { accountTypeIds: [w.active], groupIds: [], positionIds: [] },
    });
    await w.sunday();
    expect(w.sentTo()).toEqual([A_ADDRESS]);
    expect(w.to(A_ADDRESS)[0]!.subject).toBe("This week: 1 event");
  });
});

// --- turning it off ----------------------------------------------------------

describe("Turning the weekly email off", () => {
  it("Confirm the settings row starts with email on and push off, is email only, and is the last row of Events", async () => {
    const { w, ada } = await standardWeek();
    const { SETTING_KINDS } = await load("@root/server/notifications/kinds.ts");
    const { loadChoices, shownKinds } = await load(
      "@root/server/notifications/preferences.ts",
    );
    const { loadAccess } = await load("@root/server/permissions/check.ts");
    const { setNotificationChoice } = await load(
      "@root/server/actions/notification-settings.ts",
    );

    const row = SETTING_KINDS.find(
      (k: { id: string }) => k.id === "weekly-events",
    );
    expect(row).toMatchObject({
      group: "events",
      label: "This week's events",
      detail:
        "Every Sunday at 6:00 PM, your events in the coming week and others you can sign up for.",
    });
    const events = SETTING_KINDS.filter(
      (k: { group: string }) => k.group === "events",
    );
    expect(events.at(-1).id).toBe("weekly-events");

    expect((await loadChoices(w.db, ada.id))["weekly-events"]).toEqual({
      push: false,
      email: true,
    });
    expect(await shownKinds(w.db, await loadAccess(w.db, ada.id))).toContain(
      "weekly-events",
    );

    const push = await setNotificationChoice(
      w.db,
      { memberId: ada.id },
      { kind: "weekly-events", channel: "push", on: true },
    );
    expect(push.ok).toBe(false);
    const email = await setNotificationChoice(
      w.db,
      { memberId: ada.id },
      { kind: "weekly-events", channel: "email", on: false },
    );
    expect(email.ok, JSON.stringify(email)).toBe(true);
  });

  it("Confirm a member who turned off This week's events in Notification settings gets nothing while the others still do", async () => {
    const { w, ada } = await standardWeek();
    const { setNotificationChoice } = await load(
      "@root/server/actions/notification-settings.ts",
    );
    const off = await setNotificationChoice(
      w.db,
      { memberId: ada.id },
      { kind: "weekly-events", channel: "email", on: false },
    );
    expect(off.ok, JSON.stringify(off)).toBe(true);
    await w.sunday();
    expect(w.sentTo()).toEqual([B_ADDRESS, C_ADDRESS]);
  });

  it("Confirm using the email's unsubscribe link stops the next Sunday's email, and Undo brings it back", async () => {
    const { w } = await standardWeek();
    const { unsubscribeEmails, resubscribeEmails } = await load(
      "@root/server/actions/notification-settings.ts",
    );
    await w.sunday();
    const token = /\/unsubscribe\/([^/>\s]+)\/one-click/.exec(
      w.to(A_ADDRESS)[0]!.listUnsubscribe,
    )![1];
    expect(w.sentTo()).toEqual(ALL);

    const done = await unsubscribeEmails(w.db, { token });
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(done.data).toEqual({ kind: "weekly-events" });

    // A week later: Monday's sweep sets up the next Sunday, which goes out.
    const NEXT_MONDAY = new Date("2027-02-15T12:00:00Z");
    await w.event("Bowling", "2027-02-23T19:00");
    await w.sweep(NEXT_MONDAY);
    await w.deliver(new Date("2027-02-22T00:00:00Z"));
    expect(w.sentTo()).toEqual([...ALL, B_ADDRESS, C_ADDRESS].sort());

    await resubscribeEmails(w.db, { token });
    await w.event("Bake sale", "2027-03-02T12:00");
    await w.sweep(new Date("2027-02-22T12:00:00Z"));
    await w.deliver(new Date("2027-03-01T00:00:00Z"));
    expect(w.to(A_ADDRESS)).toHaveLength(2);
    expect(w.to(A_ADDRESS)[1]!.text).toContain("Bake sale");
  });
});

// --- the notifications feature switch ----------------------------------------

describe("The notifications feature switch", () => {
  it("Confirm nothing is sent while the notifications switch is off", async () => {
    const w = await world({ notifications: "off" });
    await w.member(A_ADDRESS, w.active);
    await w.event("Movie night", "2027-02-16T18:00");
    const result = await w.sunday();
    expect(result.failed).toBe(0);
    expect(w.sent()).toHaveLength(0);
  });

  it("Confirm with no switch row nothing is sent in production, and the email goes out elsewhere", async () => {
    process.env.VERCEL_ENV = "production";
    const prod = await world({ notifications: null });
    await prod.member(A_ADDRESS, prod.active);
    await prod.event("Movie night", "2027-02-16T18:00");
    await prod.sunday();
    expect(prod.sent()).toHaveLength(0);

    process.env.VERCEL_ENV = "preview";
    const other = await world({ notifications: null });
    await other.member(A_ADDRESS, other.active);
    await other.event("Movie night", "2027-02-16T18:00");
    await other.sunday();
    expect(other.sentTo()).toEqual([A_ADDRESS]);
  });

  it("Confirm a switch set to some people sends only to the people it reaches", async () => {
    const w = await world({ notifications: "some" });
    const ada = await w.member(A_ADDRESS, w.active);
    await w.member(B_ADDRESS, w.pledge);
    await w.db
      .insert(w.s.featureSwitchAudience)
      .values({ switchName: "notifications", memberId: ada.id });
    await w.event("Movie night", "2027-02-16T18:00");
    await w.sunday();
    expect(w.sentTo()).toEqual([A_ADDRESS]);
  });
});

// --- the job -----------------------------------------------------------------

describe("The Sunday job", () => {
  it("Confirm the daily sweep schedules one job for the coming Sunday 6:00 PM chapter time, however many days it runs, and sends nothing itself", async () => {
    const w = await world();
    await w.member(A_ADDRESS, w.active);
    await w.event("Movie night", "2027-02-16T18:00");

    await w.sweep(MONDAY_BEFORE);
    let jobs = await w.jobs();
    expect(jobs.map((j) => j.runAt.toISOString())).toEqual([
      SUNDAY_6PM.toISOString(),
    ]);
    // QStash is asked to call HQ back then, once.
    const handed = w.qstash.published.filter((p) =>
      p.deduplicationId?.includes(jobs[0]!.key),
    );
    expect(handed).toHaveLength(1);
    expect(handed[0]!.delaySeconds).toBe(
      (SUNDAY_6PM.getTime() - MONDAY_BEFORE.getTime()) / 1000,
    );

    for (const day of [
      "2027-02-09T12:00:00Z",
      "2027-02-10T12:00:00Z",
      "2027-02-13T12:00:00Z",
      "2027-02-14T12:00:00Z", // the Sunday itself, at 6:00 AM
    ]) {
      await w.sweep(new Date(day));
    }
    jobs = await w.jobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.runAt.toISOString()).toBe(SUNDAY_6PM.toISOString());
    expect(w.sent(), "the sweep sends nothing").toHaveLength(0);
  });

  it("Confirm the Monday sweep after a Sunday schedules the following Sunday", async () => {
    const w = await world();
    await w.member(A_ADDRESS, w.active);
    await w.event("Movie night", "2027-02-16T18:00");
    await w.sunday();
    expect(w.sentTo()).toEqual([A_ADDRESS]);

    await w.sweep(new Date("2027-02-15T12:00:00Z"));
    const jobs = await w.jobs();
    expect(jobs.map((j) => j.runAt.toISOString())).toEqual([
      "2027-02-15T00:00:00.000Z",
      "2027-02-22T00:00:00.000Z",
    ]);
  });

  it("Confirm Sunday 6:00 PM follows the chapter's clock when daylight saving starts", async () => {
    const w = await world();
    await w.sweep(new Date("2027-03-08T12:00:00Z")); // Mon Mar 8, still winter time
    const [job] = await w.jobs();
    // Sun Mar 14 6:00 PM is already summer time (UTC-5).
    expect(job!.runAt.toISOString()).toBe("2027-03-14T23:00:00.000Z");
  });

  it("Confirm a retried job doesn't email anyone twice", async () => {
    const { w } = await standardWeek();
    await w.sweep(MONDAY_BEFORE);
    w.flaky.add(B_ADDRESS);
    const first = await w.deliver(SUNDAY_6PM);
    expect(first.failed).toBe(1);

    w.flaky.clear();
    const retry = await w.deliver(new Date("2027-02-15T00:05:00Z"));
    expect(retry.failed).toBe(0);
    expect(w.sentTo(), "each person once").toEqual(ALL);

    // Delivered again after it finished: nothing more.
    await w.deliver(new Date("2027-02-15T00:20:00Z"));
    await w.deliver(new Date("2027-02-15T12:00:00Z"));
    expect(w.sentTo()).toEqual(ALL);
  });

  it("Confirm the real handlers and daily sweep include the weekly events email", async () => {
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const { WEEKLY_EVENTS_KIND } = await load(
      "@root/server/email/weekly-events.ts",
    );
    expect(typeof handlers[WEEKLY_EVENTS_KIND]).toBe("function");
    const src = jobWorkSource();
    expect(src).toMatch(/weeklyEventsHandlers\s*\(/);
    expect(src).toMatch(/createWeeklyEventsTask\s*\(/);
  });
});
