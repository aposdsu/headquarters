import { eq } from "drizzle-orm";
import {
  isLive,
  posthogBrowserConfig,
  type BrowserConfig,
  type PostHogEnv,
} from "@/lib/posthog.ts";
import { getAuth } from "./auth.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { accounts, members } from "./db/schema.ts";
import { getSignedInAccount } from "./session.ts";

// A member's "record my visits" setting. It stops recordings
// of their visits, never error reports. Its switch is in Settings, under
// Privacy.

/** Whether visits by this account are recorded: on unless they turned it off. */
export async function getRecordVisits(
  db: Database,
  accountId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ recordVisits: accounts.recordVisits })
    .from(accounts)
    .where(eq(accounts.id, accountId));
  return row?.recordVisits ?? true;
}

/** The same for a member; on for one with no sign-in yet. */
export async function memberRecordsVisits(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ recordVisits: accounts.recordVisits })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(eq(members.id, memberId));
  return row?.recordVisits ?? true;
}

export async function setRecordVisits(
  db: Database,
  accountId: string,
  on: boolean,
): Promise<void> {
  await db
    .update(accounts)
    .set({ recordVisits: on, updatedAt: now() })
    .where(eq(accounts.id, accountId));
}

/**
 * The browser's PostHog settings for this request. Whether to record goes by
 * whether someone is signed in, never by the address: `/` is both the
 * sign-in screen and a signed-in member's home page.
 */
export async function posthogConfigForRequest({
  headers,
  db,
  auth,
  env,
}: {
  headers: Headers;
  db: Database;
  auth?: Pick<ReturnType<typeof getAuth>, "api">;
  env: PostHogEnv;
}): Promise<BrowserConfig | null> {
  // Outside the live site nothing loads, so skip the session lookup.
  if (!isLive(env) || !env.NEXT_PUBLIC_POSTHOG_KEY) return null;
  const account = await getSignedInAccount(headers, auth);
  if (!account) return null;
  const recordVisits = await getRecordVisits(db, account.id);
  return posthogBrowserConfig(env, { recordVisits });
}
