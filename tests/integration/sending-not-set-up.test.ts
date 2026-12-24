import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  chapterSettings,
  googleConnections,
  outbox,
} from "@/server/db/schema.ts";
import { sendEmails } from "@/server/email/send.ts";
import { emailState, sendingState } from "@/server/email/state.ts";
import { GoogleConnectionBroken } from "@/server/google/client.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { googleWarning } from "@/server/google/warning.ts";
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
  t.db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: "notifications@example.test" });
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
      text: "3 emails are waiting.",
      link: "See why",
    });

    await putRight();
    expect(await sendingState(t.db, env)).toBe("works");
    expect(await deliver()).toMatchObject({ processed: 3, failed: 0 });
    expect(await warning()).toBeNull();
    expect(await emailState(t.db, env)).toBe("works");
  },
);
