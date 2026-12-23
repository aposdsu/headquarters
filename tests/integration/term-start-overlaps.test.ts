import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { addMember } from "@/server/actions/members.ts";
import { changeTermDates, createTerm } from "@/server/actions/terms.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  chapterSettings,
  memberAccountTypes,
  members,
  terms,
  termStarts,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// Something else changing at the moment a term starts, on a real Postgres.

const TURN = {
  text: "select pg_advisory_xact_lock(hashtext('last-admin'))",
};
// 11:45 pm Pacific, the night before Fall's first day.
const NIGHT_BEFORE = "2027-08-23T06:45:00Z";

describeOnPostgres("While a term starts", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  let saved: string | undefined;
  let ids: { admin: string; active: string; fall: string };
  beforeEach(async () => {
    saved = process.env.APP_SWITCHES;
    process.env.APP_SWITCHES = "on";
    clearSwitchCache();
    pinClock(new Date("2027-04-01T19:00:00Z"));
    t = await createPostgresDb();
    const { db } = t;
    await db
      .insert(chapterSettings)
      .values({ name: "timeZone", value: "America/Los_Angeles" });
    const [spring] = await db
      .insert(terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-08-22",
        isCurrent: true,
      })
      .returning();
    const [active] = await db
      .insert(accountTypes)
      .values({ name: "Active" })
      .returning();
    const [admin] = await db
      .insert(members)
      .values({ firstName: "Diego", lastName: "Flores" })
      .returning();
    await db.insert(admins).values({ memberId: admin!.id });
    await db.insert(memberAccountTypes).values({
      memberId: admin!.id,
      termId: spring!.id,
      accountTypeId: active!.id,
    });
    const fall = await createTerm(
      db,
      { memberId: admin!.id },
      { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
    );
    if (!fall.ok) throw new Error(JSON.stringify(fall));
    ids = { admin: admin!.id, active: active!.id, fall: fall.data.id };
    pinClock(new Date(NIGHT_BEFORE));
  });
  afterEach(async () => {
    unpinClock();
    clearSwitchCache();
    if (saved === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = saved;
    await t.close();
  });

  const start = () =>
    handlers["term-start"]!({
      payload: { termId: ids.fall },
      step: async (_name, run) => void (await run()),
      db: t.db,
    });
  const add = (id: string) =>
    addMember(
      t.db,
      { memberId: ids.admin },
      {
        id,
        firstName: "Priya",
        lastName: "Raman",
        email: "",
        accountTypeId: ids.active,
      },
    );
  const statusInFall = async (memberId: string) =>
    (
      await t.db
        .select({ id: memberAccountTypes.accountTypeId })
        .from(memberAccountTypes)
        .where(
          and(
            eq(memberAccountTypes.termId, ids.fall),
            eq(memberAccountTypes.memberId, memberId),
          ),
        )
    )[0]?.id;

  /** Starts both while the lock is held, the first ahead of the second. */
  async function inTurn(
    first: () => Promise<unknown>,
    second: () => Promise<unknown>,
  ) {
    const release = await t.hold(TURN);
    const a = first();
    await t.heldUp(1);
    const b = second();
    await t.heldUp(2);
    await release();
    return Promise.all([a, b]);
  }

  it("doesn't start one whose first day is being moved later", async () => {
    const [moved] = await inTurn(
      () =>
        changeTermDates(
          t.db,
          { memberId: ids.admin },
          { termId: ids.fall, startsOn: "2027-09-07", endsOn: "2027-12-17" },
        ),
      start,
    );
    expect(moved).toMatchObject({ ok: true });
    expect(await statusInFall(ids.admin)).toBeUndefined();
    const [row] = await t.db.select().from(termStarts);
    expect(row!.carriedAt).toBeNull();
  });

  it("gives someone added at that moment their status in it, whoever goes first", async () => {
    const before = randomUUID();
    await inTurn(() => add(before), start);
    expect(await statusInFall(ids.admin)).toBe(ids.active);
    expect(await statusInFall(before)).toBe(ids.active);
  });

  it("gives someone added just after it began to start their status too", async () => {
    const after = randomUUID();
    await inTurn(start, () => add(after));
    expect(await statusInFall(after)).toBe(ids.active);
  });

  it("starts once when two jobs ask at the same time", async () => {
    await inTurn(start, start);
    expect(await statusInFall(ids.admin)).toBe(ids.active);
    const { rows } = (await t.db.execute(
      "select count(*)::int as n from audit_log where action = 'terms.start'",
    )) as unknown as { rows: { n: number }[] };
    expect(rows[0]!.n).toBe(1);
  });
});
