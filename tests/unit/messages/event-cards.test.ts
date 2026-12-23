import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventCards } from "@/app/(app)/(shell)/messages/event-cards/store";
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
afterEach(() => vi.useRealTimers());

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

  it("shows what the member just did without asking, and forgets everything when it's cleared", async () => {
    const { store, asked, settle } = cards();
    store.look("e1");
    await settle();
    store.put(event("e1", { standing: { is: "signed-up" } }));
    expect(store.get("e1")!.event!.standing).toEqual({ is: "signed-up" });
    store.attach("c1", {
      id: "e1",
      title: null,
      address: null,
      someCannot: false,
    });
    store.look("e2");
    store.clear();
    await settle();
    expect(asked).toHaveLength(1);
    expect(store.get("e1")).toBeUndefined();
    expect(store.attachedTo("c1")).toBeNull();
  });
});
