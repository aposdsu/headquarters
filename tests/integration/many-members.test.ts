import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { postAnnouncement } from "@/server/actions/announcements.ts";
import { closeEvent } from "@/server/actions/closing.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  eventAttendanceDecisions,
  eventCredits,
  events,
  eventSignUps,
  featureSwitches,
  members,
  notificationChoices,
  notifications,
  outbox,
  pushSubscriptions,
  requirements,
  requirementTerms,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { sendNotifications } from "@/server/notifications/send.ts";
import { createTestDb } from "../support/db.ts";

// Telling many members something takes as many queries as telling a few, since
// each one is a trip to the database that the next has to wait for.

const NOW = new Date("2027-03-02T20:00:00Z");
let t: Awaited<ReturnType<typeof createTestDb>>;
let termId: string;
beforeEach(async () => {
  pinClock(NOW);
  t = await createTestDb();
  await t.db.insert(featureSwitches).values(
    ["announcements", "events", "requirements"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  clearSwitchCache();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term!.id;
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
});

/** Members with accounts: every other one chose announcements by push, every third by email. */
async function chapter(count: number) {
  const ids = Array.from({ length: count }, () => randomUUID());
  await t.db.insert(accounts).values(
    ids.map((id) => ({
      id,
      name: "Test Person",
      email: `${id}@example.test`,
      emailVerified: true,
    })),
  );
  await t.db.insert(members).values(
    ids.map((id, i) => ({
      id,
      firstName: "Test",
      lastName: `Person${i}`,
      email: `${id}@example.test`,
      accountId: id,
    })),
  );
  const onPush = ids.filter((_, i) => i % 2 === 0);
  await t.db.insert(pushSubscriptions).values(
    onPush.map((memberId) => ({
      memberId,
      endpoint: `https://push.example.test/${memberId}`,
      p256dh: "made-up",
      auth: "made-up",
    })),
  );
  const onEmail = ids.filter((_, i) => i % 3 === 0);
  const chose = (channel: "push" | "email") => (memberId: string) => ({
    memberId,
    kind: "announcement",
    channel,
    enabled: true,
  });
  await t.db
    .insert(notificationChoices)
    .values([...onPush.map(chose("push")), ...onEmail.map(chose("email"))]);
  return { ids, onPush, onEmail };
}

async function admin() {
  const [who] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Lee" })
    .returning();
  await t.db.insert(admins).values({ memberId: who!.id });
  return { memberId: who!.id };
}

async function counting<T>(work: () => Promise<T>) {
  // Kept for a minute, so only the first would read them.
  clearSwitchCache();
  const before = t.queries.length;
  const result = await work();
  return { result, queries: t.queries.length - before };
}

const queued = async (kind: string) =>
  (await t.db.select().from(outbox).where(eq(outbox.kind, kind))).length;

it("posts to 60 members in as many queries as to 5, and once each", async () => {
  const who = await admin();
  const post = (id: string) =>
    postAnnouncement(t.db, who, {
      id,
      text: "Chapter moved to Thursday.",
      audience: { kind: "everyone" },
    });
  await chapter(5);
  const few = await counting(() => post(randomUUID()));
  expect(few.result).toMatchObject({ ok: true });

  await t.db.delete(outbox);
  await t.db.delete(notifications);
  await t.db.delete(members).where(like(members.lastName, "Person%"));
  const { ids, onPush, onEmail } = await chapter(60);
  const id = randomUUID();
  const many = await counting(() => post(id));
  expect(many.result).toMatchObject({ ok: true });
  expect(many.queries).toBe(few.queries);

  const told = async () =>
    (await t.db.select().from(notifications)).map((n) => n.memberId).sort();
  expect(await told()).toEqual([...ids].sort());
  expect(await queued("push")).toBe(onPush.length);
  expect(await queued("notification-email")).toBe(onEmail.length);

  // Sent again, such as after a lost answer.
  expect(await post(id)).toMatchObject({ ok: true });
  expect(await told()).toHaveLength(60);
  expect(await queued("push")).toBe(onPush.length);
  expect(await queued("notification-email")).toBe(onEmail.length);
});

it("closes an event with 60 members in as many queries as with 5, each told their own", async () => {
  const who = await admin();
  const [service] = await t.db
    .insert(requirements)
    .values({ name: "Service", color: "blue", kind: "count" })
    .returning();
  // Credit is given only for a requirement the term has.
  await t.db
    .insert(requirementTerms)
    .values({ requirementId: service!.id, termId });
  const { ids } = await chapter(65);
  /** An event that's over, with everyone decided on: every fifth excused. */
  const over = async (list: string[]) => {
    const [event] = await t.db
      .insert(events)
      .values({
        title: "Beach cleanup",
        startsAt: new Date("2027-03-02T14:00:00Z"),
        endsAt: new Date("2027-03-02T16:00:00Z"),
        organiserMemberId: who.memberId,
      })
      .returning();
    const eventId = event!.id;
    await t.db.insert(eventCredits).values({
      eventId,
      kind: "attending",
      position: 0,
      requirementId: service!.id,
      amount: 2,
    });
    await t.db
      .insert(eventSignUps)
      .values(list.map((memberId) => ({ eventId, memberId })));
    await t.db.insert(eventAttendanceDecisions).values(
      list.map((memberId, i) => ({
        eventId,
        memberId,
        decision: i % 5 === 0 ? ("excused" as const) : ("approved" as const),
      })),
    );
    return eventId;
  };
  const [small, big] = [await over(ids.slice(0, 5)), await over(ids.slice(5))];
  const few = await counting(() => closeEvent(t.db, who, { eventId: small }));
  expect(few.result).toMatchObject({ ok: true });
  const many = await counting(() => closeEvent(t.db, who, { eventId: big }));
  expect(many.result).toMatchObject({ ok: true });
  expect(many.queries).toBe(few.queries);

  const told = await t.db
    .select()
    .from(notifications)
    .where(eq(notifications.href, `/events/${big}`));
  expect(told).toHaveLength(60);
  expect(new Set(told.map((n) => n.memberId)).size).toBe(60);
  const kinds = (kind: string) => told.filter((n) => n.kind === kind);
  expect(kinds("attendance-excused")).toHaveLength(12);
  expect(kinds("attendance-approved")).toHaveLength(48);
  expect(JSON.stringify(kinds("attendance-approved")[0]!.parts)).toContain(
    "Service 2",
  );
});

it("makes only the ones that weren't sent before, with their push and email", async () => {
  const { ids } = await chapter(3);
  const note = (memberId: string, words: string) => ({
    key: `made-up:${memberId}`,
    memberId,
    category: "events" as const,
    kind: "event-moved" as const,
    icon: "clock" as const,
    text: [{ text: words }],
    href: null,
    email: { subject: words },
  });
  await sendNotifications(t.db, [note(ids[0]!, "First")]);
  const made = await sendNotifications(t.db, [
    note(ids[0]!, "Again"),
    note(ids[1]!, "Second"),
    note(ids[2]!, "Third"),
  ]);
  expect(made.map((n) => n.memberId).sort()).toEqual(ids.slice(1).sort());
  const rows = await t.db.select().from(notifications);
  expect(rows.map((n) => JSON.stringify(n.parts)).sort()).toEqual([
    '[{"text":"First"}]',
    '[{"text":"Second"}]',
    '[{"text":"Third"}]',
  ]);
  expect(await queued("push")).toBe(2);
  // One from the first send and two from the second.
  expect(await queued("notification-email")).toBe(3);
});
