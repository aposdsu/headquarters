import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { adminsWarning } from "@/server/admins-warning.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  chapterSettings,
  googleConnections,
  invitations,
  members,
  outbox,
} from "@/server/db/schema.ts";
import { sendEmails } from "@/server/email/send.ts";
import { emailState, sendingState } from "@/server/email/state.ts";
import { GoogleConnectionBroken } from "@/server/google/client.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { googleWarning } from "@/server/google/warning.ts";
import { invitationExpiry } from "@/server/invitations.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// Email that waits because no sending account was ever connected, or the
// chapter hasn't said which it is: whoever sent some, and the admins, are told.

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
};
const KIND = "invite-email";
const DECEMBER = new Date("2026-12-23T20:00:00Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-01-01T08:00:00Z"));
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const setAddress = () =>
  t.db.insert(chapterSettings).values([
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
const connect = () =>
  saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "r",
      scopes: [],
    },
    env,
  );
const queue = (count: number) =>
  t.db.insert(outbox).values(
    Array.from({ length: count }, (_, i) => ({
      key: `${KIND}:${i}`,
      kind: KIND,
      payload: { i },
    })),
  );
const deliver = () =>
  processOutbox(t.db, {
    [KIND]: ({ payload }) =>
      sendEmails(
        {
          db: t.db,
          jobKey: `${KIND}:${(payload as { i: number }).i}`,
          emails: [
            {
              kind: KIND,
              to: { address: "pat@example.test" },
              subject: "s",
              text: "t",
              html: "<p>h</p>",
            },
          ],
        },
        {
          env,
          sleep: async () => {},
          fetch: (async (url: string) =>
            Response.json(
              url.includes("/token")
                ? { access_token: "a", expires_in: 3600 }
                : { id: "m" },
            )) as typeof fetch,
        },
      ),
    "bounce-check": async () => {},
  });
/** Invitations held for the day HQ opens, and ones that wouldn't go then. */
async function hold(count: number) {
  const opens = new Date("2027-01-01T08:00:00Z");
  const invite = async (
    member: Partial<typeof members.$inferInsert>,
    invitation: Partial<typeof invitations.$inferInsert> = {},
  ) => {
    const [row] = await t.db
      .insert(members)
      .values({ firstName: "Pat", lastName: "Lee", ...member })
      .returning();
    await t.db.insert(invitations).values({
      memberId: row!.id,
      tokenHash: randomUUID(),
      sentAt: opens,
      expiresAt: invitationExpiry(opens),
      ...invitation,
    });
  };
  const email = () => `${randomUUID()}@example.test`;
  for (let i = 0; i < count; i++) await invite({ email: email() });
  await invite({ email: null });
  await invite({ email: email(), removedAt: DECEMBER });
  await invite({ email: email(), emailBouncedAt: DECEMBER });
  await invite({ email: email() }, { expiresAt: opens });
  await invite({ email: email() }, { sentAt: DECEMBER });
}
const status = (sending: object, calendar: object = {}, files: object = {}) =>
  ({
    sending: { state: "connected", waiting: 0, ...sending },
    calendar: { state: "connected", waiting: 0, ...calendar },
    files: { state: "connected", waiting: 0, ...files },
  }) as Parameters<typeof googleWarning>[0];

it("warns before the day that held invitations won't go, until it's put right", async () => {
  pinClock(DECEMBER);
  await setAddress();
  const said = () => adminsWarning(t.db, { push: false, env });
  expect(await said()).toBeNull();
  await hold(1);
  expect(await said()).toEqual({
    lead: "HQ can't send email yet.",
    text: "1 invitation is due to go out on January 1. It won't until the sending account is connected.",
    link: "Connect it",
  });
  await hold(2);
  expect((await said())!.text).toBe(
    "3 invitations are due to go out on January 1. They won't until the sending account is connected.",
  );
  await connect();
  expect(await said()).toBeNull();
  await t.db.update(googleConnections).set({ brokenAt: new Date() });
  expect(await said()).toEqual({
    lead: "HQ can't send email.",
    text: "Google ended its access to the sending account. 3 invitations are due to go out on January 1, and won't until this is fixed.",
  });
});

it("says what's due beside whatever else is wrong", () => {
  const due = { count: 600, day: "January 1" };
  const wont =
    "600 invitations are due to go out on January 1, and won't until this is fixed.";
  const text = (...accounts: Parameters<typeof status>) =>
    googleWarning(status(...accounts), due)?.text;
  expect(text({ state: "broken", waiting: 37 })).toBe(
    "Google ended its access to the sending account. 37 emails are waiting, and 600 invitations are due to go out on January 1.",
  );
  expect(text({ state: "never", waiting: 37 })).toBe(
    "The sending account isn't connected. 37 emails are waiting, and 600 invitations are due to go out on January 1.",
  );
  expect(text({ state: "broken" }, { state: "broken" })).toBe(
    `Email and calendar changes are waiting until it's reconnected. ${wont}`,
  );
  expect(text({ state: "not-working" })).toBe(
    `Calendar changes and uploads to shared files have stopped too. Ask the system admin to fix it. The System page tells them how. ${wont}`,
  );
  // Email works, so they go; and a limit of Gmail's clears by itself.
  expect(text({}, { state: "broken" })).toBe(
    "Google ended its access to the calendar account.",
  );
  expect(text({ state: "paused" })).toBeUndefined();
});

it("says the sending account isn't set up beside two others that lost their connection", () => {
  const both = (waiting: number, state = "broken") =>
    googleWarning(
      status({ state: "never", waiting }, { state }, { state: "broken" }),
      { count: 600, day: "January 1" },
    );
  const lost = "Google ended its access to 2 of HQ's accounts.";
  expect(both(0)).toEqual({
    lead: "HQ lost its Google connection.",
    text: `${lost} 600 invitations are due to go out on January 1. They won't until the sending account is connected.`,
  });
  expect(both(37)!.text).toBe(
    `${lost} The sending account isn't connected. 37 emails are waiting, and 600 invitations are due to go out on January 1.`,
  );
  expect(both(0, "refused")).toEqual({
    lead: "HQ lost its Google connection.",
    text: "2 of HQ's accounts aren't working. 600 invitations are due to go out on January 1. They won't until the sending account is connected.",
    link: "See why",
  });
  // Nothing needs it, so only what was lost is said.
  expect(
    googleWarning(
      status({ state: "never" }, { state: "broken" }, { state: "broken" }),
    )!.text,
  ).toBe(lost);
});

it("mentions the calendar account beside a sending account that isn't set up", () => {
  expect(
    googleWarning(
      status({ state: "never", waiting: 2 }, { state: "broken", waiting: 5 }),
    ),
  ).toEqual({
    lead: "HQ can't send email.",
    text: "The sending account isn't connected. 2 emails are waiting. Google ended its access to the calendar account. 5 changes are waiting.",
    link: "Connect it",
  });
});

const warning = async () => googleWarning(await loadGoogleStatus(t.db, env));

it.each([
  ["never connected", async () => {}],
  [
    "disconnected by Google",
    async () => {
      await connect();
      await t.db.update(googleConnections).set({ brokenAt: new Date() });
    },
  ],
])(
  "counts each person an email waits for, with an account %s",
  async (_, before) => {
    await setAddress();
    await before();
    const waits = { lastError: new GoogleConnectionBroken("sending").message };
    const person = () => ({ invitationId: randomUUID(), token: "t" });
    await t.db.insert(outbox).values([
      ...[25, 25, 10].map((people, i) => ({
        key: `invite-email-batch:${i}`,
        kind: "invite-email-batch",
        payload: { invitations: Array.from({ length: people }, person) },
        // Four of the last batch had gone when it stopped.
        doneSteps: i === 2 ? ["email:a", "email:b", "email:c", "email:d"] : [],
        ...waits,
      })),
      {
        key: "group-email:1",
        kind: "group-email",
        payload: { memberIds: ["a", "b", "c"] },
        ...waits,
      },
      { key: "invite-email:1", kind: KIND, payload: person(), ...waits },
      // Not held back, so not waiting for the account.
      { key: "invite-email:2", kind: KIND, payload: person() },
    ]);
    expect((await loadGoogleStatus(t.db, env)).sending.waiting).toBe(60);
    expect((await warning())!.text).toContain("60 emails are waiting.");
  },
);

it.each([
  ["no account was ever connected", setAddress, connect],
  ["no sending address is set", connect, setAddress],
])(
  "says email isn't going out while %s, until it's put right",
  async (_, before, putRight) => {
    await before();
    // Nothing needs it yet, so nobody is asked to do anything.
    expect(await warning()).toBeNull();
    expect(await sendingState(t.db, env)).toBe("stopped");

    await queue(3);
    expect(await deliver()).toMatchObject({ processed: 0, failed: 0 });
    expect(await sendingState(t.db, env)).toBe("stopped");
    expect(await warning()).toEqual({
      lead: "HQ can't send email.",
      text: "The sending account isn't connected. 3 emails are waiting.",
      link: "Connect it",
    });

    await putRight();
    expect(await sendingState(t.db, env)).toBe("works");
    expect(await deliver()).toMatchObject({ processed: 3, failed: 0 });
    expect(await warning()).toBeNull();
    expect(await emailState(t.db, env)).toBe("works");
  },
);
