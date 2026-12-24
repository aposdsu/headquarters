// The system admin's alert and upload settings, on the server (PGlite). The
// screens are in system-settings.alone.spec.ts. Project modules are loaded with
// load() so a missing module fails only the test that needs it. Beyond who
// gets an email and how often, its subject, figures, link and closing line are
// fixed.
//
// The interface these tests build to (settings are chapter_settings rows, so
// no migration):
//   server/meter-alerts.ts
//     getAlertSettings(db): Promise<Record<Meter, Alert>>
//       Meter = "database-hours" | "emails" | "jobs" | "storage" | "messages"
//       Alert = { on: boolean, first: number | null, second: number | null,
//                 pace: boolean (database hours), me: boolean,
//                 advisor: boolean, memberIds: string[] }
//       Unsaved: database hours on, 50 and 80, pace, me and advisor, nobody
//       chosen; messages on (message-usage.test.ts has it); emails, jobs and
//       storage off.
//     checkMeterAlerts(): DailyTask          jobs, emails, storage and messages
//     meterAlertHandlers({ google? }): Handlers   delivers what it queued
//       `me` is every account with is_system_admin, `advisor` the chapter
//       setting advisorEmail, memberIds the members' email addresses.
//       Jobs: job_calls of 1,000 per UTC day. Emails: email_sends sent, of
//       2,000 per chapter day. Storage: stored files, of 10 GB.
//       Each sweep looks at the day so far and the day before (a level passed
//       after that day's sweep), and each level alerts once per day counted;
//       storage alerts once per level per month.
//   server/actions/alert-settings.ts
//     saveAlertSettings(db, { meter, ...Alert }) (defineSystemAction)
//     saveAdvisorEmail(db, { email }) (defineSystemAction
//       "system.advisor-email"; an empty email removes the advisorEmail row)
//   server/actions/upload-settings.ts
//     saveUploadSettings(db, UploadSettings) (defineSystemAction; caps in bytes)
//   server/storage/files.ts
//     getUploadSettings(db): Promise<UploadSettings>
//   server/database-hours.ts keeps its surface and follows the saved
//   database-hours alert.
//   server/jobs/handlers.ts wires checkMeterAlerts() into dailyTasks and
//   meterAlertHandlers() into handlers.
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { expectAlertLayout, readMessage } from "./mail-reading.ts";
import { createFakeR2 } from "./support/fake-r2.ts";
import { jobWorkSource } from "./job-work-source.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  (await load("@root/server/clock.ts")).unpinClock();
  (await load("@root/server/storage/client.ts")).resetStorage();
  while (open.length) await open.pop()!.close();
});

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SENDING = "notifications@example.test";
const ADMIN = "sysadmin@example.test";
const ADVISOR = "advisor@example.test";
const MB = 1024 * 1024;

async function world() {
  const clock = await load("@root/server/clock.ts");
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;

  await db.insert(s.accounts).values({
    id: "a1",
    name: "a1",
    email: ADMIN,
    emailVerified: true,
    isSystemAdmin: true,
  });
  await db.insert(s.chapterSettings).values([
    { name: "sendingEmail", value: SENDING },
    { name: "advisorEmail", value: ADVISOR },
  ]);
  const member = async (email: string) =>
    (
      await db
        .insert(s.members)
        .values({ firstName: "Test", lastName: email.split("@")[0], email })
        .returning()
    )[0].id as string;

  const env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    NEON_API_KEY: "neon-key",
    NEON_PROJECT_ID: "proj-test",
  };
  await (
    await load("@root/server/google/tokens.ts")
  ).saveGoogleConnection(
    db,
    {
      account: "sending",
      email: SENDING,
      refreshToken: "1//0g-refresh-token",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    },
    env,
  );
  const google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m1", threadId: "t1" } });
  const recipients: string[] = [];
  const messages: string[] = [];
  const gmailFetch = (async (url: string, init?: RequestInit) => {
    const response = await google.fetch(url, init);
    if (url === SEND && response.ok) {
      const { raw } = JSON.parse(init!.body as string) as { raw: string };
      const to = /^To: .*?([^\s<>"]+@[^\s<>"]+?)>?\r?$/m.exec(
        Buffer.from(raw, "base64url").toString("utf8"),
      );
      recipients.push(to![1].toLowerCase());
      messages.push(init!.body as string);
    }
    return response;
  }) as typeof globalThis.fetch;
  const googleDeps = { fetch: gmailFetch, sleep: async () => {}, env };

  /** Saves one alert through the action; unnamed values are the usual ones. */
  const save = async (input: Record<string, unknown>) => {
    const { saveAlertSettings } = await load(
      "@root/server/actions/alert-settings.ts",
    );
    return saveAlertSettings(db, {
      on: true,
      first: 80,
      second: null,
      pace: true,
      me: true,
      advisor: false,
      memberIds: [],
      ...input,
    });
  };
  const deliver = async (handlers: unknown) =>
    (await load("@root/server/jobs/outbox.ts")).processOutbox(db, handlers);

  return {
    db,
    s,
    clock,
    env,
    member,
    save,
    deliver,
    googleDeps,
    /** The daily sweep at `at`: the meter check, then the outbox delivers. */
    async sweep(at: string) {
      clock.pinClock(new Date(at));
      const mod = await load("@root/server/meter-alerts.ts");
      await mod.checkMeterAlerts()({ db, qstash: null });
      await deliver(mod.meterAlertHandlers({ google: googleDeps }));
    },
    async jobs(day: string, calls: number) {
      await db
        .insert(s.jobCalls)
        .values({ day, calls })
        .onConflictDoUpdate({ target: s.jobCalls.day, set: { calls } });
    },
    sentTo: () => [...recipients].sort(),
    sent: () => messages.map(readMessage),
  };
}

describe("Alert settings", () => {
  it("Confirm database hours starts on at 50% and 80% to the system admin and the advisor, and emails, jobs and storage start off", async () => {
    const w = await world();
    const { getAlertSettings } = await load("@root/server/meter-alerts.ts");
    const settings = await getAlertSettings(w.db);
    expect(settings["database-hours"]).toMatchObject({
      on: true,
      first: 50,
      second: 80,
      pace: true,
      me: true,
      advisor: true,
      memberIds: [],
    });
    for (const meter of ["emails", "jobs", "storage"]) {
      expect(settings[meter].on, meter).toBe(false);
    }
  });

  it("Confirm a saved alert keeps its levels and who gets it", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    const saved = {
      meter: "storage",
      on: true,
      first: 60,
      second: 90,
      me: false,
      advisor: true,
      memberIds: [chosen],
    };
    expect(await w.save(saved)).toMatchObject({ ok: true });
    const { getAlertSettings } = await load("@root/server/meter-alerts.ts");
    const { meter, ...alert } = saved;
    expect((await getAlertSettings(w.db))[meter]).toMatchObject(alert);
  });

  it("Confirm HQ refuses levels outside 1 to 100, a second level that isn't higher, and an alert that is on with nobody to get it", async () => {
    const w = await world();
    for (const [input, message] of [
      [{ first: 0 }, "Enter a level from 1 to 100."],
      [{ first: 101 }, "Enter a level from 1 to 100."],
      [
        { first: 80, second: 80 },
        "Make the second level higher than the first.",
      ],
      [{ me: false }, "Choose at least one person."],
    ] as const) {
      const result = await w.save({ meter: "jobs", ...input });
      expect(result).toMatchObject({ ok: false, error: "invalid-input" });
      expect(JSON.stringify(result.fieldErrors)).toContain(message);
    }
    const { getAlertSettings } = await load("@root/server/meter-alerts.ts");
    expect((await getAlertSettings(w.db)).jobs.on).toBe(false);
  });
});

describe("The advisor's email", () => {
  async function advisor() {
    const w = await world();
    const { saveAdvisorEmail } = await load(
      "@root/server/actions/alert-settings.ts",
    );
    return {
      ...w,
      saveAdvisor: (email: string) => saveAdvisorEmail(w.db, { email }),
      stored: async () =>
        (await w.db.select().from(w.s.chapterSettings))
          .filter((r: { name: string }) => r.name === "advisorEmail")
          .map((r: { value: string }) => r.value),
      audit: async () =>
        (await w.db.select().from(w.s.auditLog)).filter(
          (r: { action: string }) => r.action === "system.advisor-email",
        ),
    };
  }

  it("Confirm the next alert to the advisor goes to a newly saved address, and the audit log records each change", async () => {
    const w = await advisor();
    await w.save({ meter: "jobs", me: false, advisor: true });
    expect(await w.saveAdvisor("new-advisor@example.test")).toMatchObject({
      ok: true,
    });
    await w.jobs("2027-02-20", 900);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual(["new-advisor@example.test"]);
    expect(await w.audit()).toMatchObject([{ actorKind: "system-admin" }]);

    await w.saveAdvisor("later-advisor@example.test");
    expect(await w.stored()).toEqual(["later-advisor@example.test"]);
    expect(await w.audit()).toHaveLength(2);
  });

  it("Confirm HQ refuses an advisor email that isn't an email address and keeps the old one", async () => {
    const w = await advisor();
    const result = await w.saveAdvisor("not-an-email");
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result.fieldErrors)).toContain(
      "Enter an email address, like name@example.com.",
    );
    expect(await w.stored()).toEqual([ADVISOR]);
    expect(await w.audit()).toEqual([]);
  });

  it("Confirm clearing the advisor email removes it, records it and sends the advisor nothing", async () => {
    const w = await advisor();
    await w.save({ meter: "jobs", advisor: true });
    expect(await w.saveAdvisor("")).toMatchObject({ ok: true });
    expect(await w.stored()).toEqual([]);
    expect(await w.audit()).toHaveLength(1);
    await w.jobs("2027-02-20", 900);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([ADMIN]);
  });
});

describe("Meter alerts in the daily sweep", () => {
  it("Confirm jobs passing 800 of 1,000 today emails the people chosen at the next daily sweep, and nobody else", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    await w.member("other@example.test");
    await w.save({ meter: "jobs", memberIds: [chosen] });

    await w.jobs("2027-02-20", 799);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([]);

    await w.jobs("2027-02-20", 801);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual(["chosen@example.test", ADMIN]);
  });

  it("Confirm a level passed after a day's sweep alerts at the next day's sweep, once per level for each day counted", async () => {
    const w = await world();
    await w.save({ meter: "jobs", first: 50, second: 80 });

    // Passed on the 19th, after that morning's sweep.
    await w.jobs("2027-02-19", 600);
    await w.sweep("2027-02-20T11:00:00Z");
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toHaveLength(1);

    // The 20th passes both levels, then its count only grows.
    await w.jobs("2027-02-20", 850);
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sentTo()).toHaveLength(2);
    await w.jobs("2027-02-20", 950);
    await w.sweep("2027-02-21T11:00:00Z");
    expect(w.sentTo()).toHaveLength(2);

    // A new day over the level alerts again.
    await w.jobs("2027-02-21", 850);
    await w.sweep("2027-02-22T11:00:00Z");
    expect(w.sentTo()).toHaveLength(3);
  });

  it("Confirm an alert that is off emails nobody", async () => {
    const w = await world();
    await w.save({ meter: "jobs" });
    await w.save({ meter: "jobs", on: false });
    await w.jobs("2027-02-20", 1000);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([]);
  });

  it("Confirm the emails alert counts the previous day's emails against 2,000", async () => {
    const w = await world();
    await w.save({ meter: "emails", first: 50, me: false, advisor: true });
    await w.db.insert(w.s.emailSends).values(
      Array.from({ length: 1001 }, (_, i) => ({
        jobKey: "earlier",
        address: `p${i}@example.test`,
        kind: "test",
        sentAt: new Date("2027-02-19T15:00:00Z"),
      })),
    );
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([ADVISOR]);
  });

  it("Confirm the storage alert counts stored files against 10 GB and alerts once a month", async () => {
    const w = await world();
    await w.save({ meter: "storage", first: 50 });
    const at = new Date("2027-02-01T00:00:00Z");
    await w.db.insert(w.s.storedFiles).values(
      [1, 2, 3, 4].map(() => ({
        key: `event-file/${randomUUID()}`,
        bucket: "b",
        kind: "event-file",
        size: 1_500_000_000,
        contentType: "application/pdf",
        belongsToType: "event",
        belongsToId: randomUUID(),
        confirmedAt: at,
      })),
    );
    await w.sweep("2027-02-20T11:00:00Z");
    await w.sweep("2027-02-21T11:00:00Z");
    expect(w.sentTo()).toEqual([ADMIN]);
    await w.sweep("2027-03-03T11:00:00Z");
    expect(w.sentTo()).toEqual([ADMIN, ADMIN]);
  });

  it("Confirm a meter alert's email reads sizes as the System page does, with the Open the System page link and why they get it", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
    const w = await world();
    await w.save({ meter: "storage", first: 80 });
    // 8.1 GB in five files: one file's size has to fit the column.
    await w.db.insert(w.s.storedFiles).values(
      [1, 2, 3, 4, 5].map(() => ({
        key: `event-file/${randomUUID()}`,
        bucket: "b",
        kind: "event-file",
        size: 1_620_000_000,
        contentType: "application/pdf",
        belongsToType: "event",
        belongsToId: randomUUID(),
        confirmedAt: new Date("2027-02-01T00:00:00Z"),
      })),
    );
    await w.sweep("2027-02-20T11:00:00Z");

    expect(w.sent()).toHaveLength(1);
    expectAlertLayout(w.sent()[0]!, {
      subject: "HQ alert: files stored at 81%",
      firstLine: "Files stored: 8.1 of 10 GB",
      systemPage: "https://hq.example.test/system",
    });
  });

  it("Confirm the real daily sweep is wired to the meter alerts and their emails", () => {
    const src = jobWorkSource();
    expect(src).toMatch(/checkMeterAlerts\s*\(/);
    expect(src).toMatch(/meterAlertHandlers\s*\(/);
  });
});

describe("Database-hours alert settings", () => {
  async function databaseSweep(
    w: Awaited<ReturnType<typeof world>>,
    hours: number,
    at: string,
  ) {
    w.clock.pinClock(new Date(at));
    const mod = await load("@root/server/database-hours.ts");
    const neon = (async () =>
      Response.json({
        project: {
          compute_time_seconds: hours * 3600,
          data_transfer_bytes: 1000,
          consumption_period_start: "2027-02-01T00:00:00Z",
        },
      })) as unknown as typeof fetch;
    await mod.checkDatabaseHours({
      errors: { captureException: () => {} },
      fetch: neon,
      env: w.env,
    })({ db: w.db, qstash: null });
    await w.deliver(mod.databaseHoursHandlers({ google: w.googleDeps }));
  }

  it("Confirm turning the database-hours alert off stops its emails", async () => {
    const w = await world();
    expect(await w.save({ meter: "database-hours", on: false })).toMatchObject({
      ok: true,
    });
    await databaseSweep(w, 90, "2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([]);
  });

  it("Confirm the database-hours alert uses the saved levels, pace choice and people", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    await w.save({
      meter: "database-hours",
      first: 30,
      pace: false,
      me: false,
      memberIds: [chosen],
    });
    // 25 hours in 3.5 days is on pace to run out, but that choice is off.
    await databaseSweep(w, 25, "2027-02-04T12:00:00Z");
    expect(w.sentTo()).toEqual([]);
    await databaseSweep(w, 35, "2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual(["chosen@example.test"]);
  });
});

describe("Upload settings", () => {
  const DEFAULTS = {
    photo: { longestSide: 1600, quality: 80 },
    graphic: { longestSide: 2048, quality: 92 },
    imageCapBytes: 2 * MB,
    documentCapBytes: 10 * MB,
  };

  async function uploads() {
    const w = await world();
    const { saveUploadSettings } = await load(
      "@root/server/actions/upload-settings.ts",
    );
    const { getUploadSettings } = await load("@root/server/storage/files.ts");
    return {
      ...w,
      saveUploads: (over: Record<string, unknown>) =>
        saveUploadSettings(w.db, { ...DEFAULTS, ...over }),
      current: () => getUploadSettings(w.db),
    };
  }

  it("Confirm the upload settings start at the defaults", async () => {
    const w = await uploads();
    expect(await w.current()).toEqual(DEFAULTS);
  });

  it("Confirm HQ refuses a quality, image cap or longest side that would break uploads, and says why", async () => {
    const w = await uploads();
    const quality = "Enter a quality from 50 to 100.";
    const cap = "Enter a cap of 5 MB or less.";
    const side = "Enter a longest side from 640 to 4,096 pixels.";
    for (const [over, message] of [
      [{ photo: { longestSide: 1600, quality: 49 } }, quality],
      [{ photo: { longestSide: 1600, quality: 101 } }, quality],
      [{ graphic: { longestSide: 2048, quality: 49 } }, quality],
      [{ imageCapBytes: 5 * MB + 1 }, cap],
      [{ photo: { longestSide: 639, quality: 80 } }, side],
      [{ graphic: { longestSide: 4097, quality: 92 } }, side],
    ] as const) {
      const result = await w.saveUploads(over);
      expect(result, JSON.stringify(over)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(JSON.stringify(result.fieldErrors)).toContain(message);
    }
    expect(await w.current()).toEqual(DEFAULTS);
  });

  it("Confirm the values at the limits are accepted", async () => {
    const w = await uploads();
    const limits = {
      photo: { longestSide: 640, quality: 50 },
      graphic: { longestSide: 4096, quality: 100 },
      imageCapBytes: 5 * MB,
    };
    expect(await w.saveUploads(limits)).toMatchObject({ ok: true });
    expect(await w.current()).toMatchObject(limits);
  });

  it("Confirm new upload settings apply to the next upload and leave stored files unchanged", async () => {
    const w = await uploads();
    const fake = createFakeR2({ now: () => w.clock.now() });
    let r2Calls = 0;
    (await load("@root/server/storage/client.ts")).setStorage({
      ...fake.storage,
      fetch: ((...args: Parameters<typeof fetch>) => {
        r2Calls++;
        return fake.storage.fetch(...args);
      }) as typeof fetch,
    });
    const uploader = await w.member("uploader@example.test");
    await w.db.insert(w.s.storedFiles).values({
      key: "profile-photo/earlier",
      bucket: "b",
      kind: "profile-photo",
      size: 1.5 * MB,
      contentType: "image/webp",
      uploadedBy: uploader,
      belongsToType: "member",
      belongsToId: uploader,
      confirmedAt: new Date("2027-02-01T00:00:00Z"),
    });
    const before = await w.db.select().from(w.s.storedFiles);

    await w.saveUploads({
      photo: { longestSide: 1200, quality: 60 },
      imageCapBytes: 1 * MB,
    });
    expect((await w.current()).photo).toEqual({
      longestSide: 1200,
      quality: 60,
    });
    expect(await w.db.select().from(w.s.storedFiles)).toEqual(before);
    expect(r2Calls).toBe(0);

    const { requestUpload } = await load("@root/server/actions/files.ts");
    const result = await requestUpload(
      w.db,
      { memberId: uploader },
      {
        kind: "profile-photo",
        contentType: "image/webp",
        size: 1.5 * MB,
        belongsToType: "member",
        belongsToId: uploader,
      },
    );
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result.fieldErrors)).toContain("1 MB");
  });
});
