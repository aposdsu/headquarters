// Acceptance tests for the mocks of outside services (Gmail and QStash) that HQ
// serves itself on the dev site and on a developer's computer. No screen, so
// these are Vitest integration tests (PGlite). HQ's own code talks to the
// mocks the way it does on the dev site, through the one place its calls
// outside go, and any call that gets past them fails. The screens are in
// tests/dev-site/mocks.spec.ts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addMinutes } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { now, pinClock, unpinClock } from "../../server/clock.ts";
import type { Database } from "../../server/db/index.ts";
import { members } from "../../server/db/schema.ts";
import { isEmailBouncing, readBounces } from "../../server/email/bounces.ts";
import { link, sendEmails, type Email } from "../../server/email/send.ts";
import { checkTestSettings } from "../../server/features/startup.ts";
import {
  GoogleConnectionBroken,
  GoogleNeedsPermission,
} from "../../server/google/client.ts";
import { appUrl, getQStash } from "../../server/jobs/qstash.ts";
import tokenOk from "../../server/mocks/answers/google-sign-in/token-ok.json";
import permissionMissing from "../../server/mocks/answers/gmail/error-403-permission-missing.json";
import qstashError from "../../server/mocks/answers/qstash/error.json";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { loadMocks } from "../../server/mocks/load.ts";
import { mocksAreOn } from "../../server/mocks/on.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { createTestDb } from "../support/db.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** HQ checks a signature against its own address, so the job has to be on it. */
const jobUrl = () => appUrl("/api/jobs/made-up");

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  while (open.length) await open.pop()!.close();
});

/** A fresh database with the mocks on it, and HQ set up to talk to them. */
async function world(answer: () => number = () => 200) {
  pinClock(new Date());
  const t = await createTestDb();
  open.push(t);
  const db: Database = t.db;
  // As HQ runs them: a build that has the mocks' code, with the mocks on.
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  for (const [name, value] of Object.entries(
    mockSettings({ APP_MOCKS: "1" }),
  )) {
    if (value !== undefined) vi.stubEnv(name, String(value));
  }

  /** Every call QStash made to HQ, and whether HQ takes it as QStash's. */
  const calls: { url: string; body: unknown; verified: boolean }[] = [];
  const callHQ = async (request: Request) => {
    const verified = await getQStash()!.verify(request);
    calls.push({ url: request.url, body: await request.json(), verified });
    return new Response(null, { status: answer() });
  };
  /** A server starting: its own mocks, which HQ's calls then go to. */
  const start = (): Mocks => {
    const made = createMocks({ db: () => db, callHQ, pause: async () => {} });
    open.push({ close: made.settled });
    onHand.mocks = made;
    return made;
  };
  const mocks = start();
  /** The network: nothing HQ does here may get this far. */
  const network = vi.fn(async (): Promise<Response> => {
    throw new Error("A call left HQ.");
  });
  vi.stubGlobal("fetch", network);
  const deps = { sleep: async () => {} };
  const send = (email: Email) =>
    sendEmails({ db, jobKey: email.subject, emails: [email] }, deps);
  return { db, mocks, start, deps, send, calls, network };
}

const email = (address: string, subject = "A made-up notice"): Email => ({
  kind: "event-reminder",
  to: { name: "Pat Test", address },
  subject,
  text: "Open it: https://hq.example.test/events/made-up\n",
  html: `<p>${link("https://hq.example.test/events/made-up", "Open the event")}</p>`,
});

async function publish(message: {
  delaySeconds?: number;
  deduplicationId?: string;
}) {
  await getQStash()!.publish({
    url: jobUrl(),
    body: { job: "made-up" },
    ...message,
  });
}

describe("where the mocks are on", () => {
  const DEV = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "main" };

  it("Confirm the mocks are on for the dev site and a developer's computer, and never on the live site", async () => {
    expect(mocksAreOn(DEV)).toBe(true);
    expect(mocksAreOn({ APP_MOCKS: "1" })).toBe(true);
    for (const env of [
      {},
      { ...DEV, VERCEL_GIT_COMMIT_REF: "feat/something" },
      {
        ...DEV,
        VERCEL_GIT_COMMIT_REF: "feat/something",
        APP_MOCKS: "1",
      },
    ]) {
      expect(mocksAreOn(env), JSON.stringify(env)).toBe(false);
    }
    for (const APP_MOCKS of [undefined, "1"]) {
      for (const VERCEL_GIT_COMMIT_REF of [undefined, "main", "live"]) {
        const env = {
          VERCEL_ENV: "production",
          APP_MOCKS,
          VERCEL_GIT_COMMIT_REF,
        };
        expect(mocksAreOn(env), JSON.stringify(env)).toBe(false);
      }
    }

    // Nor can HQ get hold of them there, even in a build that has their code.
    onHand.mocks = {};
    vi.stubEnv("APP_STAND_IN", "1");
    vi.stubEnv("APP_MOCKS", "1");
    vi.stubEnv("VERCEL_ENV", "");
    expect(await loadMocks()).toBe(onHand.mocks);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await loadMocks()).toBeNull();
  });

  it("Confirm that with the mocks on and their code left out of the build, neither an email nor a job reaches the real service", async () => {
    const { mocks, send, network } = await world();
    await mocks.gmail.connect();
    vi.stubEnv("APP_STAND_IN", "");

    await expect(send(email("pat@example.test"))).rejects.toThrow();
    await expect(publish({})).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
  });

  it("Confirm the live site neither builds nor starts with APP_MOCKS set", () => {
    const required = Object.fromEntries(
      [
        "DATABASE_URL",
        "DATABASE_URL_UNPOOLED",
        "BETTER_AUTH_SECRET",
        "BETTER_AUTH_URL",
        "NEON_API_KEY",
        "NEON_PROJECT_ID",
        "QSTASH_URL",
        "QSTASH_TOKEN",
        "QSTASH_CURRENT_SIGNING_KEY",
        "QSTASH_NEXT_SIGNING_KEY",
      ].map((name) => [name, "made-up-value"]),
    );
    expect(() =>
      checkTestSettings({
        ...required,
        VERCEL_ENV: "production",
        APP_MOCKS: "1",
      }),
    ).toThrow(/APP_MOCKS/);

    const root = mkdtempSync(path.join(tmpdir(), "live-build-"));
    try {
      const built = spawnSync(
        process.execPath,
        ["scripts/check-live-build.ts", "--root", root],
        {
          cwd: ROOT,
          env: { ...process.env, VERCEL_ENV: "production", APP_MOCKS: "1" },
          encoding: "utf8",
        },
      );
      expect(built.status).toBe(1);
      expect(built.stdout + built.stderr).toContain("APP_MOCKS");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

it("Confirm the mocks answer with the example answers word for word", async () => {
  const { mocks } = await world();
  await mocks.setFailure("gmail", "permission-missing");
  const gmail = await mocks.fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: { authorization: `Bearer ${tokenOk.access_token}` },
      body: "{}",
    },
  );
  expect(gmail.status).toBe(403);
  expect(await gmail.json()).toEqual(permissionMissing);

  const qstash = await mocks.fetch(
    `${process.env.QSTASH_URL}/v2/publish/${jobUrl()}`,
    { method: "POST", headers: { authorization: "Bearer not-the-token" } },
  );
  expect(qstash.status).toBe(401);
  expect(await qstash.json()).toEqual(qstashError);
});

describe("the mock Gmail", () => {
  it("Confirm an email HQ sends is in the mock inbox with its working link, and one to a malformed address is refused like Google does", async () => {
    const { mocks, send } = await world();
    await mocks.gmail.connect();
    await send(email("pat@example.test"));

    const [sent, ...others] = await mocks.gmail.inbox();
    expect(others).toEqual([]);
    expect(sent).toMatchObject({
      subject: "A made-up notice",
      to: expect.stringContaining("pat@example.test"),
    });
    expect(sent!.text).toContain("https://hq.example.test/events/made-up");
    expect(sent!.html).toContain("Open the event");
    expect(sent!.links).toContain("https://hq.example.test/events/made-up");

    await expect(
      send(email("not-an-address", "Refused")),
    ).rejects.toMatchObject({ status: 400 });
    expect(await mocks.gmail.inbox()).toHaveLength(1);
  });

  it.each([
    ["access-ended", GoogleConnectionBroken],
    ["permission-missing", GoogleNeedsPermission],
  ] as const)(
    "Confirm that with the mock Gmail answering %s, sending fails the way it does with Google and no email is kept",
    async (failure, error) => {
      const { mocks, send } = await world();
      await mocks.gmail.connect();
      await mocks.setFailure("gmail", failure);
      await expect(send(email("pat@example.test"))).rejects.toBeInstanceOf(
        error,
      );
      expect(await mocks.gmail.inbox()).toEqual([]);
    },
  );

  it("Confirm a lost answer leaves HQ with an error though the email was kept", async () => {
    const { mocks, send } = await world();
    await mocks.gmail.connect();
    await mocks.setFailure("gmail", "answer-lost");
    await expect(send(email("pat@example.test"))).rejects.toThrow();
    expect((await mocks.gmail.inbox()).length).toBeGreaterThan(0);
  });

  it("Confirm a bounce for no such address marks the member's email as bouncing, and a full mailbox doesn't", async () => {
    const { db, mocks, send, deps } = await world();
    await mocks.gmail.connect();
    const added = await db
      .insert(members)
      .values(
        ["gone", "full"].map((name) => ({
          firstName: name,
          lastName: "Test",
          email: `${name}@example.test`,
        })),
      )
      .returning({ id: members.id, email: members.email });
    const [gone, full] = ["gone", "full"].map((name) =>
      added.find((m) => m.email === `${name}@example.test`)!,
    );
    await send(email("gone@example.test", "To the gone one"));
    await send(email("full@example.test", "To the full one"));
    const inbox = await mocks.gmail.inbox();
    const idOf = (subject: string) =>
      inbox.find((e) => e.subject === subject)!.id;

    pinClock(addMinutes(now(), 1));
    await mocks.gmail.bounce(idOf("To the gone one"), "no-such-address");
    await mocks.gmail.bounce(idOf("To the full one"), "mailbox-full");
    await readBounces(db, deps);

    expect(await isEmailBouncing(db, gone!.id)).toBe(true);
    expect(await isEmailBouncing(db, full!.id)).toBe(false);
  });
});

describe("the mock QStash", () => {
  it("Confirm a published message is delivered to HQ once, signed so HQ accepts it, and one with the same deduplication id within 10 minutes isn't delivered again", async () => {
    const { mocks, calls } = await world();
    await publish({ deduplicationId: "same" });
    await publish({ deduplicationId: "same" });
    await mocks.settled();
    pinClock(addMinutes(now(), 9));
    await publish({ deduplicationId: "same" });
    await mocks.settled();

    expect(calls).toEqual([
      { url: jobUrl(), body: { job: "made-up" }, verified: true },
    ]);
    expect(await mocks.qstash.messages()).toEqual([
      expect.objectContaining({
        url: jobUrl(),
        state: "delivered",
        retried: 0,
      }),
    ]);

    pinClock(addMinutes(now(), 2));
    await publish({ deduplicationId: "same" });
    await mocks.settled();
    expect(calls).toHaveLength(2);
  });

  it("Confirm a call HQ answers with a 500 is tried 3 more times, each after its wait, and then shows as failed", async () => {
    const { mocks, calls } = await world(() => 500);
    const expectTries = async (
      tries: number,
      state: "waiting" | "failed",
      retried: number,
    ) => {
      await mocks.settled();
      expect(calls).toHaveLength(tries);
      expect(await mocks.qstash.messages()).toEqual([
        expect.objectContaining({ state, retried }),
      ]);
    };
    // The first retry is soon enough for the mock to wait out itself.
    await publish({});
    await expectTries(2, "waiting", 2);

    pinClock(addMinutes(now(), 3));
    await mocks.qstash.deliverDue();
    await expectTries(3, "waiting", 3);

    // The last wait is half an hour.
    const third = now();
    pinClock(addMinutes(third, 20));
    await mocks.qstash.deliverDue();
    await expectTries(3, "waiting", 3);

    pinClock(addMinutes(third, 31));
    await mocks.qstash.deliverDue();
    await expectTries(4, "failed", 3);
  });

  it("Confirm a message delayed an hour waits for its time and is then delivered, and one set to arrive twice calls HQ twice", async () => {
    const { mocks, calls } = await world();
    const due = addMinutes(now(), 60);
    await publish({ delaySeconds: 60 * 60 });
    await mocks.settled();
    expect(calls).toEqual([]);
    const [waiting] = await mocks.qstash.messages();
    expect(waiting!.state).toBe("waiting");
    expect(Math.abs(waiting!.due.getTime() - due.getTime())).toBeLessThan(1000);

    pinClock(addMinutes(due, 1));
    await mocks.qstash.deliverDue();
    await mocks.settled();
    expect(calls).toHaveLength(1);

    await mocks.setFailure("qstash", "twice", { times: 1 });
    await publish({});
    await mocks.settled();
    expect(calls).toHaveLength(3);
  });
});

it("Confirm the mocks keep their inbox, messages and set failure when HQ starts again on the same database", async () => {
  const { mocks, start, send } = await world();
  await mocks.gmail.connect();
  await send(email("pat@example.test"));
  await publish({ delaySeconds: 60 * 60 });
  await mocks.setFailure("gmail", "access-ended");
  await mocks.settled();

  const again = start();
  expect(await again.gmail.inbox()).toEqual(await mocks.gmail.inbox());
  expect(await again.qstash.messages()).toEqual(await mocks.qstash.messages());
  await expect(
    send(email("pat@example.test", "After a restart")),
  ).rejects.toBeInstanceOf(GoogleConnectionBroken);
});
