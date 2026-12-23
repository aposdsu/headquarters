import { and, eq } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { pushSubscriptions } from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import type { Access } from "../permissions/check.ts";
import { currentPushKey, usable } from "./push-refusals.ts";

/** What a member's browser needs to turn push on, or to tell that it's on. */
export type PushSetup = {
  publicKey: string;
  /** The devices they turned push on for, by the address HQ sends to. */
  endpoints: string[];
};

/** Null while push is switched off for them, or either key to send with is missing. */
export async function loadPushSetup(
  db: Database,
  access: Access,
): Promise<PushSetup | null> {
  const publicKey = currentPushKey();
  if (!publicKey || !process.env.VAPID_PRIVATE_KEY) return null;
  if (!(await isOn(db, "push-notifications", access))) return null;
  const devices = await db
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    // One made with another key gets nothing, so push is offered there again.
    .where(
      and(eq(pushSubscriptions.memberId, access.memberId), usable(publicKey)),
    );
  return { publicKey, endpoints: devices.map((d) => d.endpoint) };
}
