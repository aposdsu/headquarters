// Helpers for the push notification specs. A headless browser can't reach a
// real push service, so the browser's permission prompt and push manager are
// stand-ins, and the tests read the rows HQ saved.
import { randomBytes, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { members, pushSubscriptions } from "../../server/db/schema.ts";

export const PAGE = "/settings/notifications";
export const OFF_FLASH = "Turn on push on each device.";

export const newDevice = () => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${randomUUID()}`,
  p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString(
    "base64url",
  ),
  auth: randomBytes(16).toString("base64url"),
});
export type Device = ReturnType<typeof newDevice>;

/**
 * Stands in for the browser's push support. `answer` is what the member says
 * at the permission prompt. What was granted and subscribed is kept in
 * localStorage, as a browser keeps it across reloads.
 */
export async function stubPush(
  page: Page,
  answer: "granted" | "denied" = "granted",
  /**
   * Makes the push service reject subscribing with a DOMException of this
   * name: `times` calls (default: every call). The calls made are counted in
   * localStorage under "test-subscribe-calls".
   */
  failure?: { name: string; times?: number },
) {
  const device = newDevice();
  await page.addInitScript(
    ({ answer, endpoint, p256dh, auth, failure }) => {
      const store = window.localStorage;
      const permission = () => store.getItem("test-permission") ?? "default";
      Object.defineProperty(Notification, "permission", {
        configurable: true,
        get: permission,
      });
      Notification.requestPermission = async () => {
        store.setItem("test-asked", "yes");
        store.setItem("test-permission", answer);
        return answer;
      };
      const bytes = (text: string) =>
        Uint8Array.from(
          atob(text.replaceAll("-", "+").replaceAll("_", "/")),
          (c) => c.charCodeAt(0),
        ).buffer;
      const subscription = () =>
        ({
          endpoint,
          expirationTime: null,
          getKey: (name: string) => bytes(name === "p256dh" ? p256dh : auth),
          toJSON: () => ({
            endpoint,
            expirationTime: null,
            keys: { p256dh, auth },
          }),
          unsubscribe: async () => {
            store.removeItem("test-subscribed");
            return true;
          },
        }) as unknown as PushSubscription;
      PushManager.prototype.getSubscription = async () =>
        store.getItem("test-subscribed") ? subscription() : null;
      PushManager.prototype.subscribe = async (options) => {
        const calls = Number(store.getItem("test-subscribe-calls") ?? "0") + 1;
        store.setItem("test-subscribe-calls", String(calls));
        if (failure && calls <= (failure.times ?? Infinity))
          throw new DOMException(
            "Registration failed - push service error",
            failure.name,
          );
        store.setItem(
          "test-subscribed",
          JSON.stringify({
            visible: options?.userVisibleOnly === true,
            key: Boolean(options?.applicationServerKey),
          }),
        );
        return subscription();
      };
      PushManager.prototype.permissionState = async () =>
        permission() === "default"
          ? "prompt"
          : (permission() as PermissionState);
    },
    { answer, failure: failure ?? null, ...device },
  );
  return device;
}

export const kept = (page: Page, key: string) =>
  page.evaluate((k) => window.localStorage.getItem(k), key);

export const turnOn = (page: Page) =>
  page.getByRole("button", { name: "Turn on push for this device" });

/**
 * Waits for the app's service worker. A browser's subscription is read through
 * it, so signing out before it's there would find none.
 */
export const workerReady = (page: Page) =>
  page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

/** Leaves the browser subscribed, as after turning push on there. */
export const subscribeBrowser = (page: Page) =>
  page.evaluate(() => {
    window.localStorage.setItem("test-permission", "granted");
    window.localStorage.setItem("test-subscribed", "yes");
  });

async function memberId(email: string) {
  const [m] = await getDb()
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, email));
  return m!.id;
}

/** Saves a device HQ pushes to for this member. */
export async function addDevice(email: string, device: Device = newDevice()) {
  await getDb()
    .insert(pushSubscriptions)
    .values({ memberId: await memberId(email), ...device });
  return device;
}

/** The addresses HQ would push to for this member. */
export async function devicesOf(email: string) {
  const rows = await getDb()
    .select({ endpoint: pushSubscriptions.endpoint })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.memberId, await memberId(email)));
  return rows.map((r) => r.endpoint).sort();
}
