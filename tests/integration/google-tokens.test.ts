import { randomBytes } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import {
  getGoogleConnection,
  markGoogleConnectionBroken,
  readRefreshToken,
  saveGoogleConnection,
} from "@/server/google/tokens.ts";
import { createTestDb } from "../support/db.ts";

const env = { GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64") };
const connect = (refreshToken: string) => ({
  account: "sending" as const,
  email: "notifications@example.test",
  refreshToken,
  scopes: [],
});

let t: Awaited<ReturnType<typeof createTestDb>>;
afterEach(() => t.close());

it("leaves a reconnected account alone when Google rejects the token it replaced", async () => {
  t = await createTestDb();
  await saveGoogleConnection(t.db, connect("old-token"), env);
  const old = await readRefreshToken(t.db, "sending", env);

  // An admin reconnects while a delivery is still using the old token.
  await saveGoogleConnection(t.db, connect("new-token"), env);
  await markGoogleConnectionBroken(t.db, "sending", old!.stored);

  expect((await getGoogleConnection(t.db, "sending"))?.status).toBe(
    "connected",
  );
  expect((await readRefreshToken(t.db, "sending", env))?.refreshToken).toBe(
    "new-token",
  );
});
