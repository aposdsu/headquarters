// What each thing a member does costs in rows, with more and fewer people
// connected. A day's cost is these times how often each is done.

import { setTimeout as wait } from "node:timers/promises";
import type { Command } from "../../../lib/messages/contract.ts";
import {
  allow,
  command,
  makeChat,
  people,
  Tab,
  type Chat,
  type Person,
} from "./people.ts";
import type { Service } from "./service.ts";
import type { Usage } from "./usage.ts";

const MEMBERS = 600;
/** The most a chat holds. */
const CHAPTER = 500;
const ONLINE = [50, 100, 200, 400];
/** Messages already in each chat, so a page of them is a full one. */
const BEFORE = 200;
const TIMES = 5;

export async function findCosts(
  service: Service,
  say: (words: string) => void,
): Promise<void> {
  const members = people(MEMBERS);
  await allow(service, members);
  const [me, friend] = members;
  const chats: [string, Chat][] = [
    ["2 people", await makeChat(service, [me, friend])],
    ["12 people", await makeChat(service, members.slice(0, 12))],
    ["150 people", await makeChat(service, members.slice(0, 150))],
    ["500 people", await makeChat(service, members.slice(0, CHAPTER))],
  ];
  // Four more, so a list is as long as a member's is.
  for (let i = 0; i < 4; i += 1)
    chats.push([
      "",
      await makeChat(service, [me, ...members.slice(20 + i * 9, 28 + i * 9)]),
    ]);
  for (const [, chat] of chats)
    await service.ask({
      do: "fill",
      chatId: chat.chatId,
      senderId: friend.memberId,
      count: BEFORE,
    });

  const usage = async () =>
    (await service.ask({ do: "usage" })).answer as Usage;
  /** What one of it reads and writes, over a few. */
  const cost = async (what: string, run: () => Promise<unknown>) => {
    const before = await usage();
    for (let i = 0; i < TIMES; i += 1) await run();
    await wait(200);
    const after = await usage();
    const each = (of: "rowsRead" | "rowsWritten") =>
      ((after[of] - before[of]) / TIMES).toFixed(1);
    say(`| ${what} | ${each("rowsRead")} | ${each("rowsWritten")} |`);
  };

  const tabs: Tab[] = [];
  const connect = async (who: Person) => {
    const tab = await Tab.open(service, who);
    await tab.ask(command("visible", { visible: true, messages: true }));
    return tab;
  };
  for (const online of ONLINE) {
    while (tabs.length < online)
      tabs.push(
        ...(await Promise.all(
          members
            .slice(tabs.length, Math.min(tabs.length + 10, online))
            .map(connect),
        )),
      );
    const [mine, theirs] = tabs;
    const ask = async (tab: Tab, asked: Command, wanted: string) => {
      const { type } = await tab.ask(asked);
      if (type !== wanted)
        throw new Error(`"${asked.type}" was answered "${type}".`);
    };
    say(`\n${online} people connected:\n`);
    say("| What | Rows read | Rows written |\n| --- | --- | --- |");
    await cost("Connect", async () => (await connect(me)).close());
    await cost("The list, 8 chats", () =>
      ask(mine, command("list", {}), "list"),
    );
    for (const [size, { chatId }] of chats) {
      if (!size) continue;
      await cost(`Open a chat of ${size}`, () =>
        ask(mine, command("open", { chatId }), "chat"),
      );
      const send = () => {
        const messageId = crypto.randomUUID();
        return {
          messageId,
          sent: ask(
            theirs,
            command("send", { chatId, messageId, text: "Made-up words." }),
            "sent",
          ),
        };
      };
      await cost(`Send to a chat of ${size}`, () => send().sent);
      const { messageId, sent } = send();
      await sent;
      await cost(`Say it's read, in a chat of ${size}`, () =>
        ask(mine, command("read", { chatId, upTo: messageId }), "done"),
      );
    }
  }
  for (const tab of tabs) tab.close();
}
