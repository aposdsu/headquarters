import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveEvents, saveTerm } from "@/app/(app)/(shell)/settings/actions";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  featureSwitchAudience,
  featureSwitches,
  groups,
  members,
  outbox,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// Saving a term and the event rules run several actions in one transaction.
// What those queue goes out once that's saved, and not at all when it isn't.

const app = vi.hoisted(() => ({
  db: undefined as unknown,
  memberId: "",
  tried: [] as string[],
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/server/db", () => ({ getDb: () => app.db }));
vi.mock("@/server/request", () => ({
  getRequestActor: async () => ({ memberId: app.memberId }),
}));
// The event rules queue nothing of their own today, so this one does.
vi.mock("@/server/actions/waitlist", async () => {
  const { defineAction } = await import("@/server/actions/define.ts");
  const { queueSideEffect } = await import("@/server/jobs/outbox.ts");
  const { z } = await import("zod");
  return {
    saveWaitlistSettings: defineAction({
      name: "chapter-settings.waiting-list",
      input: z.object({ key: z.string() }),
      permission: "any-member",
      run: async ({ tx, input: { key } }) => {
        await queueSideEffect(
          tx,
          { key, kind: "made-up", payload: {} },
          async () => void app.tried.push(key),
        );
      },
      audit: () => null,
    }),
  };
});

let t: Awaited<ReturnType<typeof createTestDb>>;
let service: ReturnType<typeof createStandIn>;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("MESSAGES_URL", "https://messages.example.test");
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  pinClock(new Date("2027-02-10T20:00:00Z"));
  clearSwitchCache();
  service = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", service.fetch);
  t = await createTestDb();
  app.db = t.db;
  app.tried = [];
  app.memberId = await person("officer");
  await t.db.insert(admins).values({ memberId: app.memberId });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

async function person(id: string) {
  await t.db
    .insert(accounts)
    .values({ id, name: id, email: `${id}@example.test` });
  const [member] = await t.db
    .insert(members)
    .values({ firstName: id, lastName: "Rivera", accountId: id })
    .returning({ id: members.id });
  return member!.id;
}

it("sends what saving a term changed, once it's saved", async () => {
  const chair = await person("chair");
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
    .values({ name: "Board" })
    .returning();
  const [position] = await t.db
    .insert(positions)
    .values({ groupId: group!.id, name: "Chair" })
    .returning();
  await t.db.insert(positionHolders).values({
    memberId: chair,
    positionId: position!.id,
    termId: term!.id,
  });
  await t.db.insert(featureSwitches).values([
    { name: "messages", state: "some" },
    { name: "chapter-setup", state: "everyone" },
  ]);
  await t.db
    .insert(featureSwitchAudience)
    .values({ switchName: "messages", positionId: position!.id });

  // The term ends before today, so its positions stop counting.
  const saved = await saveTerm({
    termId: term!.id,
    name: "Spring 2027, corrected",
    endsOn: "2027-02-05",
    confirmed: true,
  });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
  await vi.waitFor(() =>
    expect(service.held.member(chair)).toMatchObject({ mayUse: false }),
  );
});

it("sends what saving the event rules queued, once it's saved and only then", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "events", state: "everyone" });
  const refused = await saveEvents({
    waitlist: { key: "refused" },
    chairCredit: "not a choice",
  });
  expect(refused.ok).toBe(false);
  expect(await t.db.$count(outbox, eq(outbox.key, "refused"))).toBe(0);

  const saved = await saveEvents({
    waitlist: { key: "saved" },
    chairsCanEditEvents: true,
  });
  expect(saved.ok, JSON.stringify(saved)).toBe(true);
  await vi.waitFor(() => expect(app.tried).toEqual(["saved"]));
});
