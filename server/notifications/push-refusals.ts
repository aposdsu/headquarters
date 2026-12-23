import { and, eq, isNull, or } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { pushSubscriptions } from "../db/schema.ts";

// What a push service's refusal means. A 401 or 403 is about the app's own key:
// either the key is wrong, which stops every device, or this device subscribed
// with another one, which never works again. The answer alone can't tell the
// two apart, so each device keeps the key it subscribed with, and when it was
// first refused.
//
// A device made with another key isn't sent to, and Settings offers push there
// again. It isn't deleted: when the key was changed by mistake, putting it back
// brings every device back.

type Device = typeof pushSubscriptions.$inferSelect;

/** How recent another device's success has to be to say the key is right. */
const PROOF_MS = 60 * 60 * 1000;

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
export const currentPushKey = (
  env: Record<string, string | undefined> = process.env,
) => env.VAPID_PUBLIC_KEY || null;

/** Devices that can get push with this key: those from before keys were kept count. */
export const usable = (publicKey: string | null) =>
  publicKey === null
    ? undefined
    : or(
        isNull(pushSubscriptions.publicKey),
        eq(pushSubscriptions.publicKey, publicKey),
      );

const latest = (times: (Date | null)[]) =>
  Math.max(0, ...times.map((t) => t?.getTime() ?? 0));

/** The services refusing the key now: nothing got through since they began. */
function refusing(devices: Device[]) {
  const byService = Map.groupBy(devices, (d) => serviceOf(d.endpoint));
  return [...byService]
    .map(([service, its]) => ({
      service,
      since: its
        .flatMap((d) => d.refusedAt ?? [])
        .toSorted((a, b) => a.getTime() - b.getTime())[0],
      refused: latest(its.map((d) => d.refusedAt)),
      took: latest(its.map((d) => d.lastUsedAt)),
    }))
    .flatMap(({ service, since, refused, took }) =>
      since && refused > took ? [{ service, since }] : [],
    );
}

/**
 * Notes that a device was refused for the app's key. Answers whether to report
 * it, which is once until that service takes a push again. `forgettable` is
 * whether the refusal can be about the device at all.
 *
 * One refused on its own, while its service takes the same key from another
 * device, subscribed with a key nobody kept: it's forgotten, so its member can
 * turn push on again. That takes a second refusal and a success between them in
 * the last hour, so a key that's wrong for everyone never forgets anyone.
 */
export async function noteRefusal(
  db: Database,
  device: Device,
  forgettable: boolean,
): Promise<{ report: boolean }> {
  const at = now();
  const service = serviceOf(device.endpoint);
  const all = await db
    .select()
    .from(pushSubscriptions)
    .where(usable(currentPushKey()));
  const same = all.filter((d) => serviceOf(d.endpoint) === service);
  const took = latest(
    same.filter((d) => d.id !== device.id).map((d) => d.lastUsedAt),
  );
  if (
    forgettable &&
    device.refusedAt &&
    took > device.refusedAt.getTime() &&
    took > at.getTime() - PROOF_MS
  ) {
    await db
      .delete(pushSubscriptions)
      .where(eq(pushSubscriptions.id, device.id));
    return { report: false };
  }
  if (device.refusedAt) return { report: false };
  await db
    .update(pushSubscriptions)
    .set({ refusedAt: at })
    .where(
      and(
        eq(pushSubscriptions.id, device.id),
        isNull(pushSubscriptions.refusedAt),
      ),
    );
  return { report: refusing(same).length === 0 };
}

export type PushStatus = {
  /** How many devices push is on for. */
  devices: number;
  /** The makers of the services that refuse the key, and since when. */
  refused: { maker: string; since: Date }[];
  /** Every device turned push on with another key, so none gets any. */
  keyChanged: boolean;
};

/** How push is doing, for the System page. */
export async function loadPushStatus(
  db: Database,
  env: Record<string, string | undefined>,
): Promise<PushStatus> {
  const key = currentPushKey(env);
  const all = await db.select().from(pushSubscriptions);
  const theirs = all.filter(
    (d) => key === null || d.publicKey === null || d.publicKey === key,
  );
  return {
    devices: theirs.length,
    refused: refusing(theirs).map(({ service, since }) => ({
      maker: makerOf(service),
      since,
    })),
    keyChanged: all.length > 0 && theirs.length === 0,
  };
}
