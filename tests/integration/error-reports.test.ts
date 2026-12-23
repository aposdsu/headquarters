import { gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { PostHog } from "posthog-node";
import { expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { errorsRefusedAt } from "@/server/error-quota.ts";
import {
  createErrorClient,
  refusalNoter,
  withoutQueryValues,
} from "@/server/errors.ts";
import { createTestDb } from "../support/db.ts";

// The app's own database, for what notes a thrown-away error by itself.
const held = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<typeof import("@/server/db/index.ts")>()),
  getDb: () => held.db,
}));

it("drops a failed query's values from the error sent to PostHog", async () => {
  // Built at run time: posthog-node also sends the source lines around each
  // stack frame, and those must not contain the values being checked.
  const name = ["Quill", "andra"].join("");
  const email = [name.toLowerCase(), "example.org"].join("@");
  const sent: string[] = [];
  const client = new PostHog("phc_test", {
    host: "https://us.i.posthog.com",
    flushAt: 1,
    flushInterval: 0,
    disableCompression: true,
    beforeSend: withoutQueryValues,
    fetch: async (_url, options) => {
      sent.push(String(options.body));
      return { status: 200, text: async () => "{}", json: async () => ({}) };
    },
  });
  const cause = new Error(
    'duplicate key value violates unique constraint "members_email_unique"',
  );
  client.captureException(
    new DrizzleQueryError(
      'insert into "members" ("first_name", "email") values ($1, $2)',
      [name, email],
      cause as never,
    ),
  );
  await client.shutdown();

  const body = sent.join("\n");
  expect(body).toContain('insert into \\"members\\"');
  expect(body).toContain("members_email_unique");
  expect(body).not.toContain(email);
  expect(body).not.toContain(name);
});

let noted = 0;
/** What HQ does with PostHog's answer to one error, sent as the live site does. */
async function answered(
  status: number,
  body: (uuid: string) => object = () => ({}),
  deps: { noteRefused?: () => Promise<void> } = {
    noteRefused: async () => void noted++,
  },
) {
  const urls: string[] = [];
  noted = 0;
  const client = createErrorClient(
    { VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "phc_test" },
    {
      ...deps,
      fetch: async (url, options) => {
        urls.push(url);
        const unpack = {
          gzip: gunzipSync,
          deflate: inflateSync,
          zstd: zstdDecompressSync,
        }[options.headers["Content-Encoding"] ?? ""];
        const sent = unpack
          ? unpack(options.body as Uint8Array).toString()
          : String(options.body);
        const uuid = JSON.parse(sent).batch[0].uuid as string;
        return new Response(JSON.stringify(body(uuid)), { status });
      },
    },
  );
  client.captureException(new Error("Something broke"));
  await (client as PostHog).shutdown();
  return { urls, noted };
}

it("notes an error PostHog threw away for being over the month's amount, and no other failure", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    // Nothing left to keep is a 402, on the address the package uses now.
    const refused = await answered(402);
    expect(refused.urls[0]).toMatch(/\/i\/v1\/analytics\/events/);
    expect(refused.noted).toBe(1);

    const result = (result: string, details?: string) => (uuid: string) => ({
      results: { [uuid]: { result, details } },
    });
    const over = result("drop", "exceptions_over_quota");
    expect((await answered(200, over)).noted).toBe(1);

    expect((await answered(200, result("ok"))).noted).toBe(0);
    expect((await answered(200, result("drop", "too_old"))).noted).toBe(0);
    expect((await answered(400)).noted).toBe(0);
  } finally {
    quiet.mockRestore();
  }
});

it("saves the note in the app's own database when nothing else is given", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const t = await createTestDb();
  held.db = t.db;
  try {
    pinClock(new Date("2027-03-12T20:00:00Z"));
    await answered(402, undefined, {});
    await vi.waitFor(async () =>
      expect(await errorsRefusedAt(t.db)).toEqual(
        new Date("2027-03-12T20:00:00Z"),
      ),
    );
  } finally {
    unpinClock();
    quiet.mockRestore();
    await t.close();
  }
});

it("notes at most one a day, and after a note that failed waits a minute before trying again", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    let works = false;
    let tries = 0;
    const note = refusalNoter(async () => {
      tries++;
      if (!works) throw new Error("The database didn't answer.");
    });
    const at = async (time: string) => {
      pinClock(new Date(time));
      await note();
      return tries;
    };
    // Only logged: whatever reported the error carries on.
    expect(await at("2027-03-12T20:00:00Z")).toBe(1);
    expect(logged).toHaveBeenCalledOnce();
    expect(await at("2027-03-12T20:00:59Z")).toBe(1);
    works = true;
    expect(await at("2027-03-12T20:01:00Z")).toBe(2);
    expect(await at("2027-03-13T20:00:59Z")).toBe(2);
    expect(await at("2027-03-13T20:01:00Z")).toBe(3);
    expect(logged).toHaveBeenCalledOnce();
  } finally {
    unpinClock();
    logged.mockRestore();
  }
});

it("tries once however many errors come while the note is being saved", async () => {
  let tries = 0;
  let finish = () => {};
  const note = refusalNoter(() => {
    tries++;
    return new Promise<void>((done) => (finish = done));
  });
  const first = note();
  await Promise.all([note(), note()]);
  finish();
  await first;
  expect(tries).toBe(1);
});
