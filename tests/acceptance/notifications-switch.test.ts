import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearSwitchCache } from "../../server/features/check.ts";
import {
  featureSwitchAudience,
  featureSwitches,
  members,
  notificationChoices,
  notifications,
  outbox,
  pushSubscriptions,
} from "../../server/db/schema.ts";
import { tellCreditChanged } from "../../server/notifications/credit.ts";
import {
  sendNotification,
  sendNotificationToMembers,
  sendNotifications,
  type NewNotification,
} from "../../server/notifications/send.ts";
import { acceptInvitation } from "./accept-invitation.ts";
import { createTestDb } from "../support/db.ts";

// A switched-off feature creates nothing. With the notifications switch off
// for a member (off for everyone, or "Some people" and they aren't in), no
// sender makes them a row, a push or an email. Turning it on shows only what
// is sent after.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ana: string;
let ben: string;
const saved = process.env.APP_SWITCHES;

async function member(first: string) {
  const [row] = await t.db
    .insert(members)
    .values({
      firstName: first,
      lastName: "Test",
      email: `${first}@example.com`,
    })
    .returning();
  await acceptInvitation(t.db, row!);
  // Push and email on for the kind, and a device to push to.
  for (const channel of ["push", "email"] as const) {
    await t.db.insert(notificationChoices).values({
      memberId: row!.id,
      kind: "credit",
      channel,
      enabled: true,
    });
  }
  await t.db.insert(pushSubscriptions).values({
    memberId: row!.id,
    endpoint: `https://fcm.googleapis.com/fcm/send/${first}`,
    p256dh: "p256dh",
    auth: "auth",
  });
  return row!.id;
}

async function setSwitch(
  state: "off" | "some" | "everyone",
  inIt: string[] = [],
) {
  await t.db.delete(featureSwitchAudience);
  await t.db.delete(featureSwitches);
  await t.db.insert(featureSwitches).values({ name: "notifications", state });
  for (const memberId of inIt) {
    await t.db
      .insert(featureSwitchAudience)
      .values({ switchName: "notifications", memberId });
  }
  clearSwitchCache();
}

const notice = (key: string, memberId: string): NewNotification => ({
  key,
  memberId,
  category: "attendance",
  kind: "credit-added",
  icon: "circle-check",
  text: [{ text: "Something happened" }],
  href: null,
  email: { subject: "Something happened" },
});

const rowsFor = async (memberId: string) =>
  (
    await t.db
      .select()
      .from(notifications)
      .where(eq(notifications.memberId, memberId))
  ).length;
const queued = async () => (await t.db.select().from(outbox)).length;

beforeEach(async () => {
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  ana = await member("Ana");
  ben = await member("Ben");
});
afterEach(async () => {
  clearSwitchCache();
  vi.unstubAllEnvs();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

describe("with the notifications switch off for everyone", () => {
  beforeEach(() => setSwitch("off"));

  it("sendNotifications makes no row and queues no push or email", async () => {
    const made = await sendNotifications(t.db, [notice("k1", ana)]);
    expect(made).toEqual([]);
    expect(await rowsFor(ana)).toBe(0);
    expect(await queued()).toBe(0);
  });

  it("sendNotificationToMembers makes no row and queues nothing", async () => {
    const { memberId: _id, ...rest } = notice("k2", ana);
    await sendNotificationToMembers(t.db, [ana, ben], rest);
    expect(await rowsFor(ana)).toBe(0);
    expect(await rowsFor(ben)).toBe(0);
    expect(await queued()).toBe(0);
  });

  it("a sender that never filtered, a credit change, makes nothing", async () => {
    await tellCreditChanged(t.db, {
      key: "credit-1",
      memberId: ana,
      actorId: null,
      verb: "added",
      amounts: [
        { requirementId: "r1", name: "Service", kind: "hours", amount: 60 },
      ],
      why: "Book drive",
    });
    expect(await rowsFor(ana)).toBe(0);
    expect(await queued()).toBe(0);
  });
});

describe("with the notifications switch on for some people", () => {
  beforeEach(() => setSwitch("some", [ana]));

  it("makes a row, and queues a push and an email, only for the members in it", async () => {
    await sendNotifications(t.db, [
      notice("k3:ana", ana),
      notice("k3:ben", ben),
    ]);
    expect(await rowsFor(ana)).toBe(1);
    expect(await rowsFor(ben)).toBe(0);
    const work = await t.db.select().from(outbox);
    expect(work.length).toBeGreaterThan(0);
    const [made] = await t.db.select().from(notifications);
    expect(made!.memberId).toBe(ana);
  });
});

describe("with the notifications switch on for everyone", () => {
  beforeEach(() => setSwitch("everyone"));

  it("makes a row for each member, and queues their email", async () => {
    await sendNotifications(t.db, [
      notice("k4:ana", ana),
      notice("k4:ben", ben),
    ]);
    expect(await rowsFor(ana)).toBe(1);
    expect(await rowsFor(ben)).toBe(1);
    expect(await queued()).toBeGreaterThan(0);
  });

  it("sendNotification answers the row it made", async () => {
    const sent = await sendNotification(t.db, notice("k5", ana));
    expect(sent.created).toBe(true);
    expect(await rowsFor(ana)).toBe(1);
  });
});

describe("turning the switch on afterwards", () => {
  it("shows only what is sent after, not what was sent while it was off", async () => {
    await setSwitch("off");
    await sendNotifications(t.db, [notice("while-off", ana)]);
    await tellCreditChanged(t.db, {
      key: "credit-while-off",
      memberId: ana,
      actorId: null,
      verb: "added",
      amounts: [
        { requirementId: "r1", name: "Service", kind: "hours", amount: 60 },
      ],
      why: "Book drive",
    });

    await setSwitch("everyone");
    expect(await rowsFor(ana)).toBe(0);

    await sendNotifications(t.db, [notice("after-on", ana)]);
    const rows = await t.db.select().from(notifications);
    expect(rows.map((r) => r.key)).toEqual(["after-on"]);
  });
});
