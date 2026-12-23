// Acceptance tests for the Google API client and HQ's own Google
// tokens. No screen, so these are Vitest integration tests (PGlite) with a
// fake Google (fake-google.ts) at the edge. Project modules are loaded with
// load() so a missing module fails only the test that needs it.
//
// The interface these tests expect (the code may add to it):
//   server/google/tokens.ts
//     saveGoogleConnection(db, { account, email, refreshToken, scopes }, env?)
//       account: "sending" | "calendar". Encrypts with env's
//       GOOGLE_TOKEN_ENCRYPTION_KEY (32 bytes, base64) and marks it connected.
//       Saving again for a broken account is the reconnect.
//     getGoogleConnection(db, account)
//       -> { account, email, status: "connected" | "broken", ... } | null,
//       without the token.
//   server/google/client.ts
//     googleRequest({ db, account, url, method?, body?, schema },
//                   { fetch?, sleep?, errors?, env?, timeoutMs? })
//     throws GoogleUnavailable, GoogleTimeout, GoogleBadResponse,
//     GoogleConnectionBroken (all exported from the same file).
//   server/jobs/outbox.ts
//     a handler that throws GoogleConnectionBroken leaves its row pending,
//     without counting an attempt.
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createFakeGoogle, type FakeGoogle } from "./fake-google.ts";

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
  vi.restoreAllMocks();
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* reported by the test itself */
  }
  while (open.length) await open.pop()!.close();
});

const NOW = new Date("2027-02-10T20:00:00Z");
const CALENDARS =
  "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const REFRESH_TOKEN = "1//0g-secret-refresh-token-AbC123xyz";
const SCOPES = ["https://www.googleapis.com/auth/gmail.send"];
const schema = z.object({ items: z.array(z.object({ id: z.string() })) });
const GOOD = { status: 200, json: { items: [{ id: "cal-1" }] } } as const;

const makeEnv = () => ({
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "internal-client-id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "internal-client-secret",
});

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(NOW);
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const outbox = await load("@root/server/jobs/outbox.ts");
  const tokens = await load("@root/server/google/tokens.ts");
  const client = await load("@root/server/google/client.ts");
  const t = await createTestDb();
  open.push(t);
  const google: FakeGoogle = createFakeGoogle();
  const env = makeEnv();
  // Reading a connection's state takes the key the token was saved with.
  vi.stubEnv("GOOGLE_TOKEN_ENCRYPTION_KEY", env.GOOGLE_TOKEN_ENCRYPTION_KEY);
  const captured: unknown[] = [];
  const errors = {
    captureException: (e: unknown) => {
      captured.push(e);
    },
  };
  const sleeps: number[] = [];
  const deps = {
    fetch: google.fetch,
    sleep: async (ms: number) => {
      sleeps.push(ms);
    },
    errors,
    env,
  };
  const save = (refreshToken = REFRESH_TOKEN, account = "sending") =>
    tokens.saveGoogleConnection(
      t.db,
      {
        account,
        email: "notifications@example.test",
        refreshToken,
        scopes: SCOPES,
      },
      env,
    );
  const call = (extra: Record<string, unknown> = {}, d = {}) =>
    client.googleRequest(
      { db: t.db, account: "sending", url: CALENDARS, schema, ...extra },
      { ...deps, ...d },
    );
  const outboxRows = async () =>
    (await t.db.select().from(s.outbox)) as Record<string, unknown>[];
  /** Queue one email in its own committed transaction. */
  const queue = async (key: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await t.db.transaction(async (tx: any) => {
      await outbox.queueSideEffect(tx, {
        key,
        kind: "email",
        payload: { key },
      });
    });
  };
  return {
    ...t,
    pg: t.client,
    s,
    outbox,
    tokens,
    client,
    google,
    env,
    captured,
    sleeps,
    deps,
    save,
    call,
    outboxRows,
    queue,
  };
}

describe("Retries", () => {
  it("Confirm a 429 or 503 is retried with growing waits and, after the limit, the client gives up and reports the error", async () => {
    for (const status of [429, 503]) {
      const w = await world();
      await w.save();
      w.google.respond(CALENDARS, { status, json: { error: "busy" } });

      const error = await w.call().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(w.client.GoogleUnavailable);

      // It tried more than once, waiting longer each time.
      expect(w.google.otherCalls().length).toBeGreaterThan(1);
      expect(w.sleeps.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < w.sleeps.length; i++)
        expect(w.sleeps[i]).toBeGreaterThan(w.sleeps[i - 1]);

      // Reaches error tracking, once.
      expect(w.captured).toHaveLength(1);
      expect(w.captured[0]).toBeInstanceOf(w.client.GoogleUnavailable);
    }
  });

  it("Confirm a call that gets a 429 and then a good answer returns the answer without reporting an error", async () => {
    const w = await world();
    await w.save();
    w.google.respond(CALENDARS, { status: 429 }, GOOD);

    expect(await w.call()).toEqual({ items: [{ id: "cal-1" }] });
    expect(w.google.otherCalls()).toHaveLength(2);
    expect(w.sleeps).toHaveLength(1);
    expect(w.captured).toEqual([]);
    // It called Google with an access token from the stored refresh token.
    const [token] = w.google.tokenCalls();
    expect(token.form).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: REFRESH_TOKEN,
      client_id: "internal-client-id",
      client_secret: "internal-client-secret",
    });
    expect(w.google.otherCalls()[0].headers.authorization).toMatch(
      /^Bearer fake-access-token-/,
    );
  });
});

describe("Timeout", () => {
  it("Confirm a call that passes its timeout stops waiting and the outbox row stays pending for the next delivery", async () => {
    const w = await world();
    await w.save();
    await w.queue("email:slow");
    w.google.respond(CALENDARS, "never-answer");
    const handlers = {
      email: async () => {
        await w.call({}, { timeoutMs: 50 });
      },
    };

    const started = Date.now();
    const res = await w.outbox.processOutbox(w.db, handlers);
    expect(Date.now() - started).toBeLessThan(5000); // it didn't wait forever
    expect(res).toMatchObject({ processed: 0, failed: 1 });

    const [row] = await w.outboxRows();
    expect(row.doneAt).toBeNull();
    expect(row.attempts).toBe(1);
    expect(row.lastError).toEqual(expect.stringContaining("GoogleTimeout"));

    // The client's own error, for callers that want it.
    const error = await w.call({}, { timeoutMs: 50 }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(w.client.GoogleTimeout);

    // Google recovers: the next delivery sends the row.
    w.google.respond(CALENDARS, GOOD);
    const again = await w.outbox.processOutbox(w.db, {
      email: async () => {
        await w.call();
      },
    });
    expect(again).toMatchObject({ processed: 1, failed: 0 });
    expect((await w.outboxRows())[0].doneAt).not.toBeNull();
  });
});

describe("Checked responses", () => {
  it("Confirm a response that doesn't match its schema is refused with an error instead of being passed on", async () => {
    const w = await world();
    await w.save();
    w.google.respond(CALENDARS, {
      status: 200,
      json: { items: [{ id: 42 }] }, // id should be a string
    });

    let result: unknown = "not set";
    const error = await w.call().then(
      (r: unknown) => {
        result = r;
        return null;
      },
      (e: unknown) => e,
    );
    expect(result).toBe("not set");
    expect(error).toBeInstanceOf(w.client.GoogleBadResponse);
  });
});

describe("Token storage", () => {
  it("Confirm a saved refresh token is encrypted with the environment's key, can't be read without it and never appears in logs", async () => {
    const logs: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        logs.push(
          args.map((a) => String(a instanceof Error ? a.stack : a)).join(" "),
        );
        logs.push(JSON.stringify(args));
      });

    const w = await world();
    await w.save();
    w.google.respond(CALENDARS, GOOD);
    await w.call();

    // Nothing stored holds the token, as text or as the bytes of text.
    const tables = (
      await w.pg.query(
        "select table_name from information_schema.tables where table_schema = 'public' and table_name like '%google%'",
      )
    ).rows as { table_name: string }[];
    expect(tables.map((t) => t.table_name)).toContain("google_connections");
    const hex = Buffer.from(REFRESH_TOKEN).toString("hex");
    const b64 = Buffer.from(REFRESH_TOKEN).toString("base64");
    for (const { table_name } of tables) {
      const dump = JSON.stringify(
        (await w.pg.query(`select t::text as row from "${table_name}" t`)).rows,
      );
      // Only the connections table holds the connection; other google tables
      // (such as event copies) are still scanned for the token.
      if (table_name === "google_connections")
        expect(dump).toContain("notifications@example.test"); // it is saved
      for (const form of [REFRESH_TOKEN, hex, b64])
        expect(dump).not.toContain(form);
    }

    // What the code hands back doesn't carry it either.
    const connection = await w.tokens.getGoogleConnection(w.db, "sending");
    expect(connection).toMatchObject({
      account: "sending",
      email: "notifications@example.test",
      status: "connected",
    });
    expect(JSON.stringify(connection)).not.toContain(REFRESH_TOKEN);

    // Without the right key it can't be used: Google never sees the token.
    w.google.calls.length = 0;
    const wrongKey = {
      ...w.env,
      GOOGLE_TOKEN_ENCRYPTION_KEY: makeEnv().GOOGLE_TOKEN_ENCRYPTION_KEY,
    };
    await expect(w.call({}, { env: wrongKey })).rejects.toThrow();
    expect(JSON.stringify(w.google.calls)).not.toContain(REFRESH_TOKEN);

    // Saving and using it, and a failure on the way, logged nothing with it.
    w.google.respond(CALENDARS, { status: 500, json: { error: "boom" } });
    await w.call().catch(() => {});
    expect(logs.join("\n")).not.toContain(REFRESH_TOKEN);
  });
});

describe("Revoked token", () => {
  async function revokedWorld() {
    const w = await world();
    await w.save();
    for (const key of ["email:1", "email:2", "email:3"]) await w.queue(key);
    w.google.respond(CALENDARS, GOOD);
    w.google.revoke(REFRESH_TOKEN);
    const sent: string[] = [];
    const handlers = {
      email: async ({ payload }: { payload: { key: string } }) => {
        await w.call();
        sent.push(payload.key);
      },
    };
    return { w, sent, handlers };
  }

  it("Confirm a revoked token marks the connection broken, stops calls to Google for that account and leaves its outbox rows waiting", async () => {
    const { w, sent, handlers } = await revokedWorld();

    await w.outbox.processOutbox(w.db, handlers);

    const connection = await w.tokens.getGoogleConnection(w.db, "sending");
    expect(connection.status).toBe("broken");
    expect(sent).toEqual([]);
    for (const row of await w.outboxRows()) {
      expect(row.doneAt).toBeNull();
      expect(row.attempts).toBe(0); // not left to the daily sweep
    }
    // One try found the revocation; the rows after it made no call at all.
    expect(w.google.tokenCalls()).toHaveLength(1);
    expect(w.google.otherCalls()).toEqual([]);
    expect(w.captured).toHaveLength(1);

    // The next delivery doesn't call Google for this account either.
    const before = w.google.calls.length;
    await w.outbox.processOutbox(w.db, handlers);
    expect(w.google.calls.length).toBe(before);
    expect(w.captured).toHaveLength(1); // reported once, not on every delivery
    const error = await w.call().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(w.client.GoogleConnectionBroken);
    expect(w.google.calls.length).toBe(before);
  });

  it("Confirm after the connection is reconnected the next delivery sends the waiting rows in their original order", async () => {
    const { w, sent, handlers } = await revokedWorld();
    await w.outbox.processOutbox(w.db, handlers);
    expect(sent).toEqual([]);

    // An admin signs in again: a new refresh token Google accepts.
    await w.save("1//0g-new-refresh-token-Zz9");
    expect((await w.tokens.getGoogleConnection(w.db, "sending")).status).toBe(
      "connected",
    );

    const res = await w.outbox.processOutbox(w.db, handlers);
    expect(res).toMatchObject({ processed: 3, failed: 0 });
    expect(sent).toEqual(["email:1", "email:2", "email:3"]);
    for (const row of await w.outboxRows()) expect(row.doneAt).not.toBeNull();
  });
});
