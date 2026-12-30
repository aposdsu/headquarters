import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addHolders } from "@/server/actions/groups.ts";
import { setMemberPositions } from "@/server/actions/officer-table.ts";
import { disablePosition } from "@/server/actions/position-changes.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  groups,
  members,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

/** What every change to who holds a position waits for. */
const POSITIONS = {
  text: "select pg_advisory_xact_lock(hashtext('last-admin'))",
};

describeOnPostgres("Disabling a position while someone is assigned", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  beforeEach(async () => {
    vi.stubEnv("APP_SWITCHES", "on");
    vi.stubEnv("MESSAGES_URL", undefined);
    clearSwitchCache();
    pinClock(new Date("2027-02-01T20:00:00Z"));
    t = await createPostgresDb();
  });
  afterEach(async () => {
    unpinClock();
    vi.unstubAllEnvs();
    clearSwitchCache();
    await t.close();
  });

  it.each([
    ["the disable", "Groups and positions"],
    ["the disable", "Membership"],
    ["the assignment", "Groups and positions"],
    ["the assignment", "Membership"],
  ])("saves only %s when it's first, from %s", async (first, from) => {
    const [term] = await t.db
      .insert(terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      })
      .returning();
    const [group] = await t.db
      .insert(groups)
      .values({ name: "Service" })
      .returning();
    const [clerk] = await t.db
      .insert(positions)
      .values({ groupId: group!.id, name: "Clerk" })
      .returning();
    const [olive, maya] = await t.db
      .insert(members)
      .values([
        { firstName: "Olive", lastName: "Lee" },
        { firstName: "Maya", lastName: "Lee" },
      ])
      .returning();
    const actor = { memberId: olive!.id };
    await t.db.insert(admins).values(actor);

    const disable = async () =>
      (
        await disablePosition(t.db, actor, {
          positionId: clerk!.id,
          holderIds: [],
        })
      ).ok;
    const assign = async () =>
      (from === "Membership"
        ? await setMemberPositions(t.db, actor, {
            memberId: maya!.id,
            positionIds: [clerk!.id],
          })
        : await addHolders(t.db, actor, {
            positionId: clerk!.id,
            termId: term!.id,
            memberIds: [maya!.id],
          })
      ).ok;
    const release = await t.hold(POSITIONS);
    const disableFirst = first === "the disable";
    const started: Promise<boolean>[] = [];
    for (const change of disableFirst ? [disable, assign] : [assign, disable]) {
      started.push(change());
      await t.heldUp(started.length);
    }
    await release();
    expect(await Promise.all(started)).toEqual([true, false]);
    const [after] = await t.db
      .select()
      .from(positions)
      .where(eq(positions.id, clerk!.id));
    expect(after!.disabledAt !== null).toBe(disableFirst);
    expect(await t.db.$count(positionHolders)).toBe(disableFirst ? 0 : 1);
  });
});
