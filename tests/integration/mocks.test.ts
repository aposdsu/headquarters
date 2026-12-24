import { addMinutes } from "date-fns";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inviteMember } from "@/server/actions/invitations.ts";
import { chapterToday } from "@/server/chapter-time.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { accountTypes, mailboxReads, members } from "@/server/db/schema.ts";
import { seed } from "@/server/db/seed.ts";
import { isEmailBouncing, readBounces } from "@/server/email/bounces.ts";
import { sendEmails, type Email } from "@/server/email/send.ts";
import { sendingState } from "@/server/email/state.ts";
import { featureGate } from "@/server/features/gate.ts";
import { checkTestSettings } from "@/server/features/startup.ts";
import {
  findInvitationByToken,
  listInvitations,
} from "@/server/invitations.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { DELIVER_PATH } from "@/server/jobs/outbox.ts";
import {
  appUrl,
  getQStash,
  getQStashSchedules,
  QStashRefusedToken,
  qstashTakesToken,
} from "@/server/jobs/qstash.ts";
import { handleDeliver } from "@/server/jobs/routes.ts";
import { SWEEP_PATH, syncSweepSchedule } from "@/server/jobs/sweep-schedule.ts";
import { createMocks, type Mocks } from "@/server/mocks/index.ts";
import { setUpMocks } from "@/server/mocks/set-up.ts";
import { mockSettings } from "@/server/mocks/settings.ts";
import {
  readDriveFile,
  readSignedInAddress,
  shareWithAnyone,
} from "@/server/shared-files/drive.ts";
import { giveUpUpload } from "@/server/shared-files/uploads.ts";
import { isPublicCalendar } from "@/server/subscribed-calendars.ts";
import { createTestDb } from "../support/db.ts";

// The mocks of outside services, beside what their acceptance tests cover. HQ's
// own code reaches them the way it does on the dev site, through the one place
// its calls outside go.

const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("@/server/mocks/here.ts", () => ({ hqMocks: () => onHand.mocks }));

let t: Awaited<ReturnType<typeof createTestDb>>;
let mocks: Mocks;
/** What QStash called HQ with, and what HQ answered. */
let calls: { path: string; body: string; status: number }[];
/** HQ's answer, in place of its own. */
let answerWith: number | null;

beforeEach(async () => {
  pinClock(new Date());
  t = await createTestDb();
  calls = [];
  answerWith = 200;
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  for (const [name, value] of Object.entries(mockSettings({})))
    vi.stubEnv(name, value);
  mocks = createMocks({
    db: () => t.db,
    pause: async () => {},
    callHQ: async (request) => {
      const { pathname: path } = new URL(request.url);
      const body = await request.clone().text();
      const response =
        answerWith === null
          ? await handleDeliver(request, {
              db: t.db,
              qstash: getQStash(),
              handlers,
            })
          : new Response(null, {
              status: (await getQStash()!.verify(request)) ? answerWith : 401,
            });
      calls.push({ path, body, status: response.status });
      return response;
    },
  });
  onHand.mocks = mocks;
  vi.stubGlobal("fetch", () => {
    throw new Error("A call left HQ.");
  });
});
afterEach(async () => {
  await mocks.settled();
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await t.close();
});

let jobs = 0;
const send = (extra: Partial<Email> = {}, deps = {}) =>
  sendEmails(
    {
      db: t.db,
      jobKey: `job-${++jobs}`,
      emails: [
        {
          kind: "event-reminder",
          to: { name: 'Zoë "Zo" Lee, Jr.', address: "zoe@example.test" },
          subject: "Tonight — bring a coat ☂",
          text: "See you",
          html: "<p>See you — don’t be late</p>",
          ...extra,
        },
      ],
    },
    { sleep: async () => {}, ...deps },
  );
const publish = (n: number) =>
  getQStash()!.publish({ url: appUrl(DELIVER_PATH), body: { n } });
const numbers = () => calls.map(({ body }) => JSON.parse(body).n);

it("takes an invitation from the officer to a link that works, without leaving HQ", async () => {
  answerWith = null;
  await seed(t.db, { today: chapterToday("America/Los_Angeles") });
  await mocks.gmail.connect();
  const [officer] = await t.db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, "riley.nguyen@example.test"));
  const [active] = await t.db
    .select({ id: accountTypes.id })
    .from(accountTypes)
    .where(eq(accountTypes.name, "Active"));
  const invite = (address: string) =>
    inviteMember(
      t.db,
      { memberId: officer!.id },
      {
        firstName: "Morgan",
        lastName: "New",
        email: address,
        accountTypeId: active!.id,
      },
    );
  const stateOf = async (address: string) =>
    (await listInvitations(t.db)).find((i) => i.email === address)?.state;

  expect(await invite("morgan@example.test")).toMatchObject({ ok: true });
  await mocks.settled();
  const [first] = await mocks.gmail.inbox();
  expect(first).toMatchObject({ to: "morgan@example.test" });
  const [link] = mocks.gmail.linksIn(first!);
  expect(link!.text).toBe("Accept invitation");
  const token = new URL(link!.href).pathname.replace("/invite/", "");
  expect(await findInvitationByToken(t.db, token)).not.toBeNull();
  expect(await stateOf("morgan@example.test")).toBe("waiting");

  await mocks.setFailure("gmail", "gmail-off");
  await invite("drew@example.test");
  await mocks.settled();
  expect(await stateOf("drew@example.test")).toBe("going-out");
  expect(await sendingState(t.db)).toBe("stopped");
  expect(await mocks.gmail.inbox()).toHaveLength(1);
});

describe("Gmail", () => {
  beforeEach(() => mocks.gmail.connect());

  it("keeps an email's words whole, whatever letters they have", async () => {
    await send();
    expect(await mocks.gmail.inbox()).toEqual([
      expect.objectContaining({
        to: "zoe@example.test",
        subject: "Tonight — bring a coat ☂",
        html: expect.stringContaining("See you — don’t be late"),
      }),
    ]);
  });

  it.each([
    ["refused", { name: "GoogleRequestFailed", status: 400 }],
    ["too-many", { name: "OverDailyLimit" }],
    ["down", { name: "GoogleUnavailable", status: 500 }],
    ["slow", { name: "GoogleTimeout" }],
    ["sending-limit", { name: "OverDailyLimit" }],
    ["project-limit", { name: "OverDailyLimit" }],
    ["gmail-off", { name: "GoogleStopped", reason: "gmail-off" }],
    ["sign-in-refused", { name: "GoogleStopped", reason: "sign-in" }],
    ["wrong-secret", { name: "GoogleStopped" }],
  ] as const)("answers %s so HQ knows it", async (failure, error) => {
    await mocks.setFailure("gmail", failure);
    const deps = failure === "slow" ? { timeoutMs: 20 } : {};
    await expect(send({}, deps)).rejects.toMatchObject(error);
    expect(await mocks.gmail.inbox()).toEqual([]);
  });

  it("fails only as often as it's told to", async () => {
    await mocks.setFailure("gmail", "refused", { times: 1 });
    await expect(send()).rejects.toMatchObject({ status: 400 });
    await send();
    expect(await mocks.gmail.inbox()).toHaveLength(1);
    expect(await mocks.failure("gmail")).toBeNull();
    await expect(mocks.setFailure("gmail", "twice" as never)).rejects.toThrow(
      "can't happen",
    );
  });

  it("keeps to Google's limit a minute", async () => {
    const raw = Buffer.from("To: a@example.test\r\n\r\nHi").toString(
      "base64url",
    );
    const post = () =>
      mocks.fetch(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        {
          method: "POST",
          headers: { authorization: "Bearer made-up-access-token" },
          body: JSON.stringify({ raw }),
        },
      );
    for (let i = 0; i < 60; i++) expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(403);
    pinClock(addMinutes(now(), 2));
    expect((await post()).status).toBe(200);
  });

  it("counts what HQ reads toward Google's limit a minute too", async () => {
    const ask = async (path: string, body?: object) =>
      (
        await mocks.fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages${path}`,
          {
            method: body ? "POST" : "GET",
            headers: { authorization: "Bearer made-up-access-token" },
            body: body && JSON.stringify(body),
          },
        )
      ).status;
    const raw = Buffer.from("To: a@example.test\r\n\r\nHi").toString(
      "base64url",
    );
    for (let i = 0; i < 59; i++) expect(await ask("/send", { raw })).toBe(200);
    // 100 of the 6,000 units are left: 60, 20 and four of 5.
    const [email] = await mocks.gmail.inbox();
    const { id } = email!;
    expect(await ask(`/${id}?format=full`)).toBe(200);
    expect(await ask(`/${id}?format=metadata`)).toBe(200);
    for (let i = 0; i < 4; i++) expect(await ask("?maxResults=1")).toBe(200);
    expect(await ask("?maxResults=1")).toBe(403);
    expect(await ask(`/${id}?format=minimal`)).toBe(403);
    pinClock(addMinutes(now(), 2));
    expect(await ask("?maxResults=1")).toBe(200);
  });

  it("gives HQ a notice from spam, with its report as an attachment", async () => {
    const [zoe] = await t.db
      .insert(members)
      .values({ firstName: "Zoe", lastName: "Lee", email: "zoe@example.test" })
      .returning({ id: members.id });
    await send();
    const [email] = await mocks.gmail.inbox();
    await mocks.gmail.bounce(email!.id, "blocked");
    await readBounces(t.db);
    expect(await isEmailBouncing(t.db, zoe!.id)).toBe(false);
    await t.db.delete(mailboxReads);
    await mocks.gmail.bounce(email!.id, "no-such-address", {
      spam: true,
      apart: true,
    });
    await readBounces(t.db);
    expect(await isEmailBouncing(t.db, zoe!.id)).toBe(true);
  });

  it("lists more than a page of notices", async () => {
    await send();
    const [email] = await mocks.gmail.inbox();
    for (let i = 0; i < 3; i++) await mocks.gmail.bounce(email!.id, "blocked");
    const list = async (page = "") =>
      (
        await mocks.fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=from:mailer-daemon&maxResults=2${page}`,
          { headers: { authorization: "Bearer made-up-access-token" } },
        )
      ).json();
    const first = await list();
    expect(first.messages).toHaveLength(2);
    const second = await list(`&pageToken=${first.nextPageToken}`);
    expect(second.messages).toHaveLength(1);
    expect(second.nextPageToken).toBeUndefined();
  });
});

describe("QStash", () => {
  it.each(["refused", "too-many", "down", "answer-lost"] as const)(
    "fails to take a message: %s",
    async (failure) => {
      await mocks.setFailure("qstash", failure);
      await expect(publish(1)).rejects.toThrow();
      await mocks.settled();
      expect(numbers()).toEqual(failure === "answer-lost" ? [1] : []);
    },
  );

  it("refuses HQ's token when its access ended", async () => {
    await mocks.setFailure("qstash", "access-ended");
    await expect(publish(1)).rejects.toBeInstanceOf(QStashRefusedToken);
    expect(await qstashTakesToken()).toBe(false);
    await mocks.setFailure("qstash", null);
    expect(await qstashTakesToken()).toBe(true);
  });

  it("delivers a newer message before an older one", async () => {
    await mocks.setFailure("qstash", "out-of-order");
    await publish(1);
    await mocks.settled();
    expect(calls).toEqual([]);
    await publish(2);
    await mocks.settled();
    expect(numbers()).toEqual([2, 1]);
  });

  it("signs with the wrong key once, and HQ refuses that call", async () => {
    await mocks.setFailure("qstash", "bad-signature", { times: 1 });
    await publish(1);
    await mocks.settled();
    expect(calls.map(({ status }) => status)).toEqual([401, 200]);
  });

  it("sends a late message when HQ next books something, and none before its time", async () => {
    await getQStash()!.publish({
      url: appUrl(DELIVER_PATH),
      body: { n: 1 },
      delaySeconds: 3600,
    });
    pinClock(addMinutes(now(), 59 - 2));
    await publish(2);
    await mocks.settled();
    expect(numbers()).toEqual([2]);
    pinClock(addMinutes(now(), 5));
    await publish(3);
    await mocks.settled();
    expect(numbers().sort()).toEqual([1, 2, 3]);
  });

  it("refuses a delay past 7 days", async () => {
    await expect(
      getQStash()!.publish({
        url: appUrl(DELIVER_PATH),
        body: {},
        delaySeconds: 8 * 24 * 3600,
      }),
    ).rejects.toThrow("400");
  });

  it.each(["refused", "access-ended", "too-many", "down", "slow"] as const)(
    "fails to make or delete the daily schedule: %s",
    async (failure) => {
      const schedules = getQStashSchedules()!;
      const daily = { scheduleId: "daily", destination: "d", cron: "c" };
      await mocks.setFailure("qstash", failure, { times: 1 });
      await expect(schedules.create(daily)).rejects.toThrow();
      expect(await schedules.list()).toEqual([]);
      await schedules.create(daily);
      await mocks.setFailure("qstash", failure, { times: 1 });
      await expect(schedules.delete("daily")).rejects.toThrow();
      expect(await schedules.list()).toEqual([daily]);
    },
  );

  it("makes and deletes the daily schedule though its answer is lost", async () => {
    const schedules = getQStashSchedules()!;
    const daily = { scheduleId: "daily", destination: "d", cron: "c" };
    await mocks.setFailure("qstash", "answer-lost", { times: 1 });
    await expect(schedules.create(daily)).rejects.toThrow();
    expect(await schedules.list()).toEqual([daily]);
    await mocks.setFailure("qstash", "answer-lost", { times: 1 });
    await expect(schedules.delete("daily")).rejects.toThrow();
    expect(await schedules.list()).toEqual([]);
  });

  it("keeps the daily schedule, and calls the daily job only when asked", async () => {
    await syncSweepSchedule(t.db, getQStashSchedules()!);
    expect(await getQStashSchedules()!.list()).toEqual([
      expect.objectContaining({ scheduleId: "daily-sweep" }),
    ]);
    expect(calls).toEqual([]);
    await mocks.qstash.runDaily();
    await mocks.settled();
    expect(calls).toEqual([{ path: SWEEP_PATH, body: "", status: 200 }]);
  });
});

it("asks the mocks about files in Drive, who signed in and public calendars, and never the real ones", async () => {
  const outside = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", outside);
  expect(await readDriveFile("made-up-file", { key: "k" })).toBe("unavailable");
  expect(await readSignedInAddress("token")).toBeNull();
  expect(await shareWithAnyone("made-up-file", "token")).toBe(false);
  const session =
    "https://www.googleapis.com/upload/drive/v3/files?upload_id=1";
  expect(await giveUpUpload(t.db, new URL(session))).toBe("cancelled");
  expect(await isPublicCalendar("made-up@example.test")).toBe(false);
  expect(outside).not.toHaveBeenCalled();
});

it("refuses a service that has no mock, and never calls the real one", async () => {
  // Every service HQ calls has a mock, so this is one it never calls.
  await expect(mocks.fetch("https://api.example.com/app")).rejects.toThrow(
    "There's no mock for api.example.com",
  );
});

describe("where they're on", () => {
  const LOCAL = "postgres://postgres@localhost:5432/hq";

  it("gives a server made-up keys in place of real ones, and the dev site starts with them twice", async () => {
    const env: Record<string, string | undefined> = {
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "main",
      VERCEL_BRANCH_URL: "main.example.test",
      VERCEL_URL: "build.example.test",
    };
    checkTestSettings(env);
    await setUpMocks(env);
    checkTestSettings(env);
    expect(env.BETTER_AUTH_URL).toBe("https://main.example.test");
    expect(env.BETTER_AUTH_TRUSTED_ORIGINS).toContain(
      "https://build.example.test",
    );
    const computer = {
      APP_MOCKS: "1",
      DATABASE_URL: LOCAL,
      QSTASH_TOKEN: "a-real-one",
    };
    await setUpMocks(computer);
    expect(computer.QSTASH_TOKEN).not.toBe("a-real-one");
  });

  it("won't start on a database others share", async () => {
    await expect(
      setUpMocks({
        APP_MOCKS: "1",
        DATABASE_URL: "postgres://u:p@shared.example.test/dev",
      }),
    ).rejects.toThrow("needs a database on this computer");
  });

  it("changes nothing on the live site, or in a build without them", async () => {
    const live = { VERCEL_ENV: "production", APP_MOCKS: "1" };
    await setUpMocks(live);
    expect(Object.keys(live)).toEqual(["VERCEL_ENV", "APP_MOCKS"]);
    vi.stubEnv("APP_STAND_IN", "");
    const without = { APP_MOCKS: "1", DATABASE_URL: LOCAL };
    await setUpMocks(without);
    expect(Object.keys(without)).toEqual(["APP_MOCKS", "DATABASE_URL"]);
    // Told that mocks are on, it makes no call rather than a real one.
    await expect(publish(1)).rejects.toThrow("built as the live site");
    vi.stubEnv("APP_MOCKS", "");
    await expect(publish(1)).rejects.toThrow("A call left HQ.");
  });

  it("puts a made-up key in place of a real one on a computer, so it never reaches anyone", async () => {
    const computer: Record<string, string> = {
      APP_MOCKS: "1",
      DATABASE_URL: LOCAL,
      GITHUB_APP_PRIVATE_KEY: "a-real-one",
      QSTASH_TOKEN: "a-real-one",
    };
    await setUpMocks(computer);
    expect(computer.GITHUB_APP_PRIVATE_KEY).not.toBe("a-real-one");
    expect(computer.QSTASH_TOKEN).not.toBe("a-real-one");
  });

  it("keeps files in the mock, unless the dev site has a bucket or the tests a stand-in", async () => {
    const keyOf = async (env: Record<string, string>) => {
      const all = { ...env };
      await setUpMocks(all);
      return (all as Record<string, string>).R2_SECRET_ACCESS_KEY;
    };
    const real = { R2_SECRET_ACCESS_KEY: "a-real-one" };
    const computer = { APP_MOCKS: "1", DATABASE_URL: LOCAL };
    const devSite = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "main" };
    const madeUp = expect.stringMatching(/^made-up-for-the-mocks-/);
    expect(await keyOf({ ...computer, ...real })).toEqual(madeUp);
    expect(await keyOf(devSite)).toEqual(madeUp);
    expect(await keyOf({ ...devSite, ...real })).toBe("a-real-one");
    const standIn = { APP_TEST_PAGES: "1", R2_TEST_URL: "http://localhost:1" };
    expect(await keyOf({ ...computer, ...real, ...standIn })).toBe(
      "a-real-one",
    );
  });

  it("has a page only where they're on", async () => {
    const gate = (path: string) => featureGate(path, new Headers());
    expect(await gate("/test/mocks")).toBe("pass");
    expect(await gate("/test/mocks/email/1")).toBe("pass");
    expect(await gate("/test/whoami")).toBe("not-found");
    vi.stubEnv("APP_MOCKS", "");
    vi.stubEnv("APP_TEST_PAGES", "1");
    expect(await gate("/test/mocks")).toBe("not-found");
    expect(await gate("/test/mocks-of-something")).toBe("pass");
  });
});
