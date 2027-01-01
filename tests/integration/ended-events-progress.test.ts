import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  approveClose,
  closeEvent,
  reopenEvent,
  saveDecisions,
} from "@/server/actions/closing.ts";
import { cancelEvent } from "@/server/actions/events.ts";
import { createBehindNoticesTask } from "@/server/behind-notices.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  chapterSettings,
  credits,
  eventChairCredits,
  eventChairs,
  eventCredits,
  eventLinks,
  events,
  eventSignUps,
  featureSwitches,
  memberAccountTypes,
  members,
  notifications,
  requirementOverrides,
  requirements,
  requirementTargets,
  requirementTerms,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { memberProgress, requirementProgress } from "@/server/progress.ts";
import { createTestDb } from "../support/db.ts";

// An event gives its credit only once someone closes it, which can be days
// after it ends. In between, its hours have to stay in the member's row, and
// nobody may be told they're behind for them.

const H = 60;
const MINUTE = 60_000;
// 50 of the term's 100 days have gone by, so half of any amount is needed.
const NOW = new Date("2027-03-12T00:00:00Z");
const END = "2027-04-30";

let t: Awaited<ReturnType<typeof createTestDb>>;
let term: string;
let active: string;
let officer: { memberId: string };
let approver: { memberId: string };
let me: string;
let savedSwitches: string | undefined;

const ok = <R extends { ok: boolean }>(r: R) => {
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r;
};

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(NOW);
  const person = async (lastName: string) =>
    (
      await t.db
        .insert(members)
        .values({ firstName: "Test", lastName })
        .returning()
    )[0]!.id;
  officer = { memberId: await person("Officer") };
  approver = { memberId: await person("Approver") };
  me = await person("Member");
  await t.db
    .insert(admins)
    .values([{ memberId: officer.memberId }, { memberId: approver.memberId }]);
  [{ id: term }] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-21",
      requirementsStartOn: "2027-01-21",
      endsOn: END,
      isCurrent: true,
    })
    .returning({ id: terms.id });
  [{ id: active }] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning({ id: accountTypes.id });
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: me, termId: term, accountTypeId: active });
  // Started events can be cancelled only while the chapter allows it.
  await t.db
    .insert(chapterSettings)
    .values({ name: "cancelAfterStart", value: "true" });
  await t.db.insert(featureSwitches).values(
    ["events", "requirements", "notifications"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

async function requirement(kind: string, amount: number, name = "Service") {
  const [{ id }] = await t.db
    .insert(requirements)
    .values({ name, color: "blue", kind })
    .returning({ id: requirements.id });
  await t.db.insert(requirementTerms).values({
    requirementId: id,
    termId: term,
  });
  await t.db.insert(requirementTargets).values({
    requirementId: id,
    termId: term,
    accountTypeId: active,
    amount,
  });
  return id;
}

/** An event of an hour that ended this many minutes ago (or will end). */
async function event(
  requirementId: string,
  amount: number,
  {
    endedAgo = MINUTE,
    signedUp = true,
    linkId,
  }: { endedAgo?: number; signedUp?: boolean; linkId?: string } = {},
) {
  const endsAt = new Date(NOW.getTime() - endedAgo);
  const [{ id }] = await t.db
    .insert(events)
    .values({
      title: "Beach cleanup",
      startsAt: new Date(endsAt.getTime() - 60 * MINUTE),
      endsAt,
      organiserMemberId: officer.memberId,
      linkId,
    })
    .returning({ id: events.id });
  await t.db.insert(eventCredits).values({
    eventId: id,
    kind: "attending",
    position: 0,
    requirementId,
    amount,
  });
  if (signedUp) {
    await t.db.insert(eventSignUps).values({ eventId: id, memberId: me });
  }
  return id;
}

const decide = async (
  eventId: string,
  decision: "approved" | "rejected" | "excused",
) =>
  ok(
    await saveDecisions(t.db, officer, {
      eventId,
      decisions: [{ memberId: me, decision, drove: false }],
    }),
  );
const close = async (eventId: string) =>
  ok(await closeEvent(t.db, officer, { eventId }));

const row = async (requirementId: string) =>
  (await memberProgress(t.db, { memberId: me, termId: term })).find(
    (r) => r.requirementId === requirementId,
  )!;
const figures = async (requirementId: string) => {
  const { term: done, waiting, signedUp } = await row(requirementId);
  return { done, waiting, signedUp };
};

/** What the daily sweep tells the member they're behind on, today. */
async function told() {
  await createBehindNoticesTask()({ db: t.db, qstash: null });
  const sent = await t.db.select().from(notifications);
  return sent
    .filter((n) => n.memberId === me && n.kind === "falling-behind")
    .map((n) => ({
      text: (n.parts as { text: string }[]).map((p) => p.text).join(""),
      href: n.href,
    }));
}

describe("an event that has ended and isn't closed", () => {
  it("keeps the hours in the row from the minute it ends until it's closed", async () => {
    const service = await requirement("hours", 20 * H);
    const e = await event(service, 3 * H, { endedAgo: -MINUTE });
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 0,
      signedUp: 3 * H,
    });

    // It ends at this very moment, then a minute ago.
    for (const minutes of [1, 2]) {
      pinClock(new Date(NOW.getTime() + minutes * MINUTE));
      expect(await figures(service)).toEqual({
        done: 0,
        waiting: 3 * H,
        signedUp: 0,
      });
    }

    await decide(e, "approved");
    await close(e);
    expect(await figures(service)).toEqual({
      done: 3 * H,
      waiting: 0,
      signedUp: 0,
    });
  });

  it("goes on waiting while nobody closes it, and again once it's reopened", async () => {
    const service = await requirement("hours", 20 * H);
    const e = await event(service, 3 * H, { endedAgo: 40 * 24 * H * MINUTE });
    expect((await figures(service)).waiting).toBe(3 * H);
    await decide(e, "approved");
    await close(e);
    expect((await figures(service)).waiting).toBe(0);
    ok(await reopenEvent(t.db, officer, { eventId: e }));
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 3 * H,
      signedUp: 0,
    });
  });

  it("stops waiting when it's cancelled after it ended", async () => {
    const service = await requirement("hours", 20 * H);
    const e = await event(service, 3 * H);
    expect((await figures(service)).waiting).toBe(3 * H);
    ok(await cancelEvent(t.db, officer, { id: e, message: "Called off" }));
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 0,
      signedUp: 0,
    });
  });

  it("isn't waited for by someone who never signed up or cancelled", async () => {
    const service = await requirement("hours", 20 * H);
    await event(service, 3 * H, { signedUp: false });
    const left = await event(service, 2 * H, { signedUp: false });
    await t.db
      .insert(eventSignUps)
      .values({ eventId: left, memberId: me, cancelledAt: NOW });
    expect((await figures(service)).waiting).toBe(0);
  });

  it.each(["rejected", "excused"] as const)(
    "gives nothing once it's closed with the member %s",
    async (decision) => {
      const service = await requirement("hours", 20 * H);
      const e = await event(service, 3 * H);
      await decide(e, decision);
      // Not settled until the close: the closer can still change it.
      expect((await figures(service)).waiting).toBe(3 * H);
      await close(e);
      expect(await figures(service)).toEqual({
        done: 0,
        waiting: 0,
        signedUp: 0,
      });
    },
  );

  it("shows what's waiting beside what's still to come", async () => {
    const service = await requirement("hours", 20 * H);
    await event(service, 3 * H);
    await event(service, 2 * H, { endedAgo: -24 * H * MINUTE });
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 3 * H,
      signedUp: 2 * H,
    });
  });
});

describe("a close that needs a second approval", () => {
  beforeEach(async () => {
    await t.db
      .insert(chapterSettings)
      .values({ name: "closeNeedsApproval", value: "true" });
  });

  it("keeps the hours waiting, at the amount the closer gave, until it's approved", async () => {
    const service = await requirement("hours", 20 * H);
    const e = await event(service, 3 * H);
    ok(
      await saveDecisions(t.db, officer, {
        eventId: e,
        decisions: [
          {
            memberId: me,
            decision: "approved",
            drove: false,
            amounts: { "attending:0": 90 },
          },
        ],
      }),
    );
    await close(e);
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 90,
      signedUp: 0,
    });
    ok(await approveClose(t.db, approver, { eventId: e }));
    expect(await figures(service)).toEqual({
      done: 90,
      waiting: 0,
      signedUp: 0,
    });
  });

  it("counts driving credit once the closer has said who drove", async () => {
    const service = await requirement("hours", 20 * H);
    const e = await event(service, 3 * H);
    await t.db.insert(eventCredits).values({
      eventId: e,
      kind: "driving",
      position: 0,
      requirementId: service,
      amount: H,
    });
    // Nobody has said yet whether they drove.
    expect((await figures(service)).waiting).toBe(3 * H);
    ok(
      await saveDecisions(t.db, officer, {
        eventId: e,
        decisions: [{ memberId: me, decision: "approved", drove: true }],
      }),
    );
    await close(e);
    expect((await figures(service)).waiting).toBe(4 * H);
    ok(await approveClose(t.db, approver, { eventId: e }));
    expect(await figures(service)).toEqual({
      done: 4 * H,
      waiting: 0,
      signedUp: 0,
    });
  });

  it("counts an approved chair who never signed up, on hours and on a percentage", async () => {
    await t.db
      .insert(chapterSettings)
      .values({ name: "chairCredit", value: "true" });
    for (const [kind, amount] of [
      ["hours", 3 * H],
      ["percentage", 1],
    ] as const) {
      const id = await requirement(kind, kind === "hours" ? 20 * H : 75, kind);
      const e = await event(id, amount, { signedUp: false });
      await t.db.insert(eventChairs).values({ eventId: e, memberId: me });
      await t.db.insert(eventChairCredits).values({
        eventId: e,
        memberId: me,
        requirementId: id,
        amount: 1,
      });
      expect((await figures(id)).waiting).toBe(0);
      await decide(e, "approved");
      await close(e);
      expect((await figures(id)).waiting).toBe(amount);
    }
  });

  it("doesn't wait for hours the closer turned down", async () => {
    const service = await requirement("hours", 20 * H);
    const e = await event(service, 3 * H);
    await decide(e, "rejected");
    await close(e);
    expect((await figures(service)).waiting).toBe(0);
  });
});

describe("linked events, which give their credit once every part is closed", () => {
  const set = async () => {
    const service = await requirement("hours", 20 * H);
    const [{ id: linkId }] = await t.db
      .insert(eventLinks)
      .values({ name: "Retreat" })
      .returning({ id: eventLinks.id });
    const first = await event(service, 3 * H, {
      linkId,
      endedAgo: 24 * H * MINUTE,
    });
    const second = await event(service, 2 * H, { linkId });
    return { service, first, second };
  };

  it("keeps a closed part's hours waiting until the last part is closed", async () => {
    const { service, first, second } = await set();
    expect((await figures(service)).waiting).toBe(5 * H);
    await decide(first, "approved");
    await close(first);
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 5 * H,
      signedUp: 0,
    });
    await decide(second, "approved");
    await close(second);
    expect(await figures(service)).toEqual({
      done: 5 * H,
      waiting: 0,
      signedUp: 0,
    });
  });

  it("waits for none of it once the member missed a part", async () => {
    const { service, first } = await set();
    await decide(first, "rejected");
    await close(first);
    expect((await figures(service)).waiting).toBe(0);
  });

  it("shows nothing signed up for at a later part once they missed one, and keeps it when they were excused", async () => {
    for (const [decision, signedUp] of [
      ["rejected", 0],
      ["excused", 2 * H],
    ] as const) {
      const service = await requirement("hours", 20 * H, decision);
      const [{ id: linkId }] = await t.db
        .insert(eventLinks)
        .values({ name: decision })
        .returning({ id: eventLinks.id });
      const over = await event(service, 3 * H, { linkId });
      await event(service, 2 * H, { linkId, endedAgo: -24 * H * MINUTE });
      expect((await figures(service)).signedUp).toBe(2 * H);
      await decide(over, decision);
      await close(over);
      expect(await figures(service)).toEqual({
        done: 0,
        waiting: 0,
        signedUp,
      });
    }
  });

  it("counts a part that's over and that they never signed up for as missed, but not one still to come", async () => {
    const service = await requirement("hours", 20 * H);
    const [{ id: linkId }] = await t.db
      .insert(eventLinks)
      .values({ name: "Retreat" })
      .returning({ id: eventLinks.id });
    await event(service, 15 * H, { linkId, endedAgo: 2 * MINUTE });
    await event(service, 2 * H, {
      linkId,
      endedAgo: -24 * H * MINUTE,
      signedUp: false,
    });
    // They can still sign up for the part to come.
    expect((await figures(service)).waiting).toBe(15 * H);
    expect(await told()).toEqual([]);
    pinClock(new Date(NOW.getTime() + 25 * H * MINUTE));
    expect(await figures(service)).toEqual({
      done: 0,
      waiting: 0,
      signedUp: 0,
    });
    // Nothing is coming, so it doesn't hold back the notice.
    expect(await told()).toHaveLength(1);
  });
});

describe("a percentage of events", () => {
  it("counts an ended meeting as waiting, not signed up, until it's closed", async () => {
    const meetings = await requirement("percentage", 75, "Meetings");
    const ended = await event(meetings, 1);
    await event(meetings, 1, { endedAgo: -24 * H * MINUTE });
    expect(await figures(meetings)).toEqual({
      done: 0,
      waiting: 1,
      signedUp: 1,
    });
    await decide(ended, "excused");
    await close(ended);
    // Excused meetings are left out of every figure.
    expect(await figures(meetings)).toEqual({
      done: 0,
      waiting: 0,
      signedUp: 1,
    });
    expect((await row(meetings)).attendance).toMatchObject({
      total: 1,
      excused: 1,
    });
  });
});

describe("telling a member they're behind", () => {
  it("counts what's waiting, so nobody is told for hours they've done", async () => {
    const service = await requirement("hours", 20 * H);
    // 10h is needed by now: 7h counted and 3h waiting covers it.
    await t.db.insert(credits).values({
      requirementId: service,
      termId: term,
      memberId: me,
      amount: 7 * H,
    });
    const e = await event(service, 3 * H);
    // The label goes by what's counted, on every page that shows it.
    expect((await row(service)).status).toBe("behind");
    expect(
      (
        await requirementProgress(t.db, {
          requirementId: service,
          termId: term,
        })
      )[0]!.status,
    ).toBe("behind");
    expect(await told()).toEqual([]);

    // Closed without them there, the hours never come.
    await decide(e, "rejected");
    await close(e);
    expect(await told()).toHaveLength(1);
  });

  it("still tells them when what's waiting isn't enough, and never counts events to come", async () => {
    const service = await requirement("hours", 20 * H);
    await event(service, 3 * H);
    await event(service, 15 * H, { endedAgo: -24 * H * MINUTE });
    const [notice, ...more] = await told();
    expect(more).toEqual([]);
    expect(notice!.text).toContain("Service");
  });

  it("holds back the email before the term ends too", async () => {
    const service = await requirement("hours", 2 * H);
    const e = await event(service, 2 * H);
    pinClock(new Date("2027-04-16T12:00:00Z")); // 14 days before the end
    expect(await told()).toEqual([]);
    ok(await cancelEvent(t.db, officer, { id: e, message: "Called off" }));
    // The week's summary and the end of term email.
    expect(await told()).toHaveLength(2);
  });

  it("counts a meeting that's waiting as attended, by the same rule as any other day", async () => {
    const meetings = await requirement("percentage", 75, "Meetings");
    const missed = await event(meetings, 1, { endedAgo: 72 * H * MINUTE });
    await decide(missed, "rejected");
    await close(missed);
    await event(meetings, 1, { endedAgo: 48 * H * MINUTE });
    await event(meetings, 1, { endedAgo: 24 * H * MINUTE });
    const last = await event(meetings, 1, { endedAgo: 2 * MINUTE });
    await event(meetings, 1, { endedAgo: -24 * H * MINUTE, signedUp: false });
    await event(meetings, 1, { endedAgo: -48 * H * MINUTE, signedUp: false });
    // 0 of the 1 held so far. With the 3 that are waiting it's 3 of 4, which
    // is 75%.
    expect((await row(meetings)).status).toBe("behind");
    expect(await told()).toEqual([]);
    // Without one of them it's 2 of 3, which isn't enough.
    ok(await cancelEvent(t.db, officer, { id: last, message: "Called off" }));
    expect((await row(meetings)).status).toBe("behind");
    expect(await told()).toHaveLength(1);
  });

  it("names a requirement they can't meet any more, and who can help", async () => {
    const meetings = await requirement("percentage", 75, "Meetings");
    for (const day of [2, 3]) {
      const e = await event(meetings, 1, { endedAgo: day * 24 * H * MINUTE });
      await decide(e, "rejected");
      await close(e);
    }
    await event(meetings, 1, { endedAgo: -24 * H * MINUTE });
    expect((await row(meetings)).status).toBe("cant-meet");
    const help = "Ask an officer what you can do.";
    expect((await told()).map((n) => n.text)).toEqual([
      `You can't meet Meetings this term. ${help}`,
    ]);

    // Behind on another one too, 14 days before the term ends.
    await requirement("hours", 20 * H);
    pinClock(new Date("2027-04-16T12:00:00Z"));
    const later = (await told()).map((n) => n.text);
    expect(later).toContain(
      `You're behind on Service. You can't meet Meetings this term. ${help}`,
    );
    expect(later.find((text) => text.startsWith("Spring 2027"))).toContain(
      `, and you're behind on Service. You can't meet Meetings this term. ${help}`,
    );
  });

  it("doesn't say they can't meet one while more meetings may still be added", async () => {
    const meetings = await requirement("percentage", 75, "Meetings");
    const e = await event(meetings, 1);
    await decide(e, "rejected");
    await close(e);
    // The only meeting so far, missed, with 49 days of the term left. One
    // that's over and not closed isn't one to come either.
    await event(meetings, 1, { signedUp: false });
    expect((await row(meetings)).status).toBe("cant-meet");
    expect(await told()).toEqual([]);

    // Hours are still named, on their own.
    await requirement("hours", 20 * H);
    expect((await told()).map((n) => n.text)).toEqual([
      "You're behind on Service.",
    ]);
  });

  it("says they can't meet it once two weeks are left, whatever is scheduled", async () => {
    const meetings = await requirement("percentage", 75, "Meetings");
    const e = await event(meetings, 1);
    await decide(e, "rejected");
    await close(e);
    pinClock(new Date("2027-04-15T12:00:00Z")); // 15 days before the end
    expect(await told()).toEqual([]);
    pinClock(new Date("2027-04-16T12:00:00Z"));
    // The week's summary and the end of term email.
    const texts = (await told()).map((n) => n.text);
    expect(texts).toHaveLength(2);
    for (const text of texts) expect(text).toContain("can't meet Meetings");
  });

  it("stops naming one they can't meet once their amount is lowered", async () => {
    const meetings = await requirement("percentage", 75, "Meetings");
    const e = await event(meetings, 1);
    await decide(e, "rejected");
    await close(e);
    await event(meetings, 1, { endedAgo: -24 * H * MINUTE });
    expect((await row(meetings)).status).toBe("cant-meet");
    await t.db.insert(requirementOverrides).values({
      requirementId: meetings,
      termId: term,
      memberId: me,
      amount: 0,
      reason: "Studying abroad",
    });
    expect(await told()).toEqual([]);
  });

  it("says nothing to someone who owes 0", async () => {
    const service = await requirement("hours", 0);
    await event(service, 3 * H);
    expect(await row(service)).toMatchObject({
      status: "met",
      waiting: 3 * H,
    });
    expect(await told()).toEqual([]);
  });

  it("opens the member's own Requirements page, not the officers' one", async () => {
    await requirement("hours", 20 * H);
    pinClock(new Date("2027-04-16T12:00:00Z"));
    const sent = await told();
    expect(sent.map((n) => n.href)).toEqual(["/tasks", "/tasks"]);
  });
});
