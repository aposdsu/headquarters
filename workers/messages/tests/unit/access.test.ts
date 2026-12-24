import {
  evictDurableObject,
  reset,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  callPath,
  CLOSED,
  offerProtocols,
  PING,
  PONG,
  readEvent,
  type CallBody,
  type CallName,
  type Command,
  type EventOf,
  type EventType,
} from "../../../../lib/messages/contract.ts";
import {
  signCall,
  signInAgainAt,
  signToken,
} from "../../../../lib/messages/sign.ts";
import type { Attached } from "../../src/connections.ts";

const SECRETS = { current: "made-up-secret-for-the-tests-only" };
const HQ = "http://hq.made-up.test";
const SERVICE = "http://messages.made-up.test";
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

// Checks run every 2 minutes on the clock, so every test starts a second after
// one. It's the next one, because an alarm set for the past goes off by itself.
let start: number;
beforeEach(async () => {
  await reset();
  start = (Math.floor(Date.now() / (2 * MINUTE)) + 1) * 2 * MINUTE + SECOND;
  vi.useFakeTimers({ now: start, toFake: ["Date"] });
});
const opened: WebSocket[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const socket of opened.splice(0)) socket.close(1000);
});

const object = () => env.CHAPTER.getByName("chapter");
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

const token = (memberId: string, at = Date.now()) =>
  signToken(SECRETS, { memberId, name: "Made Up Person", origin: HQ }, at);

const offer = (tokenOrPass: string) =>
  exports.default.fetch(`${SERVICE}/v1/connect`, {
    headers: {
      Upgrade: "websocket",
      Origin: HQ,
      "Sec-WebSocket-Protocol": offerProtocols(tokenOrPass).join(", "),
    },
  });

/** A tab, with all that arrives on it. */
async function connect(tokenOrPass: string, answersClose = true) {
  const response = await offer(tokenOrPass);
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const arrived: string[] = [];
  const tab = {
    socket,
    arrived,
    closed: null as number | null,
    async next<T extends EventType>(type: T): Promise<EventOf<T>> {
      return vi.waitFor(() => {
        for (const text of arrived) {
          const read = readEvent(text);
          if (read.ok && read.value.type === type)
            return read.value as EventOf<T>;
        }
        throw new Error(`No "${type}" arrived`);
      });
    },
    async closedWith(): Promise<number> {
      return vi.waitFor(() => {
        if (tab.closed === null) throw new Error("It isn't closed");
        return tab.closed;
      });
    },
    async show(visible: boolean, messages = false) {
      const requestId = crypto.randomUUID();
      const command: Command = {
        type: "visible",
        requestId,
        visible,
        messages,
      };
      socket.send(JSON.stringify(command));
      await vi.waitFor(() =>
        expect(arrived).toContain(JSON.stringify({ type: "done", requestId })),
      );
    },
    async ping() {
      const before = arrived.length;
      socket.send(PING);
      await vi.waitFor(() => expect(arrived.length).toBeGreaterThan(before));
      return arrived.at(-1);
    },
  };
  socket.addEventListener("message", ({ data }) => arrived.push(String(data)));
  socket.addEventListener("close", ({ code }) => (tab.closed = code));
  socket.accept({ allowHalfOpen: !answersClose });
  opened.push(socket);
  return tab;
}

async function call<N extends CallName>(
  name: N,
  body: CallBody<N>,
  id?: string,
) {
  const path = callPath(name, id);
  const method = id ? "PUT" : "POST";
  const text = JSON.stringify(body);
  const headers = await signCall(
    SECRETS,
    { method, path, body: text },
    Date.now(),
  );
  const response = await exports.default.fetch(SERVICE + path, {
    method,
    body: text,
    headers,
  });
  expect(response.status).toBe(200);
  return response.json();
}

const rows = (query: string) =>
  runInDurableObject(object(), (_, { storage }) =>
    storage.sql.exec(query).toArray(),
  );
/** What's noted for later, besides the daily erasing of old messages. */
const due = () =>
  rows(
    "SELECT at, kind FROM due WHERE kind NOT IN ('old-messages', 'count-files', 'old-link-pictures')",
  );
const attached = () =>
  runInDurableObject(object(), (_, ctx) =>
    ctx.getWebSockets().map((one) => one.deserializeAttachment() as Attached),
  );

/** Moves to when the next check is due, and runs it. */
async function nextCheck() {
  const [first] = (await due()) as { at: number }[];
  vi.setSystemTime(first.at);
  expect(await runDurableObjectAlarm(object())).toBe(true);
}

const member = () => crypto.randomUUID();

/** Someone HQ has said may use messages, which is what lets them in. */
async function allowed(id = member()): Promise<string> {
  const state = {
    version: 1,
    name: "Made Up Person",
    mayUse: true,
    maySend: true,
    showSeen: true,
    showOnline: true,
    blocked: [],
    devices: [],
    push: false,
  };
  await call("member", state, id);
  return id;
}

// ---- Passes and the 12 hours ----

it("gives a tab a pass that opens a connection, and never past 12 hours from the token", async () => {
  const first = await connect(await token(await allowed()));
  const pass = await first.next("pass");
  expect(pass.until).toBe(start + 12 * HOUR);

  wait(11 * HOUR);
  const second = await connect(pass.pass);
  const renewed = await second.next("pass");
  expect(renewed.until).toBe(start + 12 * HOUR);
  expect((await attached()).map((one) => one.signedInAt)).toEqual([
    start,
    start,
  ]);

  wait(HOUR + 1);
  expect((await offer(renewed.pass)).status).toBe(401);
});

it("closes a connection 12 hours after its token, though it opened later and the object slept", async () => {
  const id = await allowed();
  const { pass } = await (await connect(await token(id))).next("pass");
  wait(11 * HOUR);
  const late = await connect(pass);
  const other = await connect(await token(await allowed()));
  await evictDurableObject(object());
  vi.setSystemTime(start + 12 * HOUR);
  await runDurableObjectAlarm(object());
  expect(await late.closedWith()).toBe(CLOSED.signInAgain);
  await other.show(false);
  expect(other.closed).toBeNull();
});

// ---- Lost connections ----

it("answers a ping without waking, and goes by the last one", async () => {
  const tab = await connect(await token(await allowed()));
  // Said long ago, so only the ping can keep it open.
  wait(-HOUR);
  await tab.show(true);
  await evictDurableObject(object());
  expect(await tab.ping()).toBe(PONG);
  await expect(evictDurableObject(object()), "still asleep").rejects.toThrow(
    "not currently running",
  );
  const pinged = await runInDurableObject(object(), (_, ctx) =>
    // Cloudflare's own clock, whatever time the test says it is.
    ctx.getWebSocketAutoResponseTimestamp(ctx.getWebSockets()[0])!.getTime(),
  );
  const checkAt = (time: number) => {
    vi.setSystemTime(time);
    return runInDurableObject(object(), async (instance, { storage }) => {
      storage.sql.exec("UPDATE due SET at = 0");
      await instance.alarm();
    });
  };
  await checkAt(pinged + MINUTE);
  await tab.ping();
  expect(tab.closed).toBeNull();
  await checkAt(pinged + 2 * MINUTE);
  expect(await tab.closedWith()).toBe(1001);
});

it("closes a lost phone within 3 minutes, and counts it as gone though it never answers", async () => {
  const id = await allowed();
  const lost = await connect(await token(id), false);
  const [{ at }] = (await due()) as { at: number }[];
  // The longest it can take: a check comes just before a minute has passed.
  vi.setSystemTime(at - MINUTE);
  await lost.show(true);
  await nextCheck();
  expect(lost.closed).toBeNull();
  await nextCheck();
  expect(await lost.closedWith()).toBe(1001);
  expect(Date.now()).toBeLessThan(at + 2 * MINUTE + SECOND);
  await evictDurableObject(object());
  expect(await attached()).toHaveLength(1);
  const tabs = [];
  for (let n = 0; n < 10; n++) tabs.push(await connect(await token(id)));
  await tabs[9].show(false);
  expect(tabs.map((tab) => tab.closed)).toEqual(Array(10).fill(null));

  for (const tab of tabs) tab.socket.close(1000);
  await vi.waitFor(async () => expect(await attached()).toHaveLength(1));
  await nextCheck();
  expect(await due()).toEqual([]);
});

it("leaves a hidden tab open, and one that's just been shown", async () => {
  const hidden = await connect(await token(await allowed()));
  const shown = await connect(await token(await allowed()));
  for (let check = 0; check < 5; check++) await nextCheck();
  const [{ at }] = (await due()) as { at: number }[];
  vi.setSystemTime(at - 30 * SECOND);
  await shown.show(true);
  await evictDurableObject(object());
  await nextCheck();
  await hidden.show(false);
  expect([hidden.closed, shown.closed]).toEqual([null, null]);
});

it("notes one check however many connect, and none once nobody is there", async () => {
  const tabs = [
    await connect(await token(await allowed())),
    await connect(await token(await allowed())),
  ];
  wait(30 * SECOND);
  tabs.push(await connect(await token(await allowed())));
  expect(await due()).toHaveLength(1);
  await nextCheck();
  const [{ at }, ...more] = (await due()) as { at: number }[];
  expect(more).toEqual([]);
  expect(at).toBe(Date.now() + 2 * MINUTE);

  for (const tab of tabs) tab.socket.close(1000);
  await vi.waitFor(async () => expect(await attached()).toEqual([]));
  await nextCheck();
  expect(await due()).toEqual([]);
});

// ---- 10 connections ----

it("closes a member's oldest connection when they open an eleventh", async () => {
  const id = await allowed();
  const other = await connect(await token(await allowed()));
  const tabs = [];
  for (let n = 0; n < 11; n++) tabs.push(await connect(await token(id)));
  expect(await tabs[0].closedWith()).toBe(CLOSED.tooMany);
  await tabs[10].show(true);
  expect([other, ...tabs.slice(1)].map((tab) => tab.closed)).toEqual(
    Array(11).fill(null),
  );
});

// ---- Ending access ----

it("ends connections by when they signed in, and refuses the pass they renewed since", async () => {
  const id = await allowed();
  const before = await connect(await token(id));
  wait(5 * MINUTE);
  const endedAt = Date.now();
  wait(5 * MINUTE);
  const renewed = await connect((await before.next("pass")).pass);
  const { pass } = await renewed.next("pass");
  const after = await connect(await token(id));
  const other = await connect(await token(await allowed()));
  wait(MINUTE);
  await call("close", { memberIds: [id], endedAt });

  for (const tab of [before, renewed]) {
    expect((await tab.next("ended")).askAgainAt).toBe(signInAgainAt(endedAt));
    expect(await tab.closedWith()).toBe(CLOSED.ended);
  }
  await after.show(true);
  expect([after.closed, other.closed]).toEqual([null, null]);
  expect((await offer(pass)).status).toBe(401);
});

it("refuses a token from the 5 seconds after, of someone it never heard of, whichever call comes last", async () => {
  const id = member();
  await call("close", { memberIds: [id], endedAt: start });
  await call("close", { memberIds: [id], endedAt: start - HOUR });
  await allowed(id);
  wait(6 * SECOND);
  await evictDurableObject(object());
  expect((await offer(await token(id, start + 5 * SECOND))).status).toBe(401);
  await connect(await token(id, signInAgainAt(start)));
});

it("does nothing a closed connection still asks for", async () => {
  const tab = await connect(await token(await allowed()));
  await tab.next("pass");
  await runInDurableObject(object(), async (instance, ctx) => {
    const [connection] = ctx.getWebSockets();
    connection.close(CLOSED.ended);
    await instance.webSocketMessage(
      connection,
      JSON.stringify({
        type: "visible",
        requestId: crypto.randomUUID(),
        visible: true,
        messages: true,
      } satisfies Command),
    );
    expect(connection.deserializeAttachment()).toMatchObject({
      visible: false,
    });
  });
});

it("forgets when access ended once every sign-in from before then is too old", async () => {
  const [first, second] = [member(), member()];
  await call("close", { memberIds: [first], endedAt: start });
  wait(14 * HOUR);
  await call("close", { memberIds: [second], endedAt: Date.now() });
  expect(await rows("SELECT member_id FROM ended")).toEqual([
    { member_id: second },
  ]);
});

// ---- What a connection keeps, and what it costs ----

it("keeps whether a tab is on screen and shows Messages through a sleep, and writes no row for it", async () => {
  const tab = await connect(await token(await allowed()));
  const saved = await Promise.all([due(), rows("SELECT * FROM members")]);
  await tab.show(true, true);
  await tab.ping();
  await evictDurableObject(object());
  expect(await attached()).toMatchObject([
    { visible: true, messages: true, chatId: null },
  ]);
  expect(await Promise.all([due(), rows("SELECT * FROM members")])).toEqual(
    saved,
  );
});

// ---- The daily check ----

it("answers which chats to send again and which HQ doesn't have", async () => {
  const [same, older, gone, missing] = [member(), member(), member(), member()];
  await runInDurableObject(object(), (_, { storage }) => {
    for (const [id, version] of [
      [same, 3],
      [older, 3],
      [gone, 1],
    ] as const)
      storage.sql.exec(
        `INSERT INTO chats (id, version, kind, takes_messages, everyone, size)
         VALUES (?, ?, 'group', 1, 0, 0)`,
        id,
        version,
      );
  });
  expect(
    await call("versions", {
      chats: [
        { id: same, version: 3 },
        { id: older, version: 4 },
        { id: missing, version: 0 },
      ],
    }),
  ).toEqual({ send: [older, missing], unknown: [gone] });
});

// ---- Failures ----

it("answers a failure without throwing it or logging its message, and tries the alarm again", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await connect(await token(await allowed()));
    await runInDurableObject(object(), (_, { storage }) => {
      storage.sql.exec("DROP TABLE ended; DROP TABLE due");
    });
    expect((await offer(await token(await allowed()))).status).toBe(503);
    await runInDurableObject(object(), async (instance, { storage }) => {
      await storage.deleteAlarm();
      await instance.alarm();
      expect(await storage.getAlarm()).toBe(Date.now() + MINUTE);
    });
    expect(errors).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(errors.mock.calls)).not.toContain("no such table");
  } finally {
    errors.mockRestore();
  }
});
