// Acceptance tests for push notifications, server side and service worker
// (Vitest, PGlite). The settings screen is in push-notifications.spec.ts.
//
// The interface these tests build to:
//   server/features/entries/push-notifications.ts  a `push-notifications` switch, paths []
//   server/actions/push.ts
//     subscribePush(db, actor, { endpoint, keys: { p256dh, auth } })   "push.subscribe"
//     unsubscribePush(db, actor, { endpoint })                         "push.unsubscribe"
//       both any member, behind `push-notifications`
//   server/notifications/send.ts   sendNotification and sendNotificationToMembers queue an
//       outbox row, key `push:<notification id>`, kind "push", payload { notificationId };
//       with `pushFrom` (not pushed before this time) in the future, a scheduled_job with
//       that key and kind instead. The waiting list passes when waking hours next open.
//   server/notifications/push.ts   createPushHandler(send?), registered as "push";
//       send(subscription, payload, { urgency }) rejects with `statusCode` on failure
//   public/sw.js                   shows a push, and opens its url in a new window when
//       clicked, never moving a window already open
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier.slice("@root/".length));
}

// Noon in the chapter (America/Los_Angeles, UTC-8 in February).
const NOW = new Date("2027-02-10T20:00:00Z");

let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  (await load("@root/server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

type Subscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};
type Push = {
  endpoint: string;
  keys: Subscription["keys"];
  payload: { title: string; body: string; url: string; tag: string };
  urgency: string;
};

const phone = (name: string): Subscription => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}-${randomUUID()}`,
  keys: { p256dh: `p256dh-${name}`, auth: `auth-${name}` },
});

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  const rows = async (query: string, ...params: unknown[]) =>
    (await t.client.query(query, params)).rows as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const setSetting = (name: string, value: string) =>
    db
      .insert(s.chapterSettings)
      .values({ name, value })
      .onConflictDoUpdate({ target: s.chapterSettings.name, set: { value } });
  await setSetting("timeZone", "America/Los_Angeles");

  let n = 0;
  const member = async () => {
    const m = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
    return { memberId: m.id };
  };
  const ana = await member();
  const ben = await member();

  const { sendNotification, sendNotificationToMembers } = await load(
    "@root/server/notifications/send.ts",
  );
  const notice = (extra: Record<string, unknown> = {}) => ({
    key: `k-${randomUUID()}`,
    category: "events",
    kind: "event-moved",
    icon: "clock",
    text: [
      { text: "Beach cleanup", bold: true },
      { text: " is now at De Anza Cove." },
    ],
    href: "/events",
    ...extra,
  });
  const sendTo = async (
    memberId: string,
    extra: Record<string, unknown> = {},
  ): Promise<string> =>
    (await sendNotification(db, { ...notice(extra), memberId })).id;

  /** A phone the member turned push on for, saved as the browser would have. */
  const subscribed = async (memberId: string, name = "phone") => {
    const sub = phone(name);
    await insert(s.pushSubscriptions, {
      memberId,
      endpoint: sub.endpoint,
      ...sub.keys,
    });
    return sub;
  };
  const subscriptions = () =>
    rows(
      "select member_id, endpoint, p256dh, auth, last_used_at from push_subscriptions order by endpoint",
    );
  const queued = () =>
    rows(
      "select key, kind, payload, done_at from outbox where kind = 'push' order by created_at",
    );
  const jobs = () =>
    rows("select key, kind, payload, run_at from scheduled_job");

  const choose = async (memberId: string, kind: string, on: boolean) => {
    const { setNotificationChoice } = await load(
      "@root/server/actions/notification-settings.ts",
    );
    const r = await setNotificationChoice(
      db,
      { memberId },
      { kind, channel: "push", on },
    );
    expect(r).toMatchObject({ ok: true });
  };
  const switchOff = async (name: string) => {
    await insert(s.featureSwitches, { name, state: "off" });
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  };

  /** Stands in for the push services: records what arrives, and fails on request. */
  const pushes: Push[] = [];
  const failing = new Map<string, number>();
  const send = async (
    subscription: Subscription,
    payload: string,
    options: { urgency: string },
  ) => {
    const status = failing.get(subscription.endpoint);
    if (status) {
      throw Object.assign(new Error(`push service said ${status}`), {
        statusCode: status,
      });
    }
    pushes.push({
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      payload: JSON.parse(payload),
      urgency: options.urgency,
    });
  };
  /** Carries out the waiting pushes (and, with `forJob`, a job that has come due). */
  const deliver = async (forJob?: string) => {
    const outbox = await load("@root/server/jobs/outbox.ts");
    const { createPushHandler } = await load(
      "@root/server/notifications/push.ts",
    );
    return (await outbox.processOutbox(
      db,
      { push: createPushHandler(send) },
      { forJob },
    )) as { processed: number; failed: number };
  };

  return {
    db,
    s,
    clock,
    rows,
    insert,
    setSetting,
    member,
    ana,
    ben,
    notice,
    sendTo,
    sendNotificationToMembers,
    subscribed,
    subscriptions,
    queued,
    jobs,
    choose,
    switchOff,
    pushes,
    failing,
    deliver,
  };
}

const actions = () => load("@root/server/actions/push.ts");

describe("Subscribing a phone", () => {
  it("Confirm turning on push saves the phone for the member, and it is recorded in the audit log", async () => {
    const w = await world();
    const { subscribePush } = await actions();
    const sub = phone("ana");
    expect(await subscribePush(w.db, w.ana, sub)).toMatchObject({ ok: true });
    expect(await w.subscriptions()).toEqual([
      {
        member_id: w.ana.memberId,
        endpoint: sub.endpoint,
        ...sub.keys,
        last_used_at: null,
      },
    ]);
    expect(await w.rows("select action from audit_log")).toEqual([
      { action: "push.subscribe" },
    ]);
  });

  it("Confirm a shared phone subscribed again by another member moves to them with its new keys, and the first member can't remove it", async () => {
    const w = await world();
    const { subscribePush, unsubscribePush } = await actions();
    const sub = phone("shared");
    await subscribePush(w.db, w.ana, sub);
    // Queued for Ana while the phone was still hers.
    await w.sendTo(w.ana.memberId);
    const keys = { p256dh: "new-p256dh", auth: "new-auth" };
    expect(
      await subscribePush(w.db, w.ben, { endpoint: sub.endpoint, keys }),
    ).toMatchObject({ ok: true });
    expect(await w.subscriptions()).toEqual([
      expect.objectContaining({ member_id: w.ben.memberId, ...keys }),
    ]);
    await w.deliver();
    expect(w.pushes, "Ana's notification stays off Ben's phone").toEqual([]);

    await unsubscribePush(w.db, w.ana, { endpoint: sub.endpoint });
    expect(await w.subscriptions()).toHaveLength(1);
    expect(
      await unsubscribePush(w.db, w.ben, { endpoint: sub.endpoint }),
    ).toMatchObject({ ok: true });
    expect(await w.subscriptions()).toEqual([]);
  });

  it("Confirm only https addresses of real push services are accepted", async () => {
    const w = await world();
    const { subscribePush } = await actions();
    const keys = { p256dh: "p256dh", auth: "auth" };
    const real = [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-by3p.notify.windows.com/w/?token=abc",
    ];
    for (const endpoint of real)
      expect(
        await subscribePush(w.db, w.ana, { endpoint, keys }),
        endpoint,
      ).toMatchObject({ ok: true });

    const others = [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://example.com/push",
      "https://fcm.googleapis.com.example.com/abc",
      "https://fcm.googleapis.com@example.com/abc",
      "https://example.com/https://fcm.googleapis.com/abc",
      "https://evilpush.apple.com/abc",
      "https://localhost/abc",
      "https://127.0.0.1/abc",
      "not an address",
    ];
    for (const endpoint of others)
      expect(
        await subscribePush(w.db, w.ana, { endpoint, keys }),
        endpoint,
      ).toMatchObject({ ok: false, error: "invalid-input" });
    expect(await w.subscriptions()).toHaveLength(real.length);
  });

  it("Confirm both push actions refuse a signed-out visitor, and answer not found while the push-notifications switch is off", async () => {
    const w = await world();
    const { subscribePush, unsubscribePush } = await actions();
    const mine = await w.subscribed(w.ana.memberId);
    for (const result of [
      await subscribePush(w.db, null, phone("nobody")),
      await unsubscribePush(w.db, null, { endpoint: mine.endpoint }),
    ])
      expect(result).toEqual({ ok: false, error: "not-signed-in" });

    await w.switchOff("push-notifications");
    for (const result of [
      await subscribePush(w.db, w.ana, phone("new")),
      await unsubscribePush(w.db, w.ana, { endpoint: mine.endpoint }),
    ])
      expect(result).toEqual({ ok: false, error: "not-found" });
    expect(await w.subscriptions()).toEqual([
      expect.objectContaining({ endpoint: mine.endpoint }),
    ]);
  });
});

describe("Sending a push", () => {
  it("Confirm a kind with push on reaches every one of the member's phones, saying what happened and opening that notification", async () => {
    const w = await world();
    const one = await w.subscribed(w.ana.memberId, "one");
    const two = await w.subscribed(w.ana.memberId, "two");
    await w.subscribed(w.ben.memberId, "ben");
    const id = await w.sendTo(w.ana.memberId);

    expect(await w.deliver()).toEqual({ processed: 1, failed: 0 });
    expect(w.pushes.map((p) => p.endpoint).sort()).toEqual(
      [one.endpoint, two.endpoint].sort(),
    );
    const { appName, getChapterSettings } = await load(
      "@root/server/chapter-settings.ts",
    );
    for (const push of w.pushes) {
      expect(push.payload).toEqual({
        title: appName(await getChapterSettings(w.db)),
        body: "Beach cleanup is now at De Anza Cove.",
        url: `/notifications/open/${id}`,
        tag: id,
      });
    }
    expect(w.pushes.find((p) => p.endpoint === one.endpoint)!.keys).toEqual(
      one.keys,
    );
    const used = (await w.subscriptions()).filter((s) => s.last_used_at);
    expect(used.map((s) => s.endpoint).sort()).toEqual(
      [one.endpoint, two.endpoint].sort(),
    );
  });

  it("Confirm a push goes through the outbox: queued once with its notification, sent only by the delivery, and undone with the change", async () => {
    const w = await world();
    await w.subscribed(w.ana.memberId, "one");
    await w.subscribed(w.ana.memberId, "two");
    const n = w.notice({ key: "same" });
    const id = await w.sendTo(w.ana.memberId, n);
    await w.sendTo(w.ana.memberId, n);
    expect(await w.queued()).toEqual([
      {
        key: `push:${id}`,
        kind: "push",
        payload: { notificationId: id },
        done_at: null,
      },
    ]);
    expect(w.pushes, "nothing is sent inside the change").toEqual([]);
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    expect(typeof handlers["push"]).toBe("function");

    await expect(
      w.db.transaction(async (tx: unknown) => {
        const { sendNotification } = await load(
          "@root/server/notifications/send.ts",
        );
        await sendNotification(tx, {
          ...w.notice(),
          memberId: w.ana.memberId,
        });
        throw new Error("undo");
      }),
    ).rejects.toThrow("undo");
    expect(await w.queued()).toHaveLength(1);
  });

  it("Confirm a kind with push off, or a member with no phone subscribed, gets no push", async () => {
    const w = await world();
    await w.subscribed(w.ana.memberId);
    // Credit starts with push off; event-moved starts with it on.
    await w.sendTo(w.ana.memberId, { kind: "credit-added" });
    await w.choose(w.ana.memberId, "event-changed", false);
    await w.sendTo(w.ana.memberId);
    await w.sendTo(w.ben.memberId);
    expect(await w.queued()).toEqual([]);

    await w.choose(w.ana.memberId, "credit", true);
    await w.sendTo(w.ana.memberId, { kind: "credit-added" });
    expect(await w.queued()).toHaveLength(1);
  });

  it("Confirm something sent to many members at once is pushed to those with push on and a phone", async () => {
    const w = await world();
    const cat = await w.member();
    const ana = await w.subscribed(w.ana.memberId);
    await w.subscribed(w.ben.memberId);
    await w.choose(w.ben.memberId, "event-changed", false);
    await w.sendNotificationToMembers(
      w.db,
      [w.ana.memberId, w.ben.memberId, cat.memberId],
      w.notice(),
    );
    expect(await w.queued()).toHaveLength(1);
    await w.deliver();
    expect(w.pushes.map((p) => p.endpoint)).toEqual([ana.endpoint]);
  });

  it("Confirm a push queued before the member turned that kind off, or before either switch went off, is not sent", async () => {
    for (const change of [
      "choice",
      "push-notifications",
      "notifications",
    ] as const) {
      const w = await world();
      await w.subscribed(w.ana.memberId);
      await w.sendTo(w.ana.memberId);
      expect(await w.queued()).toHaveLength(1);
      if (change === "choice")
        await w.choose(w.ana.memberId, "event-changed", false);
      else await w.switchOff(change);

      expect(await w.deliver(), change).toEqual({ processed: 1, failed: 0 });
      expect(w.pushes, change).toEqual([]);
    }
  });

  it("Confirm a phone whose subscription the push service says is gone is removed, and the others still get the push", async () => {
    const w = await world();
    const gone = await w.subscribed(w.ana.memberId, "gone");
    const missing = await w.subscribed(w.ana.memberId, "missing");
    const works = await w.subscribed(w.ana.memberId, "works");
    w.failing.set(gone.endpoint, 410);
    w.failing.set(missing.endpoint, 404);
    await w.sendTo(w.ana.memberId);

    expect(await w.deliver()).toEqual({ processed: 1, failed: 0 });
    expect(w.pushes.map((p) => p.endpoint)).toEqual([works.endpoint]);
    expect((await w.subscriptions()).map((s) => s.endpoint)).toEqual([
      works.endpoint,
    ]);
  });

  it("Confirm any other failure keeps the phone and retries it, without sending again to phones already reached", async () => {
    const w = await world();
    // Subscribed first, so a handler that stops at the first failure shows.
    const down = await w.subscribed(w.ana.memberId, "down");
    const works = await w.subscribed(w.ana.memberId, "works");
    w.failing.set(down.endpoint, 500);
    await w.sendTo(w.ana.memberId);

    expect(await w.deliver()).toEqual({ processed: 0, failed: 1 });
    expect(w.pushes.map((p) => p.endpoint)).toEqual([works.endpoint]);
    expect(await w.subscriptions()).toHaveLength(2);
    expect((await w.queued())[0]!.done_at).toBeNull();

    w.failing.clear();
    expect(await w.deliver()).toEqual({ processed: 1, failed: 0 });
    expect(w.pushes.map((p) => p.endpoint)).toEqual([
      works.endpoint,
      down.endpoint,
    ]);
  });
});

describe("Announcements", () => {
  const BANNER = {
    bannerText: "Rush week starts Monday",
    bannerUntil: "2027-02-12T09:00",
  };

  async function announcing() {
    const w = await world();
    const term = await w.insert(w.s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    });
    const group = await w.insert(w.s.groups, {
      name: "Executive Board",
      isExecutiveBoard: true,
    });
    const position = await w.insert(w.s.positions, {
      groupId: group.id,
      name: "President",
    });
    const onBoard = async (memberId: string) => {
      await w.db
        .insert(w.s.positionHolders)
        .values({ positionId: position.id, memberId, termId: term.id });
    };
    const poster = await w.member();
    const role = await w.insert(w.s.roles, { name: "Poster" });
    await w.db
      .insert(w.s.rolePermissions)
      .values({ roleId: role.id, permission: "post-announcements" });
    await w.db.insert(w.s.grants).values({
      roleId: role.id,
      termId: term.id,
      memberId: poster.memberId,
    });
    const { postAnnouncement } = await load(
      "@root/server/actions/announcements.ts",
    );
    const post = async (extra: Record<string, unknown> = {}) => {
      const r = await postAnnouncement(w.db, poster, {
        text: "Chapter meeting moved to Thursday.",
        audience: { kind: "everyone" },
        ...extra,
      });
      expect(r).toMatchObject({ ok: true });
    };
    return { ...w, poster, onBoard, post };
  }

  it("Confirm an announcement with an Urgent banner is pushed to every subscribed phone in its audience, whatever their settings", async () => {
    const w = await announcing();
    const cat = await w.member();
    await w.onBoard(w.ana.memberId);
    await w.onBoard(w.ben.memberId);
    // Announcements start with push off; Ben has also turned it off himself.
    await w.choose(w.ben.memberId, "announcement", false);
    const ana = await w.subscribed(w.ana.memberId, "ana");
    const ben = await w.subscribed(w.ben.memberId, "ben");
    await w.subscribed(cat.memberId, "cat");

    await w.post({
      ...BANNER,
      bannerTone: "urgent",
      audience: { kind: "executive-board" },
    });
    expect(await w.queued()).toHaveLength(2);
    expect(await w.deliver()).toEqual({ processed: 2, failed: 0 });
    expect(w.pushes.map((p) => p.endpoint).sort()).toEqual(
      [ana.endpoint, ben.endpoint].sort(),
    );
    for (const push of w.pushes) {
      expect(push.urgency).toBe("high");
      expect(push.payload.body).toContain(
        "posted an urgent announcement: Chapter meeting moved to Thursday.",
      );
    }
  });

  it("Confirm Standard and Important announcements, and Warning or Notice banners, follow each member's choice", async () => {
    const w = await announcing();
    await w.subscribed(w.ana.memberId, "ana");
    const ben = await w.subscribed(w.ben.memberId, "ben");
    await w.choose(w.ben.memberId, "announcement", true);

    const ordinary = [
      {},
      { priority: "important" },
      { ...BANNER, bannerTone: "warning" },
      { ...BANNER, bannerTone: "notice" },
    ];
    for (const extra of ordinary) await w.post(extra);
    expect(await w.deliver()).toEqual({
      processed: ordinary.length,
      failed: 0,
    });
    expect(w.pushes.map((p) => p.endpoint)).toEqual(
      ordinary.map(() => ben.endpoint),
    );
  });
});

describe("A push that waits", () => {
  it("Confirm a notification not to be pushed before a time waits for that time's quarter hour, and any other is pushed at once even at night", async () => {
    const w = await world();
    await w.subscribed(w.ana.memberId);
    w.clock.pinClock(new Date("2027-02-11T07:00:00Z")); // 11 PM
    await w.sendTo(w.ana.memberId, { kind: "spot-opened" });
    await w.sendTo(w.ana.memberId, {
      pushFrom: new Date("2027-02-11T06:00:00Z"),
    });
    expect(await w.queued()).toHaveLength(2);
    expect(await w.jobs()).toEqual([]);

    const id = await w.sendTo(w.ana.memberId, {
      pushFrom: new Date("2027-02-11T16:05:00Z"),
    });
    expect(await w.queued()).toHaveLength(2);
    const jobs = await w.jobs();
    expect(jobs).toEqual([
      expect.objectContaining({
        key: `push:${id}`,
        kind: "push",
        payload: { notificationId: id },
      }),
    ]);
    expect(new Date(jobs[0]!.run_at).toISOString()).toBe(
      "2027-02-11T16:15:00.000Z",
    );
  });
});

describe("A spot offer and waking hours", () => {
  type Offered = {
    zone?: string;
    /** The chapter's waking hours, when they aren't the 8 AM to 10 PM it starts with. */
    waking?: [start: string, end: string];
    /** When the spot opens. */
    at: string;
  };

  /**
   * A full event, Ana first on its waiting list asking to be asked, and the
   * member who had the spot cancelling at `at`, so Ana is offered it.
   */
  async function offered({ zone, waking, at }: Offered) {
    const w = await world();
    w.clock.pinClock(new Date("2027-02-09T20:00:00Z"));
    if (zone) await w.setSetting("timeZone", zone);
    if (waking) {
      await w.setSetting("wakingHoursStart", waking[0]);
      await w.setSetting("wakingHoursEnd", waking[1]);
    }
    await w.setSetting("waitlistAskFirst", "true");
    const term = await w.insert(w.s.terms, {
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    });
    const officer = async (permission: string) => {
      const m = await w.member();
      const role = await w.insert(w.s.roles, { name: permission });
      await w.db
        .insert(w.s.rolePermissions)
        .values({ roleId: role.id, permission });
      await w.db
        .insert(w.s.grants)
        .values({ roleId: role.id, termId: term.id, memberId: m.memberId });
      return m;
    };
    const { createRequirement } = await load(
      "@root/server/actions/requirements.ts",
    );
    const events = await load("@root/server/actions/events.ts");
    const service = await createRequirement(
      w.db,
      await officer("set-requirements"),
      { name: "Service", kind: "hours" },
    );
    const creator = await officer("edit-all-calendars");
    const event = await events.createEvent(w.db, creator, {
      title: "Trivia night",
      starts: "2027-03-02T14:00",
      ends: "2027-03-02T16:00",
      attendCredit: [{ requirementId: service.data.id, credit: "2h" }],
      attendanceLimit: 1,
    });
    expect(event).toMatchObject({ ok: true });
    const eventId = event.data.id as string;
    const holder = await w.member();
    expect(
      await events.signUpForEvent(w.db, holder, { id: eventId }),
    ).toMatchObject({ ok: true });
    expect(
      await events.joinWaitlist(w.db, w.ana, { eventId, askFirst: true }),
    ).toMatchObject({ ok: true });
    await w.subscribed(w.ana.memberId);
    // The offer's email is off to start; on, so it can be seen going at once.
    const { setNotificationChoice } = await load(
      "@root/server/actions/notification-settings.ts",
    );
    await setNotificationChoice(w.db, w.ana, {
      kind: "sign-up",
      channel: "email",
      on: true,
    });

    w.clock.pinClock(new Date(`${at}:00Z`));
    expect(
      await events.cancelEventSignUp(w.db, holder, { id: eventId }),
    ).toMatchObject({ ok: true });
    const offers = await w.rows(
      "select id from notifications where member_id = $1 and kind = 'spot-opened'",
      w.ana.memberId,
    );
    expect(offers, "Ana is offered the spot").toHaveLength(1);
    const id = offers[0]!.id as string;
    const pushJobs = async () =>
      (await w.jobs()).filter((j) => j.kind === "push");
    /** Only the push is carried out here: the email and calendar work is set aside. */
    const deliverPush = async () => {
      await w.rows("delete from outbox where kind <> 'push'");
      return w.deliver(`push:${id}`);
    };
    return { ...w, events, creator, eventId, id, pushJobs, deliverPush };
  }

  it("Confirm a spot offered outside waking hours is pushed when the window opens in the chapter's time zone, while the notification and email go at once", async () => {
    const cases: (Offered & { due: string })[] = [
      // 11 PM, and 10 PM exactly: the next morning.
      { at: "2027-02-11T07:00", due: "2027-02-11T16:00" },
      { at: "2027-02-11T06:00", due: "2027-02-11T16:00" },
      // 6 AM: the same morning.
      { at: "2027-02-10T14:00", due: "2027-02-10T16:00" },
      // 11 PM in New York, still evening in Los Angeles.
      {
        zone: "America/New_York",
        at: "2027-02-11T04:00",
        due: "2027-02-11T13:00",
      },
      // The chapter's own window: 9 AM is before a 10:00 start.
      {
        waking: ["10:00", "20:00"],
        at: "2027-02-10T17:00",
        due: "2027-02-10T18:00",
      },
    ];
    for (const { due, ...when } of cases) {
      const w = await offered(when);
      const label = `${when.zone ?? "America/Los_Angeles"} ${when.at}`;
      expect(await w.queued(), label).toEqual([]);
      const jobs = await w.pushJobs();
      expect(jobs, label).toEqual([
        expect.objectContaining({
          key: `push:${w.id}`,
          payload: { notificationId: w.id },
        }),
      ]);
      expect(new Date(jobs[0]!.run_at).toISOString(), label).toBe(
        `${due}:00.000Z`,
      );
      expect(
        await w.rows(
          "select key from outbox where key = $1",
          `notification-email:${w.id}`,
        ),
        label,
      ).toHaveLength(1);

      w.clock.pinClock(new Date(jobs[0]!.run_at));
      expect(await w.deliverPush(), label).toEqual({
        processed: 1,
        failed: 0,
      });
      expect(
        w.pushes.map((p) => p.payload.tag),
        label,
      ).toEqual([w.id]);
    }
  });

  it("Confirm a spot offered inside waking hours is pushed at once", async () => {
    const w = await offered({ at: "2027-02-11T05:45" }); // 9:45 PM
    expect(await w.queued()).toEqual([
      expect.objectContaining({ key: `push:${w.id}` }),
    ]);
    expect(await w.pushJobs()).toEqual([]);
  });

  it("Confirm a spot offer accepted, declined or taken over before the morning is not pushed", async () => {
    for (const over of ["accepted", "declined", "added by an officer"]) {
      const w = await offered({ at: "2027-02-11T07:00" }); // 11 PM
      const { eventId } = w;
      const result =
        over === "accepted"
          ? await w.events.acceptSpot(w.db, w.ana, { eventId })
          : over === "declined"
            ? await w.events.declineSpot(w.db, w.ana, { eventId })
            : await w.events.addToEventList(w.db, w.creator, {
                eventId,
                memberIds: [w.ana.memberId],
              });
      expect(result, over).toMatchObject({ ok: true });

      w.clock.pinClock(new Date("2027-02-11T16:00:00Z")); // 8 AM
      await w.deliverPush();
      // Being added by an officer is news of its own; only the offer is dropped.
      expect(
        w.pushes.map((p) => p.payload.tag),
        over,
      ).not.toContain(w.id);
    }
  });
});

// --- the service worker ----------------------------------------------------------

const ORIGIN = "https://hq.example.test";

/** public/sw.js run in a stand-in for a service worker, with these HQ windows open. */
function worker(windows: number) {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const moved: string[] = [];
  const absolute = (url: string) => new URL(url, `${ORIGIN}/`).href;
  const open = Array.from({ length: windows }, () => {
    const client = {
      url: `${ORIGIN}/events`,
      type: "window",
      visibilityState: "visible",
      focused: false,
      focus: async () => client,
      navigate: async (url: string) => {
        moved.push(absolute(url));
        return client;
      },
      postMessage: (message: unknown) => {
        moved.push(JSON.stringify(message));
      },
    };
    return client;
  });
  const scope: Record<string, unknown> = {
    URL,
    console,
    location: new URL(`${ORIGIN}/sw.js?v=test`),
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      (listeners[type] ??= []).push(fn);
    },
    registration: {
      showNotification: async (
        title: string,
        options: Record<string, unknown>,
      ) => {
        shown.push({ title, options });
      },
    },
    clients: {
      matchAll: async () => open,
      openWindow: async (url: string) => {
        opened.push(absolute(url));
        return null;
      },
    },
  };
  scope["self"] = scope;
  runInContext(readFileSync("public/sw.js", "utf8"), createContext(scope));

  const fire = async (type: string, event: Record<string, unknown>) => {
    const waits: Promise<unknown>[] = [];
    for (const listener of listeners[type] ?? [])
      listener({
        ...event,
        waitUntil: (p: Promise<unknown>) => void waits.push(p),
      });
    await Promise.all(waits);
  };
  return {
    shown,
    opened,
    moved,
    push: (payload: object) =>
      fire("push", {
        data: {
          json: () => payload,
          text: () => JSON.stringify(payload),
        },
      }),
    /** Clicks the notification last shown, and says whether it was closed. */
    async click() {
      const last = shown.at(-1)!;
      let closed = false;
      await fire("notificationclick", {
        action: "",
        notification: {
          title: last.title,
          ...last.options,
          close: () => {
            closed = true;
          },
        },
      });
      return closed;
    },
  };
}

describe("The service worker", () => {
  const payload = {
    title: "APO HQ",
    body: "Beach cleanup is now at De Anza Cove.",
    url: "/notifications/open/abc",
    tag: "abc",
  };

  it("Confirm a push shows a notification with the app's name and what happened", async () => {
    const sw = worker(0);
    await sw.push(payload);
    expect(sw.shown).toEqual([
      {
        title: "APO HQ",
        options: expect.objectContaining({ body: payload.body, tag: "abc" }),
      },
    ]);
  });

  it("Confirm tapping the notification closes it and opens its page in a new window, leaving any open HQ window where it is", async () => {
    for (const windows of [0, 1]) {
      const sw = worker(windows);
      await sw.push(payload);
      expect(sw.shown).toHaveLength(1);
      expect(await sw.click()).toBe(true);
      expect(sw.opened).toEqual([`${ORIGIN}${payload.url}`]);
      // A window already open may hold a half-filled form.
      expect(sw.moved).toEqual([]);
    }
  });
});
