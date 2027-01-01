// A chat with only yourself in it: it's kept like any chat, but nothing in it
// is ever pushed, counted as unread, or shown as typing or seen. HQ is faked at
// `fetch`: nothing is ever pushed or emailed.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessagesEvent } from "../../../../lib/messages/contract.ts";
import {
  chapter,
  inObject,
  person,
  putSettings,
  tokenFor,
  uuid,
  type Tab,
} from "./service.ts";
import {
  begin,
  connectWith,
  end,
  list,
  newChat,
  openChat,
  read,
  say,
  SECOND,
  startClock,
} from "./helpers.ts";

const APP = "https://hq.made-up.test";

let pushes: string[] = [];

beforeEach(async () => {
  await begin();
  startClock();
  pushes = [];
  await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    if (request.url !== `${APP}/api/messages/push`) return real(input, init);
    pushes.push(await request.text());
    return Response.json({ gone: [] });
  });
});
afterEach(end);

const me = person("Maya Chen");

async function alone() {
  const chatId = await newChat(
    [me],
    { kind: "direct", name: null },
    {
      [me.memberId]: {
        push: true,
        devices: [
          {
            endpoint: `https://fcm.googleapis.com/fcm/send/${uuid()}`,
            p256dh: "made-up-key",
            auth: "made-up-auth",
          },
        ],
      },
    },
  );
  return chatId;
}

/** A tab on screen showing Messages: the only kind the service tells of typing and seen. */
const watching = async (): Promise<Tab> => {
  const tab = await connectWith(me, await tokenFor(me));
  expect(
    await tab.ask({
      type: "visible",
      requestId: uuid(),
      visible: true,
      messages: true,
    }),
  ).toMatchObject({ type: "done" });
  return tab;
};

describe("A chat with yourself", () => {
  it("Confirm it is listed with you as the one it is with, and what you write is never unread", async () => {
    const chatId = await alone();
    const tab = await watching();
    const sent = await say(tab, chatId, "Buy stamps");
    await say(tab, chatId, "https://example.com/tickets");

    const shown = await list(tab);
    const chat = shown.chats.find((one) => one.chatId === chatId)!;
    expect(chat.kind).toBe("direct");
    expect(chat.size).toBe(1);
    expect(chat.first.map((one) => one.memberId)).toEqual([me.memberId]);
    expect(chat.you.unread).toBe(0);
    expect(shown.unread).toBe(0);
    expect(sent.n).toBeGreaterThan(0);
  });

  it("Confirm no push is sent for what you write there", async () => {
    const chatId = await alone();
    // A tab that isn't on screen: one that is would hold every push back anyway.
    const tab = await connectWith(me, await tokenFor(me));
    const sent = await say(tab, chatId, "Call the bank");
    vi.setSystemTime(sent.at + 60 * SECOND);
    for (let i = 0; i < 5; i += 1) {
      const due = await inObject((state) => state.storage.getAlarm());
      if (due === null || due > Date.now()) break;
      await runDurableObjectAlarm(chapter());
    }
    expect(pushes).toEqual([]);
  });

  it("Confirm no one is shown typing or as having seen it, not even in your other tabs", async () => {
    const chatId = await alone();
    const here = await watching();
    const other = await watching();
    await openChat(other, chatId);
    const sent = await say(here, chatId, "Remember the charger");
    await read(here, chatId, sent.id);
    expect(
      await here.ask({ type: "typing", requestId: uuid(), chatId }),
    ).toMatchObject({ type: "done" });
    await other.caughtUp();
    const told = (events: MessagesEvent[]) =>
      events.filter(
        // An empty list of who has seen it is what any chat with nobody else says.
        (event) =>
          event.type === "typing" ||
          (event.type === "seen" && event.seen.length > 0),
      );
    expect(told(other.events)).toEqual([]);
    expect(told(here.events)).toEqual([]);
  });
});
