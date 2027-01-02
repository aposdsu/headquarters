import { currentSubscription } from "@/lib/push-device";
import { saved, within15s } from "@/lib/utils";
import { turnOnPush } from "./actions";

// Whether the browser a member is in can get push, and turning it on there.

export type DeviceState =
  | "unsupported" // No push in this browser: nothing to offer.
  | "needs-home-screen"
  | "blocked"
  | "off"
  | "stopped" // Turned on with another push key than HQ's now.
  | "on";

/** Safari on an iPhone or iPad gives push only to apps on the Home Screen. */
function needsHomeScreen(): boolean {
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // An iPad says it's a Mac, but no Mac has a touch screen.
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return apple && !matchMedia("(display-mode: standalone)").matches;
}

export async function readDevice(
  endpoints: string[],
  stopped: string[],
): Promise<DeviceState> {
  if (needsHomeScreen()) return "needs-home-screen";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return "unsupported";
  }
  if (Notification.permission === "denied") return "blocked";
  const current = await currentSubscription();
  if (current && endpoints.includes(current.endpoint)) return "on";
  if (current && stopped.includes(current.endpoint)) return "stopped";
  // One that isn't theirs is from someone else who used this device.
  return "off";
}

/** What subscribing needs, which takes a moment to get. */
export async function prepare() {
  const { pushManager } = await within15s(navigator.serviceWorker.ready);
  return { pushManager, before: await pushManager.getSubscription() };
}

/**
 * Chrome's push service can answer its first request with an AbortError while
 * it is still connecting, and the next one works. Anything else (a refused
 * permission, a bad key) is final.
 */
async function subscribeWhenReady(
  pushManager: PushManager,
  publicKey: string,
): Promise<PushSubscription> {
  const options = { userVisibleOnly: true, applicationServerKey: publicKey };
  try {
    return await pushManager.subscribe(options);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
    await new Promise((resume) => setTimeout(resume, 1000));
    return pushManager.subscribe(options);
  }
}

export async function subscribe(
  publicKey: string,
  { pushManager, before }: Awaited<ReturnType<typeof prepare>>,
): Promise<boolean> {
  // One left by another member, or made with an older key, can't be reused.
  await before?.unsubscribe();
  const made = await subscribeWhenReady(pushManager, publicKey);
  const { endpoint, keys } = made.toJSON();
  const replaces = before?.endpoint;
  if (await saved(turnOnPush({ endpoint, keys, publicKey, replaces }))) {
    return true;
  }
  await made.unsubscribe();
  return false;
}
