import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MessagesService } from "@/app/(app)/(shell)/messages/service";
import type { Connection } from "@/lib/messages/contract";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

// What's noted of a visit and of what goes wrong, against the stand-in service
// as Maya, with PostHog's place taken.

const told = vi.hoisted(() => [] as [string, Record<string, unknown>][]);
vi.mock("@/lib/posthog", () => ({
  hideErrorMessages: () => {},
  measure: (event: string, values: Record<string, unknown>) =>
    void told.push([event, values]),
}));

let page: EventTarget & { visibilityState: string };

beforeEach(() => {
  vi.useFakeTimers();
  // The visit is the tab's, so each test gets a tab of its own.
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

const settle = (ms = 10) => vi.advanceTimersByTimeAsync(ms);
const see = (visibilityState: "visible" | "hidden") => {
  page.visibilityState = visibilityState;
  page.dispatchEvent(new Event("visibilitychange"));
};
const visits = () => told.filter(([event]) => event === "messages visit");
const failures = () => told.filter(([event]) => event !== "messages visit");

async function openMessages(
  change: (connection: Connection) => Connection = (c) => c,
) {
  const { measured } = await import("@/app/(app)/(shell)/messages/measuring");
  const { createModel } = await import("@/app/(app)/(shell)/messages/model");
  const standIn = createStandIn();
  const model = createModel();
  const service = measured(
    {
      me: MEMBERS.maya,
      connect: () => change(standIn.connect(MEMBERS.maya)),
      block: async () => ({ ok: true }),
    } as unknown as MessagesService,
    model,
  )!;
  model.start(service.connect(), MEMBERS.maya);
  await settle();
  return { standIn, model, service };
}

it("sums up one visit when Messages closes, and moving to the small window isn't the end of it", async () => {
  const first = await openMessages();
  first.model.open(CHATS.jordan);
  await settle();
  first.model.setDraft(CHATS.jordan, "Hi");
  first.model.send(CHATS.jordan, "Hi");
  first.model.send(CHATS.jordan, "Pizza?", {
    poll: { options: ["Yes", "No"], many: false },
  });
  await settle();
  first.model.show({ search: "beach" });
  await first.service.block(MEMBERS.noah);
  first.model.stop();
  await settle(500);
  const second = await openMessages();
  await settle(5_000);
  expect(told).toEqual([]);

  second.model.stop();
  await settle(5_000);
  expect(told).toEqual([
    [
      "messages visit",
      {
        opened_chat: true,
        started_writing: true,
        sent: true,
        features: ["polls", "search", "blocking"],
        chat_sizes: ["2"],
        usual_delivery: "under 1 s",
        slowest_delivery: "under 1 s",
      },
    ],
  ]);
});

it("ends a visit as the tab is hidden, and starts another with the chat that's on screen", async () => {
  const { model } = await openMessages();
  model.open(CHATS.jordan);
  await settle();
  see("hidden");
  see("hidden");
  expect(visits()).toHaveLength(1);
  see("visible");
  see("hidden");
  expect(visits()).toHaveLength(2);
  expect(visits()[1]![1]).toMatchObject({
    opened_chat: true,
    sent: false,
    started_writing: false,
    chat_sizes: ["2"],
    features: [],
  });
});

it("says why a message wasn't sent, once for each time it failed", async () => {
  const { model } = await openMessages((connection) => ({
    ...connection,
    state: { is: "open" },
    send: (command) =>
      command.type === "send" ? "sent" : connection.send(command),
  }));
  model.send(CHATS.jordan, "Hi");
  await settle(16_000);
  model.setDraft(CHATS.jordan, "Another");
  expect(failures()).toEqual([["messages not sent", { reason: "no-answer" }]]);
  model.sendAgain(model.state.unsent[0]!.id);
  await settle(16_000);
  expect(failures()).toHaveLength(2);
});

it("tells of a lost connection, at most 10 times a page", async () => {
  const { standIn } = await openMessages();
  for (let i = 0; i < 12; i++) {
    standIn.behave({ offline: true });
    await settle();
    standIn.behave({ offline: false });
    await settle(5_000);
  }
  expect(failures()).toHaveLength(10);
  expect(failures()[0]).toEqual([
    "messages connection lost",
    { reason: "offline" },
  ]);
});

it("doesn't call signing out a lost connection", async () => {
  let stop = () => {};
  const { measured } = await import("@/app/(app)/(shell)/messages/measuring");
  const { createModel } = await import("@/app/(app)/(shell)/messages/model");
  const connection = createStandIn().connect(MEMBERS.maya);
  const service = measured(
    {
      connect: (own: { signedOut: () => void }) => ({
        ...connection,
        state: { is: "open" },
        onState(listener: Parameters<Connection["onState"]>[0]) {
          stop = () => {
            listener({ is: "stopped" });
            own.signedOut();
          };
          return () => {};
        },
      }),
    } as unknown as MessagesService,
    createModel(),
  )!;
  service.connect();
  stop();
  await settle();
  expect(failures()).toEqual([]);
});
