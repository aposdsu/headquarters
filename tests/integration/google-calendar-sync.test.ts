import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEvent, updateEvent } from "@/server/actions/events.ts";
import {
  createRequirement,
  deleteRequirement,
  updateRequirement,
} from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  eventCredits,
  events,
  featureSwitches,
  googleEventCopies,
  members,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import {
  checkGoogleCalendars,
  googleCalendarHandlers,
} from "@/server/google/calendar-sync.ts";
import {
  markGoogleConnectionBroken,
  readRefreshToken,
  saveGoogleConnection,
} from "@/server/google/tokens.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createFakeCalendarApi } from "../acceptance/fake-google-calendar-api.ts";
import { createFakeQstash } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

// What the acceptance tests don't reach: an event whose calendar wasn't in
// Google yet when its change was queued, and requirement changes made while
// HQ wasn't keeping Google in step.

let t: Awaited<ReturnType<typeof createTestDb>>;
let api: ReturnType<typeof createFakeCalendarApi>;
let qstash: ReturnType<typeof createFakeQstash>;
let actor: { memberId: string };
let savedSwitches: string | undefined;

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
};

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  api = createFakeCalendarApi();
  qstash = createFakeQstash();
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  actor = { memberId: member.id };
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await t.db.insert(featureSwitches).values([
    { name: "requirements", state: "everyone" },
    { name: "events", state: "everyone" },
    { name: "google-calendars", state: "everyone" },
  ]);
  await saveGoogleConnection(
    t.db,
    {
      account: "calendar",
      email: "calendar@example.test",
      refreshToken: "calendar-refresh-token",
      scopes: ["https://www.googleapis.com/auth/calendar"],
    },
    env,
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

// The shared fake answers a calendar's PATCH without keeping the new name.
function renamingFetch(): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const id = url.pathname.match(/^\/calendar\/v3\/calendars\/([^/]+)$/)?.[1];
    if (init?.method === "PATCH" && id) {
      const calendar = api
        .calendars()
        .find((c) => c.id === decodeURIComponent(id));
      if (calendar) calendar.summary = JSON.parse(String(init.body)).summary;
    }
    return api.fetch(input, init);
  };
}

const deps = () => ({
  fetch: renamingFetch(),
  env: { ...process.env, ...env },
  qstash,
});
const deliver = () => processOutbox(t.db, googleCalendarHandlers(deps()));

async function setSwitch(state: "everyone" | "off") {
  await t.db
    .update(featureSwitches)
    .set({ state })
    .where(eq(featureSwitches.name, "google-calendars"));
  clearSwitchCache();
}

async function requirement(name: string) {
  const r = await createRequirement(t.db, actor, { name, kind: "hours" });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.id as string;
}

const eventInput = (requirementId: string, title = "Beach cleanup") => ({
  title,
  starts: "2027-03-02T14:00",
  ends: "2027-03-02T16:00",
  attendCredit: [{ requirementId, credit: "2h" }],
});

it("writes an event into its calendar in the delivery that makes the calendar", async () => {
  await setSwitch("off");
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await setSwitch("everyone");

  // The event's row is queued before the calendar's, which it asks for
  // and waits for. The next delivery makes the calendar and the event in it.
  await updateEvent(t.db, actor, {
    ...eventInput(service, "Beach cleanup, moved"),
    id: made.data.id,
  });
  await deliver();
  expect(api.calendars()).toHaveLength(0);
  expect(qstash.published).toHaveLength(1); // the delivery that makes it
  await deliver();
  expect(qstash.published).toHaveLength(1);

  const copy = api.find(made.data.id.replaceAll("-", ""));
  expect(copy?.calendar).toBe("Service");
  expect(copy?.event.summary).toBe("Beach cleanup, moved");
});

it("doesn't keep asking for deliveries while the calendar account is broken", async () => {
  await setSwitch("off");
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await setSwitch("everyone");
  const connection = await readRefreshToken(t.db, "calendar", env);
  await markGoogleConnectionBroken(t.db, "calendar", connection!.stored);

  await updateEvent(t.db, actor, { ...eventInput(service), id: made.data.id });
  await deliver();
  await deliver();

  expect(qstash.published).toHaveLength(0);
  expect(api.calendars()).toHaveLength(0);
});

it("gives a Google calendar the name its requirement took while the switch was off", async () => {
  const id = await requirement("Service");
  await deliver();
  await setSwitch("off");
  await updateRequirement(t.db, actor, {
    id,
    name: "Service hours",
    kind: "hours",
  });
  await setSwitch("everyone");

  await checkGoogleCalendars(t.db, deps());

  expect(api.calendar("Service")).toBeUndefined();
  expect(api.calendar("Service hours")).toBeDefined();
});

it("deletes a requirement's Google calendar even when the requirement goes while the switch is off", async () => {
  const id = await requirement("Service");
  await deliver();
  await setSwitch("off");

  await deleteRequirement(t.db, actor, { id });
  await deliver();

  expect(api.calendars()).toHaveLength(0);
});

async function cancelInHq(id: string) {
  await t.db
    .update(events)
    .set({ cancelledAt: new Date("2027-02-10T20:00:00Z") })
    .where(eq(events.id, id));
}

it("doesn't write an event cancelled while Google was answering", async () => {
  const service = await requirement("Service");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await deliver();
  await deliver();
  await updateEvent(t.db, actor, {
    ...eventInput(service, "Beach cleanup, moved"),
    id: made.data.id,
  });
  const before = api.changes().length;
  await processOutbox(
    t.db,
    googleCalendarHandlers({
      ...deps(),
      fetch: async (input, init) => {
        // The read of guests' answers, just before the write.
        if (String(input).includes("/events/") && !init?.body) {
          await cancelInHq(made.data.id);
        }
        return api.fetch(input, init);
      },
    }),
  );
  expect(api.changes()).toHaveLength(before);
});

it("removes a cancelled event found on a calendar HQ has no record of", async () => {
  const service = await requirement("Service");
  const other = await requirement("Fellowship");
  const made = await createEvent(t.db, actor, eventInput(service));
  if (!made.ok) throw new Error(JSON.stringify(made));
  await deliver();
  await deliver();
  await cancelInHq(made.data.id);
  await t.db.delete(googleEventCopies);
  await t.db
    .update(eventCredits)
    .set({ requirementId: other })
    .where(eq(eventCredits.eventId, made.data.id));

  await checkGoogleCalendars(t.db, deps());
  expect(api.find(made.data.id.replaceAll("-", ""))).toBeNull();
});
