import { symmetricEncrypt } from "better-auth/crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEvent } from "@/server/actions/events.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { loadCalendarView } from "@/server/calendar-view.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  chapterSettings,
  featureSwitches,
  members,
  signInMethods,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { memberEventId } from "@/server/google/member-copies.ts";
import { createFakeGoogleCalendar } from "../acceptance/fake-google-calendar.ts";
import { createTestDb } from "../support/db.ts";

// What the acceptance tests leave to here: a copy HQ itself added to the
// member's Google Calendar, found by the id HQ gives it, shows once on the
// Events page's calendar, as the chapter event.

const SECRET = "integration-secret-for-calendar-view-0123456789abcdef";

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await t.db
    .insert(featureSwitches)
    .values(
      ["requirements", "events", "calendar-reading", "month-calendar"].map(
        (name) => ({ name, state: "everyone" as const }),
      ),
    );
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

it("shows a copy HQ added, found by its id, once: as the chapter event in Google Calendar, not as a clash", async () => {
  await t.db
    .insert(accounts)
    .values({ id: "user-1", name: "Riley", email: "riley@example.test" });
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen", accountId: "user-1" })
    .returning();
  await t.db.insert(admins).values({ memberId: m.id });
  const as = { memberId: m.id };
  const r = await createRequirement(t.db, as, {
    name: "Service",
    kind: "hours",
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  const e = await createEvent(t.db, as, {
    title: "Beach cleanup",
    starts: "2027-02-12T14:00",
    ends: "2027-02-12T16:00",
    attendCredit: [{ requirementId: r.data.id, credit: "1h" }],
  });
  if (!e.ok) throw new Error(JSON.stringify(e));

  const fake = createFakeGoogleCalendar();
  fake.set([
    {
      id: "riley@example.com",
      name: "Personal",
      events: [
        {
          id: memberEventId(e.data.id, m.id),
          title: "Beach cleanup",
          start: "2027-02-12T22:00:00Z",
          end: "2027-02-13T00:00:00Z",
        },
      ],
    },
  ]);
  await t.db.insert(signInMethods).values({
    id: "account-user-1",
    accountId: "riley@example.com",
    providerId: "google-calendar",
    userId: "user-1",
    accessToken: await symmetricEncrypt({ key: SECRET, data: "stale" }),
    refreshToken: await symmetricEncrypt({ key: SECRET, data: "refresh" }),
    accessTokenExpiresAt: new Date("2020-01-01T00:00:00Z"),
    scope: [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.readonly",
    ].join(","),
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const view = await loadCalendarView(
    t.db,
    m.id,
    {
      from: new Date("2027-02-01T08:00:00Z"),
      to: new Date("2027-03-01T08:00:00Z"),
    },
    {
      fetch: fake.fetch,
      env: {
        BETTER_AUTH_SECRET: SECRET,
        GOOGLE_MEMBERS_CLIENT_ID: "client",
        GOOGLE_MEMBERS_CLIENT_SECRET: "secret",
      },
      timeoutMs: 1000,
    },
  );

  expect(view.entries.map((x) => [x.kind, x.title])).toEqual([
    ["chapter", "Beach cleanup"],
  ]);
  expect(view.entries[0]).toMatchObject({
    inGoogleCalendar: true,
    clash: false,
  });
});
