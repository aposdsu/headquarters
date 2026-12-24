import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  createLive,
  type Browser,
  type LiveOptions,
  type Socket,
} from "@/lib/messages/client";
import {
  CLOSED,
  offeredToken,
  PING,
  PONG,
  type Command,
  type ConnectionState,
  type MessagesEvent,
} from "@/lib/messages/contract";
import { signToken } from "@/lib/messages/sign";
import { STAND_IN_SECRETS } from "@/lib/messages/stand-in";

/** An id the contract takes; with any other, what arrives is ignored for that. */
const ASKED = "00000000-0000-4000-8000-000000000001";

// The live connection, in a made-up browser whose clock, network and service
// the test decides.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ME = "member-me";
const SERVICE = "https://messages.example.org";

/** What HQ really gives, so this fails when its shape changes. */
const tokens: Record<string, string> = {};
beforeAll(async () => {
  for (const memberId of [ME, "member-other"])
    tokens[memberId] = await signToken(
      STAND_IN_SECRETS,
      { memberId, name: "Zoë Ågren", origin: "https://hq.example.org" },
      Date.now(),
    );
});

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000_000_000 }));
afterEach(() => void vi.useRealTimers());

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const later = (ms: number) => Date.now() + ms;

class FakeSocket implements Socket {
  readyState = 0;
  sent: string[] = [];
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  constructor(
    readonly address: string,
    readonly protocols: string[],
  ) {}
  send(data: unknown) {
    this.sent.push(String(data));
    if (data === PING && this.answers) setTimeout(() => this.says(PONG));
  }
  /** Whether pings are answered, as the service does while it's there. */
  answers = true;
  /** The tab let go of it. */
  close() {
    this.readyState = 3;
  }
  get key() {
    return offeredToken(this.protocols.join(", "));
  }
  get commands() {
    return this.sent
      .filter((one) => one !== PING)
      .map((one) => JSON.parse(one) as Command);
  }
  get pings() {
    return this.sent.filter((one) => one === PING).length;
  }

  // What the service does.
  open() {
    this.readyState = 1;
    this.onopen?.call(this as never, {} as Event);
  }
  says(event: MessagesEvent | typeof PONG) {
    const data = event === PONG ? PONG : JSON.stringify(event);
    this.onmessage?.call(this as never, { data } as MessageEvent);
  }
  shuts(code: number) {
    this.readyState = 3;
    this.onclose?.call(this as never, { code } as CloseEvent);
  }
}

type HQ = "gives" | "slow" | "someone-else" | "fails" | "silent" | number;

function setUp() {
  const sockets: FakeSocket[] = [];
  const world = {
    hq: "gives" as HQ,
    asked: 0,
    /** Whether the service lets a tab in, and gives it a pass. */
    service: "up" as "up" | "down" | "silent",
    visible: true,
    online: true,
    typed: [] as string[],
  };
  let tab!: Parameters<Browser["watch"]>[0];
  const browser: Browser = {
    async askForToken(signal) {
      world.asked++;
      const { hq } = world;
      if (hq === "fails") throw new TypeError("Failed to fetch");
      if (hq === "silent")
        return new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      if (hq === "slow") await new Promise((done) => setTimeout(done, 7_000));
      if (typeof hq === "number") return Response.json({}, { status: hq });
      return Response.json({
        address: SERVICE,
        token: tokens[hq === "someone-else" ? "member-other" : ME],
      });
    },
    openSocket(address, protocols) {
      const socket = new FakeSocket(address, protocols);
      sockets.push(socket);
      const { service } = world;
      if (service !== "silent")
        setTimeout(() => {
          if (socket.readyState !== 0) return;
          if (service === "down") return socket.shuts(1006);
          socket.open();
          socket.says({
            type: "pass",
            pass: `pass-${sockets.length}`,
            until: later(12 * HOUR),
          });
        });
      return socket;
    },
    now: Date.now,
    random: () => 1,
    after(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    isVisible: () => world.visible,
    isOnline: () => world.online,
    watch: (told) => void (tab = told),
    typed: {
      limit: (owner) => void world.typed.push(`limit ${owner}`),
      dropExpired: () => void world.typed.push("drop expired"),
      drop: () => void world.typed.push("drop"),
    },
  };
  const live = createLive(ME, browser);

  function join(options: Omit<LiveOptions, "me"> = {}) {
    const connection = live.connect(options);
    const states: ConnectionState["is"][] = [connection.state.is];
    const events: MessagesEvent[] = [];
    connection.onState((state) => states.push(state.is));
    connection.onEvent((event) => events.push(event));
    return { connection, states, events };
  }
  return {
    world,
    sockets,
    get last() {
      return sockets.at(-1)!;
    },
    join,
    /** One use of it, already open. */
    async open(options?: Omit<LiveOptions, "me">) {
      const it = join(options);
      await settle(1);
      expect(it.connection.state).toEqual({ is: "open" });
      return it;
    },
    see(visible: boolean) {
      world.visible = visible;
      tab.seen();
    },
    network(online: boolean) {
      world.online = online;
      if (online) tab.online();
      else tab.offline();
    },
    restored: () => tab.restored(),
    signOut: () => tab.signedOut(),
  };
}

let count = 0;
const requestId = () => `request-${++count}`;
const list = (): Command => ({ type: "list", requestId: requestId() });
const open = (chatId: string): Command => ({
  type: "open",
  requestId: requestId(),
  chatId,
});
const write = (text: string): Command => ({
  type: "send",
  requestId: requestId(),
  chatId: "chat-1",
  messageId: `message-${text}`,
  text,
});
const texts = (socket: FakeSocket) =>
  socket.commands.flatMap((one) => (one.type === "send" ? [one.text] : []));

// ---- Getting in ----

it("asks HQ for a token and offers it to the service, never in the address", async () => {
  const t = setUp();
  const { connection, states } = t.join();
  expect(connection.state).toEqual({ is: "connecting" });
  await settle(1);
  expect(states).toEqual(["connecting", "open"]);
  expect(t.last.address).toBe("wss://messages.example.org/v1/connect");
  expect(t.last.key).toBe(tokens[ME]);
});

it("waits for HQ while HQ waits for the service", async () => {
  const t = setUp();
  t.world.hq = "slow";
  const { connection } = t.join();
  await settle(7_001);
  expect(connection.state).toEqual({ is: "open" });
  expect(t.world.asked).toBe(1);
});

it("holds the first list and chat, and messages in order, until it's open", async () => {
  const t = setUp();
  const { connection } = t.join();
  const first = [list(), open("chat-1"), write("one"), write("two")];
  expect(first.map((command) => connection.send(command))).toEqual([
    "waiting",
    "waiting",
    "waiting",
    "waiting",
  ]);
  const read = { requestId: requestId(), chatId: "chat-1", upTo: "m" };
  expect(connection.send({ type: "read", ...read })).toBe("not-sent");
  await settle(1);
  expect(t.last.commands).toEqual(first);
  const third = write("three");
  expect(connection.send(third)).toBe("sent");
  expect(t.last.commands.at(-1)).toEqual(third);
});

it("passes on what arrives, but never the pass", async () => {
  const t = setUp();
  const { connection, events } = await t.open();
  const done: MessagesEvent = { type: "done", requestId: ASKED };
  t.last.says(done);
  expect(events).toEqual([done]);
  t.last.onmessage?.call(t.last as never, { data: "{}" } as MessageEvent);
  expect(events).toHaveLength(1);
  expect(connection.state).toEqual({ is: "open" });
});

it("has one connection however many use it, until the last closes", async () => {
  const t = setUp();
  const a = await t.open();
  const b = t.join();
  expect(b.connection.state).toEqual({ is: "open" });
  await settle(1);
  expect(t.sockets).toHaveLength(1);
  t.last.says({ type: "done", requestId: ASKED });
  expect([a.events.length, b.events.length]).toEqual([1, 1]);

  a.connection.close();
  expect(t.last.readyState).toBe(1);
  expect(a.connection.send(write("late"))).toBe("not-sent");
  b.connection.close();
  expect(t.last.readyState).toBe(3);

  // Opened again on another page: the pass from before does.
  await t.open();
  expect(t.sockets).toHaveLength(2);
  expect(t.last.key).toBe("pass-1");
  expect(t.world.asked).toBe(1);
});

// ---- Reconnecting ----

it.each([1001, 1006, 1011, 4999])(
  "comes back with its pass at once after a close with %i",
  async (code) => {
    const t = setUp();
    const { connection, states } = await t.open();
    const asks = [list(), open("chat-1")];
    for (const command of asks) connection.send(command);
    t.last.shuts(code);
    expect(connection.state).toEqual({ is: "reconnecting" });
    expect(connection.send(write("one"))).toBe("waiting");
    expect(connection.send(write("two"))).toBe("waiting");
    await settle(1);
    expect(states).toEqual(["connecting", "open", "reconnecting", "open"]);
    expect(t.last.key).toBe("pass-1");
    expect(t.world.asked).toBe(1);
    // The last list and chat again, then what waited, in order.
    expect(t.last.commands.slice(0, 2)).toEqual(asks);
    expect(texts(t.last)).toEqual(["one", "two"]);
  },
);

it("doesn't open a chat again that was left, and tells again that it's on screen", async () => {
  const t = setUp();
  const { connection } = await t.open();
  const visible: Command = {
    type: "visible",
    requestId: requestId(),
    visible: true,
    messages: true,
  };
  connection.send(open("chat-1"));
  connection.send(visible);
  connection.send({ type: "leave", requestId: requestId() });
  t.last.shuts(1001);
  await settle(1);
  expect(t.last.commands).toEqual([visible]);
});

it("waits longer each time it can't stay open", async () => {
  const t = setUp();
  await t.open();
  const waits: number[] = [];
  for (let i = 0; i < 7; i++) {
    const from = Date.now();
    const before = t.sockets.length;
    t.last.shuts(1001);
    while (t.sockets.length === before) await settle(500);
    waits.push(Math.floor((Date.now() - from) / 1000));
    await settle(1);
  }
  expect(waits.slice(1)).toEqual([2, 4, 8, 16, 32, 60]);
  // Its passes did, so HQ's database could sleep.
  expect(t.world.asked).toBe(1);

  // A minute without trouble, and the next comes at once again.
  await settle(MINUTE);
  const before = t.sockets.length;
  t.last.shuts(1001);
  await settle(1);
  expect(t.sockets).toHaveLength(before + 1);
});

it("doesn't make someone wait for earlier trouble when they're back", async () => {
  const t = setUp();
  await t.open();
  // Several short looks, each lost while they were away.
  for (let i = 0; i < 6; i++) {
    t.see(false);
    t.last.shuts(1001);
    await settle(MINUTE);
    const before = t.sockets.length;
    t.see(true);
    await settle(2_001);
    expect(t.sockets).toHaveLength(before + 1);
  }

  // Nor after a long wait with it on screen, whether they look away and back or
  // the device is back online.
  for (const back of [
    () => (t.see(false), t.see(true)),
    () => t.network(true),
  ]) {
    for (let i = 0; i < 5; i++) {
      const before = t.sockets.length;
      t.last.shuts(1001);
      while (t.sockets.length === before) await settle(500);
      await settle(1);
    }
    const before = t.sockets.length;
    t.last.shuts(1001);
    await settle(3_000);
    expect(t.sockets).toHaveLength(before);
    back();
    await settle(1);
    expect(t.sockets, "not all in the same second").toHaveLength(before);
    await settle(2_000);
    expect(t.sockets).toHaveLength(before + 1);
  }
});

it("asks HQ for a token when the pass doesn't get in", async () => {
  const t = setUp();
  await t.open();
  t.world.service = "down";
  t.last.shuts(1001);
  await settle(1);
  expect(t.last.key).toBe("pass-1");
  t.world.service = "up";
  await settle(2_001);
  expect(t.last.key).toBe(tokens[ME]);
  expect(t.world.asked).toBe(2);
});

it("uses its pass again when HQ can't be reached", async () => {
  const t = setUp();
  const { connection } = await t.open();
  t.world.service = "down";
  t.world.hq = "fails";
  t.last.shuts(1001);
  await settle(1);
  t.world.service = "up";
  await settle(2_001);
  expect(connection.state).toEqual({ is: "open" });
  expect(t.last.key).toBe("pass-1");
});

it.each([
  ["the service is down", { service: "down" }],
  ["the service never answers", { service: "silent" }],
  ["HQ can't be reached", { hq: "fails" }],
  ["HQ never answers", { hq: "silent" }],
  ["HQ answers with an error", { hq: 500 }],
  ["HQ can't reach the service", { hq: 503 }],
  ["HQ answers with something unknown", { hq: 418 }],
] as const)("stops after 5 tokens in an hour when %s", async (_, trouble) => {
  const t = setUp();
  Object.assign(t.world, trouble);
  const { connection, states } = t.join();
  const waiting = write("one");
  connection.send(waiting);
  await settle(HOUR);
  expect(t.world.asked).toBe(5);
  expect(connection.state).toEqual({ is: "stopped" });
  expect(states).toEqual(["connecting", "reconnecting", "stopped"]);
  // Still taken, for when it's back.
  expect(connection.send(write("two"))).toBe("waiting");

  Object.assign(t.world, { hq: "gives", service: "up" });
  connection.retry();
  expect(connection.state).toEqual({ is: "reconnecting" });
  await settle(1);
  expect(connection.state).toEqual({ is: "open" });
  expect(texts(t.last)).toEqual(["one", "two"]);
});

it("starts over when the tab is opened again or the device is back online", async () => {
  const t = setUp();
  t.world.service = "down";
  const { connection } = t.join();
  await settle(HOUR);
  t.see(false);
  await settle(HOUR);
  expect(t.world.asked).toBe(5);
  t.see(true);
  await settle(HOUR);
  expect(t.world.asked).toBe(10);
  expect(connection.state).toEqual({ is: "stopped" });
  t.network(false);
  t.world.service = "up";
  t.network(true);
  await settle(2_001);
  expect(connection.state).toEqual({ is: "open" });
});

it("reconnects a hidden tab only once it's on screen", async () => {
  const t = setUp();
  const { connection } = await t.open();
  t.see(false);
  t.last.shuts(1001);
  await settle(HOUR);
  expect(t.sockets).toHaveLength(1);
  t.see(true);
  await settle(1);
  expect(t.sockets).toHaveLength(2);
  expect(connection.state).toEqual({ is: "open" });
});

it("goes by the browser for being offline", async () => {
  const t = setUp();
  const { connection } = await t.open();
  t.network(false);
  expect(connection.state).toEqual({ is: "offline" });
  expect(t.last.readyState).toBe(3);
  expect(connection.send(write("one"))).toBe("waiting");
  expect(connection.send(list())).toBe("not-sent");
  await settle(HOUR);
  expect(t.sockets).toHaveLength(1);
  t.network(true);
  await settle(1);
  // Everyone in the room can be back online in the same second.
  expect(t.sockets).toHaveLength(1);
  await settle(2_000);
  expect(texts(t.last)).toEqual(["one"]);
  expect(t.last.key).toBe("pass-1");
});

it("pings only while it's on screen, and takes no answer for a lost connection", async () => {
  const t = setUp();
  const { connection } = await t.open();
  const [socket] = t.sockets;
  await settle(45_000);
  expect(socket!.pings).toBe(1);
  await settle(20_000);
  t.see(false);
  await settle(10 * MINUTE);
  expect(socket!.pings).toBe(1);
  expect(connection.state).toEqual({ is: "open" });

  // Back on screen it asks at once, and this time nothing answers.
  socket!.answers = false;
  t.see(true);
  expect(socket!.pings).toBe(2);
  await settle(9_999);
  expect(t.sockets).toHaveLength(1);
  await settle(2);
  expect(socket!.readyState).toBe(3);
  expect(t.sockets).toHaveLength(2);
});

// ---- What the service closes it for ----

it("asks HQ again after 12 hours", async () => {
  const t = setUp();
  const { connection } = await t.open();
  t.last.shuts(CLOSED.signInAgain);
  await settle(1);
  expect(t.last.key).toBe(tokens[ME]);
  expect(connection.state).toEqual({ is: "open" });
});

it.each([CLOSED.tooFast, CLOSED.tooMany])(
  "stays away for a while after a close with %i",
  async (code) => {
    const t = setUp();
    await t.open();
    t.last.shuts(code);
    await settle(30_000);
    expect(t.sockets).toHaveLength(1);
    await settle(30_001);
    expect(t.sockets).toHaveLength(2);
  },
);

it("waits out the time after access ended, then asks HQ and comes back", async () => {
  const t = setUp();
  const { connection, states } = await t.open();
  t.last.says({ type: "ended", askAgainAt: later(5_001) });
  // Nothing new until HQ says they're still in.
  expect(connection.send(write("one"))).toBe("not-sent");
  await settle(5_000);
  expect(t.world.asked).toBe(1);
  await settle(2);
  expect(t.world.asked).toBe(2);
  expect(t.last.key).toBe(tokens[ME]);
  expect(states).toEqual(["connecting", "open", "reconnecting", "open"]);
});

it("doesn't wait long after access ended when the device's clock is wrong", async () => {
  const t = setUp();
  await t.open();
  t.last.says({ type: "ended", askAgainAt: later(3 * HOUR) });
  await settle(10_001);
  expect(t.world.asked).toBe(2);
});

it("stops, and says so, when HQ says they're signed out", async () => {
  const t = setUp();
  const onSignedOut = vi.fn();
  const onGone = vi.fn();
  const { connection } = await t.open({ onSignedOut, onGone });
  t.world.hq = 401;
  t.last.says({ type: "ended", askAgainAt: later(5_001) });
  await settle(5_002);
  expect(connection.state).toEqual({ is: "stopped" });
  expect(onSignedOut).toHaveBeenCalledOnce();
  expect(connection.send(write("one"))).toBe("not-sent");

  // Nothing but the member asking again starts it.
  t.see(false);
  t.see(true);
  t.network(false);
  t.network(true);
  await settle(HOUR);
  expect(t.world.asked).toBe(2);
  expect(connection.state).toEqual({ is: "stopped" });
  expect(onGone).not.toHaveBeenCalled();
  // What they typed got its half hour, and it has passed.
  expect(t.world.typed).toEqual([`limit ${ME}`, "drop expired"]);

  const second = vi.fn();
  t.join({ onSignedOut: second });
  await settle();
  expect(second).toHaveBeenCalledOnce();

  t.world.hq = "gives";
  connection.retry();
  await settle(1);
  expect(connection.state).toEqual({ is: "open" });
});

it("never takes a refused connection for being signed out", async () => {
  const t = setUp();
  const onSignedOut = vi.fn();
  t.world.service = "down";
  t.join({ onSignedOut });
  await settle(HOUR);
  expect(onSignedOut).not.toHaveBeenCalled();
});

it("asks once when they can't use Messages", async () => {
  const t = setUp();
  t.world.hq = 404;
  const { connection } = t.join();
  await settle(HOUR);
  expect(t.world.asked).toBe(1);
  expect(connection.state).toEqual({ is: "stopped" });
  expect(connection.send(write("one"))).toBe("not-sent");
});

it("waits while the service is paused, and comes back by itself", async () => {
  const t = setUp();
  const { connection } = await t.open();
  const until = later(3 * HOUR);
  t.last.says({ type: "paused", until });
  expect(connection.state).toEqual({ is: "paused", until });
  expect(connection.send(write("during"))).toBe("not-sent");
  t.see(false);
  t.see(true);
  t.network(false);
  t.network(true);
  connection.retry();
  await settle(3 * HOUR - 1_000);
  expect(t.sockets).toHaveLength(1);
  expect(connection.state).toEqual({ is: "paused", until });
  await settle(10_000);
  expect(connection.state).toEqual({ is: "open" });
  expect(t.world.asked).toBe(1);
});

it("takes a pause without a time to last until midnight UTC", async () => {
  vi.setSystemTime(Date.UTC(2026, 11, 23, 21, 30));
  const t = setUp();
  const { connection } = await t.open();
  t.last.shuts(CLOSED.paused);
  const until = Date.UTC(2026, 11, 24);
  expect(connection.state).toEqual({ is: "paused", until });
});

// ---- Someone else, or nobody ----

it("gives nothing of theirs to whoever signed in since", async () => {
  const t = setUp();
  const onGone = vi.fn();
  const { connection } = await t.open({ onGone });
  t.world.hq = "someone-else";
  t.last.shuts(CLOSED.signInAgain);
  expect(connection.send(write("private"))).toBe("waiting");
  await settle(HOUR);
  expect(t.sockets).toHaveLength(1);
  expect(onGone).toHaveBeenCalledExactlyOnceWith("someone-else");
  expect(t.world.typed).toEqual(["drop"]);
});

it("asks HQ who this is when the browser brings a page back", async () => {
  const t = setUp();
  await t.open();
  t.world.hq = 401;
  t.restored();
  await settle(1);
  expect(t.sockets).toHaveLength(1);
  expect(t.world.asked).toBe(2);
});

it.each([
  ["it's open", {}, 1],
  ["a retry is waiting", { service: "down" }, 1_000],
  ["a token is on its way", { hq: "silent" }, 1_000],
  ["the service hasn't answered", { service: "silent" }, 1_000],
] as const)(
  "never opens again after signing out while %s",
  async (_, trouble, ms) => {
    const t = setUp();
    Object.assign(t.world, trouble);
    const onGone = vi.fn();
    const { connection, events } = t.join({ onGone });
    connection.send(write("private"));
    await settle(ms);
    const { asked } = t.world;
    const { length } = t.sockets;

    t.signOut();
    t.signOut();
    expect(onGone).toHaveBeenCalledExactlyOnceWith("signed-out");
    Object.assign(t.world, { hq: "gives", service: "up" });
    connection.retry();
    t.see(false);
    t.see(true);
    t.network(false);
    t.network(true);
    t.restored();
    const again = vi.fn();
    t.join({ onGone: again });
    await settle(HOUR);
    expect(again).toHaveBeenCalledExactlyOnceWith("signed-out");
    expect(t.world.asked).toBe(asked);
    expect(t.sockets).toHaveLength(length);
    expect(t.sockets.every((socket) => socket.readyState === 3)).toBe(true);
    t.sockets.at(-1)?.says({ type: "done", requestId: ASKED });
    expect(events).toEqual([]);
    expect(connection.send(write("late"))).toBe("not-sent");
  },
);
