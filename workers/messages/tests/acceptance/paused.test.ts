// The service at Cloudflare's daily limit: what connected tabs, a member who
// connects, anyone asking for the status and HQ are told, how it comes back,
// and that no other error is ever taken for it. The limit is made to happen in
// two ways: the object's writes are refused, or the object can't be reached.
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  CLOSED,
  offerProtocols,
  status,
  STATUS_PATH,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  closeTabs,
  connect,
  HQ,
  inObject,
  memberState,
  person,
  putMember,
  request,
  savedWith,
  sendCommand,
  signed,
  tokenFor,
  upgrade,
  type Tab,
} from "./service.ts";
import {
  begin,
  clock,
  closedWith,
  end,
  MINUTE,
  newChat,
  say,
  SECOND,
  startClock,
  tick,
} from "./helpers.ts";

/**
 * Cloudflare's documentation gives no text for this error. This is the one in
 * two public reports, which say "duration". That rows written has the same
 * shape is assumed. Not measured yet.
 */
const limitError = (what: "duration" | "rows written" | "storage") =>
  `Exceeded allowed ${what} in Durable Objects free tier.`;

/** An error that isn't the limit, with a word to look for in what's logged. */
const OTHER = "made-up failure holding the word kumquat";

const DAY = 24 * 60 * MINUTE;
/** How long the status that was last found is given out again. */
const KEPT = 5 * MINUTE;
const nextReset = () => (Math.floor(Date.now() / DAY) + 1) * DAY;

let days = 0;
let restore: (() => void) | undefined;

beforeEach(async () => {
  await begin();
  startClock();
  // A day of its own for each test, so a pause one caused is over for the next.
  days += 3;
  clock(days * DAY);
});
afterEach(() => {
  restore?.();
  restore = undefined;
  vi.restoreAllMocks();
  end();
});

// ---- Causing it ----

const WRITES = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;

/** Every write the object tries from now on throws this. */
function refuseWrites(message: string): Promise<void> {
  return inObject((state) => {
    const sql = state.storage.sql;
    const exec = sql.exec;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...bindings: unknown[]) => {
        if (WRITES.test(query)) throw new Error(message);
        return exec.call(sql, query, ...bindings);
      },
    });
  });
}

const allowWrites = () =>
  inObject((state) => {
    Reflect.deleteProperty(state.storage.sql, "exec");
  });

/**
 * Every way the Worker calls the object throws this, as when it can't start.
 * They're replaced on the class: calls between Workers don't see a method set
 * on the object itself.
 */
function makeUnreachable(message: string): Promise<void> {
  return runInDurableObject(chapter(), (instance) => {
    const methods = Object.getPrototypeOf(instance) as Record<string, unknown>;
    const undo = ["call", "status", "fetch"].map((name) => {
      const had = Object.hasOwn(methods, name);
      const before = methods[name];
      methods[name] = () => Promise.reject(new Error(message));
      return () => {
        if (had) methods[name] = before;
        else delete methods[name];
      };
    });
    restore = () => undo.forEach((one) => one());
  });
}

async function world() {
  const ana = person("Made Up Ana");
  const ben = person("Made Up Ben");
  const chatId = await newChat([ana, ben]);
  return { ana, ben, chatId };
}
type World = Awaited<ReturnType<typeof world>>;

/** The two ways, each with how it starts and how the error goes away. */
const CAUSES: [string, (w: World) => Promise<void>, () => Promise<void>][] = [
  [
    "a write is refused",
    async ({ ana, chatId }) => {
      const tab = await connect(ana);
      await refuseWrites(limitError("rows written"));
      await tab.ask(sendCommand(chatId, "The write that is refused"));
    },
    allowWrites,
  ],
  [
    "the object can't be reached",
    async () => makeUnreachable(limitError("duration")),
    async () => restore?.(),
  ],
];

const statusNow = async () => {
  const response = await request("GET", STATUS_PATH);
  expect(response.status).toBe(200);
  return status.parse(await response.json());
};

const pausedEvents = (tab: Tab) =>
  tab.events.filter((event) => event.type === "paused");

describe("A write refused for the day's limit", () => {
  it("Confirm a write refused for the limit pauses every connected tab until 00:00 UTC, after telling the sender the message wasn't taken", async () => {
    const { ana, ben, chatId } = await world();
    const cal = person("Made Up Cal");
    await putMember(cal);
    const sender = await connect(ana);
    const others = [await connect(ana), await connect(ben), await connect(cal)];
    const reset = nextReset();
    await refuseWrites(limitError("rows written"));

    const command = sendCommand(chatId, "Past what the day allows");
    expect(await sender.ask(command)).toEqual({
      type: "refused",
      requestId: command.requestId,
      why: "paused",
      until: reset,
    });

    for (const tab of [sender, ...others]) {
      expect(await closedWith(tab, tab.who.name)).toBe(CLOSED.paused);
      expect(pausedEvents(tab), tab.who.name).toEqual([
        { type: "paused", until: reset },
      ]);
    }
    const types = sender.events.map((event) => event.type);
    expect(types.indexOf("refused")).toBeLessThan(types.indexOf("paused"));
    await allowWrites();
    expect(await savedWith(command.text)).toBe(0);
  });

  it("Confirm an alarm that fails for the limit pauses too, and what was due still happens after the reset", async () => {
    const { ana, ben, chatId } = await world();
    await say(await connect(ana), chatId, "Words due to be erased");
    closeTabs();
    // Over 12 months later, so erasing that message is due.
    clock((days + 367) * DAY);
    const tab = await connect(ben);
    const reset = nextReset();
    await refuseWrites(limitError("rows written"));

    expect(await runDurableObjectAlarm(chapter())).toBe(true);

    expect(await closedWith(tab, "the connected tab")).toBe(CLOSED.paused);
    expect(pausedEvents(tab)).toEqual([{ type: "paused", until: reset }]);
    expect(await statusNow()).toEqual({ ok: false, pausedUntil: reset });
    expect(await savedWith("Words due to be erased")).toBe(1);

    await allowWrites();
    vi.setSystemTime(reset + SECOND);
    for (let i = 0; i < 5; i += 1) {
      if ((await savedWith("Words due to be erased")) === 0) break;
      tick(MINUTE);
      expect(await runDurableObjectAlarm(chapter()), "an alarm is set").toBe(
        true,
      );
    }
    expect(await savedWith("Words due to be erased")).toBe(0);
  });
});

describe.each(CAUSES)("Paused because %s", (_, pause, errorGoes) => {
  it("Confirm a member who connects is told it's paused and until when, and a bad token is still refused", async () => {
    const w = await world();
    const reset = nextReset();
    await pause(w);

    const tab = await connect(w.ben);

    expect(await closedWith(tab, "the new connection")).toBe(CLOSED.paused);
    expect(pausedEvents(tab)).toEqual([{ type: "paused", until: reset }]);

    const bad = await upgrade(offerProtocols("made-up-nonsense"), HQ);
    expect(bad.status).toBe(401);
    expect(bad.webSocket).toBeNull();
    const elsewhere = await upgrade(
      offerProtocols(await tokenFor(w.ben)),
      "http://elsewhere.made-up.test",
    );
    expect(elsewhere.status).toBe(401);
  });

  it("Confirm the status says it's paused and until when", async () => {
    const w = await world();
    expect(await statusNow()).toEqual({ ok: true, pausedUntil: null });
    const reset = nextReset();

    await pause(w);
    tick(KEPT + SECOND);

    expect(await statusNow()).toEqual({ ok: false, pausedUntil: reset });
  });

  it.each(["connection", "call from HQ"])(
    "Confirm the status says it's paused as soon as a %s has been refused",
    async (refused) => {
      const w = await world();
      expect(await statusNow()).toEqual({ ok: true, pausedUntil: null });
      const reset = nextReset();
      await pause(w);

      if (refused === "connection") {
        await closedWith(await connect(w.ben), "the new connection");
      } else {
        const response = await signed(
          "PUT",
          callPath("member", w.ana.memberId),
          memberState(w.ana, { version: 2 }),
        );
        expect(response.status).toBe(503);
      }

      expect(await statusNow()).toEqual({ ok: false, pausedUntil: reset });
    },
  );

  it("Confirm HQ's signed calls are answered 503 with until when it's paused", async () => {
    const w = await world();
    const reset = nextReset();
    await pause(w);

    const response = await signed(
      "PUT",
      callPath("member", w.ana.memberId),
      memberState(w.ana, { version: 2 }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, pausedUntil: reset });
  });

  it("Confirm after 00:00 UTC, with the error gone, a member connects and sends without anyone doing anything", async () => {
    const w = await world();
    const reset = nextReset();
    await pause(w);
    expect(await statusNow()).toEqual({ ok: false, pausedUntil: reset });

    await errorGoes();
    // A pause that's known of holds until its end.
    tick(KEPT + SECOND);
    expect(await statusNow()).toEqual({ ok: false, pausedUntil: reset });
    vi.setSystemTime(reset + SECOND);

    const bens = await connect(w.ben);
    const tab = await connect(w.ana);
    const said = await say(tab, w.chatId, "Back again");
    await bens.next("message", (event) => event.item.id === said.id);
    expect(pausedEvents(tab)).toEqual([]);
    expect(await statusNow()).toEqual({ ok: true, pausedUntil: null });
  });
});

// ---- Asking for the status ----

/** Counts how often the object is asked for its status from now on. */
async function countStatusAsks(): Promise<() => number> {
  let asked = 0;
  await runInDurableObject(chapter(), (instance) => {
    const methods = Object.getPrototypeOf(instance) as {
      status: () => Promise<number | null>;
    };
    const before = methods.status;
    methods.status = function (this: unknown) {
      asked += 1;
      return before.call(this);
    };
    restore = () => {
      methods.status = before;
    };
  });
  return () => asked;
}

describe("The status", () => {
  it("Confirm many status requests in a row reach the object once, and again after 5 minutes", async () => {
    const asked = await countStatusAsks();

    for (let i = 0; i < 20; i += 1) {
      expect(await statusNow()).toEqual({ ok: true, pausedUntil: null });
    }
    tick(4 * MINUTE);
    await statusNow();
    expect(asked()).toBe(1);

    tick(MINUTE + SECOND);
    await statusNow();
    expect(asked()).toBe(2);
  });
});

// ---- Any other error ----

/** Everything logged from now on, errors' own words included. */
function watchLogs(): string[] {
  const lines: string[] = [];
  const word = (value: unknown) =>
    value instanceof Error
      ? `${value.name} ${value.message} ${value.stack}`
      : JSON.stringify(value);
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(word).join(" "));
    });
  }
  return lines;
}

/** A new connection is turned away, with nothing about a pause. */
async function expectTurnedAway(token: string) {
  const response = await upgrade(offerProtocols(token), HQ);
  expect(response.webSocket).toBeNull();
  expect(response.status).toBeGreaterThanOrEqual(500);
}

/** HQ's call fails, with nothing about a pause. */
async function expectCallFails(path: string, body: unknown) {
  const response = await signed("PUT", path, body);
  expect(response.status).toBe(503);
  expect(await response.text()).not.toMatch(/"pausedUntil":\s*\d/);
}

describe("Any other error", () => {
  it("Confirm a write that fails for another reason never says paused, and only the limit's error does", async () => {
    const { ana, ben, chatId } = await world();
    const sender = await connect(ana);
    const bens = await connect(ben);
    const logged = watchLogs();
    await refuseWrites(OTHER);

    const command = sendCommand(chatId, "This one fails");
    expect(await sender.ask(command)).toEqual({
      type: "refused",
      requestId: command.requestId,
      why: "failed",
    });
    await expectTurnedAway(await tokenFor(ben));
    await expectCallFails(
      callPath("member", ana.memberId),
      memberState(ana, { version: 2 }),
    );
    await bens.caughtUp();
    expect([sender.closed, bens.closed]).toEqual([null, null]);
    expect([...pausedEvents(sender), ...pausedEvents(bens)]).toEqual([]);
    expect(await statusNow()).toEqual({ ok: true, pausedUntil: null });
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join("\n")).not.toContain("kumquat");

    // The same place with the limit's error does pause.
    await allowWrites();
    await refuseWrites(limitError("rows written"));
    expect(
      await sender.ask(sendCommand(chatId, "This one is past the limit")),
    ).toMatchObject({ type: "refused", why: "paused" });
  });

  it("Confirm an object that can't be reached for another reason never says paused, and only the limit's error does", async () => {
    const { ana } = await world();
    const logged = watchLogs();
    await makeUnreachable(OTHER);

    await expectTurnedAway(await tokenFor(ana));
    await expectCallFails(
      callPath("member", ana.memberId),
      memberState(ana, { version: 2 }),
    );
    // Not up, when it can't be reached at all, and not paused either.
    expect(await statusNow()).toEqual({ ok: false, pausedUntil: null });
    expect(logged.join("\n")).not.toContain("kumquat");

    // The same places with the limit's error do pause.
    restore?.();
    await makeUnreachable(limitError("duration"));
    tick(KEPT + SECOND);
    expect(await statusNow()).toEqual({
      ok: false,
      pausedUntil: nextReset(),
    });
  });
});

/** A message is sent while every write throws this, and what's logged is kept. */
async function sendWhileWritesThrow(message: string) {
  const { ana, ben, chatId } = await world();
  const sender = await connect(ana);
  const other = await connect(ben);
  const logged = watchLogs();
  await refuseWrites(message);
  const answer = await sender.ask(sendCommand(chatId, "This one isn't taken"));
  return { ana, ben, sender, other, answer, logged };
}

describe("A full storage", () => {
  it("Confirm an error for full storage never says paused", async () => {
    const { ana, ben, sender, other, answer } = await sendWhileWritesThrow(
      limitError("storage"),
    );

    expect(answer).toMatchObject({ type: "refused", why: "failed" });
    await expectTurnedAway(await tokenFor(ben));
    await expectCallFails(
      callPath("member", ana.memberId),
      memberState(ana, { version: 2 }),
    );
    await other.caughtUp();
    expect([sender.closed, other.closed]).toEqual([null, null]);
    expect([...pausedEvents(sender), ...pausedEvents(other)]).toEqual([]);
    expect(await statusNow()).toEqual({ ok: true, pausedUntil: null });
  });
});

describe("What's logged of one of Cloudflare's limits", () => {
  it.each(["duration", "storage"] as const)(
    "Confirm the words of the %s limit's error are logged, so the real wording can be learned",
    async (what) => {
      const { logged } = await sendWhileWritesThrow(limitError(what));

      expect(logged.join("\n")).toContain(
        `Exceeded allowed ${what} in Durable Objects free tier`,
      );
    },
  );

  it("Confirm a word Cloudflare wouldn't use is left out of what's logged", async () => {
    const { logged } = await sendWhileWritesThrow(
      "Exceeded limit kumquat Quillon",
    );

    const all = logged.join("\n");
    expect(all).toContain("Exceeded limit …");
    expect(all).not.toContain("kumquat");
    expect(all).not.toContain("Quillon");
  });
});
