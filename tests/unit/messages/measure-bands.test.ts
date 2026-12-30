import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MessagesService } from "@/app/(app)/(shell)/messages/service";
import { sizeOf } from "@/lib/messages/measure";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// A summary says a chat's size as a band, never as the exact number.

const told = vi.hoisted(() => [] as [string, Record<string, unknown>][]);
vi.mock("@/lib/posthog", () => ({
  hideErrorMessages: () => {},
  measure: (event: string, values: Record<string, unknown>) =>
    void told.push([event, values]),
}));

let page: EventTarget & { visibilityState: string };

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  told.length = 0;
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  [1, "2"],
  [2, "2"],
  [3, "3 to 20"],
  [20, "3 to 20"],
  [21, "over 20"],
  [100, "over 20"],
])("puts a chat of %i people in the band %s", (people, band) => {
  expect(sizeOf(people)).toBe(band);
});

it.each([
  [21, "over 20"],
  [57, "over 20"],
  [3, "3 to 20"],
  [20, "3 to 20"],
])(
  "sums up a visit in a chat of %i people with the band and no number",
  async (people, band) => {
    const { measured } = await import("@/app/(app)/(shell)/messages/measuring");
    const { createModel } = await import("@/app/(app)/(shell)/messages/model");
    const standIn = createStandIn();
    const model = createModel();
    const connection = standIn.connect(MEMBERS.maya);
    const service = measured(
      {
        me: MEMBERS.maya,
        connect: () => ({
          ...connection,
          state: connection.state,
          onEvent: (listener: Parameters<typeof connection.onEvent>[0]) =>
            connection.onEvent((event) =>
              listener(
                event.type === "chat"
                  ? { ...event, chat: { ...event.chat, size: people } }
                  : event,
              ),
            ),
        }),
        block: async () => ({ ok: true }),
      } as unknown as MessagesService,
      model,
    )!;
    model.start(service.connect(), MEMBERS.maya);
    await vi.advanceTimersByTimeAsync(10);
    model.open(CHATS.jordan);
    await vi.advanceTimersByTimeAsync(10);
    model.stop();
    await vi.advanceTimersByTimeAsync(5_000);

    const visits = told.filter(([event]) => event === "messages visit");
    expect(visits).toHaveLength(1);
    const summary = visits[0]![1];
    expect(summary.chat_sizes).toEqual([band]);
    expect(JSON.stringify(summary)).not.toMatch(
      new RegExp(`(?<![\\w ])${people}(?![\\w ])`),
    );
  },
);
