// The system admin's alert and upload settings, on the server (PGlite). The
// screens are in system-settings.alone.spec.ts. Project modules are loaded with
// load() so a missing module fails only the test that needs it. Every alert is
// always on at fixed levels; the only choices are who gets them and the
// advisor's address, and the largest document.
//
// The interface these tests build to (settings are chapter_settings rows, so
// no migration):
//   server/meter-alerts.ts
//     getAlertRecipients(db): Promise<string[]>   the chosen members' ids
//       Unsaved: nobody chosen.
//     checkMeterAlerts(): DailyTask          jobs, emails, storage and messages
//     meterAlertHandlers({ google? }): Handlers   delivers what it queued
//       Every email goes to every system admin, the chosen members and the
//       advisor address (when set). Fixed levels: emails, jobs and storage at
//       80%. Jobs: job_calls of 1,000 per UTC day. Emails: email_sends sent,
//       of 2,000 per chapter day. Storage: stored files, of 10 GB. Each sweep
//       looks at the day so far and the day before, each level alerts once per
//       day counted; storage once per level per month.
//   server/actions/alert-settings.ts
//     saveAlertSettings(db, { memberIds, email }) (defineSystemAction
//       "system.alert-settings"): one transaction for both, so a refused
//       email leaves the recipients unsaved too. An empty email removes the
//       advisorEmail row. Audit entries only for what differed.
//   server/actions/upload-settings.ts
//     saveUploadSettings(db, { documentCapBytes }) (defineSystemAction)
//   server/storage/files.ts
//     getUploadSettings(db): Promise<UploadSettings> (image values are fixed)
//   server/database-hours.ts keeps its surface.
//   server/jobs/handlers.ts wires checkMeterAlerts() into dailyTasks and
//   meterAlertHandlers() into handlers.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeGoogle } from "./fake-google.ts";
import { expectAlertLayout, readMessage } from "../support/mail-reading.ts";
import { createFakeR2 } from "./support/fake-r2.ts";
import { jobWorkSource } from "./job-work-source.ts";
import { accountSetting } from "../support/google-accounts.ts";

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

  await db.insert(s.systemAdmins).values({
    id: "a1",
    name: "a1",
    email: ADMIN,
    emailVerified: true,
    twoFactorEnabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db
    .insert(s.chapterSettings)
    .values([{ name: "advisorEmail", value: ADVISOR }]);
  const member = async (email: string) =>
    (
      await db
        .insert(s.members)
        .values({ firstName: "Test", lastName: email.split("@")[0], email })
        .returning()
    )[0].id as string;

  const env = {
    GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
    NEON_API_KEY: "neon-key",
    NEON_PROJECT_ID: "proj-test",
  };
  const setting = accountSetting("sending", SENDING, "1//0g-refresh-token");
  Object.assign(env, setting);
  // Pages and actions read the server's own environment.
  for (const [name, value] of Object.entries(setting)) vi.stubEnv(name, value);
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

  /** Saves who gets the alerts and the advisor address (the usual one). */
  const save = async (
    input: { memberIds?: string[]; advisorEmail?: string } = {},
  ) => {
    const actions = await load("@root/server/actions/alert-settings.ts");
    return actions.saveAlertSettings(db, {
      memberIds: input.memberIds ?? [],
      email: input.advisorEmail ?? ADVISOR,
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
  it("Confirm nobody beyond the system admins is chosen to start, and the advisor address is the chapter's", async () => {
    const w = await world();
    const { getAlertRecipients } = await load("@root/server/meter-alerts.ts");
    expect(await getAlertRecipients(w.db)).toEqual([]);
    expect(await stored(w, "advisorEmail")).toEqual([ADVISOR]);
  });

  it("Confirm saved recipients and advisor address are kept", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    expect(
      await w.save({ memberIds: [chosen], advisorEmail: "new@example.test" }),
    ).toMatchObject({ ok: true });
    const { getAlertRecipients } = await load("@root/server/meter-alerts.ts");
    expect(await getAlertRecipients(w.db)).toEqual([chosen]);
    expect(await stored(w, "advisorEmail")).toEqual(["new@example.test"]);
  });

  it("Confirm HQ refuses an advisor email that isn't an email address, with the reason, and keeps the old one", async () => {
    const w = await world();
    const result = await w.save({ advisorEmail: "not-an-email" });
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result.fieldErrors)).toContain(
      "Enter an email address, like name@example.com.",
    );
    expect(await stored(w, "advisorEmail")).toEqual([ADVISOR]);
  });

  it("Confirm clearing the advisor email removes it and the advisor gets nothing", async () => {
    const w = await world();
    expect(await w.save({ advisorEmail: "" })).toMatchObject({ ok: true });
    expect(await stored(w, "advisorEmail")).toEqual([]);
    await w.jobs("2027-02-20", 900);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([ADMIN]);
  });
});

describe("Saving the alert settings is one save", () => {
  const entries = async (w: Awaited<ReturnType<typeof world>>) =>
    (await w.db.select().from(w.s.auditLog)).filter(
      (r: { action: string }) => r.action === "system.alert-settings",
    ) as {
      summary: string;
      recordId: string;
      verb: string | null;
      before: string | null;
      after: string | null;
      withheld: boolean | null;
    }[];

  it("Confirm a refused advisor email leaves the chosen people unsaved too, and writes no audit entry", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    const result = await w.save({
      memberIds: [chosen],
      advisorEmail: "not-an-email",
    });
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result.fieldErrors)).toContain(
      "Enter an email address, like name@example.com.",
    );
    const { getAlertRecipients } = await load("@root/server/meter-alerts.ts");
    expect(await getAlertRecipients(w.db)).toEqual([]);
    expect(await stored(w, "advisorEmail")).toEqual([ADVISOR]);
    expect(await entries(w)).toEqual([]);
  });

  it("Confirm changing only the people writes one entry, Changed who gets the alerts", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    expect(await w.save({ memberIds: [chosen] })).toMatchObject({ ok: true });
    expect(await entries(w)).toMatchObject([
      { summary: "Changed who gets the alerts", recordId: "recipients" },
    ]);
  });

  it("Confirm changing only the address writes one entry that doesn't keep the address", async () => {
    const w = await world();
    expect(await w.save({ advisorEmail: "new@example.test" })).toMatchObject({
      ok: true,
    });
    const rows = await entries(w);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      summary: "Changed the advisor's email address",
    });
    expect(JSON.stringify(rows)).not.toContain("new@example.test");
    expect(JSON.stringify(rows)).not.toContain(ADVISOR);
  });

  it("Confirm clearing the address writes Cleared the advisor's email address, and changing both writes two entries", async () => {
    const w = await world();
    expect(await w.save({ advisorEmail: "" })).toMatchObject({ ok: true });
    expect(await entries(w)).toMatchObject([
      { summary: "Cleared the advisor's email address" },
    ]);
    const chosen = await w.member("chosen@example.test");
    expect(
      await w.save({ memberIds: [chosen], advisorEmail: "back@example.test" }),
    ).toMatchObject({ ok: true });
    expect((await entries(w)).map((r) => r.summary).sort()).toEqual([
      "Changed the advisor's email address",
      "Changed who gets the alerts",
      "Cleared the advisor's email address",
    ]);
  });

  it("Confirm saving what is already saved writes no entry", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    await w.save({ memberIds: [chosen] });
    const before = (await entries(w)).length;
    expect(await w.save({ memberIds: [chosen] })).toMatchObject({ ok: true });
    expect((await entries(w)).length).toBe(before);
  });
});

async function stored(w: Awaited<ReturnType<typeof world>>, name: string) {
  return (await w.db.select().from(w.s.chapterSettings))
    .filter((r: { name: string }) => r.name === name)
    .map((r: { value: string }) => r.value);
}

describe("Meter alerts in the daily sweep", () => {
  it("Confirm jobs passing 800 of 1,000 today emails every system admin, the chosen members and the advisor at the next daily sweep, and nobody else", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    await w.member("other@example.test");
    await w.save({ memberIds: [chosen] });

    await w.jobs("2027-02-20", 799);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([]);

    await w.jobs("2027-02-20", 801);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([ADVISOR, "chosen@example.test", ADMIN].sort());
  });

  it("Confirm jobs at 50% send nothing, since emails, jobs and storage alert only at 80%", async () => {
    const w = await world();
    await w.jobs("2027-02-20", 600);
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([]);
  });

  it("Confirm a level passed after a day's sweep alerts at the next day's sweep, and each day over the level alerts once", async () => {
    const w = await world();
    await w.save({ advisorEmail: "" });

    // Passed on the 19th, after that morning's sweep.
    await w.jobs("2027-02-19", 850);
    await w.sweep("2027-02-20T11:00:00Z");
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toHaveLength(1);

    await w.jobs("2027-02-20", 950);
    await w.sweep("2027-02-20T12:00:00Z");
    expect(w.sentTo()).toHaveLength(2);
    await w.sweep("2027-02-21T11:00:00Z");
    expect(w.sentTo()).toHaveLength(2);

    await w.jobs("2027-02-21", 850);
    await w.sweep("2027-02-22T11:00:00Z");
    expect(w.sentTo()).toHaveLength(3);
  });

  it("Confirm the emails alert counts the previous day's emails against 2,000 and goes to the advisor and the system admin", async () => {
    const w = await world();
    await w.db.insert(w.s.emailSends).values(
      Array.from({ length: 1601 }, (_, i) => ({
        jobKey: "earlier",
        address: `p${i}@example.test`,
        kind: "test",
        sentAt: new Date("2027-02-19T15:00:00Z"),
      })),
    );
    await w.sweep("2027-02-20T11:00:00Z");
    expect(w.sentTo()).toEqual([ADVISOR, ADMIN].sort());
  });

  it("Confirm the storage alert counts stored files against 10 GB at 80% and alerts once a month", async () => {
    const w = await world();
    const at = new Date("2027-02-01T00:00:00Z");
    await w.db.insert(w.s.storedFiles).values(
      [1, 2, 3, 4, 5].map(() => ({
        key: `event-file/${randomUUID()}`,
        bucket: "b",
        kind: "event-file",
        size: 1_620_000_000,
        contentType: "application/pdf",
        belongsToType: "event",
        belongsToId: randomUUID(),
        confirmedAt: at,
      })),
    );
    await w.sweep("2027-02-20T11:00:00Z");
    await w.sweep("2027-02-21T11:00:00Z");
    expect(w.sentTo()).toEqual([ADVISOR, ADMIN].sort());
    await w.sweep("2027-03-03T11:00:00Z");
    expect(w.sentTo()).toHaveLength(4);
  });

  it("Confirm a meter alert's email reads sizes as the System page does, with the Open the System page link and why they get it", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
    const w = await world();
    await w.save({ advisorEmail: "" });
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
      subject: "Chapter App alert: files stored at 81%",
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

describe("Database-hours alerts are always on at 50%, 80% and on pace to run out", () => {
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

  it("Confirm one email per level passed goes to every system admin, the chosen members and the advisor: 50%, then 80%", async () => {
    const w = await world();
    const chosen = await w.member("chosen@example.test");
    await w.save({ memberIds: [chosen] });
    const everyone = [ADVISOR, "chosen@example.test", ADMIN].sort();
    // Feb 20 12:00 = day 19.5 of 28: 55 hours is a pace of 79, under 100.
    await databaseSweep(w, 55, "2027-02-20T12:00:00Z");
    expect(w.sentTo()).toEqual(everyone);
    // Feb 25 12:00 = day 24.5: 85 hours is a pace of 97, under 100.
    await databaseSweep(w, 85, "2027-02-25T12:00:00Z");
    expect(w.sentTo()).toEqual([...everyone, ...everyone].sort());
  });

  it("Confirm below 50% and not on pace to run out sends nothing, with no setting to change that", async () => {
    const w = await world();
    // Feb 10 00:00: 20 hours in 9 days is a pace of 62.
    await databaseSweep(w, 20, "2027-02-10T00:00:00Z");
    expect(w.sentTo()).toEqual([]);
  });
});

describe("Upload settings", () => {
  const FIXED = {
    photo: { longestSide: 1600, quality: 80 },
    graphic: { longestSide: 2048, quality: 92 },
    imageCapBytes: 2 * MB,
  };

  async function uploads() {
    const w = await world();
    const { saveUploadSettings } = await load(
      "@root/server/actions/upload-settings.ts",
    );
    const { getUploadSettings } = await load("@root/server/storage/files.ts");
    return {
      ...w,
      saveDocuments: (mb: number) =>
        saveUploadSettings(w.db, { documentCapBytes: mb * MB }),
      current: () => getUploadSettings(w.db),
    };
  }

  it("Confirm the upload settings start with photos at 80 and 1,600px, graphics at 92 and 2,048px, 2 MB an image and documents up to 10 MB", async () => {
    const w = await uploads();
    expect(await w.current()).toEqual({ ...FIXED, documentCapBytes: 10 * MB });
  });

  it("Confirm HQ refuses a documents size under 1 MB or over 100 MB and says Enter a size from 1 to 100 MB.", async () => {
    const w = await uploads();
    for (const mb of [0, 0.5, 101]) {
      const result = await w.saveDocuments(mb);
      expect(result, String(mb)).toMatchObject({
        ok: false,
        error: "invalid-input",
      });
      expect(JSON.stringify(result.fieldErrors)).toContain(
        "Enter a size from 1 to 100 MB.",
      );
    }
    expect((await w.current()).documentCapBytes).toBe(10 * MB);
  });

  it("Confirm 1 MB and 100 MB are accepted, and saving them leaves the fixed image values alone", async () => {
    const w = await uploads();
    for (const mb of [1, 100]) {
      expect(await w.saveDocuments(mb)).toMatchObject({ ok: true });
      expect(await w.current()).toEqual({
        ...FIXED,
        documentCapBytes: mb * MB,
      });
    }
  });

  it("Confirm image quality, dimensions and size can't be saved: extra values are ignored and the fixed ones stay", async () => {
    const w = await uploads();
    const { saveUploadSettings } = await load(
      "@root/server/actions/upload-settings.ts",
    );
    await saveUploadSettings(w.db, {
      documentCapBytes: 12 * MB,
      photo: { longestSide: 640, quality: 50 },
      graphic: { longestSide: 4096, quality: 100 },
      imageCapBytes: 5 * MB,
    });
    expect(await w.current()).toEqual({ ...FIXED, documentCapBytes: 12 * MB });
  });

  it("Confirm saving a documents size leaves stored files unchanged and an image over 2 MB is still refused", async () => {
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

    await w.saveDocuments(50);
    expect((await w.current()).documentCapBytes).toBe(50 * MB);
    expect(await w.db.select().from(w.s.storedFiles)).toEqual(before);
    expect(r2Calls).toBe(0);

    const { requestUpload } = await load("@root/server/actions/files.ts");
    const result = await requestUpload(
      w.db,
      { memberId: uploader },
      {
        kind: "profile-photo",
        contentType: "image/webp",
        size: 3 * MB,
        belongsToType: "member",
        belongsToId: uploader,
      },
    );
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(JSON.stringify(result.fieldErrors)).toContain("2 MB");
  });
});
