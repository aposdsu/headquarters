// How long a connection lasts: passes, the 12 hours since HQ's token, access
// that ends, lost phones, pings and how many tabs a member can have open.
import { evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED, PING, PONG } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  alarm,
  begin,
  clock,
  closedWith,
  connectWith,
  end,
  endAccess,
  expectRefused,
  HOUR,
  list,
  MINUTE,
  newChat,
  passOf,
  plain,
  say,
  SECOND,
  startClock,
  startClockNow,
  tick,
  until,
} from "./helpers.ts";

// Longer than the waits inside a test, so a failure says what never happened.
vi.setConfig({ testTimeout: 30_000 });
beforeEach(begin);
afterEach(end);

/** Three members who share a chat. */
async function members(): Promise<[Person, Person, Person]> {
  const people = [
    person("Made Up Ana"),
    person("Made Up Ben"),
    person("Made Up Cam"),
  ] as const;
  await newChat([...people]);
  return [...people];
}

/** The connection is still there and still answers. */
async function stillOpen(tab: Tab, what: string): Promise<void> {
  await tab.caughtUp();
  expect(tab.closed, what).toBeNull();
}

/** Told that access ended, then closed for it. */
async function ended(tab: Tab, endedAt: number, what: string) {
  const told = await tab.next("ended");
  // A token made in the 5 seconds after is refused too.
  expect(told.askAgainAt, what).toBeGreaterThan(endedAt + 5 * SECOND);
  expect(told.askAgainAt, what).toBeLessThanOrEqual(endedAt + 6 * SECOND);
  expect(await closedWith(tab, what), what).toBe(CLOSED.ended);
  return told;
}

describe("Access that ended", () => {
  it("Confirm a token or pass from before the end of access or the 5 seconds after is refused and its connections closed, and a later one stays open", async () => {
    const T = startClock();
    const [ana, ben, cam] = await members();
    const unseen = person("Made Up Never Seen");

    clock(-SECOND);
    const before = await connect(ana);
    const benBefore = await connect(ben);
    const untouched = await connect(cam);
    const passBefore = (await passOf(before)).pass;
    clock(4 * SECOND);
    const justAfter = await connect(ana);
    const passJustAfter = (await passOf(justAfter)).pass;
    clock(6 * SECOND);
    const later = await connect(ana);
    const passLater = (await passOf(later)).pass;

    clock(7 * SECOND);
    await endAccess([ana, ben, unseen], T);

    await ended(before, T, "from before");
    await ended(benBefore, T, "another member named in the call");
    await ended(justAfter, T, "from 4 seconds after");
    await stillOpen(later, "from 6 seconds after");
    await stillOpen(untouched, "a member the call doesn't name");
    expect(later.events.filter((e) => e.type === "ended")).toEqual([]);

    for (const [what, at] of [
      ["a token from before", -SECOND],
      ["a token from that moment", 0],
      ["a token from 5 seconds after", 5 * SECOND],
    ] as const) {
      await expectRefused(await tokenFor(ana, undefined, T + at), what);
    }
    await expectRefused(
      await tokenFor(unseen, undefined, T - SECOND),
      "a member who had never connected",
    );
    await expectRefused(passBefore, "a pass that goes back to before");
    await expectRefused(passJustAfter, "a pass that goes back to 4s after");

    const fresh = await connectWith(
      ana,
      await tokenFor(ana, undefined, T + 5 * SECOND + 1),
    );
    await stillOpen(fresh, "a token from just past 5 seconds");
    await stillOpen(await connectWith(ana, passLater), "a later pass");
  });

  it("Confirm when two calls saying access ended arrive in the wrong order, the later time is kept", async () => {
    const T = startClock();
    const [ana] = await members();

    clock(20 * SECOND);
    const between = await connect(ana);
    const token = await tokenFor(ana);
    const pass = (await passOf(between)).pass;
    clock(36 * SECOND);
    const newest = await connect(ana);

    clock(40 * SECOND);
    await endAccess([ana], T + 30 * SECOND);
    await endAccess([ana], T);

    expect(await closedWith(between, "the older session")).toBe(CLOSED.ended);
    await stillOpen(newest, "a session from after the later time");
    await expectRefused(token, "a token between the two times");
    await expectRefused(pass, "a pass between the two times");

    // It's saved, not only held while the object is awake.
    await evictDurableObject(chapter());
    await expectRefused(token, "the same token after a sleep");
    await expectRefused(pass, "the same pass after a sleep");
    await stillOpen(await connect(ana), "a token made now");
  });

  it("Confirm a pass renewed between the time access ended and the call saying so is closed and refused", async () => {
    // The session ends at 12:00, the tab renews at 12:05, the call is 12:10.
    const noon = startClock();
    const [ana] = await members();
    clock(-MINUTE);
    const first = await connect(ana);
    const firstPass = (await passOf(first)).pass;
    clock(5 * MINUTE);
    first.socket.close(1000);
    const renewed = await connectWith(ana, firstPass);
    const renewedPass = (await passOf(renewed)).pass;

    clock(10 * MINUTE);
    await endAccess([ana], noon);

    await ended(renewed, noon, "the connection opened at 12:05");
    await expectRefused(renewedPass, "the pass from 12:05");
    await expectRefused(firstPass, "the pass from 11:59");
  });

  it("Confirm a browser that's still signed in is told access ended and gets back in with a token made after that", async () => {
    const T = startClock();
    const [ana, ben] = await members();
    const chatId = await newChat([ana, ben]);
    clock(-MINUTE);
    const tab = await connect(ana);

    clock(0);
    await endAccess([ana], T);
    const told = await ended(tab, T, "the signed-in browser");

    clock(told.askAgainAt - T);
    const back = await connect(ana);
    await stillOpen(back, "with its new token");
    await say(back, chatId, "I'm back in");
    const pass = (await passOf(back)).pass;
    await stillOpen(await connectWith(ana, pass), "and with its new pass");
  });
});

describe("A pass", () => {
  it("Confirm a pass reconnects without HQ for 12 hours from HQ's token, however often it's used, and no longer", async () => {
    const T = startClock();
    const [ana] = await members();
    let tab = await connect(ana);
    let pass = await passOf(tab);
    const passes = [pass.pass];
    expect(pass.until).toBe(T + 12 * HOUR);

    // Long after the token's 60 seconds: only the pass can let it in.
    for (const at of [2 * MINUTE, 4 * HOUR, 8 * HOUR, 12 * HOUR - SECOND]) {
      clock(at);
      tab.socket.close(1000);
      tab = await connectWith(ana, pass.pass);
      await list(tab);
      pass = await passOf(tab);
      passes.push(pass.pass);
      expect(pass.until, "reconnecting never stretches it").toBe(T + 12 * HOUR);
    }

    clock(12 * HOUR + SECOND);
    for (const [i, one] of passes.entries()) {
      await expectRefused(one, `pass ${i}, 12 hours after the token`);
    }
    const fresh = await passOf(await connect(ana));
    expect(fresh.until).toBe(Date.now() + 12 * HOUR);
  });

  for (const slept of [false, true]) {
    it(`Confirm a connection is closed by the alarm once its token is 12 hours old${slept ? ", though the object slept and woke in between" : ""}`, async () => {
      startClock();
      const [ana, ben] = await members();
      const original = await connect(ana);
      const pass = (await passOf(original)).pass;

      // Reconnected by pass half a minute before the 12 hours are up, so only
      // the token's age can be why it's closed.
      clock(12 * HOUR - 30 * SECOND);
      const renewed = await connectWith(ana, pass);
      const renewedPass = (await passOf(renewed)).pass;
      const other = await connect(ben);
      if (slept) await evictDurableObject(chapter());

      clock(12 * HOUR + 10 * SECOND);
      await alarm();

      expect(await closedWith(renewed, "12 hours after its token")).toBe(
        CLOSED.signInAgain,
      );
      await closedWith(original, "the first connection");
      await stillOpen(other, "one with a newer token");

      // A tab that can ask HQ is back at once; one that can't stays out.
      await expectRefused(pass, "the first pass");
      await expectRefused(renewedPass, "the renewed pass");
      await stillOpen(await connect(ana), "with a new token");
    });
  }
});

describe("A lost connection", () => {
  it("Confirm the connection of a phone that lost its signal is closed once 3 minutes pass", async () => {
    // From the real time: the runtime stamps each ping with its own clock.
    startClockNow();
    const [ana, ben] = await members();
    const phone = await plain(await tokenFor(ana));
    phone.socket.send(
      JSON.stringify({
        type: "visible",
        requestId: uuid(),
        visible: true,
        messages: true,
      }),
    );
    phone.socket.send(PING);
    await until(() => phone.heard.includes(PONG), "the ping is answered");

    // Heard from 40 seconds ago: a ping is due every 45, so it isn't lost.
    tick(40 * SECOND);
    await alarm();
    const probe = await connect(ben);
    await probe.caughtUp();
    expect(phone.closed).toBeNull();

    tick(2 * MINUTE + 21 * SECOND);
    const present = await connect(ben);
    await alarm();

    await until(() => phone.closed !== null, "the lost phone is closed");
    await stillOpen(present, "a tab that has just connected");
  });

  it("Confirm ping is answered with pong without waking the object", async () => {
    const [ana] = await members();
    const tab = await plain(await tokenFor(ana));
    await evictDurableObject(chapter());

    tab.socket.send(PING);
    await until(() => tab.heard.includes(PONG), "the ping is answered pong");

    // The runtime stamps a connection only when it answered the ping itself,
    // which is what leaves the object asleep.
    const stamped = await inObject((state) =>
      state
        .getWebSockets()
        .map((one) => state.getWebSocketAutoResponseTimestamp(one) !== null),
    );
    expect(stamped).toEqual([true]);
  });
});

describe("A member's connections", () => {
  it("Confirm a member has at most 10 connections and the oldest is closed for a new one", async () => {
    startClock();
    const [ana, ben] = await members();
    const other = await connect(ben);
    const tabs: Tab[] = [];
    for (let i = 0; i < 10; i += 1) {
      tick();
      tabs.push(await connect(ana));
    }
    for (const [i, tab] of tabs.entries()) await stillOpen(tab, `tab ${i}`);

    tick();
    tabs.push(await connect(ana));
    expect(await closedWith(tabs[0], "the oldest tab")).toBe(CLOSED.tooMany);
    tick();
    // One that comes back with a pass counts like any other.
    tabs.push(await connectWith(ana, (await passOf(tabs[10])).pass));
    expect(await closedWith(tabs[1], "the next oldest")).toBe(CLOSED.tooMany);

    for (const [i, tab] of tabs.slice(2).entries()) {
      await stillOpen(tab, `tab ${i + 2}`);
    }
    await stillOpen(other, "another member's");
    expect(other.closed).toBeNull();
  });
});
