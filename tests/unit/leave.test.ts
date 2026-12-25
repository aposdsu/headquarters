import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { draftKey, SYSTEM_ADMIN_OWNER } from "@/lib/drafts";
import {
  forgetMember,
  forgetSystemAdmin,
  onSignOutElsewhere,
} from "@/lib/leave";
import { startBrowserPostHog } from "@/lib/posthog";
import { keepSkinTone } from "@/lib/messages/skin-tone";
import { createWindowState } from "@/lib/messages/window";
import { FORGOT_EMAIL_KEY, RESET_REQUIRED_EMAIL_KEY } from "@/lib/sign-in";

const DRAFT = draftKey("group-email-draft", "member-1");

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

/** A browser with push on, whose subscription ends the way `unsubscribe` says. */
function pushOn(unsubscribe: () => Promise<boolean>) {
  vi.stubGlobal("navigator", {
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => ({ unsubscribe }) },
      }),
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
  localStorage.setItem(DRAFT, "Private");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("drops the drafts and the push subscription", async () => {
  const unsubscribe = vi.fn(async () => true);
  pushOn(unsubscribe);
  await forgetMember();
  expect(localStorage.length).toBe(0);
  expect(unsubscribe).toHaveBeenCalledOnce();
});

test("drops the email kept for a page about passwords", async () => {
  for (const key of [FORGOT_EMAIL_KEY, RESET_REQUIRED_EMAIL_KEY])
    sessionStorage.setItem(key, "pat@example.test");
  pushOn(async () => true);
  await forgetMember();
  expect(sessionStorage.length).toBe(0);
});

test("drops the skin tone chosen for emoji", async () => {
  keepSkinTone(localStorage, "medium");
  pushOn(async () => true);
  await forgetMember();
  expect(localStorage.length).toBe(0);
});

test("drops where the small Messages window was", async () => {
  createWindowState("member-1", () => sessionStorage).change({ open: true });
  expect(sessionStorage.length).toBe(1);
  pushOn(async () => true);
  await forgetMember();
  expect(sessionStorage.length).toBe(0);
});

test("drops the drafts when the browser can't end push", async () => {
  pushOn(() => Promise.reject(new Error("push service unreachable")));
  await forgetMember();
  expect(localStorage.length).toBe(0);
});

test("drops the drafts at once, and finishes, when the browser never answers about push", async () => {
  vi.useFakeTimers();
  pushOn(() => new Promise(() => {}));
  const done = forgetMember();
  expect(localStorage.length).toBe(0);
  await vi.advanceTimersByTimeAsync(2000);
  await done;
});

test("ends push when the browser's storage is turned off", async () => {
  const unsubscribe = vi.fn(async () => true);
  pushOn(unsubscribe);
  const off = () => {
    throw new Error("storage is off");
  };
  vi.stubGlobal("localStorage", {
    get length() {
      return off();
    },
    setItem: off,
    removeItem: off,
  });
  await forgetMember();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

test("drops a draft stored while push was ending", async () => {
  pushOn(async () => {
    localStorage.setItem(DRAFT, "Typed meanwhile");
    return true;
  });
  await forgetMember();
  expect(localStorage.length).toBe(0);
});

test("has PostHog take the next visit for someone new, its device ID too", async () => {
  const posthog = { init: vi.fn(), reset: vi.fn() };
  await startBrowserPostHog({
    config: { apiKey: "key", apiHost: "https://posthog.test", options: {} },
    ready: Promise.resolve(),
    load: async () => posthog,
  });
  vi.stubGlobal("document", { cookie: "" });
  pushOn(async () => true);
  await forgetMember();
  expect(posthog.reset).toHaveBeenCalledWith(true);
});

const SYSTEM_DRAFT = draftKey("task-form-draft", SYSTEM_ADMIN_OWNER, "t1");

test("a member signing out leaves a system admin's drafts", async () => {
  localStorage.setItem(SYSTEM_DRAFT, "Theirs");
  await forgetMember();
  expect(localStorage.getItem(DRAFT)).toBeNull();
  expect(localStorage.getItem(SYSTEM_DRAFT)).toBe("Theirs");
});

test("a system admin signing out drops only their own drafts", () => {
  localStorage.setItem(SYSTEM_DRAFT, "Theirs");
  forgetSystemAdmin();
  expect(localStorage.getItem(SYSTEM_DRAFT)).toBeNull();
  expect(localStorage.getItem(DRAFT)).toBe("Private");
});

test("each login's tabs leave only when that login signs out elsewhere", () => {
  const listeners: ((event: StorageEvent) => void)[] = [];
  vi.stubGlobal("window", {
    addEventListener: (_: string, listen: (event: StorageEvent) => void) =>
      listeners.push(listen),
    removeEventListener: () => {},
  });
  const memberLeft = vi.fn();
  const systemLeft = vi.fn();
  onSignOutElsewhere(memberLeft);
  onSignOutElsewhere(systemLeft, "system");
  const signedOut = (key: string) => {
    for (const listen of listeners)
      listen({ key, newValue: "1" } as StorageEvent);
  };

  signedOut("hq:signed-out");
  expect(memberLeft).toHaveBeenCalledTimes(1);
  expect(systemLeft).not.toHaveBeenCalled();

  signedOut("hq:system-signed-out");
  expect(systemLeft).toHaveBeenCalledTimes(1);
  expect(memberLeft).toHaveBeenCalledTimes(1);
});
