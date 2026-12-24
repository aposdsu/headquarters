import { beforeEach, afterEach, expect, it } from "vitest";
import {
  changesOf,
  done,
  editTo,
  reactWith,
  settled,
} from "../acceptance/changing.ts";
import {
  begin,
  end,
  list,
  newChat,
  openChat,
  say,
  startClock,
} from "../acceptance/helpers.ts";
import { connect, person, uuid } from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const deleteIt = (chatId: string) =>
  ({ type: "delete-chat", requestId: uuid(), chatId }) as const;

it("tells nobody who deleted a chat of a change to a message from before", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  const [hers, his] = [await connect(ana), await connect(ben)];
  await openChat(his, chatId);
  const old = await say(hers, chatId, "Before");
  expect(await his.ask(deleteIt(chatId))).toMatchObject({ type: "done" });
  await done(hers, reactWith(chatId, old.id, "👍"));
  await done(hers, editTo(chatId, old.id, "Before, edited"));
  const fresh = await say(hers, chatId, "After");
  await done(hers, reactWith(chatId, fresh.id, "👍"));
  await settled(his);
  expect(changesOf(his, old.id)).toEqual([]);
  expect(changesOf(his, fresh.id)).toHaveLength(1);
});

it("says with the list which chats someone deleted, and up to where", async () => {
  const [ana, ben] = [person(), person()];
  const chatId = await newChat([ana, ben]);
  const [hers, his] = [await connect(ana), await connect(ben)];
  const last = await say(hers, chatId, "Hello");
  expect((await list(his)).cleared).toEqual([]);
  await his.ask(deleteIt(chatId));
  expect((await list(his)).cleared).toEqual([{ chatId, upTo: last.n }]);
  // Also once someone has written there again.
  await say(hers, chatId, "Hello again");
  expect((await list(his)).cleared).toEqual([{ chatId, upTo: last.n }]);
  expect((await list(hers)).cleared).toEqual([]);
});
