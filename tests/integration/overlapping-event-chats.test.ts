import { eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  signUpForEvent,
  updateEvent,
  volunteerToChair,
} from "@/server/actions/events.ts";
import {
  accounts,
  admins,
  chatMembers,
  chats,
  events,
  eventSignUps,
  memberPreferences,
  members,
  outbox,
  requirements,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { holdMembership, lockMembers } from "@/server/members/lock.ts";
import { followEventChat, followJob } from "@/server/messages/event-chats.ts";
import { MESSAGES_EVENT_CHATS } from "@/server/messages/queue.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// Signing up for an event with a chat while a change that holds many members,
// such as one to dues, is being saved, on a real Postgres: the sign-up holds
// the member's own row first, so it can't then wait for anyone else's.

// What HQ does once it has answered. A test waits for all of it.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (original) => ({
  ...(await original<object>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

/** What runs each time HQ asks QStash for something. */
const qstash = vi.hoisted(() => ({ asked: async () => {} }));
vi.mock("@/server/jobs/qstash.ts", async (original) => ({
  ...(await original<object>()),
  getQStash: () => ({
    publish: () => qstash.asked(),
    verify: async () => true,
  }),
}));

const HOUR = 60 * 60_000;

describeOnPostgres("Overlapping changes to an event's chat", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  beforeEach(async () => {
    vi.stubEnv("APP_SWITCHES", "on");
    vi.stubEnv("MESSAGES_URL", undefined);
    clearSwitchCache();
    qstash.asked = async () => {};
    t = await createPostgresDb();
  });
  afterEach(async () => {
    await settled();
    vi.unstubAllEnvs();
    clearSwitchCache();
    await t.close();
  });

  /** Two members, the organiser's id the lower, and an event with a chat. */
  async function world({ organiserIn }: { organiserIn: boolean }) {
    const [organiser, pat] = [
      "00000000-0000-4000-8000-000000000001",
      "ffffffff-ffff-4fff-8fff-ffffffffffff",
    ] as const;
    for (const id of [organiser, pat]) {
      const email = `${id}@example.test`;
      await t.db.insert(accounts).values({ id, name: "Someone", email });
      await t.db
        .insert(members)
        .values({ id, firstName: "Some", lastName: "One", accountId: id });
    }
    await t.db.insert(admins).values({ memberId: organiser });
    await t.db.insert(memberPreferences).values({
      memberId: pat,
      name: "messages",
      value: {
        showSeen: true,
        showOnline: true,
        showBar: true,
        joinEventChats: true,
      },
    });
    // Minutes and seconds off, as a form sends it.
    const startsAt = new Date(Math.floor(Date.now() / HOUR) * HOUR + 72 * HOUR);
    const [event] = await t.db
      .insert(events)
      .values({
        title: "Study night",
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR),
        organiserMemberId: organiser,
        volunteerChairs: 1,
      })
      .returning();
    const [chat] = await t.db
      .insert(chats)
      .values({ kind: "event", name: "Study night", eventId: event!.id })
      .returning();
    if (organiserIn)
      await t.db.insert(chatMembers).values({
        chatId: chat!.id,
        memberId: organiser,
        seesFrom: chat!.createdAt,
        isAdmin: true,
      });
    return { organiser, pat, event: event! };
  }
  const inIt = async () =>
    (
      await t.db
        .select({ id: chatMembers.memberId })
        .from(chatMembers)
        .where(isNull(chatMembers.leftAt))
    )
      .map((one) => one.id)
      .sort();

  it("finishes both when the organiser has to come in too, and adds them after", async () => {
    const { organiser, pat, event } = await world({ organiserIn: false });
    let many: Promise<void>;
    await t.db.transaction(async (tx) => {
      // As a sign-up does.
      await holdMembership(tx, [pat]);
      await tx
        .insert(eventSignUps)
        .values({ eventId: event.id, memberId: pat });
      many = t.db.transaction((two) => lockMembers(two, [organiser, pat]));
      // It has the organiser's row, and waits for Pat's.
      await t.heldUp(1);
      await followEventChat(tx, event.id, [pat]);
    });
    await many!;
    expect(await inIt()).toEqual([pat]);

    const [job] = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.kind, MESSAGES_EVENT_CHATS));
    const again = () =>
      followJob({ db: t.db, payload: job!.payload } as Parameters<
        typeof followJob
      >[0]);
    await again();
    await again();
    expect(await inIt()).toEqual([organiser, pat]);
  });

  it("signs someone up while the organiser, who's in the chat, is held", async () => {
    const { organiser, pat, event } = await world({ organiserIn: true });
    const release = await t.hold({
      text: "select id from members where id = $1 for update",
      values: [organiser],
    });
    try {
      expect(
        await signUpForEvent(t.db, { memberId: pat }, { id: event.id }),
      ).toMatchObject({ ok: true, data: { chat: { isIn: true } } });
    } finally {
      await release();
    }
    expect(await inIt()).toEqual([organiser, pat]);
    expect(
      await t.db.$count(outbox, eq(outbox.kind, MESSAGES_EVENT_CHATS)),
    ).toBe(0);
  });

  it("asks QStash for nothing while it holds who's in chats", async () => {
    const { organiser, pat, event } = await world({ organiserIn: false });
    const free: boolean[] = [];
    qstash.asked = async () => {
      const { rows } = (await t.db.execute(
        "select pg_try_advisory_xact_lock(hashtext('chat-people')) as free",
      )) as unknown as { rows: { free: boolean }[] };
      free.push(rows[0]!.free);
    };
    expect(
      await volunteerToChair(t.db, { memberId: pat }, { id: event.id }),
    ).toMatchObject({ ok: true });
    await settled();
    expect(free).toContain(true);
    expect(free).not.toContain(false);

    free.length = 0;
    const [service] = await t.db
      .insert(requirements)
      .values({ name: "Service", color: "blue", kind: "count" })
      .returning();
    const wall = (at: number) => new Date(at).toISOString().slice(0, 16);
    const starts = event.startsAt.getTime() + HOUR;
    expect(
      await updateEvent(
        t.db,
        { memberId: organiser },
        {
          id: event.id,
          title: "Study hall",
          starts: wall(starts),
          ends: wall(starts + HOUR),
          locations: [],
          attendCredit: [{ requirementId: service!.id, credit: "1" }],
          chairIds: [pat],
          volunteerChairs: 1,
          reminder: "2-hours-before",
          chat: "one",
        },
      ),
    ).toMatchObject({ ok: true });
    await settled();
    expect(free).toContain(true);
    expect(free).not.toContain(false);
    expect(await inIt()).toEqual([organiser, pat]);
  });
});
