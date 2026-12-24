// Moving event chats to Archived: one call from HQ, for everyone in them who
// hasn't pinned them.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Command } from "../../../../lib/messages/contract.ts";
import {
  everything,
  person,
  signed,
  tokenFor,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  connectWith,
  end,
  list,
  newChat,
  say,
  startClock,
  tick,
} from "./helpers.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const as = async (who: Person) => connectWith(who, await tokenFor(who));
const listed = async (tab: Tab) => (await list(tab)).chats.map((c) => c.chatId);

async function archive(chatIds: string[]) {
  tick();
  const response = await signed("POST", "/v1/chats/archive", { chatIds });
  expect(response.status, await response.text()).toBeLessThan(300);
}

async function eventChat() {
  const [me, ana] = [person("Maya Chen"), person("Ana Ruiz")];
  const chatId = await newChat([me, ana], {
    kind: "event",
    event: { kind: "event", id: uuid() },
  });
  const [mine, theirs] = [await as(me), await as(ana)];
  await say(theirs, chatId, "Meet at the pier");
  return { chatId, mine, theirs };
}

describe("Archiving event chats", () => {
  it("Confirm it's archived for everyone who hasn't pinned it, ignoring an unknown id, and a later message brings it back", async () => {
    const { chatId, mine, theirs } = await eventChat();
    tick();
    await theirs.ask({
      type: "pin-chat",
      requestId: uuid(),
      chatId,
      pinned: true,
    } as unknown as Command);

    await archive([chatId, uuid()]);
    expect(await listed(mine)).toEqual([]);
    expect((await list(mine)).archived).toBe(1);
    expect(await listed(theirs)).toEqual([chatId]);
    expect((await list(theirs)).archived).toBe(0);

    tick();
    await say(theirs, chatId, "Thanks, all");
    expect(await listed(mine)).toEqual([chatId]);
    expect((await list(mine)).archived).toBe(0);
  });

  it("Confirm calling it twice changes nothing more", async () => {
    const { chatId, mine } = await eventChat();
    await archive([chatId]);
    expect(await listed(mine)).toEqual([]);
    const held = await everything();
    await archive([chatId]);
    expect(await everything()).toEqual(held);
  });
});
