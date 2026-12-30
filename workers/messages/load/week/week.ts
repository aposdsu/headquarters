// A made-up chapter's week. About 150 members, the chapter's largest year, in some 35 chats live through a
// normal busy day, a day with all kinds of trouble, the day's limit and the day
// after, a few quiet days, and a day when everyone is active. The clock is moved
// on in between, so it takes minutes.
//
// The seed sets who does what and when. How fast this computer answers isn't in
// it, so two runs with one seed do the same things, and not to the millisecond.

import { setTimeout as wait } from "node:timers/promises";
import { people, type Person } from "../people.ts";
import type { Service } from "../service.ts";
import type { Usage } from "../usage.ts";
import { Device, until } from "./device.ts";
import type { Day, Happening, Pause, Twins, Typed, Week } from "./judge.ts";
import { ChapterRecord } from "./record.ts";
import { Timers } from "./time.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MEMBERS = 150;
/** Someone's day: what the plan says 100 people do on a busy one. */
const MESSAGES_EACH = 16;
const CONNECTIONS_EACH = 15;
const AWAKE = 14 * HOUR;
/** A look at a phone opens this many chats, one in three times the big one. */
const OPENED = 2;
/** Of all that's written, what goes to the big chat. */
const BIG_SHARE = 1 / 16;
/** The service looks for lost phones this often, at 3 rows each time. */
const CHECK_EVERY = 2 * MINUTE;
/**
 * Rows a day for each active member that the service doesn't write yet, from the
 * plan: pushes, when each was last pushed, messages turning 12 months old,
 * reactions and votes, files and links.
 */
const PLANNED_EACH = 32 + 8 + 39 + 5 + 3;
/** The longest one thing it's sent keeps the service busy, and its memory in GB. */
const BUSY_SECONDS = 0.1;
const MEMORY = 0.128;

export async function liveThrough(
  service: Service,
  seed: number,
  short: boolean,
  say: (words: string) => void,
): Promise<Week> {
  say(`Seed ${seed}.`);
  const random = seeded(seed);
  const upTo = (n: number) => Math.floor(random() * n);
  const pick = <T>(all: readonly T[]) => all[upTo(all.length)]!;
  const record = new ChapterRecord(service);
  const timers = new Timers(service.now);
  const problems: string[] = [];
  const problem = (words: string) => {
    problems.push(words);
    if (problems.length <= 20) say(`Problem: ${words}`);
  };
  const happened = { ...NOTHING_YET };
  const did = (what: Happening) => void (happened[what] += 1);
  let calls = 0;
  const call = service.call.bind(service);
  service.call = async (...args) => {
    calls += 1;
    await call(...args);
  };
  const moveOn = async (ms: number) => {
    await service.moveOn(ms);
    timers.moved();
    await wait(50);
  };

  // ---- The chapter ----

  const members = people(short ? 120 : MEMBERS);
  for (const who of members) await record.join(who);
  const some = (count: number, from = 0) =>
    Array.from(
      { length: Math.min(count, members.length) },
      (_, i) => members[(from + i) % members.length]!,
    );
  const big = await record.start("chapter", members, { everyone: true });
  for (let i = 0; i < 4; i += 1)
    // Overlapping crowds of different sizes.
    await record.start("event", some(100 - i * 15, 50 + i * 25));
  for (let i = 0; i < 12; i += 1)
    await record.start("group", some(3 + upTo(28), upTo(members.length)));
  for (let i = 0; i < 18; i += 1) {
    const at = upTo(members.length);
    await record.start("direct", some(2, at));
  }
  // The people trouble finds, each with chats of their own.
  const cast = some(12, 40);
  const [ann, ben, cat, dan, eve, fay] = cast as [
    Person,
    Person,
    Person,
    Person,
    Person,
    Person,
  ];
  const [blocked, other, blocker, off, witness] = some(5, 60) as [
    Person,
    Person,
    Person,
    Person,
    Person,
  ];
  const crew = await record.start("group", cast);

  // ---- Their devices ----

  const devices = new Map<string, Device>();
  const isWritten = new Set<string>();
  const watch = (device: Device) => {
    const { memberId } = device.who;
    device.onSaved = ({ id, chatId, n, at, from }) => {
      if (isWritten.has(id)) record.saved({ id, chatId, n, at, by: from });
      else problem(`${id} was written by nobody here, in ${chatId}`);
    };
    device.onRead = (chatId, to) => record.hasRead(memberId, chatId, to);
    devices.set(device.id, device);
    return device;
  };
  /** One they're signed in on, or a new one. */
  const deviceOf = (who: Person, name?: string) => {
    const theirs = [...devices.values()].filter((one) => one.who === who);
    const there = theirs.find(
      ({ id, isSignedIn }) =>
        isSignedIn && (!name || id === `${who.name}, ${name}`),
    );
    if (there) return there;
    const id = `${who.name}, ${name ?? `phone ${theirs.length + 1}`}`;
    return watch(new Device(service, timers, random, who, id));
  };
  const write = (device: Device, chatId: string, words = "Made-up words") => {
    const id = device.write(chatId, `${words}, ${isWritten.size}.`);
    isWritten.add(id);
    return id;
  };
  /** Waits for it, and notes how it was when it never came. */
  const comes = (device: Device, what: string, holds: () => boolean) =>
    until(holds, what, 40_000).catch(() =>
      problem(`${device.id} didn't ${what}: ${device.how()}`),
    );
  const isOpen = (device: Device) =>
    comes(device, "connect", () => device.model.state.connection.is === "open");
  const settled = (some: Iterable<Device>) =>
    Promise.all(
      [...some].map((device) => comes(device, "settle", device.isSettled)),
    );
  const usage = async () =>
    (await service.ask({ do: "usage" })).answer as Usage;

  // ---- A day ----

  const days: Day[] = [];
  const live = async (name: string, held: boolean, active: number) => {
    let last = await usage();
    const used = { read: 0, wrote: 0, names: 0, unread: 0, upTo100: 0 };
    let restarts = 0;
    // The service counts in its memory, which it loses when it sleeps or stops,
    // so it's asked after each part of the day.
    const count = async () => {
      const now = await usage();
      const isNew = now.started !== last.started;
      if (isNew) restarts += 1;
      const since = (of: Exclude<keyof Usage, "started">) =>
        now[of] - (isNew ? 0 : last[of]);
      used.read += since("rowsRead");
      used.wrote += since("rowsWritten") + since("alarms");
      used.names += since("names");
      used.unread += since("unread");
      used.upTo100 += since("unreadTo100");
      last = now;
    };
    const callsBefore = calls;
    const total = (of: "connections" | "sent") =>
      [...devices.values()].reduce((sum, { used }) => sum + used[of], 0);
    const [connectionsBefore, sentBefore] = [
      total("connections"),
      total("sent"),
    ];
    const slots = short ? 16 : 40;
    const awake = record.who().slice(0, active);
    const looks = CONNECTIONS_EACH * active;
    const messages = MESSAGES_EACH * active;
    let written = 0;
    let turn = 0;
    for (let slot = 1; slot <= slots; slot += 1) {
      const here = Array.from(
        { length: Math.round((looks * slot) / slots) - turn },
        () => awake[turn++ % awake.length]!,
      );
      const share = Math.round((messages * slot) / slots) - written;
      written += share;
      // Who writes, and where: one in sixteen to the big chat, as in the plan.
      const theirs = here.map(({ memberId }) => record.chatsOf(memberId));
      const inBig = theirs.filter((chats) => chats.includes(big));
      const inOthers = theirs.filter((chats) => chats.some((id) => id !== big));
      const toWrite = new Map(theirs.map((chats) => [chats, [] as string[]]));
      for (let i = 0; i < share; i += 1) {
        const toBig = random() < BIG_SHARE;
        const chats = pick(toBig ? inBig : inOthers);
        toWrite
          .get(chats)!
          .push(toBig ? big : pick(chats.filter((id) => id !== big)));
      }
      await Promise.all(
        here.map(async (who, i) => {
          const chats = theirs[i]!;
          const writes = toWrite.get(chats)!;
          const others = chats.filter((id) => id !== big);
          const toOpen = new Set(writes);
          while (toOpen.size < Math.min(OPENED, chats.length))
            toOpen.add(
              chats.includes(big) && (!others.length || random() < 1 / 3)
                ? big
                : pick(others),
            );
          await wait(random() * 1_500);
          const device = deviceOf(who);
          if (!device.isVisible) device.wake();
          await isOpen(device);
          for (const chatId of toOpen) {
            device.open(chatId);
            await wait(150);
            for (const to of writes) if (to === chatId) write(device, chatId);
            await wait(500);
          }
          await settled([device]);
        }),
      );
      for (const who of here) {
        const device = deviceOf(who);
        if (!device.isVisible) continue;
        await device.settleReads();
        device.open(null);
        device.sleep();
      }
      await count();
      await moveOn(AWAKE / slots);
    }
    await count();
    const connected = total("connections") - connectionsBefore;
    const sent = total("sent") - sentBefore;
    const called = calls - callsBefore;
    // The clock jumped over most of these, which a real day has.
    const checks = AWAKE / CHECK_EVERY;
    const requests = connected + called + checks + sent / 20;
    const { read, wrote, names, unread, upTo100 } = used;
    const uses = {
      "requests to the Worker": { used: connected + called, limit: 100_000 },
      "requests to the object": { used: Math.round(requests), limit: 100_000 },
      "rows read": { used: read, limit: 5_000_000 },
      "rows written": {
        used: wrote + 3 * checks + PLANNED_EACH * active,
        limit: 100_000,
      },
      "run time": {
        used: Math.round((connected + called + sent) * BUSY_SECONDS * MEMORY),
        limit: 13_000,
      },
    };
    days.push({ name, held, members: active, messages: written, uses });
    const share = (rows: number) =>
      `${rows} (${((rows / 5_000_000) * 100).toFixed(1)}%)`;
    say(
      `${name}: ${active} active, ${written} messages, ${connected} connections. Rows read ${share(read)}: ${names} for names, ${unread} to count what's unread. Without the names ${share(read - names)}, and with counting up to 100 as well ${share(read - names - unread + upTo100)}. Rows written ${wrote}, and ${3 * checks + PLANNED_EACH * active} more a real day has. The service lost its count ${restarts} times.`,
    );
  };

  // ---- Twins ----

  const twins = async (): Promise<Twins> => {
    const made = { blocked: [] as string[], other: [] as string[] };
    const pairs = [
      { who: blocked, with: blocker, out: made.blocked },
      { who: other, with: off, out: made.other },
    ];
    const chats: { direct: string; group: string }[] = [];
    for (const pair of pairs)
      chats.push({
        direct: await record.start("direct", [pair.who, pair.with]),
        group: await record.start("group", [pair.who, blocker, witness]),
      });
    const theirs = [deviceOf(blocker), deviceOf(witness)] as const;
    const mine = pairs.map(({ who }) => deviceOf(who));
    // The friend who turns Messages off is as much on as the one who blocks.
    const friend = deviceOf(off);
    await Promise.all([...theirs, friend, ...mine].map(isOpen));
    for (const [i, device] of mine.entries()) {
      write(device, chats[i]!.direct, "Before");
      write(device, chats[i]!.group, "Before");
      await settled([device]);
    }
    await wait(500);
    // One is blocked. The other's friend has Messages turned off, which is what
    // being blocked should look like.
    for (const device of mine) device.keepsHeard = true;
    await record.block(blocker.memberId, blocked.memberId);
    did("blocked while writing");
    await record.turnOff(off.memberId);
    // The app signs out whoever can no longer use Messages.
    friend.signOut();
    await wait(500);
    const inForce = () =>
      theirs[0].model.state.you?.blocked.includes(blocked.memberId) ?? false;
    const wrote: { id: string; inForce: boolean }[] = [];
    for (const [i, device] of mine.entries()) {
      const { direct, group } = chats[i]!;
      device.open(direct);
      await wait(200);
      for (const chatId of [direct, group]) {
        wrote.push({ id: write(device, chatId, "After"), inForce: inForce() });
        await settled([device]);
      }
      device.open(group);
      await wait(200);
      for (const one of theirs) {
        write(one, group, "After");
        await settled([one]);
      }
      await wait(900);
      device.keepsHeard = false;
      const { who, with: friend } = pairs[i]!;
      const roles = {
        [direct]: { [who.memberId]: "me", [friend.memberId]: "friend" },
        [group]: {
          [who.memberId]: "me",
          [blocker.memberId]: "one",
          [witness.memberId]: "two",
        },
      };
      pairs[i]!.out.push(
        ...withoutNames(
          device,
          roles,
          { [direct]: "one-to-one", [group]: "group" },
          // Whoever is hidden from someone goes offline for them with the same
          // words as someone who closed HQ, which is what the one whose
          // Messages is off does too, so neither says who is blocked. Both are
          // left out of both twins, which may share chats with either.
          [blocker.memberId, off.memberId],
        ),
      );
    }
    made.blocked.forEach((one, i) => {
      const two = made.other[i] ?? "";
      const at = [...one].findIndex((letter, j) => letter !== two[j]);
      if (at >= 0)
        say(
          `Twins, place ${i}: ...${one.slice(Math.max(0, at - 60), at + 60)}... and ...${two.slice(Math.max(0, at - 60), at + 60)}...`,
        );
    });
    return { ...made, meant: [], wrote };
  };

  // ---- Trouble ----

  const trouble = async () => {
    const all = cast.map((who) => deviceOf(who));
    for (const device of all) if (!device.isVisible) device.wake();
    await Promise.all(all.map(isOpen));
    for (const device of all) device.open(crew);
    await wait(500);
    const of = (who: Person) => deviceOf(who);

    write(of(ann), crew, "One, on its way when the connection breaks");
    of(ann).cut();
    write(of(ann), crew, "Two, written while there is none");
    write(of(ann), crew, "Three, the same");
    did("lost connection while sending");
    did("more written while it was down");

    of(ben).slowMs = 800;
    write(of(ben), crew, "Slowly");
    write(of(cat), crew, "Slowly, to someone slow");
    did("slow network");

    of(cat).model.sendAgain(write(of(cat), crew, "Twice"));
    did("sent twice");

    const tab = deviceOf(dan, "second tab");
    const laptop = deviceOf(dan, "laptop");
    await Promise.all([tab, laptop].map(isOpen));
    did("two tabs");
    tab.open(crew);
    write(tab, crew, "From the second tab");
    await settled([tab]);
    write(of(dan), crew, "Just before signing out");
    of(dan).signOut();
    tab.signOut();
    did("signed out in one tab");
    write(laptop, crew, "Still here");

    write(of(eve), crew, "While being removed");
    await record.take(crew, eve.memberId, "removed");
    write(of(eve), crew, "After being removed");
    did("removed while writing");
    write(of(fay), crew, "Eve doesn't get this");
    await settled([of(fay)]);
    await moveOn(1_000);
    await record.add(crew, eve);
    write(of(fay), crew, "Eve gets this");
    did("came back to a chat");

    const gone = cast[6]!;
    write(of(gone), crew, "While their account is deleted");
    of(gone).signOut();
    await record.deleteAccount(gone.memberId);
    did("account deleted while writing");
    of(ben).slowMs = 0;
  };

  /** Anything can happen to anyone, by the seed. */
  const anything = async (times: number) => {
    const about = record
      .who()
      .filter(({ memberId }) => record.isIn(memberId, crew));
    for (let i = 0; i < times; i += 1) {
      const device = deviceOf(pick(about));
      if (!device.isSignedIn) continue;
      const chatId = pick(record.chatsOf(device.who.memberId));
      switch (upTo(7)) {
        case 0:
          write(device, chatId);
          device.cut();
          write(device, chatId);
          break;
        case 1:
          device.offline();
          write(device, chatId);
          await wait(200);
          device.online();
          break;
        case 2:
          device.slowMs = 100 * upTo(8);
          break;
        case 3:
          device.sleep({ dead: random() < 0.5 });
          await wait(100);
          device.wake();
          break;
        case 4:
          device.open(chatId);
          break;
        case 5:
          device.model.sendAgain(write(device, chatId));
          break;
        case 6:
          write(device, chatId);
          await moveOn(20_000);
          break;
      }
      await wait(random() * 150);
    }
    for (const who of about) deviceOf(who).slowMs = 0;
  };

  const tryAgain = async () => {
    for (const device of devices.values()) {
      if (!device.isSignedIn) continue;
      if (!device.isVisible) device.wake();
      const { connection } = device.model.state;
      if (connection.is === "stopped") device.model.reconnect();
    }
    // Phones that went dead find out once their ping isn't answered.
    for (let i = 0; i < 4; i += 1) await moveOn(15_000);
    const on = [...devices.values()].filter((device) => device.isSignedIn);
    await settled(on);
    for (const device of on) await device.settleReads();
  };

  // ---- The limit ----

  const reachLimit = async (): Promise<Pause> => {
    const on = record
      .who()
      .slice(80, short ? 90 : 120)
      .map((who) => deviceOf(who));
    for (const device of on) if (!device.isVisible) device.wake();
    await Promise.all(on.map(isOpen));
    const reset = new Date(service.now()).setUTCHours(24, 0, 0, 0);
    await service.ask({ do: "pause", until: reset });
    did("daily limit reached");
    await wait(1_000);
    const said = on.filter(({ model: { state } }) => {
      const { connection } = state;
      return connection.is === "paused" && connection.until === reset;
    }).length;
    const writers = on.filter((_, i) => i % 3 === 0);
    const typed = writers.map((device) =>
      write(device, pick(record.chatsOf(device.who.memberId)), "While paused"),
    );
    const isKept = (id: string, i: number) =>
      writers[i]!.model.state.unsent.some((one) => one.id === id);
    await moveOn(reset - service.now() - MINUTE);
    const kept = typed.filter(isKept);
    if (on.some(({ model }) => model.state.connection.is !== "paused"))
      problem("a tab stopped waiting before the day was over");
    await moveOn(2 * MINUTE);
    await Promise.allSettled(on.map(isOpen));
    did("the day after the limit");
    const back = on.filter(
      ({ model }) => model.state.connection.is === "open",
    ).length;
    typed.forEach((id, i) => writers[i]!.model.sendAgain(id));
    await settled(writers);
    return {
      devices: on.length,
      said,
      typed,
      kept,
      sentAfter: typed.filter(record.isSaved),
      back,
    };
  };

  // ---- The week ----

  const pair = await twins();
  say("The twins have written.");
  await moveOn(HOUR);
  await live("estimate", true, short ? 20 : 100);
  await trouble();
  await anything(short ? 40 : 300);
  await tryAgain();
  say("The trouble is over.");

  await service.restart();
  did("restart with people connected");
  await wait(500);
  for (const who of cast.slice(7))
    write(deviceOf(who), crew, "During a restart");
  await tryAgain();
  say("The service was stopped and started again.");

  const pause = await reachLimit();
  say("The day's limit was reached, and the next day came.");
  for (const device of devices.values())
    if (device.isSignedIn && device.isVisible) device.sleep({ dead: true });
  await moveOn(60 * HOUR);
  did("phone asleep past 12 hours");
  await live("everyone active", false, short ? 60 : members.length);

  // ---- What everyone has ----

  say("Every member looks at everything.");
  for (const who of record.who()) deviceOf(who);
  await tryAgain();
  const all = [...devices.values()].filter((device) => device.isSignedIn);
  const left: Week["devices"][number][] = [];
  for (let i = 0; i < all.length; i += 20)
    left.push(
      ...(await Promise.all(
        all.slice(i, i + 20).map((device) => device.showAll(problem)),
      )),
    );
  const typed: Typed[] = [...devices.values()].flatMap((device) =>
    device.typed(record.isSaved),
  );
  for (const device of devices.values()) device.stop();
  return {
    seed,
    saved: record.whoSees(),
    devices: left,
    unread: record.whatsNew(),
    typed,
    twins: [pair],
    pause,
    days,
    happened,
    problems,
  };
}

const NOTHING_YET: Record<Happening, number> = {
  "lost connection while sending": 0,
  "more written while it was down": 0,
  "phone asleep past 12 hours": 0,
  "slow network": 0,
  "sent twice": 0,
  "two tabs": 0,
  "signed out in one tab": 0,
  "removed while writing": 0,
  "came back to a chat": 0,
  "blocked while writing": 0,
  "account deleted while writing": 0,
  "restart with people connected": 0,
  "daily limit reached": 0,
  "the day after the limit": 0,
};

/** The same numbers for the same seed, from 0 to 1. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * What a device was told, with ids, times, names and words taken out. People go
 * by their part in that chat, and are listed by it: the service lists them by
 * their ids, which say nothing.
 */
function withoutNames(
  { heard }: Device,
  roles: Record<string, Record<string, string>>,
  chats: Record<string, string>,
  hidden: string[],
): string[] {
  const ids = new Map<string, string>();
  const shown = heard.flatMap((event): object[] => {
    if (event.type !== "online") return [event];
    const people = event.people.filter(
      ({ memberId }) => !hidden.includes(memberId),
    );
    return people.length > 0 ? [{ ...event, people }] : [];
  });
  return shown.map((event) => {
    const text = JSON.stringify(event);
    const chatId = Object.keys(chats).find((id) => text.includes(id));
    const plain = text
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
        const known = chats[id] ?? (chatId && roles[chatId]![id]);
        if (known) return known;
        if (!ids.has(id)) ids.set(id, `id ${ids.size + 1}`);
        return ids.get(id)!;
      })
      .replace(/\b\d{13}\b/g, "0")
      .replace(/Made Up \d+/g, "name")
      .replace(/"text":"[^"]*"/g, '"text":"words"');
    return JSON.stringify(JSON.parse(plain), (_, value: unknown) =>
      Array.isArray(value) && value.every((one) => one?.memberId)
        ? value.toSorted((a, b) => (a.memberId < b.memberId ? -1 : 1))
        : value,
    );
  });
}
