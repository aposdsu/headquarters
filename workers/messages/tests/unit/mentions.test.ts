import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callPath, type CallBody } from "../../../../lib/messages/contract.ts";
import {
  begin,
  end,
  list,
  MINUTE,
  newChat,
  openChat,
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
  putSettings,
  sendCommand,
  signed,
  uuid,
  type Person,
  type Tab,
} from "../acceptance/service.ts";

let sent: string[] = [];
let answer = (): Response => Response.json({ gone: [] });

beforeEach(async () => {
  await begin();
  startClock();
  sent = [];
  answer = () => Response.json({ gone: [] });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_to, init) => {
    const { pushes } = JSON.parse(String(init?.body)) as CallBody<"push">;
    const answered = answer();
    if (answered.ok) sent.push(...pushes.map((one) => one.body));
    return answered;
  });
  await putSettings({
    version: 1,
    appUrl: "https://hq.made-up.test",
    appName: "Made Up App",
  });
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const withPhone = (who: Person) => ({
  [who.memberId]: {
    push: true,
    devices: [
      {
        endpoint: `https://push.made-up.test/${uuid()}`,
        p256dh: "k",
        auth: "a",
      },
    ],
  },
});

async function mention(tab: Tab, chatId: string, who: Person) {
  tick();
  const text = `@${who.name} come`;
  const mentions = [
    { memberId: who.memberId, start: 0, length: who.name.length + 1 },
  ];
  const command = { ...sendCommand(chatId, text), mentions };
  expect(await tab.ask(command)).toMatchObject({ type: "sent" });
  return { id: command.messageId, mentions };
}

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

/** The rows the object reads while it does something. */
async function rowsRead(run: () => Promise<unknown>): Promise<number> {
  const cursors: { rowsRead: number }[] = [];
  await runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    const { exec } = sql;
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        const cursor = exec.call(sql, query, ...values);
        if (query.includes("messages_mentioning")) cursors.push(cursor);
        return cursor;
      },
    });
  });
  await run();
  return runInDurableObject(chapter(), (_, { storage: { sql } }) => {
    Reflect.deleteProperty(sql, "exec");
    return cursors.reduce((all, one) => all + one.rowsRead, 0);
  });
}

it("finds who mentioned someone without reading the messages that mention nobody", async () => {
  const [ana, ben, cam] = [person(), person(), person()];
  const chatId = await newChat([ana, ben, cam]);
  const tab = await connect(ana);
  const first = await mention(tab, chatId, ben);
  await inObject(({ storage: { sql } }) => {
    // As long as someone who never opens it would find it.
    for (let n = 10; n < 510; n += 1)
      sql.exec(
        `INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at)
         VALUES (?, ?, ?, 'message', ?, 'Hello', ?)`,
        chatId,
        n,
        uuid(),
        ana.memberId,
        Date.now(),
      );
  });
  const theirs = await connect(ben);
  let you;
  const read = await rowsRead(async () => {
    you = (await list(theirs)).chats[0]!.you;
  });
  expect(you).toMatchObject({ mentionedIn: first.id });
  expect(read).toBeGreaterThan(0);
  expect(read).toBeLessThanOrEqual(4);
});

it("still tells one written just before another push", async () => {
  const [ana, ben, cam] = [person("Ana Ruiz"), person("Ben Ito"), person()];
  const chatId = await newChat([ana, ben, cam], {}, withPhone(ben));
  const tab = await connect(ana);
  await say(tab, chatId, "Hello");
  await wait(7 * SECOND);
  await mention(tab, chatId, ben);
  await wait(MINUTE);
  expect(sent).toEqual([
    "New messages in Made Up Group.",
    "Ana Ruiz mentioned you in Made Up Group.",
  ]);
});

it("tries again when HQ is down, then tells once", async () => {
  const [ana, ben, cam] = [person("Ana Ruiz"), person("Ben Ito"), person()];
  const chatId = await newChat([ana, ben, cam], {}, withPhone(ben));
  answer = () => new Response(null, { status: 503 });
  await mention(await connect(ana), chatId, ben);
  await wait(30 * SECOND);
  expect(sent).toEqual([]);
  answer = () => Response.json({ gone: [] });
  await evictDurableObject(chapter());
  await wait(10 * MINUTE);
  expect(sent).toEqual(["Ana Ruiz mentioned you in Made Up Group."]);
});

it("keeps the name of an account erased since and tells nobody, and one from an erased account is gone", async () => {
  const [ana, ben, cam] = [person("Ana Ruiz"), person("Ben Ito"), person()];
  const chatId = await newChat(
    [ana, ben, cam],
    {},
    { ...withPhone(ben), ...withPhone(cam) },
  );
  const tab = await connect(ana);
  const { id, mentions } = await mention(tab, chatId, ben);
  await signed("DELETE", callPath("delete-member", ben.memberId), undefined);
  const { items } = await openChat(tab, chatId);
  expect(items.find((one) => one.id === id)).toMatchObject({
    text: "@Ben Ito come",
    mentions,
  });
  await mention(tab, chatId, cam);
  await signed("DELETE", callPath("delete-member", ana.memberId), undefined);
  await wait(MINUTE);
  expect(sent).toEqual([]);
  expect((await list(await connect(cam))).chats[0]?.you.mentionedBy).toBeNull();
});

it("answers a message sent with mentions with the ones it kept, each time it's sent", async () => {
  const [ana, ben, cam] = [person("Ana Ruiz"), person("Ben Ito"), person()];
  const chatId = await newChat([ana, ben, cam]);
  const tab = await connect(ana);
  const text = "@Ben Ito and @Everyone";
  const his = { memberId: ben.memberId, start: 0, length: 8 };
  const notHis = { memberId: cam.memberId, start: 13, length: 9 };
  const command = { ...sendCommand(chatId, text), mentions: [his, notHis] };
  const saved = { id: command.messageId, text, mentions: [his] };
  tick();
  const first = await tab.ask(command);
  expect(first).toMatchObject({ type: "sent", message: saved });
  expect(await tab.ask(command)).toEqual(first);
  // One without any is drawn from what was sent.
  expect(await tab.ask(sendCommand(chatId, text))).not.toHaveProperty(
    "message",
  );
});
