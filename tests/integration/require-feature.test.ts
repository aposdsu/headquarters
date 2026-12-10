import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { featureSwitches } from "@/server/db/schema.ts";
import { seed, seedMembers } from "@/server/db/seed.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess, type Access } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// requireFeature's own path, with Next's request functions stood in for:
// the switch's state decides, and who's signed in is read only for "some".
const state = vi.hoisted(() => ({
  db: null as unknown,
  access: null as Access | null,
  accessReads: 0,
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => state.db }));
vi.mock("@/server/request.ts", () => ({
  getRequestAccess: async () => {
    state.accessReads++;
    return state.access;
  },
}));
const { requireFeature } = await import("@/server/features/page.ts");

let t: Awaited<ReturnType<typeof createTestDb>>;
const [avery, , sam] = seedMembers;
const forced = process.env.APP_SWITCHES;

beforeAll(async () => {
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  await seed(t.db);
  state.db = t.db;
  pinClock(new Date("2026-12-10T20:00:00Z"));
});
afterAll(async () => {
  if (forced !== undefined) process.env.APP_SWITCHES = forced;
  unpinClock();
  await t.close();
});
beforeEach(() => {
  clearSwitchCache();
  state.accessReads = 0;
});
const setState = (s: "off" | "some" | "everyone") =>
  t.db.update(featureSwitches).set({ state: s });

it("shows the page for everyone without reading who's signed in", async () => {
  await setState("everyone");
  await expect(requireFeature("calendar-reading")).resolves.toBeUndefined();
  expect(state.accessReads).toBe(0);
});

it("shows not found when off, without reading who's signed in", async () => {
  await setState("off");
  await expect(requireFeature("calendar-reading")).rejects.toThrow("not found");
  expect(state.accessReads).toBe(0);
});

it("when on for some people, shows it to a Tester and not to anyone else", async () => {
  await setState("some");
  state.access = await loadAccess(t.db, sam.id);
  await expect(requireFeature("calendar-reading")).resolves.toBeUndefined();
  clearSwitchCache();
  state.access = await loadAccess(t.db, avery.id);
  await expect(requireFeature("calendar-reading")).rejects.toThrow("not found");
  state.access = null;
  await expect(requireFeature("calendar-reading")).rejects.toThrow("not found");
  expect(state.accessReads).toBe(3);
});
