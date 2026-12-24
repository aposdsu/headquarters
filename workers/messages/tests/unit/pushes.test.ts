import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  callPath,
  type CallAnswer,
  type CallBody,
} from "../../../../lib/messages/contract.ts";
import {
  begin,
  end,
  HOUR,
  MINUTE,
  newChat,
  openChat,
  read,
  say,
  SECOND,
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  putMember,
  putSettings,
  signed,
  uuid,
  type Person,
} from "../acceptance/service.ts";

const HQ_APP = "https://hq.made-up.test";
let sent: CallBody<"push">["pushes"][] = [];
let answer = (): Response => Response.json({ gone: [] });

beforeEach(async () => {
  await begin();
  startClock();
  sent = [];
  answer = () => Response.json({ gone: [] });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_to, init) => {
    sent.push((JSON.parse(String(init?.body)) as CallBody<"push">).pushes);
    return answer();
  });
  await putSettings({ version: 1, appUrl: HQ_APP, appName: "Made Up App" });
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const withPhone = () => ({
  push: true,
  devices: [
    { endpoint: `https://push.made-up.test/${uuid()}`, p256dh: "k", auth: "a" },
  ],
});
const phones = (people: Person[]) =>
  Object.fromEntries(people.map((one) => [one.memberId, withPhone()]));

/** Moves the clock on, running each alarm as it comes. */
async function wait(ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    const next = await inObject((state) => state.storage.getAlarm());
    if (next === null || next > until) break;
    vi.setSystemTime(Math.max(next, Date.now()));
    await runDurableObjectAlarm(chapter());
  }
  vi.setSystemTime(until);
}

/** The rows the object reads and writes while it does something, alarms left out. */
async function rows(run: () => Promise<unknown>) {
  const cursors: { rowsRead: number; rowsWritten: number }[] = [];
  await runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    const { exec } = sql;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        const cursor = exec.call(sql, query, ...values);
        cursors.push(cursor);
        return cursor;
      },
    });
  });
  await run();
  return runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    Reflect.deleteProperty(sql, "exec");
    const sum = (of: "rowsRead" | "rowsWritten") =>
      cursors.reduce((all, one) => all + one[of], 0);
    return { read: sum("rowsRead"), written: sum("rowsWritten") };
  });
}

it("keeps an hour of talk in a chat of 500 to a small part of a day's rows", async () => {
  const [ana, ...others] = Array.from({ length: 500 }, () => person());
  const chatId = await newChat([ana!, ...others], {}, phones(others));
  const tab = await connect(ana!);
  await openChat(tab, chatId);
  const { read: reads, written } = await rows(async () => {
    // A message every 20 seconds, which nobody with a phone reads.
    for (let i = 0; i < 180; i++) {
      await say(tab, chatId, `Message ${i}`);
      await wait(20 * SECOND);
    }
  });
  // At 10 seconds, then 5, 15 and 35 minutes later: one call for all of them.
  expect(sent.length).toBe(4);
  expect(sent[0]![0]!.devices).toHaveLength(499);
  expect(reads).toBeLessThan(60_000);
  expect(written).toBeLessThan(3_000);
}, 120_000);

it("looks at a chat once for everything written in 10 seconds", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben], {}, phones([ben]));
  const tab = await connect(ana);
  for (let i = 0; i < 5; i++) {
    await say(tab, chatId, "Hello");
    await wait(SECOND);
  }
  const noted = await inObject((state) =>
    state.storage.sql.exec("SELECT 1 FROM due WHERE kind = 'push'").toArray(),
  );
  expect(noted).toHaveLength(1);
  await wait(30 * SECOND);
  expect(sent).toHaveLength(1);
});

it("notes nothing for people who have the chat on screen", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben], {}, phones([ben]));
  const theirs = await connect(ben);
  await theirs.ask({
    type: "visible",
    requestId: uuid(),
    visible: true,
    messages: true,
  });
  await openChat(theirs, chatId);
  await say(await connect(ana), chatId, "Hello");
  const noted = await inObject((state) =>
    state.storage.sql.exec("SELECT 1 FROM due WHERE kind = 'push'").toArray(),
  );
  expect(noted).toEqual([]);
});

it("never pushes what was written while a chat was muted", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben], {}, phones([ben]));
  const [tab, theirs] = [await connect(ana), await connect(ben)];
  const mute = (until: number | null) =>
    theirs.ask({
      type: "mute",
      requestId: uuid(),
      chatId,
      until,
      mentions: true,
    });
  await mute(Date.now() + HOUR);
  await say(tab, chatId, "While muted");
  await wait(MINUTE);
  await mute(null);
  tick();
  // Someone without anything new of their own makes the chat be looked at again.
  await say(theirs, chatId, "From me");
  await wait(MINUTE);
  expect(sent).toEqual([]);
  await say(tab, chatId, "After");
  await wait(MINUTE);
  expect(sent).toHaveLength(1);
});

it("pushes nothing someone deleted for themselves, and what comes after it", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben], {}, phones([ben]));
  const tab = await connect(ana);
  await say(tab, chatId, "Before");
  const theirs = await connect(ben);
  await theirs.ask({ type: "delete-chat", requestId: uuid(), chatId });
  await wait(MINUTE);
  expect(sent).toEqual([]);
  await say(tab, chatId, "After");
  await wait(MINUTE);
  expect(sent).toHaveLength(1);
  // The wait before the next one has begun.
  await say(tab, chatId, "And again");
  await wait(MINUTE);
  expect(sent).toHaveLength(1);
});

it("tries again after the object restarts, with whoever still hasn't read it", async () => {
  const [ana, ben, cal] = [person(), person(), person()];
  const chatId = await newChat([ana, ben, cal], {}, phones([ben, cal]));
  answer = () => new Response(null, { status: 503 });
  const message = await say(await connect(ana), chatId, "Hello");
  await wait(11 * SECOND);
  expect(sent[0]![0]!.devices).toHaveLength(2);
  await read(await connect(ben), chatId, message.id);
  await evictDurableObject(chapter());
  answer = () => Response.json({ gone: [] });
  await wait(2 * MINUTE);
  expect(sent).toHaveLength(2);
  expect(sent[1]![0]!.devices).toHaveLength(1);
});

it("doesn't push someone whose access ended, and does once it's back", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben], {}, phones([ben]));
  const tab = await connect(ana);
  await say(tab, chatId, "Hello");
  await putMember(ben, { version: 2, ...withPhone(), mayUse: false });
  await wait(MINUTE);
  expect(sent).toEqual([]);
  await putMember(ben, { version: 3, ...withPhone() });
  await say(tab, chatId, "Hello again");
  await wait(MINUTE);
  expect(sent).toHaveLength(1);
});

it("words a push from the newest message of someone else's", async () => {
  const [ana, ben] = [person("Ana Diaz"), person("Ben Cole")];
  const chatId = await newChat(
    [ana, ben],
    { kind: "direct", name: null, settings: null },
    phones([ana, ben]),
  );
  await say(await connect(ana), chatId, "Hello");
  // Ben's own is the newest in the chat, and he has read nothing.
  await say(await connect(ben), chatId, "Are you there?");
  await wait(MINUTE);
  const said = sent
    .flat()
    .map(({ body, devices }) => [body, devices.length])
    .sort();
  expect(said).toEqual([
    ["Ana Diaz sent you a message.", 1],
    ["Ben Cole sent you a message.", 1],
  ]);
});

it("tries again only the people HQ had no time for", async () => {
  const [ana, ben, cal] = [person(), person(), person()];
  const states = phones([ben, cal]);
  const chatId = await newChat([ana, ben, cal], {}, states);
  const late = states[cal.memberId]!.devices[0]!.endpoint;
  answer = () => Response.json({ gone: [], untried: [late] });
  await say(await connect(ana), chatId, "Hello");
  await wait(11 * SECOND);
  answer = () => Response.json({ gone: [] });
  await wait(2 * MINUTE);
  expect(
    sent.map((pushes) =>
      pushes.flatMap(({ devices }) => devices.map((one) => one.endpoint)),
    ),
  ).toEqual([
    expect.arrayContaining([states[ben.memberId]!.devices[0]!.endpoint, late]),
    [late],
  ]);
});

it("leaves someone whose sending is off out of the morning email", async () => {
  const [ana, ben, cal] = [person(), person(), person()];
  const chatId = await newChat([ana, ben, cal]);
  await say(await connect(ana), chatId, "From Ana");
  await say(await connect(ben), chatId, "From Ben");
  await putMember(ana, { version: 2, maySend: false });
  const response = await signed("POST", callPath("unread"), {
    memberIds: [cal.memberId],
  });
  const { members } = (await response.json()) as CallAnswer<"unread">;
  expect(members.map((one) => one.from)).toEqual([[ben.memberId]]);
});

it("pushes nothing about a chat that's closed for a restore", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben], {}, phones([ben]));
  await say(await connect(ana), chatId, "Hello");
  await inObject(
    ({ storage }) =>
      void storage.sql.exec(
        "INSERT INTO restores (chat_id, run, newest) VALUES (?, ?, 1)",
        chatId,
        uuid(),
      ),
  );
  await wait(MINUTE);
  expect(sent).toEqual([]);
});
