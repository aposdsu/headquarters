import { createECDH } from "node:crypto";
import { getVapidHeaders } from "web-push";
import { now } from "../clock.ts";

// The signed token that says who a push is from (RFC 8292). Each push service
// has its own, and it may last 24 hours at most. Apple asks for no new one more
// than once an hour, so one is kept and used for every push to that service.

const HOUR_S = 60 * 60;
/** How long one is used, and how much longer it's good for after that. */
const USED_S = 6 * HOUR_S;
const SPARE_S = 12 * HOUR_S;

export type PushKeys = {
  publicKey: string;
  privateKey: string;
  /** Who the push service can write to, as a mailto: address. */
  contact: string;
};

/**
 * Whether the two keys are there but can't sign a push: one is badly formed, or
 * they aren't of one pair, which every push service refuses.
 */
export function pushKeysWrong(
  env: Record<string, string | undefined>,
): boolean {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = env;
  if (!publicKey || !privateKey) return false;
  try {
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(privateKey, "base64url");
    return pair.getPublicKey("base64url") !== publicKey;
  } catch {
    return true;
  }
}

const kept = new Map<string, { madeFor: string; header: string }>();

/**
 * The Authorization header for a push service, by its origin. It ends at a time
 * that's the same for everyone who asks in those hours, so when several copies
 * of the server run, their tokens say the same. `web-push` refuses one that ends
 * more than 24 hours from the computer's own time, so a test that pins the clock
 * and sends for real sets that too.
 */
export function pushAuthorization(origin: string, keys: PushKeys): string {
  const expires =
    (Math.floor(now().getTime() / 1000 / USED_S) + 1) * USED_S + SPARE_S;
  const madeFor = JSON.stringify([keys, expires]);
  const have = kept.get(origin);
  if (have?.madeFor === madeFor) return have.header;
  const { Authorization: header } = getVapidHeaders(
    origin,
    keys.contact,
    keys.publicKey,
    keys.privateKey,
    "aes128gcm",
    expires,
  );
  kept.set(origin, { madeFor, header });
  return header;
}
