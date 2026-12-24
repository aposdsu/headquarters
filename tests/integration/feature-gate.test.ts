import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/index.ts";
import { featureSwitches } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { featureGate, readsAboutMessages } from "@/server/features/gate.ts";
import { FEATURES } from "@/server/features/list.ts";
import { createTestDb } from "../support/db.ts";

// The proxy's gate: test-only pages and switched-off features answer 404
// before they render, so the status is a real 404.
let t: Awaited<ReturnType<typeof createTestDb>>;
const saved = { ...process.env };
beforeEach(async () => {
  t = await createTestDb();
  clearSwitchCache();
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
});
afterEach(async () => {
  process.env = { ...saved };
  await t.close();
});
// A request carrying Better Auth's session cookie, as a signed-in browser's does.
const signedIn = new Headers({ cookie: "better-auth.session_token=any" });
const gate = (path: string) => featureGate(path, signedIn, () => t.db);
const noDatabase = () => {
  throw new Error("read the database");
};

it("answers 404 for test pages unless APP_TEST_PAGES=1", async () => {
  delete process.env.APP_TEST_PAGES;
  expect(await gate("/test/feature-switch")).toBe("not-found");
  expect(await gate("/test/whoami")).toBe("not-found");
});

it("follows the switch's state for a feature's page", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "calendar-reading", state: "off" });
  expect(await gate("/test/feature-switch")).toBe("not-found");
  clearSwitchCache();
  await t.db.update(featureSwitches).set({ state: "some" });
  expect(await gate("/test/feature-switch")).toBe("pass");
});

it("follows APP_SWITCHES when it's set", async () => {
  process.env.APP_SWITCHES = "off";
  expect(await gate("/test/feature-switch")).toBe("not-found");
  process.env.APP_SWITCHES = "on";
  expect(await gate("/test/feature-switch")).toBe("pass");
});

it("lets every other path through without reading switches", async () => {
  expect(await featureGate("/", signedIn, noDatabase)).toBe("pass");
});

it("lets a request with no session cookie through without reading switches", async () => {
  expect(
    await featureGate("/test/feature-switch", new Headers(), noDatabase),
  ).toBe("pass");
});

it("sends every feature's paths, and the pages under them, through the proxy", async () => {
  const { unstable_doesMiddlewareMatch } =
    await import("next/experimental/testing/server");
  const { config } = await import("@/proxy");
  for (const f of FEATURES) {
    for (const p of f.paths as readonly string[]) {
      // A "*" part stands for any one part.
      const page = p.replaceAll("*", "x");
      for (const url of [page, `${page}/y`]) {
        expect(
          unstable_doesMiddlewareMatch({
            config,
            url: `http://localhost:3000${url}`,
          }),
          `${f.name}: ${url}`,
        ).toBe(true);
      }
    }
  }
});

it("Confirm the public pages load without the Messages text when the database doesn't answer in 2 seconds", async () => {
  vi.useFakeTimers();
  const hung = {
    select: () => ({ from: () => new Promise(() => {}) }),
  } as unknown as Database;
  try {
    for (const page of ["/privacy", "/help"] as const) {
      let answer: boolean | undefined;
      void readsAboutMessages(page, () => hung).then((on) => (answer = on));
      await vi.advanceTimersByTimeAsync(1_999);
      expect(answer).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(answer).toBe(false);
    }
  } finally {
    vi.useRealTimers();
  }
});
