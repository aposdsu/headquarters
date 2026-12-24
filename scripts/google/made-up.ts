import { registerHooks } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { Database } from "../../server/db/index.ts";
import * as schema from "../../server/db/schema.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import { applyMigrations } from "../migrations.ts";
import type { Google } from "./approve.ts";

// HQ's mocks in place of Google, in this command alone, to try the commands
// with no account. Its consent page answers by itself: everything is allowed.

/** Event batches it takes before it says there were too many invitations. */
const BATCHES_BEFORE_LIMIT = 4;

export const MADE_UP =
  "MADE UP: no Google was asked. This says nothing about Google's real limits, and its values work nowhere.";

export async function madeUpGoogle(): Promise<Google> {
  // The mocks' saved answers are JSON, which Node reads only when it's told so.
  registerHooks({
    load: (url, context, next) =>
      next(
        url,
        url.endsWith(".json")
          ? { ...context, importAttributes: { type: "json" } }
          : context,
      ),
  });
  const { createMocks } = await import("../../server/mocks/index.ts");
  const env = mockSettings({ BETTER_AUTH_URL: "http://localhost:3000" });
  const db = drizzle({ client: await PGlite.create(), schema });
  await applyMigrations(db, "drizzle");
  const mocks = createMocks({
    db: () => db as unknown as Database,
    env,
    callHQ: async () => new Response(null),
  });
  let batches = 0;
  return {
    client: {
      clientId: env.GOOGLE_INTERNAL_CLIENT_ID!,
      clientSecret: env.GOOGLE_INTERNAL_CLIENT_SECRET!,
    },
    fetch: async (input, init) => {
      if (String(input).includes("/events?") && init?.method === "POST") {
        if (batches === BATCHES_BEFORE_LIMIT)
          await mocks.setFailure("chapter-calendars", "invitations-limit");
        batches++;
      }
      return mocks.fetch(input, init);
    },
    page: (url, address) => {
      const query = new URL(url).searchParams;
      return mocks.googleSignIn.decide(query, {
        decision: "allow",
        email: address,
        allowed: query.get("scope")!.split(" "),
      });
    },
  };
}
