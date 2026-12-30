import { afterEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { chapterSettings, featureSwitches } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { checkMessageUsage, lastUsage } from "@/server/messages/usage.ts";
import { createTestDb } from "../support/db.ts";

let close = async () => {};
afterEach(async () => {
  vi.unstubAllEnvs();
  unpinClock();
  clearSwitchCache();
  await close();
});

const REQUESTS = "durableObjectsInvocationsAdaptiveGroups";
const STORAGE = "durableObjectsStorageGroups";
/** Run time is asked for on its own, from the same data set as requests. */
const RUN_TIME = "wallTime";

/** Sweeps with Cloudflare answering these rows for each data set, or refusing it. */
async function sweeps(token = "token", errors: unknown[] = []) {
  const t = await createTestDb();
  close = t.close;
  pinClock(new Date("2027-02-20T14:00:00Z"));
  vi.stubEnv("APP_SWITCHES", undefined);
  await t.db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();
  const sweep = async (rowsOf: (dataset: string) => unknown[] | "refused") => {
    await checkMessageUsage({
      errors: { captureException: (error) => errors.push(error) },
      env: { CLOUDFLARE_ANALYTICS_TOKEN: token, R2_ACCOUNT_ID: "account" },
      fetch: async (_url, init) => {
        const { query } = JSON.parse(init!.body as string) as { query: string };
        const dataset = /durableObjects\w+/.exec(query)![0];
        const rows = rowsOf(query.includes(RUN_TIME) ? RUN_TIME : dataset);
        return rows === "refused"
          ? Response.json({ data: null, errors: [{ message: "no" }] })
          : Response.json({
              data: { viewer: { accounts: [{ [dataset]: rows }] } },
              errors: null,
            });
      },
    })({ db: t.db, qstash: null });
    const usage = await lastUsage(t.db);
    return usage.read && usage.limits.map((l) => l.used);
  };
  return Object.assign(sweep, { db: t.db });
}

it("Confirm a day nobody used Messages reads as 0, and missing rows on a day with requests as not read", async () => {
  const sweep = await sweeps();
  expect(await sweep(() => [])).toEqual([0, 0, 0, 0, 0]);
  pinClock(new Date("2027-02-21T14:00:00Z"));
  expect(
    await sweep((set) => (set === REQUESTS ? [{ sum: { requests: 7 } }] : [])),
  ).toEqual([7, null, null, null, null]);
});

it("Confirm a sweep that runs again keeps what the first one could read", async () => {
  const sweep = await sweeps();
  await sweep((set) => (set === REQUESTS ? [{ sum: { requests: 7 } }] : []));
  expect(await sweep(() => "refused")).toEqual([7, null, null, null, null]);
});

it("Confirm a saved reading that can't be read is replaced by the next one", async () => {
  const sweep = await sweeps();
  for (const value of ["not json", `{"day":"2027-02-19"}`]) {
    await sweep.db
      .insert(chapterSettings)
      .values({ name: "usage:messages", value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
    expect(await lastUsage(sweep.db)).toEqual({ read: false, why: "not-yet" });
    expect(await sweep(() => [])).toEqual([0, 0, 0, 0, 0]);
  }
});

it("Confirm a token that can't be used is refused without being quoted or sent", async () => {
  const errors: unknown[] = [];
  const sweep = await sweeps("first-half\nsecond-half", errors);
  let asked = 0;
  await sweep(() => {
    asked += 1;
    return [];
  });
  expect(asked).toBe(0);
  expect(errors).toHaveLength(1);
  expect(String(errors[0])).toContain("CLOUDFLARE_ANALYTICS_TOKEN");
  expect(String(errors[0])).not.toMatch(/first-half|second-half/);
});

it("Confirm storage is the biggest row of the day, never their sum", async () => {
  const sweep = await sweeps();
  const used = await sweep((set) =>
    set === STORAGE
      ? [
          { max: { storedBytes: 10 } },
          { max: { storedBytes: 30 } },
          { max: { storedBytes: 20 } },
        ]
      : [],
  );
  expect(used).toEqual([0, 0, 0, 0, 30]);
});

it("Confirm a refused storage question loses only what's stored", async () => {
  const sweep = await sweeps();
  const used = await sweep((set) => (set === STORAGE ? "refused" : []));
  expect(used).toEqual([0, 0, 0, 0, null]);
});

it("Confirm run time is wall time converted from microseconds to GB-s at 128 MB, and a day with no rows reads 0", async () => {
  const sweep = await sweeps();
  const used = await sweep((set) =>
    set === RUN_TIME ? [{ sum: { wallTime: 3_125_000_000 } }] : [],
  );
  expect(used).toEqual([0, 0, 0, 400, 0]);
});

it("Confirm a refused run time question loses only run time", async () => {
  const sweep = await sweeps();
  const used = await sweep((set) => (set === RUN_TIME ? "refused" : []));
  expect(used).toEqual([0, 0, 0, null, 0]);
});

it("Confirm run time and requests are asked in separate questions, and storage by its documented data set and field", async () => {
  const sweep = await sweeps();
  const asked: string[] = [];
  await sweep((set) => {
    asked.push(set);
    return [];
  });
  expect(asked).toContain(STORAGE);
  expect(asked).toContain(RUN_TIME);
  expect(asked).toContain(REQUESTS);
});
