import { beforeEach, describe, expect, it, vi } from "vitest";
import { KEPT_FOR_MS } from "@/lib/kept-forms";
import type { Typed } from "@/lib/messages/drafts";

/** The browser's sessionStorage, as far as this uses it. */
function storage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const NOTHING: Typed = { drafts: {}, unsent: [] };
const typed: Typed = {
  drafts: { "chat-1": "Are you driving?" },
  unsent: [
    {
      id: "message-1",
      chatId: "chat-1",
      text: "On my way",
      extras: { silent: true },
      at: 1,
      state: "waiting",
    },
  ],
};

let store: ReturnType<typeof storage>;
let drafts: typeof import("@/lib/messages/drafts");
beforeEach(async () => {
  store = storage();
  // Signing out holds for as long as a page is loaded.
  vi.resetModules();
  drafts = await import("@/lib/messages/drafts");
});

describe("what was typed", () => {
  it("comes back for the member who typed it, however long they're signed in", () => {
    drafts.keepTyped(store, "alex", typed, 0);
    expect(drafts.readTyped(store, "alex", 100 * KEPT_FOR_MS)).toEqual(typed);
    expect(drafts.readTyped(store, "alex", 200 * KEPT_FOR_MS)).toEqual(typed);
  });

  it("comes back with whom was picked for a name in a draft", () => {
    const picked = { "chat-1": { "Alex Kim": "two" } };
    drafts.keepTyped(store, "alex", { ...typed, picked });
    expect(drafts.readTyped(store, "alex")).toEqual({ ...typed, picked });
  });

  it("is dropped, not given, when someone else signs in", () => {
    drafts.keepTyped(store, "alex", typed);
    expect(drafts.readTyped(store, "sam")).toEqual(NOTHING);
    expect(store.items.size).toBe(0);
  });

  it("leaves nothing behind once all of it is sent", () => {
    drafts.keepTyped(store, "alex", typed);
    drafts.keepTyped(store, "alex", NOTHING);
    expect(store.items.size).toBe(0);
  });

  it("is dropped for anyone but the member named", () => {
    drafts.keepTyped(store, "alex", typed);
    drafts.dropTyped(store, "alex");
    expect(store.items.size).toBe(1);
    drafts.dropTyped(store, "sam");
    expect(store.items.size).toBe(0);
  });

  it("reads as nothing when the copy is damaged or can't be kept", () => {
    drafts.keepTyped(store, "alex", typed);
    const [key] = store.items.keys();
    store.items.set(key!, "{");
    expect(drafts.readTyped(store, "alex")).toEqual(NOTHING);

    drafts.keepTyped(store, "alex", typed);
    const full = {
      ...store,
      setItem() {
        throw new Error("full");
      },
    };
    drafts.keepTyped(full, "alex", { ...typed, unsent: [] });
    expect(drafts.readTyped(store, "alex")).toEqual(NOTHING);
  });
});

describe("once the member's session has ended", () => {
  beforeEach(() => {
    drafts.keepTyped(store, "alex", typed, 0);
    drafts.limitTyped(store, "alex", 0);
  });

  it("lasts half an hour, however often it's kept or limited again", () => {
    drafts.limitTyped(store, "alex", KEPT_FOR_MS - 2);
    drafts.keepTyped(store, "alex", typed, KEPT_FOR_MS - 2);
    expect(drafts.dropExpiredTyped(store, KEPT_FOR_MS - 1)).toBe(1);
    expect(drafts.readTyped(store, "alex", KEPT_FOR_MS)).toEqual(NOTHING);
    expect(store.items.size).toBe(0);
  });

  it("takes the words out at the half hour, and keeps no more after it", () => {
    expect(drafts.dropExpiredTyped(store, KEPT_FOR_MS)).toBeNull();
    drafts.keepTyped(store, "alex", typed, KEPT_FOR_MS + 1);
    expect([...store.items.values()].join()).not.toContain("driving");
    expect([...store.items.values()].join()).not.toContain("On my way");
  });

  it("has no limit again once they're back in time", () => {
    expect(drafts.readTyped(store, "alex", KEPT_FOR_MS - 1)).toEqual(typed);
    expect(drafts.dropExpiredTyped(store, 9 * KEPT_FOR_MS)).toBeNull();
    expect(drafts.readTyped(store, "alex", 9 * KEPT_FOR_MS)).toEqual(typed);
  });

  it("limits what's typed only after it, too", () => {
    const fresh = storage();
    drafts.limitTyped(fresh, "alex", 0);
    drafts.keepTyped(fresh, "alex", typed, 10);
    expect(drafts.readTyped(fresh, "alex", KEPT_FOR_MS)).toEqual(NOTHING);
  });
});

it("lasts half an hour from the sign-in screen when nothing noticed the session end", () => {
  drafts.keepTyped(store, "alex", typed, 0);
  const later = 5 * KEPT_FOR_MS;
  drafts.limitAnyTyped(store, later);
  // Another look at the screen doesn't start it again.
  drafts.limitAnyTyped(store, later + 10);
  expect(drafts.dropExpiredTyped(store, later + 10)).toBe(KEPT_FOR_MS - 10);
  expect(drafts.readTyped(store, "alex", later + KEPT_FOR_MS)).toEqual(NOTHING);

  const empty = storage();
  drafts.limitAnyTyped(empty, 0);
  expect(empty.items.size).toBe(0);
});

it("keeps nothing more on this page once they signed out", () => {
  drafts.keepTyped(store, "alex", typed);
  drafts.forgetTyped(store);
  drafts.keepTyped(store, "alex", typed);
  expect(store.items.size).toBe(0);
});
