import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import { createLive, type Socket } from "@/lib/messages/client";
import { PING } from "@/lib/messages/contract";

// The page and its live connection together, over a socket the test breaks.
// Everyone in a chat sees messages in the order they reach the service, so what
// goes again after a break has to go in the order it was written.

const ME = "00000000-0000-4000-8000-000000000001";
const CHAT = "00000000-0000-4000-8000-000000000101";
const OTHER = "00000000-0000-4000-8000-000000000102";
const TOKEN = `${btoa(JSON.stringify({ memberId: ME }))}.x`;

type Sent = {
  type: string;
  requestId: string;
  chatId: string;
  messageId: string;
  text: string;
};

class FakeSocket implements Socket {
  readyState = 0;
  sent: Sent[] = [];
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  send(data: unknown) {
    if (data !== PING) this.sent.push(JSON.parse(String(data)) as Sent);
  }
  close() {
    this.readyState = 3;
  }

  // What the service and the network do.
  open() {
    this.readyState = 1;
    this.onopen?.call(this as never, {} as Event);
  }
  says(event: object) {
    const data = JSON.stringify(event);
    this.onmessage?.call(this as never, { data } as MessageEvent);
  }
  breaks() {
    this.readyState = 3;
    this.onclose?.call(this as never, { code: 1006 } as CloseEvent);
  }
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function begin() {
  const sockets: FakeSocket[] = [];
  let up = true;
  const live = createLive(ME, {
    askForToken: async () =>
      Response.json({ address: "https://messages.test", token: TOKEN }),
    openSocket() {
      const socket = new FakeSocket();
      sockets.push(socket);
      setTimeout(() => {
        if (up) socket.open();
        else socket.breaks();
      }, 5);
      return socket;
    },
    now: Date.now,
    random: () => 0,
    after(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    isVisible: () => true,
    isOnline: () => true,
    watch: () => {},
    typed: { limit: () => {}, dropExpired: () => {}, drop: () => {} },
  });
  const model = createModel();
  model.start(live.connect({}), ME);
  await vi.advanceTimersByTimeAsync(50);
  const messages = () =>
    sockets.at(-1)!.sent.filter((command) => command.type === "send");
  return {
    model,
    /** What went over the newest connection, each message the first time. */
    went: () => [...new Set(messages().map((command) => command.text))],
    states: () => model.state.unsent.map((one) => `${one.text}: ${one.state}`),
    answer(text: string, as: "sent" | "refused" = "sent") {
      const { requestId, chatId, messageId } = messages().find(
        (command) => command.text === text,
      )!;
      const event =
        as === "sent"
          ? { type: as, requestId, chatId, messageId, n: 1, at: Date.now() }
          : { type: as, requestId, why: "not-allowed" };
      sockets.at(-1)!.says(event);
    },
    /** The network is gone, and the browser hasn't said the socket closed. */
    closing: () => void (sockets.at(-1)!.readyState = 2),
    breaks: () => sockets.at(-1)!.breaks(),
    service: (is: "up" | "down") => void (up = is === "up"),
    comesBack: () => vi.advanceTimersByTimeAsync(3_000),
  };
}

it("sends one that was on its way before those written while it was gone", async () => {
  const t = await begin();
  t.model.send(CHAT, "one");
  t.breaks();
  t.model.send(CHAT, "two");
  t.model.send(CHAT, "three");
  expect(t.states()).toEqual([
    "one: waiting",
    "two: waiting",
    "three: waiting",
  ]);
  await t.comesBack();
  expect(t.went()).toEqual(["one", "two", "three"]);
  for (const text of ["one", "two", "three"]) t.answer(text);
  expect(t.model.state.unsent).toEqual([]);
});

it("keeps the order when one is written before the browser knows it's gone", async () => {
  const t = await begin();
  t.model.send(CHAT, "one");
  t.closing();
  t.model.send(CHAT, "two");
  t.breaks();
  t.model.send(CHAT, "three");
  await t.comesBack();
  expect(t.went()).toEqual(["one", "two", "three"]);
});

it("keeps the order through a second break halfway, without those answered", async () => {
  const t = await begin();
  t.model.send(CHAT, "one");
  t.breaks();
  t.model.send(CHAT, "two");
  t.model.send(CHAT, "three");
  await t.comesBack();
  t.answer("one");
  t.breaks();
  t.model.send(CHAT, "four");
  await t.comesBack();
  expect(t.went()).toEqual(["two", "three", "four"]);
});

it("leaves out one that was refused, and sends the rest in order", async () => {
  const t = await begin();
  for (const text of ["one", "two", "three"]) t.model.send(CHAT, text);
  t.answer("two", "refused");
  t.breaks();
  await t.comesBack();
  expect(t.went()).toEqual(["one", "three"]);
  expect(t.states()).toEqual(["one: sending", "two: failed", "three: sending"]);
});

it("keeps the order in each of two chats", async () => {
  const t = await begin();
  t.model.send(CHAT, "one");
  t.model.send(OTHER, "other one");
  t.breaks();
  t.model.send(OTHER, "other two");
  t.model.send(CHAT, "two");
  await t.comesBack();
  expect(t.went()).toEqual(["one", "other one", "other two", "two"]);
});

it("keeps waiting through a long break, then gives each 15 seconds to be answered", async () => {
  const t = await begin();
  t.model.send(CHAT, "one");
  t.service("down");
  t.breaks();
  t.model.send(CHAT, "two");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(t.states()).toEqual(["one: waiting", "two: waiting"]);
  t.service("up");
  t.model.reconnect();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(t.went()).toEqual(["one", "two"]);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(t.states()).toEqual(["one: failed", "two: failed"]);
});
