import { and, eq, isNull, like, ne, or } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { pushSubscriptions } from "../db/schema.ts";
import { pushKeysWrong } from "./push-token.ts";

// What a push service's refusal means. A 401 or 403 is about the app's own key:
// either the key is wrong, which stops every device, or this device subscribed
// with another one, which never works again. The answer alone can't tell the
// two apart, so each device keeps the key it subscribed with.
//
// A device made with another key isn't sent to, and Settings offers push there
// again. No device is ever deleted for a refused key: when the key was changed
// by mistake, putting it back brings every device back.

type Device = typeof pushSubscriptions.$inferSelect;
type Env = Record<string, string | undefined>;

/** Kept for a device whose key is known only to be another one than this. */
const NOT = "not:";
/** How recent another device's success has to be to say the key is right. */
const PROOF_MS = 60 * 60 * 1000;
/** A device not reached for this long isn't counted as waiting for a key. */
const COUNTED_MS = 90 * 24 * 60 * 60 * 1000;

const ABOUT_KEY = [401, 403];
export const isAboutKey = (status: number) => ABOUT_KEY.includes(status);

const serviceOf = (endpoint: string) => new URL(endpoint).hostname;

const SERVICES: [RegExp, string][] = [
  [/\.apple\.com$/, "Apple"],
  [/\.googleapis\.com$/, "Google"],
  [/\.mozilla\.com$/, "Mozilla"],
  [/\.windows\.com$/, "Microsoft"],
];
const makerOf = (service: string) =>
  SERVICES.find(([host]) => host.test(service))?.[1] ?? service;

/** The key pushes are signed with, or null while there's none. */
export const currentPushKey = (env: Env = process.env) =>
  env.VAPID_PUBLIC_KEY || null;

/** The devices that may get push with this key, those whose key isn't known included. */
export const usable = (key: string | null) =>
  key === null
    ? undefined
    : or(
        isNull(pushSubscriptions.publicKey),
        eq(pushSubscriptions.publicKey, key),
        and(
          like(pushSubscriptions.publicKey, `${NOT}%`),
          ne(pushSubscriptions.publicKey, `${NOT}${key}`),
        ),
      );
export const isUsable = (
  { publicKey }: Pick<Device, "publicKey">,
  key: string | null,
) =>
  key === null ||
  publicKey === null ||
  publicKey === key ||
  (publicKey.startsWith(NOT) && publicKey !== `${NOT}${key}`);

/** When a service last took a push from any of these. */
const lastTook = (devices: Device[]) =>
  Math.max(0, ...devices.map((d) => d.lastUsedAt?.getTime() ?? 0));

/** Those refused with nothing accepted since. */
const refusedNow = (devices: Device[]) => {
  const took = lastTook(devices);
  return devices.filter((d) => d.refusedAt && d.refusedAt.getTime() > took);
};

/**
 * Since when a service has refused the key, or null when it isn't clear that it
 * does: one device refused among several may have its own reason, so it takes a
 * second, or the only one there is.
 */
function refusingSince(devices: Device[]): Date | null {
  const refused = refusedNow(devices).filter((d) =>
    isAboutKey(d.refusedStatus ?? 0),
  );
  if (refused.length === 0) return null;
  if (refused.length === 1 && devices.length > 1) return null;
  return new Date(Math.min(...refused.map((d) => d.refusedAt!.getTime())));
}

/**
 * Notes that a push service refused this device's push in a way that trying
 * again won't change, and answers whether to report it: once, until that
 * service takes a push again.
 */
export async function noteRefusal(
  db: Database,
  { id, endpoint }: Device,
  status: number,
): Promise<{ report: boolean }> {
  const at = now();
  const key = currentPushKey();
  const same = (
    await db.select().from(pushSubscriptions).where(usable(key))
  ).filter((d) => serviceOf(d.endpoint) === serviceOf(endpoint));
  const device = same.find((d) => d.id === id);
  if (!device) return { report: false };
  const took = lastTook(same);
  const refusedAt = device.refusedAt?.getTime() ?? null;

  // Refused before, and again now that its service has just taken this key from
  // another device: it was made with another one. That's said only of a device
  // whose key nobody kept, since a key that breaks, is fixed and breaks again
  // looks the same.
  if (
    key !== null &&
    status === 403 &&
    device.publicKey === null &&
    refusedAt !== null &&
    refusedAt <= took &&
    took > at.getTime() - PROOF_MS
  ) {
    await db
      .update(pushSubscriptions)
      .set({ publicKey: `${NOT}${key}`, refusedAt: null, refusedStatus: null })
      .where(eq(pushSubscriptions.id, id));
    return { report: false };
  }
  const known =
    refusedAt !== null && refusedAt > took && device.refusedStatus === status;
  if (known) return { report: false };

  const noted = { refusedAt: at, refusedStatus: status };
  await db
    .update(pushSubscriptions)
    .set(noted)
    .where(eq(pushSubscriptions.id, id));
  if (!isAboutKey(status)) {
    const before = refusedNow(same).some((d) => d.refusedStatus === status);
    return { report: !before };
  }
  const after = same.map((d) => (d.id === id ? { ...d, ...noted } : d));
  return {
    report: refusingSince(same) === null && refusingSince(after) !== null,
  };
}

export type PushStatus = {
  /** The two keys can't sign a push: badly formed, or not of one pair. */
  keysWrong: boolean;
  /** The makers of the services that refuse the key, and since when. */
  refused: { maker: string; since: Date }[];
  /** How many devices push goes to, and how many turned it on with another key. */
  devices: number;
  otherKey: number;
  /** How many of `devices` push still reaches. */
  reached: number;
};

/** How push is doing, for the System page. */
export async function loadPushStatus(
  db: Database,
  env: Env,
): Promise<PushStatus> {
  const key = currentPushKey(env);
  const all = await db.select().from(pushSubscriptions);
  const theirs = all.filter((d) => isUsable(d, key));
  const counted = now().getTime() - COUNTED_MS;
  const keysWrong = pushKeysWrong(env);
  const refused: PushStatus["refused"] = [];
  let reached = 0;
  for (const [service, devices] of Map.groupBy(theirs, (d) =>
    serviceOf(d.endpoint),
  )) {
    const since = refusingSince(devices);
    if (since) refused.push({ maker: makerOf(service), since });
    else if (!keysWrong) reached += devices.length;
  }
  return {
    keysWrong,
    refused,
    devices: theirs.length,
    reached,
    otherKey: all.filter(
      (d) =>
        !isUsable(d, key) && (d.lastUsedAt ?? d.createdAt).getTime() > counted,
    ).length,
  };
}
