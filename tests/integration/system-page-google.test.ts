// The System page as it's rendered, around HQ's own Google accounts: it opens
// whatever becomes of the delivery it asks for, and names no address.
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SystemPage from "@/app/(app)/system/page.tsx";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { outbox } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { GoogleConnectionBroken } from "@/server/google/client.ts";
import { createTestDb } from "../support/db.ts";
import {
  ACCOUNT_SETTING,
  SERVER_GOOGLE_ENV,
} from "../support/google-accounts.ts";

/** What a request would have. */
const request = vi.hoisted(() => ({
  db: null as unknown,
  /** What the page left for after its answer. */
  after: [] as (() => unknown)[],
  qstash: null as unknown,
}));
vi.mock("@/server/jobs/qstash.ts", async (original) => ({
  ...(await original<object>()),
  getQStash: () => request.qstash,
}));
vi.mock("@/server/db", async (original) => ({
  ...(await original<object>()),
  getDb: () => request.db,
}));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<object>()),
  getDb: () => request.db,
}));
vi.mock("@/server/system-page-access", () => ({
  requireSystemPage: async () => "system-admin",
}));
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  connection: async () => {},
  after: (work: () => unknown) => void request.after.push(work),
}));
// The frame needs the signed-in shell around it, which isn't under test.
vi.mock("@/app/(app)/_shell/page-frame", () => ({
  Page: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  for (const [name, value] of Object.entries(SERVER_GOOGLE_ENV))
    vi.stubEnv(name, value);
  vi.stubEnv("APP_SWITCHES", "on");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  vi.stubGlobal("fetch", async () => Response.json({ access_token: "access" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  clearSwitchCache();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
  request.db = t.db;
  request.after = [];
  request.qstash = null;
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await t.close();
});

async function words() {
  const { prelude } = await prerender(createElement(SystemPage));
  let html = await new Response(prelude).text();
  // Again until nothing changes, so no script or style is left inside another.
  for (let before = ""; before !== html;) {
    before = html;
    html = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, "");
  }
  // Each tag ends at its first ">"; React writes a "<" in text as "&lt;".
  const [first, ...tags] = html.split("<");
  return first + tags.map((tag) => tag.slice(tag.indexOf(">") + 1)).join("");
}

const hold = (account: "sending" | "calendar") =>
  t.db.insert(outbox).values({
    key: account,
    kind: "held",
    payload: {},
    lastError: new GoogleConnectionBroken(account).message,
  });

it("opens without waiting for the delivery it asks for, or failing with it", async () => {
  await hold("sending");
  const published: unknown[] = [];
  request.qstash = {
    publish: async (message: unknown) => {
      published.push(message);
      throw new Error("QStash is down.");
    },
  };
  const open = async () => {
    request.after = [];
    // The page shows, its limits read, while the delivery waits.
    expect(await words()).toContain("Closest first");
    expect(request.after).toHaveLength(1);
    return request.after[0]!;
  };

  // Nothing is asked while the page is made, so a slow QStash can't hold it up.
  const ask = await open();
  expect(published).toHaveLength(0);
  await ask();
  expect(published).toHaveLength(1);

  // The database fails once the page is shown.
  const again = await open();
  vi.spyOn(t.db, "$count").mockRejectedValue(new Error("Down."));
  vi.spyOn(t.db, "insert").mockImplementation(() => {
    throw new Error("Down.");
  });
  await again();
  expect(published).toHaveLength(1);
});

it("lists an account that isn't set up once work waits for it, and names no address", async () => {
  vi.stubEnv(ACCOUNT_SETTING.calendar, "");
  expect(await words()).not.toContain("Calendar account not set up");
  await hold("calendar");
  const text = await words();
  expect(text).toContain("Calendar account not set up");
  expect(text).not.toContain("Sending account not set up");
  for (const id of ["sending", "calendar", "files"] as const)
    expect(text).not.toContain(
      SERVER_GOOGLE_ENV[ACCOUNT_SETTING[id]]!.split(":")[0],
    );
});
