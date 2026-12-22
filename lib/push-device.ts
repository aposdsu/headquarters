// Which of a member's push devices a browser is. Only the browser knows, so
// it says so on the requests that end sessions.

/** Carries the browser's own push address to Better Auth's endpoints. */
export const PUSH_DEVICE_HEADER = "x-push-endpoint";

/** This browser's push subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const worker = await navigator.serviceWorker.getRegistration();
  // Safari has no push manager outside the Home Screen.
  if (!worker || !("pushManager" in worker)) return null;
  return worker.pushManager.getSubscription();
}

/** Null when the browser fails or takes over 2 seconds: push never holds up signing out. */
function soon<T>(answer: Promise<T>): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 2000);
    answer
      .then(resolve, () => resolve(null))
      .finally(() => clearTimeout(timer));
  });
}

/** The header naming this device, or none when it has no push or can't say. */
export async function pushDeviceHeader(): Promise<Record<string, string>> {
  const current = await soon(currentSubscription());
  return current ? { [PUSH_DEVICE_HEADER]: current.endpoint } : {};
}

/**
 * Lets go of this browser's subscription, once nobody is signed in to use it.
 * Whoever turned it on: on a shared device, one left by a member whose session
 * ran out would show their news to the next person.
 */
export async function dropPushSubscription(): Promise<void> {
  await soon(currentSubscription().then((current) => current?.unsubscribe()));
}
