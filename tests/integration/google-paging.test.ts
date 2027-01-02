import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { peopleInGoogle } from "@/server/calendar-sharing.ts";
import { isPublicInGoogle } from "@/server/google/calendar-sync/calendar-sharing.ts";
import { listGoogleEvents } from "@/server/google/calendar-sync/event-copies.ts";
import { readTheirEvents } from "@/server/subscribed-calendars.ts";
import { createTestDb } from "../support/db.ts";
import { accountSetting } from "../support/google-accounts.ts";

// Every list read from Google stops at a page limit, so a Google that never
// says it's done fails the read instead of hanging it.

const env = {
  ...accountSetting("calendar", "calendar@hq.test"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
};
const CALENDAR = "service@group.calendar.google.com";
const TOO_MANY = "Google's list went on past 20 pages.";

let t: Awaited<ReturnType<typeof createTestDb>>;
/** How many pages of a list HQ asked for. */
let asked: number;

const answer = (body: unknown) => new Response(JSON.stringify(body));

/** A Google whose list has `pages` pages, or never ends when that's null. */
function google(
  pages: number | null,
  page: (n: number) => object,
): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com") {
      return answer({ access_token: "token" });
    }
    const n = Number(
      url.searchParams.get("pageToken")?.replace("page-", "") ?? 0,
    );
    asked++;
    // Without a limit HQ would go on asking for ever.
    if (asked > 50) throw new Error("HQ kept asking for more pages");
    const more = pages === null || n + 1 < pages;
    return answer({
      ...page(n),
      ...(more ? { nextPageToken: `page-${n + 1}` } : {}),
    });
  };
}

const depsFor = (fetch: typeof globalThis.fetch) => ({
  fetch,
  sleep: async () => {},
  env: { ...process.env, ...env },
});

const acl = (n: number) => ({
  items: [
    { role: "reader", scope: { type: "user", value: `p${n}@example.com` } },
  ],
});
const eventsPage = (n: number) => ({
  summary: "Their calendar",
  items: [{ id: `e${n}`, status: "confirmed", summary: "Event" }],
  ...(n === 2 ? { nextSyncToken: "sync-1" } : {}),
});

beforeEach(async () => {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  asked = 0;
  t = await createTestDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

describe("a Google list that never ends", () => {
  it.each([
    [
      "the people a calendar is shared with",
      (d: ReturnType<typeof depsFor>) => peopleInGoogle(t.db, CALENDAR, d),
      acl,
    ],
    [
      "whether a calendar is public",
      (d: ReturnType<typeof depsFor>) => isPublicInGoogle(t.db, d, CALENDAR),
      acl,
    ],
    [
      "a subscribed calendar's events",
      (d: ReturnType<typeof depsFor>) => readTheirEvents(t.db, CALENDAR, {}, d),
      eventsPage,
    ],
    [
      "a calendar's events in Google",
      (d: ReturnType<typeof depsFor>) => listGoogleEvents(t.db, d, CALENDAR),
      eventsPage,
    ],
  ])("stops after 20 pages when reading %s", async (_name, read, page) => {
    await expect(read(depsFor(google(null, page)))).rejects.toThrow(TOO_MANY);
    expect(asked).toBe(20);
  });
});

describe("a Google list that ends on page 3", () => {
  it("brings back every page's people", async () => {
    const people = await peopleInGoogle(
      t.db,
      CALENDAR,
      depsFor(google(3, acl)),
    );
    expect(people.map((p) => p.email)).toEqual([
      "p0@example.com",
      "p1@example.com",
      "p2@example.com",
    ]);
  });

  it("finds that a calendar is public on the last page of its sharing list", async () => {
    const lastIsPublic = (n: number) =>
      n === 2
        ? { items: [{ role: "reader", scope: { type: "default" } }] }
        : acl(n);
    expect(
      await isPublicInGoogle(t.db, depsFor(google(3, lastIsPublic)), CALENDAR),
    ).toBe(true);
    expect(asked).toBe(3);
  });

  it("brings back every page of a subscribed calendar's events, with the last page's name and sync token", async () => {
    const read = await readTheirEvents(
      t.db,
      CALENDAR,
      {},
      depsFor(google(3, eventsPage)),
    );
    expect(read.items.map((e) => e.id)).toEqual(["e0", "e1", "e2"]);
    expect(read.name).toBe("Their calendar");
    expect(read.syncToken).toBe("sync-1");
  });

  it("brings back every page of a calendar's events in Google", async () => {
    const { copies } = await listGoogleEvents(
      t.db,
      depsFor(google(3, eventsPage)),
      CALENDAR,
    );
    expect(copies.map((e) => e.id)).toEqual(["e0", "e1", "e2"]);
  });
});
