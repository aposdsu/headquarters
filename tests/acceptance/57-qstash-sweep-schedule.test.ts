// Acceptance tests for ticket #57: QStash and the daily sweep in production.
// No screen, so these are Vitest integration tests (PGlite). Project modules
// are loaded with load() so a missing module fails only the test that needs it.
//
// The interface these tests build to:
//   server/jobs/sweep-schedule.ts
//     SWEEP_SCHEDULE_ID = "daily-sweep", SWEEP_PATH = "/api/jobs/sweep"
//     sweepCron(timeZone) -> "CRON_TZ=<timeZone> 0 6 * * *"  (QStash runs a CRON_TZ cron in
//       that zone's local time, daylight saving included)
//     syncSweepSchedule(db, schedules): creates/overwrites "daily-sweep" at appUrl(SWEEP_PATH)
//       with the chapter's time zone, deletes any other schedule aimed at the sweep URL
//     createSweepScheduleHandler(getSchedules): outbox handler for kind "sweep-schedule";
//       a null client throws so the row stays pending
//     QStashSchedules = { list(), create({scheduleId, destination, cron}), delete(scheduleId) }
//   changeChapterSettings queues an outbox row of kind "sweep-schedule" when timeZone is in
//     the input, and not otherwise.
//   server/features/startup.ts requires the four QSTASH_* variables in production.
//   scripts/qstash-schedule.ts, run as `pnpm qstash:schedule` by vercel.json's buildCommand.
//
// Criterion 1 (QStash calls delivery within a minute in production) can only be
// checked in production: it is a manual case for QA and the ticket. What is
// testable here: the real handlers and routes it relies on, below.
import { createHmac, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const ENV_KEYS = [
  "QSTASH_URL",
  "QSTASH_TOKEN",
  "QSTASH_CURRENT_SIGNING_KEY",
  "QSTASH_NEXT_SIGNING_KEY",
  "BETTER_AUTH_URL",
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* reported by the test itself */
  }
  while (open.length) await open.pop()!.close();
});

const APP = "https://hq.example.test";
const SWEEP_URL = `${APP}/api/jobs/sweep`;

type Schedule = { scheduleId: string; destination: string; cron: string };

/** An in-memory QStash schedule list; create with an existing id overwrites, as QStash does. */
function fakeSchedules(initial: Schedule[] = []) {
  const all = new Map(initial.map((s) => [s.scheduleId, s]));
  return {
    all,
    async list() {
      return [...all.values()];
    },
    async create(s: Schedule) {
      all.set(s.scheduleId, s);
    },
    async delete(id: string) {
      all.delete(id);
    },
  };
}

async function world() {
  process.env.BETTER_AUTH_URL = APP;
  (await load("@root/server/clock.ts")).pinClock(
    new Date("2027-02-10T20:00:00Z"),
  );
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const admin = (
    await t.db
      .insert(s.members)
      .values({ firstName: "A", lastName: "Admin", email: "a@example.test" })
      .returning()
  )[0];
  await t.db.insert(s.admins).values({ memberId: admin.id });
  const setZone = async (timeZone: string) => {
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const r = await changeChapterSettings(
      t.db,
      { memberId: admin.id },
      { timeZone },
    );
    expect(r.ok).toBe(true);
  };
  const outboxRows = async () =>
    (await t.db.select().from(s.outbox)) as {
      kind: string;
      doneAt: Date | null;
    }[];
  return { ...t, s, admin, setZone, outboxRows };
}

describe("One schedule calls the sweep at 6:00 am chapter time (criterion 2)", () => {
  it("Confirm the sweep schedule runs at 6:00 am in the chapter's time zone, with the id 'daily-sweep' pointing at the sweep route", async () => {
    const sched = await load("@root/server/jobs/sweep-schedule.ts");
    expect(sched.SWEEP_SCHEDULE_ID).toBe("daily-sweep");
    expect(sched.SWEEP_PATH).toBe("/api/jobs/sweep");
    expect(sched.sweepCron("America/Los_Angeles")).toBe(
      "CRON_TZ=America/Los_Angeles 0 6 * * *",
    );
    expect(sched.sweepCron("Asia/Tokyo")).toBe("CRON_TZ=Asia/Tokyo 0 6 * * *");

    const w = await world();
    await w.setZone("America/Chicago");
    const schedules = fakeSchedules();
    await sched.syncSweepSchedule(w.db, schedules);
    expect([...schedules.all.values()]).toEqual([
      {
        scheduleId: "daily-sweep",
        destination: SWEEP_URL,
        cron: "CRON_TZ=America/Chicago 0 6 * * *",
      },
    ]);
  });

  it("Confirm running the sync twice, or over stray schedules aimed at the sweep, leaves exactly one", async () => {
    const sched = await load("@root/server/jobs/sweep-schedule.ts");
    const w = await world();
    const other: Schedule = {
      scheduleId: "something-else",
      destination: `${APP}/api/jobs/deliver`,
      cron: "0 * * * *",
    };
    const schedules = fakeSchedules([
      { scheduleId: "old-sweep", destination: SWEEP_URL, cron: "0 14 * * *" },
      { scheduleId: "dup-sweep", destination: SWEEP_URL, cron: "0 15 * * *" },
      other,
    ]);

    await sched.syncSweepSchedule(w.db, schedules);
    await sched.syncSweepSchedule(w.db, schedules);

    const toSweep = (await schedules.list()).filter(
      (s) => s.destination === SWEEP_URL,
    );
    expect(toSweep).toHaveLength(1);
    expect(toSweep[0].scheduleId).toBe("daily-sweep");
    // Schedules for other routes are left alone.
    expect(schedules.all.get("something-else")).toEqual(other);
  });

  it("Confirm changing the chapter's time zone queues a schedule update that moves the sweep to the new zone", async () => {
    const sched = await load("@root/server/jobs/sweep-schedule.ts");
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    const w = await world();
    const schedules = fakeSchedules();
    const handlers = {
      "sweep-schedule": sched.createSweepScheduleHandler(() => schedules),
    };

    await w.setZone("Asia/Tokyo");
    const queued = (await w.outboxRows()).filter(
      (r: { kind: string }) => r.kind === "sweep-schedule",
    );
    expect(queued).toHaveLength(1);

    const result = await processOutbox(w.db, handlers);
    expect(result.failed).toBe(0);
    expect(schedules.all.get("daily-sweep")?.cron).toBe(
      "CRON_TZ=Asia/Tokyo 0 6 * * *",
    );

    await w.setZone("America/New_York");
    await processOutbox(w.db, handlers);
    expect([...schedules.all.values()]).toHaveLength(1);
    expect(schedules.all.get("daily-sweep")?.cron).toBe(
      "CRON_TZ=America/New_York 0 6 * * *",
    );
  });

  it("Confirm changing a setting other than the time zone does not queue a schedule update", async () => {
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const w = await world();
    const r = await changeChapterSettings(
      w.db,
      { memberId: w.admin.id },
      { name: "Delta Chapter" },
    );
    expect(r.ok).toBe(true);
    expect(
      (await w.outboxRows()).filter(
        (r: { kind: string }) => r.kind === "sweep-schedule",
      ),
    ).toHaveLength(0);
  });

  it("Confirm the schedule update is registered with the real handlers, and with no QStash it fails and stays pending", async () => {
    const sched = await load("@root/server/jobs/sweep-schedule.ts");
    const { handlers } = await load("@root/server/jobs/handlers.ts");
    const { processOutbox } = await load("@root/server/jobs/outbox.ts");
    expect(typeof handlers["sweep-schedule"]).toBe("function");

    const w = await world();
    await w.setZone("Asia/Tokyo");
    const result = await processOutbox(w.db, {
      "sweep-schedule": sched.createSweepScheduleHandler(() => null),
    });
    expect(result.failed).toBe(1);
    const row = (await w.outboxRows()).find(
      (r: { kind: string }) => r.kind === "sweep-schedule",
    );
    expect(row?.doneAt).toBeNull();
  });
});

describe("Daylight saving (criterion 3)", () => {
  it("Confirm the schedule names the time zone instead of a fixed UTC hour, whatever the date", async () => {
    const { sweepCron } = await load("@root/server/jobs/sweep-schedule.ts");
    const clock = await load("@root/server/clock.ts");
    // Winter and summer give the same cron: QStash applies the zone's own rules
    // (including the changeover) because the cron is "CRON_TZ=<zone> 0 6 * * *".
    clock.pinClock(new Date("2027-03-13T12:00:00Z"));
    const beforeChange = sweepCron("America/Los_Angeles");
    clock.pinClock(new Date("2027-03-14T12:00:00Z"));
    const afterChange = sweepCron("America/Los_Angeles");
    expect(afterChange).toBe(beforeChange);
    expect(afterChange).toBe("CRON_TZ=America/Los_Angeles 0 6 * * *");
    // Not a UTC-hour cron that would drift by an hour at the changeover.
    expect(afterChange).not.toMatch(/^0 1[3-4] /);
  });
});

describe("Wrong signing key (criterion 4)", () => {
  const CURRENT = "test-current-signing-key";
  const NEXT = "test-next-signing-key";

  const b64 = (v: Buffer | string) => Buffer.from(v).toString("base64url");
  /** A JWT the way QStash signs a delivery: HS256, issuer Upstash, body hash, subject = URL. */
  function signed(key: string, url: string, body: string) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const claims = b64(
      JSON.stringify({
        iss: "Upstash",
        sub: url,
        iat: now,
        nbf: now,
        exp: now + 300,
        jti: "jwt_test",
        body: createHash("sha256").update(body).digest("base64url"),
      }),
    );
    const sig = createHmac("sha256", key)
      .update(`${head}.${claims}`)
      .digest("base64url");
    return `${head}.${claims}.${sig}`;
  }
  function request(path: string, signature: string | null, body = "{}") {
    return new Request(`${APP}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(signature ? { "upstash-signature": signature } : {}),
      },
      body,
    });
  }
  function useQStashEnv() {
    process.env.QSTASH_URL = "https://qstash.example.test";
    process.env.QSTASH_TOKEN = "test-token";
    process.env.QSTASH_CURRENT_SIGNING_KEY = CURRENT;
    process.env.QSTASH_NEXT_SIGNING_KEY = NEXT;
    process.env.BETTER_AUTH_URL = APP;
  }

  it("Confirm the delivery and sweep routes refuse a request signed with the wrong key and accept one signed with the right key", async () => {
    useQStashEnv();
    const { getQStash } = await load("@root/server/jobs/qstash.ts");
    const { handleDeliver, handleSweep } = await load(
      "@root/server/jobs/routes.ts",
    );
    const w = await world();
    useQStashEnv();
    const deps = { db: w.db, qstash: getQStash(), handlers: {} };
    expect(deps.qstash).not.toBeNull();

    for (const [path, handle] of [
      ["/api/jobs/deliver", handleDeliver],
      [
        "/api/jobs/sweep",
        (r: Request, d: object) => handleSweep(r, { ...d, tasks: [] }),
      ],
    ] as const) {
      const url = `${APP}${path}`;
      const wrong = await handle(
        request(path, signed("not-our-key", url, "{}")),
        deps,
      );
      expect(wrong.status).toBe(401);
      const missing = await handle(request(path, null), deps);
      expect(missing.status).toBe(401);
      // A signature made for another route is refused too.
      const otherRoute = await handle(
        request(path, signed(CURRENT, `${APP}/api/jobs/other`, "{}")),
        deps,
      );
      expect(otherRoute.status).toBe(401);

      const right = await handle(
        request(path, signed(CURRENT, url, "{}")),
        deps,
      );
      expect(right.status).toBe(200);
      // The next key works too, for when QStash rotates keys.
      const next = await handle(request(path, signed(NEXT, url, "{}")), deps);
      expect(next.status).toBe(200);
    }
  });
});

describe("Production setup (criteria 1 and 2)", () => {
  const BASE = {
    VERCEL_ENV: "production",
    DATABASE_URL: "x",
    DATABASE_URL_UNPOOLED: "x",
    BETTER_AUTH_SECRET: "x",
    BETTER_AUTH_URL: "x",
    NEON_API_KEY: "x",
    NEON_PROJECT_ID: "x",
  };

  it("Confirm HQ refuses to start in production without each QStash variable, and starts with all of them", async () => {
    const { checkTestSettings } = await load(
      "@root/server/features/startup.ts",
    );
    const names = [
      "QSTASH_URL",
      "QSTASH_TOKEN",
      "QSTASH_CURRENT_SIGNING_KEY",
      "QSTASH_NEXT_SIGNING_KEY",
    ];
    const all = { ...BASE, ...Object.fromEntries(names.map((n) => [n, "x"])) };
    expect(() => checkTestSettings(all)).not.toThrow();
    for (const name of names) {
      expect(() => checkTestSettings({ ...all, [name]: undefined })).toThrow(
        new RegExp(name),
      );
    }
    // Previews don't run scheduled jobs, so they don't need them.
    expect(() => checkTestSettings({ VERCEL_ENV: "preview" })).not.toThrow();
  });

  it("Confirm the production build sets the sweep schedule with `pnpm qstash:schedule`, which skips when QStash isn't configured", async () => {
    const vercel = JSON.parse(await readFile("vercel.json", "utf8"));
    expect(vercel.buildCommand).toMatch(/pnpm qstash:schedule/);
    const pkg = JSON.parse(await readFile("package.json", "utf8"));
    expect(pkg.scripts["qstash:schedule"]).toMatch(
      /scripts\/qstash-schedule\.ts/,
    );

    const script = await readFile("scripts/qstash-schedule.ts", "utf8");
    expect(script).toMatch(/syncSweepSchedule/);
    expect(script).toMatch(/QSTASH_TOKEN/);
    // The skip path (previews) names why, and doesn't throw.
    expect(script).toMatch(/skip/i);
  });
});
