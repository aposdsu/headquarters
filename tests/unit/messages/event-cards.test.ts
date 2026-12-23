import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attach,
  writingIn,
} from "@/app/(app)/(shell)/messages/event-cards/attach";
import { refusalSays } from "@/app/(app)/(shell)/messages/event-cards/refusal";
import {
  createEventCards,
  eventCards,
} from "@/app/(app)/(shell)/messages/event-cards/store";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import type { SharedEvent } from "@/lib/messages/shared-event";

// When a tab reads the events on its cards, and what it keeps.

const MINUTE = 60_000;

const event = (id: string, more: Partial<SharedEvent> = {}): SharedEvent => ({
  id,
  title: `Event ${id}`,
  when: "Thu, Mar 18 · 2:00–5:00 PM",
  place: null,
  spots: { taken: 1, limit: null },
  counts: null,
  standing: { is: "can-sign-up" },
  ...more,
});

let clock = 0;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A request that ends only when its time is up. */
const neverAnswers = (_: unknown, init?: RequestInit) =>
  new Promise<Response>((_, fail) =>
    init?.signal?.addEventListener("abort", () => fail(init.signal!.reason)),
  );

function cards(
  answer: (ids: string[]) => string[] | "fails" = (ids) => [
    JSON.stringify({ events: ids.map((id) => event(id)) }),
  ],
) {
  const asked: string[][] = [];
  const store = createEventCards({
    now: () => clock,
    async read(address) {
      const ids = new URL(address, "https://hq.example.test").searchParams
        .get("ids")!
        .split(",");
      asked.push(ids);
      const lines = answer(ids);
      if (lines === "fails") throw new Error("No connection.");
      return new Response(`${lines.join("\n")}\n`);
    },
  });
  const settle = () => vi.advanceTimersByTimeAsync(200);
  return { store, asked, settle };
}

describe("reading the events on cards", () => {
  it("reads 10 that come on screen together in one request, and an 11th in another", async () => {
    const { store, asked, settle } = cards();
    const ids = Array.from({ length: 11 }, (_, i) => `e${i}`);
    for (const id of ids.slice(0, 10)) store.look(id);
    store.look("e0");
    await settle();
    expect(asked).toEqual([ids.slice(0, 10)]);
    expect(store.get("e9")!.event!.title).toBe("Event e9");
    store.look("e10");
    await settle();
    expect(asked).toHaveLength(2);
  });

  it("reads cards that come a moment apart in one request, without waiting for ever", async () => {
    const { store, asked, settle } = cards();
    const ids = Array.from({ length: 12 }, (_, i) => `e${i}`);
    for (const id of ids) {
      store.look(id);
      await vi.advanceTimersByTimeAsync(80);
    }
    expect(asked).toEqual([ids.slice(0, 10)]);
    await settle();
    expect(asked).toEqual([ids.slice(0, 10), ids.slice(10)]);
  });

  it("asks nothing by itself, and again only for a card that comes back after 5 minutes", async () => {
    const { store, asked, settle } = cards();
    store.look("e1");
    await settle();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(asked).toHaveLength(1);

    clock += 5 * MINUTE - 1;
    store.look("e1");
    await settle();
    expect(asked).toHaveLength(1);
    clock += 1;
    store.look("e1");
    await settle();
    expect(asked).toHaveLength(2);
  });

  it("knows only that there's nothing to show for one that's left out, and doesn't ask again", async () => {
    const { store, asked, settle } = cards(() => ['{"events":[]}']);
    store.look("e1");
    await settle();
    store.look("e1");
    await settle();
    expect(store.get("e1")).toEqual({ event: null, readAt: clock });
    expect(asked).toHaveLength(1);
  });

  it("keeps what it knew when a read fails, and tries at the next look", async () => {
    let fails = false;
    const { store, asked, settle } = cards((ids) =>
      fails
        ? "fails"
        : [JSON.stringify({ events: ids.map((id) => event(id)) })],
    );
    store.look("e1");
    await settle();
    fails = true;
    clock += 5 * MINUTE;
    store.look("e1");
    store.look("e2");
    await settle();
    expect(store.get("e1")!.event!.title).toBe("Event e1");
    expect(store.get("e2")).toEqual({ event: null, readAt: null });
    fails = false;
    store.look("e2");
    await settle();
    expect(store.get("e2")!.event!.title).toBe("Event e2");
    expect(asked).toHaveLength(3);
  });

  it("adds what an event overlaps when that comes", async () => {
    const { store, settle } = cards((ids) => [
      JSON.stringify({ events: ids.map((id) => event(id)) }),
      '{"overlaps":{"e2":"Study night"}}',
    ]);
    store.look("e1");
    store.look("e2");
    await settle();
    expect(store.get("e1")!.event!.overlaps).toBeUndefined();
    expect(store.get("e2")!.event!.overlaps).toBe("Study night");
  });

  it("takes a read that never answers as failed after 15 seconds, and asks at the next look", async () => {
    const limits: { ms: number; limit: AbortController }[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const limit = new AbortController();
      limits.push({ ms, limit });
      return limit.signal;
    });
    const fetched = vi.fn(neverAnswers);
    vi.stubGlobal("fetch", fetched);
    const store = createEventCards();
    store.look("e1");
    await vi.advanceTimersByTimeAsync(200);
    expect(store.get("e1")).toBeUndefined();
    expect(limits.map(({ ms }) => ms)).toEqual([15_000]);
    limits[0]!.limit.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.get("e1")).toEqual({ event: null, readAt: null });
    store.look("e1");
    await vi.advanceTimersByTimeAsync(200);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("ignores answers that come after it's cleared, and reads the same event afresh", async () => {
    const waiting: ((response: Response) => void)[] = [];
    const store = createEventCards({
      read: () => new Promise((answer) => waiting.push(answer)),
    });
    const settle = () => vi.advanceTimersByTimeAsync(200);
    const says = (title: string) =>
      new Response(`${JSON.stringify({ events: [event("e1", { title })] })}\n`);
    store.look("e1");
    await settle();
    store.clear();
    store.look("e1");
    await settle();
    expect(waiting).toHaveLength(2);
    waiting[0]!(says("Before"));
    await settle();
    expect(store.get("e1")).toBeUndefined();
    waiting[1]!(says("After"));
    await settle();
    expect(store.get("e1")!.event!.title).toBe("After");

    store.clear();
    store.put(event("e1"));
    expect(store.get("e1")).toBeUndefined();
  });

  it("shows what the member just did without asking, and forgets everything when it's cleared", async () => {
    const { store, asked, settle } = cards();
    store.look("e1");
    await settle();
    store.put(event("e1", { standing: { is: "signed-up" } }));
    expect(store.get("e1")!.event!.standing).toEqual({ is: "signed-up" });
    store.look("e2");
    store.clear();
    await settle();
    expect(asked).toHaveLength(1);
    expect(store.get("e1")).toBeUndefined();
  });
});

describe("why signing up or its Undo didn't work", () => {
  const refused = (...reasons: string[]) => ({
    ok: false as const,
    error: "invalid-input" as const,
    fieldErrors: { "": reasons },
  });
  const gone = { ok: false as const, error: "not-found" as const };

  it("gives HQ's own reason when there is one", () => {
    const full = refused("This event is full.");
    expect(refusalSays("sign-up", full)).toBe("This event is full.");
    expect(refusalSays("undo", full)).toBe("This event is full.");
  });

  it("doesn't blame the connection when HQ answered", () => {
    for (const answer of [gone, refused()]) {
      expect(refusalSays("sign-up", answer)).toBe(
        "You can't sign up for this event right now.",
      );
      expect(refusalSays("undo", answer)).toBe(
        "Couldn't cancel your sign-up. Try again.",
      );
    }
  });

  it("says to check the connection when there was no answer", () => {
    expect(refusalSays("sign-up", null)).toBe(
      "Couldn't sign you up. Check your connection and try again.",
    );
    expect(refusalSays("undo", null)).toBe(
      "Couldn't cancel your sign-up. Check your connection and try again.",
    );
  });
});

describe("the event about to be sent", () => {
  const seenBy = async (answers: typeof fetch) => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      expect(ms).toBe(15_000);
      const limit = new AbortController();
      setTimeout(() => limit.abort(), ms);
      return limit.signal;
    });
    vi.stubGlobal("fetch", answers);
    const model = createModel();
    attach(model, "c1", { id: "e1", title: "Beach cleanup", address: null });
    const says = () => writingIn(model.state, "c1").attached!.seenBy;
    expect(says()).toBeNull();
    await vi.advanceTimersByTimeAsync(15_000);
    eventCards.clear();
    return says();
  };

  it("knows whether everyone in the chat can see it", async () => {
    expect(await seenBy(async () => Response.json({ everyone: true }))).toBe(
      "everyone",
    );
    expect(await seenBy(async () => Response.json({ everyone: false }))).toBe(
      "some",
    );
  });

  it("says it doesn't know when HQ refuses, can't be reached or never answers", async () => {
    expect(await seenBy(async () => new Response(null, { status: 500 }))).toBe(
      "unknown",
    );
    expect(
      await seenBy(async () => {
        throw new Error("No connection.");
      }),
    ).toBe("unknown");
    expect(await seenBy(neverAnswers)).toBe("unknown");
  });
});
