import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Typed } from "@/lib/messages/drafts";

// Two tabs of one browser, each with its own copy of HQ's code, its own window
// and its own sessionStorage. They share localStorage, which tells the others
// when one of them changes it, as a browser does.

const ME = "member-me";
const token = `${btoa(JSON.stringify({ memberId: ME }))}.signature`;
const typed: Typed = { drafts: { "chat-1": "Private" }, unsent: [] };

function memoryStorage(
  changed: (key: string, value: string | null) => void = () => {},
) {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem(key: string, value: string) {
      items.set(key, value);
      changed(key, value);
    },
    removeItem(key: string) {
      items.delete(key);
      changed(key, null);
    },
  };
}

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
}

type Tab = {
  window: EventTarget;
  sessionStorage: ReturnType<typeof memoryStorage>;
};
let tabs: Tab[];
let current: Tab;
let localStorage: ReturnType<typeof memoryStorage>;
let askForToken: ReturnType<typeof vi.fn>;

/** Runs something as this tab, with its own window and storage. */
function as<T>(tab: Tab, run: () => T): T {
  const before = current;
  const enter = (one: Tab) => {
    current = one;
    vi.stubGlobal("window", one.window);
    vi.stubGlobal("sessionStorage", one.sessionStorage);
  };
  enter(tab);
  try {
    return run();
  } finally {
    if (before) enter(before);
  }
}

async function openTab() {
  const tab: Tab = {
    window: new EventTarget(),
    sessionStorage: memoryStorage(),
  };
  tabs.push(tab);
  current = tab;
  vi.stubGlobal("window", tab.window);
  vi.stubGlobal("sessionStorage", tab.sessionStorage);
  vi.resetModules();
  const { connectLive } = await import("@/lib/messages/client");
  const { keepTyped } = await import("@/lib/messages/drafts");
  const { forgetMember } = await import("@/lib/leave");
  const onGone = vi.fn();
  keepTyped(tab.sessionStorage as unknown as Storage, ME, typed);
  const connection = connectLive({ me: ME, onGone });
  return { ...tab, tab, connection, onGone, forgetMember };
}

beforeEach(() => {
  vi.useFakeTimers();
  tabs = [];
  FakeSocket.all = [];
  localStorage = memoryStorage((key, newValue) => {
    const from = current;
    for (const tab of tabs) {
      if (tab === from) continue;
      const event = Object.assign(new Event("storage"), { key, newValue });
      as(tab, () => tab.window.dispatchEvent(event));
    }
  });
  askForToken = vi.fn(async () =>
    Response.json({ address: "https://messages.example.org", token }),
  );
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("fetch", askForToken);
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), {
      visibilityState: "visible",
      cookie: "",
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

async function signOutIn(one: Awaited<ReturnType<typeof openTab>>) {
  const done = as(one.tab, () => one.forgetMember());
  await settle(5_000);
  await done;
}

it("closes both tabs, clears what was typed in both, and neither opens again", async () => {
  const a = await openTab();
  const b = await openTab();
  await settle();
  expect(FakeSocket.all).toHaveLength(2);
  for (const socket of FakeSocket.all) socket.open();
  expect(a.connection.state).toEqual({ is: "open" });
  expect(b.connection.state).toEqual({ is: "open" });
  expect([a.sessionStorage.length, b.sessionStorage.length]).toEqual([1, 1]);

  await signOutIn(a);
  for (const tab of [a, b]) {
    expect(tab.onGone).toHaveBeenCalledExactlyOnceWith("signed-out");
    expect(tab.sessionStorage.length).toBe(0);
    as(tab.tab, () => tab.connection.retry());
  }
  await settle(60 * 60_000);
  expect(FakeSocket.all.map((socket) => socket.readyState)).toEqual([3, 3]);
  expect(askForToken).toHaveBeenCalledTimes(2);
});

it("stops a retry that was waiting in one tab and a token on its way in the other", async () => {
  const a = await openTab();
  await settle();
  // Refused, so it tries again in a moment.
  FakeSocket.all[0]!.onclose?.({ code: 1006 });
  expect(a.connection.state).toEqual({ is: "reconnecting" });
  let answer!: (response: Response) => void;
  askForToken.mockReturnValueOnce(
    new Promise<Response>((resolve) => (answer = resolve)),
  );
  const b = await openTab();
  await settle();
  expect(FakeSocket.all).toHaveLength(1);

  await signOutIn(b);
  answer(Response.json({ address: "https://messages.example.org", token }));
  await settle(60 * 60_000);
  expect(FakeSocket.all).toHaveLength(1);
  expect(askForToken).toHaveBeenCalledTimes(2);
  expect([a.sessionStorage.length, b.sessionStorage.length]).toEqual([0, 0]);
});
