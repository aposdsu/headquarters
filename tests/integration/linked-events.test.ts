import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  chapterSettings,
  eventLinks,
  events,
  groups,
  members,
} from "@/server/db/schema.ts";
import { getLinkedSet } from "@/server/linked-events.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// A linked set can hold a part limited to a group the member isn't in. The
// member still needs it for the credit, so it counts, but its title and
// date aren't theirs to see.
let t: Awaited<ReturnType<typeof createTestDb>>;
let organiser: string;
let member: string;
let open: string;
let hidden: string;

beforeAll(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-03-01T20:00:00Z"));
  // The organiser edits their own events through the chapter's setting.
  await t.db
    .insert(chapterSettings)
    .values({ name: "chairsCanEditEvents", value: "true" });
  [{ id: organiser }, { id: member }] = await t.db
    .insert(members)
    .values([
      { firstName: "Olive", lastName: "Organiser", email: "o@example.test" },
      { firstName: "Max", lastName: "Member", email: "m@example.test" },
    ])
    .returning({ id: members.id });
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Pledge class" })
    .returning({ id: groups.id });
  const [link] = await t.db
    .insert(eventLinks)
    .values({ name: "Retreat" })
    .returning({ id: eventLinks.id });
  const part = (title: string, day: string) => ({
    title,
    startsAt: new Date(`2027-03-${day}T14:00:00Z`),
    endsAt: new Date(`2027-03-${day}T16:00:00Z`),
    organiserMemberId: organiser,
    linkId: link!.id,
  });
  [{ id: open }, { id: hidden }] = await t.db
    .insert(events)
    .values([
      part("Retreat day 1", "05"),
      {
        ...part("Pledge-only day 2", "06"),
        whoCanSee: {
          accountTypeIds: [],
          groupIds: [group!.id],
          positionIds: [],
        },
      },
    ])
    .returning({ id: events.id });
});
afterAll(async () => {
  unpinClock();
  await t.close();
});

describe("a linked set's parts", () => {
  it("leaves out a part the member may not see, but still counts it", async () => {
    const set = await getLinkedSet(t.db, open, await loadAccess(t.db, member));
    expect(set?.parts.map((p) => p.id)).toEqual([open]);
    expect(set?.parts.map((p) => p.title)).not.toContain("Pledge-only day 2");
    expect(set).toMatchObject({ total: 2, position: 1, changeable: false });
  });

  it("lists every part for the organiser, who can change the set", async () => {
    const set = await getLinkedSet(
      t.db,
      hidden,
      await loadAccess(t.db, organiser),
    );
    expect(set?.parts.map((p) => p.id)).toEqual([open, hidden]);
    expect(set).toMatchObject({ total: 2, position: 2, changeable: true });
  });

  it("is null for a cancelled part, which no longer counts", async () => {
    await t.db
      .update(events)
      .set({ cancelledAt: new Date("2027-03-01T18:00:00Z") })
      .where(eq(events.id, hidden));
    const access = await loadAccess(t.db, organiser);
    expect(await getLinkedSet(t.db, hidden, access)).toBeNull();
    expect(await getLinkedSet(t.db, open, access)).toMatchObject({
      total: 1,
      position: 1,
    });
  });

  it("is null for an event that isn't linked", async () => {
    await t.db
      .update(events)
      .set({ linkId: null })
      .where(inArray(events.id, [open, hidden]));
    expect(
      await getLinkedSet(t.db, open, await loadAccess(t.db, member)),
    ).toBeNull();
  });
});
