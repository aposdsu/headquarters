import { getVapidHeaders } from "web-push";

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

const kept = new Map<string, { madeFor: string; header: string }>();

/**
 * The Authorization header for a push service, by its origin. It ends at a time
 * that's the same for everyone who asks in those hours, so when several copies
 * of the server run, their tokens say the same.
 *
 * It goes by the real clock, never the app's: the service checks it by its own.
 */
export function pushAuthorization(origin: string, keys: PushKeys): string {
  const expires =
    (Math.floor(Date.now() / 1000 / USED_S) + 1) * USED_S + SPARE_S;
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
