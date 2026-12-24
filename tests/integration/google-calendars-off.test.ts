import { afterEach, expect, it } from "vitest";
import {
  createCalendar,
  describeCalendarAudienceChange,
} from "@/server/actions/calendars.ts";
import {
  createRequirement,
  describeRequirementDelete,
} from "@/server/actions/requirements.ts";
import { admins, calendars, members, terms } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// While HQ doesn't keep the chapter's calendars in Google, a confirmation says
// nothing of Google, unless the calendar was made there before.

let t: Awaited<ReturnType<typeof createTestDb>>;
const switches = process.env.APP_SWITCHES;
afterEach(async () => {
  if (switches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = switches;
  clearSwitchCache();
  await t.close();
});

async function setup() {
  process.env.APP_SWITCHES = "on except google-calendars";
  t = await createTestDb();
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member!.id });
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  return { memberId: member!.id };
}

const inGoogle = () =>
  t.db.update(calendars).set({ googleCalendarId: "made-before@example.test" });

it("says a deleted requirement's calendar goes from Google only when it's there", async () => {
  const actor = await setup();
  const made = await createRequirement(t.db, actor, {
    name: "Service",
    kind: "hours",
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const calendar = async () => {
    const said = await describeRequirementDelete(t.db, actor, {
      id: made.data.id,
    });
    return said.ok && said.data.calendar;
  };
  expect(await calendar()).toMatchObject({ name: "Service", onlyInHq: true });
  await inGoogle();
  expect(await calendar()).not.toHaveProperty("onlyInHq");
});

it("says a calendar turns private in Google only when it's there", async () => {
  const actor = await setup();
  const made = await createCalendar(t.db, actor, {
    name: "Socials",
    color: "blue",
    audience: { kind: "everyone" },
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const google = async () => {
    const change = await describeCalendarAudienceChange(t.db, actor, {
      calendarId: made.data.id,
      audience: {
        kind: "custom",
        accountTypeIds: [],
        groupIds: [],
        positionIds: [],
        memberIds: [actor.memberId],
      },
    });
    if (!change.ok) throw new Error(JSON.stringify(change));
    return change.data.google;
  };
  expect(await google()).toBeNull();
  await inGoogle();
  expect(await google()).toBe("private");
});
