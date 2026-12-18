import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequirement } from "@/server/actions/requirements.ts";
import { createEvent, updateEvent } from "@/server/actions/events.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  grants,
  members,
  rolePermissions,
  roles,
  terms,
} from "@/server/db/schema.ts";
import { getEvent } from "@/server/events.ts";
import { createTestDb } from "../support/db.ts";

// Someone the check-in switch is off for edits events without its fields.
// Saving their change keeps the organiser's check-in times, unless the new
// event times rule them out.
let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let requirementId: string;

const DAY = "2027-03-02";
const utc = (hhmm: string) => new Date(`${DAY}T${hhmm}:00Z`);

beforeAll(async () => {
  t = await createTestDb();
  pinClock(new Date(`${DAY}T09:00:00Z`));
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Ava", lastName: "Lin", email: "ava@example.test" })
    .returning();
  const [role] = await t.db
    .insert(roles)
    .values({ name: "Events" })
    .returning();
  await t.db.insert(rolePermissions).values([
    { roleId: role!.id, permission: "edit-all-calendars" },
    { roleId: role!.id, permission: "set-requirements" },
  ]);
  await t.db
    .insert(grants)
    .values({ roleId: role!.id, termId: term!.id, memberId: member!.id });
  actor = { memberId: member!.id };
  const made = await createRequirement(t.db, actor, {
    name: "Service",
    kind: "hours",
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  requirementId = made.data.id;
});
afterAll(async () => {
  unpinClock();
  await t.close();
});

const fields = (ends: string, title = "Beach cleanup") => ({
  title,
  starts: `${DAY}T14:00`,
  ends: `${DAY}T${ends}`,
  attendCredit: [{ requirementId, credit: "2h" }],
});

async function eventWithCheckIn() {
  const made = await createEvent(t.db, actor, {
    ...fields("18:00"),
    checkInOpens: "at-start",
    checkInCloses: "1h-after-start",
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return made.data.id as string;
}

describe("editing an event without its check-in fields", () => {
  it("keeps the saved check-in times", async () => {
    const id = await eventWithCheckIn();
    const saved = await updateEvent(t.db, actor, {
      id,
      ...fields("17:00", "Beach cleanup 2"),
    });
    expect(saved.ok).toBe(true);
    const event = await getEvent(t.db, id);
    // The rest of the change is saved too.
    expect(event?.title).toBe("Beach cleanup 2");
    expect(event?.ends).toEqual(utc("17:00"));
    expect(event?.checkInOpens).toBe("at-start");
    expect(event?.checkInCloses).toBe("1h-after-start");
    expect(event?.checkInClosesAt).toEqual(utc("15:00"));
  });

  it("goes back to the starting choice when the new times rule the saved one out", async () => {
    const id = await eventWithCheckIn();
    // An hour after the start is past the end of a 45-minute event. Opening
    // at the start still fits; halfway would leave check-in open under 30
    // minutes, so closing is the first choice that keeps it open that long.
    const saved = await updateEvent(t.db, actor, { id, ...fields("14:45") });
    expect(saved.ok).toBe(true);
    const event = await getEvent(t.db, id);
    expect(event?.checkInOpens).toBe("at-start");
    expect(event?.checkInCloses).toBe("30-after-start");
  });
});
