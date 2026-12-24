// What a restore does when a chat lost its own row too, and which tables it
// has to know about.
import { afterEach, beforeEach, expect, it } from "vitest";
import { callPath } from "../../../../lib/messages/contract.ts";
import { RESTORED_TABLES } from "../../../../lib/messages/parts/restore.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  begin,
  chatOf,
  closedWith,
  end,
  newChat,
  openChat,
  putChat,
  read,
  say,
  seat,
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  request,
  SECRETS,
  signed,
  uuid,
} from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

type Rows = {
  columns: string[];
  rows: (string | number | null)[][];
};

const rowsOf = (table: string, chatId: string): Promise<Rows> =>
  inObject((state) => {
    const found = state.storage.sql.exec(
      `SELECT * FROM ${table} WHERE ${table === "chats" ? "id" : "chat_id"} = ?`,
      chatId,
    );
    const rows = [...found.raw()] as Rows["rows"];
    return { columns: found.columnNames, rows };
  });

async function post(
  name: "start" | "rows" | "finish",
  id: string,
  body: object,
) {
  const path = callPath(`restore-${name}`, id);
  const text = JSON.stringify(body);
  const call = { method: "POST", path, body: text };
  const response = await request(
    "POST",
    path,
    text,
    await signCall(SECRETS, call, Date.now(), "restore"),
  );
  expect(response.status, name).toBe(200);
}

it("puts a chat that lost everything before what was said since, and keeps what's new to each person", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam]);
  const a = await connect(me);
  const b = await connect(sam);
  const before = [];
  for (const text of ["one", "two", "three"])
    before.push(await say(a, chatId, text));
  await read(b, chatId, before[1]!.id);
  const copy = new Map<string, Rows>();
  for (const table of RESTORED_TABLES)
    copy.set(table, await rowsOf(table, chatId));

  await inObject(({ storage: { sql } }) => {
    sql.exec("DELETE FROM messages WHERE chat_id = ?", chatId);
    sql.exec("DELETE FROM seats WHERE chat_id = ?", chatId);
    sql.exec("DELETE FROM chats WHERE id = ?", chatId);
  });
  const state = chatOf([seat(me), seat(sam)], { version: 2 });
  await putChat(chatId, state);
  const since = [];
  for (const text of ["four", "five", "six"])
    since.push(await say(a, chatId, text));
  expect(since[0]!.n).toBe(1);
  await read(b, chatId, since[0]!.id);

  const run = uuid();
  await post("start", chatId, { run, newest: 3 });
  for (const table of RESTORED_TABLES)
    if (copy.get(table)!.rows.length > 0)
      await post("rows", chatId, { run, table, ...copy.get(table) });
  await post("finish", chatId, { run, opensWith: "asked" });
  await signed("PUT", callPath("chat", chatId), {
    state,
    lines: [],
    restored: run,
  });

  const opened = await openChat(await connect(sam), chatId);
  expect(opened.items.map(({ id, n }) => ({ id, n }))).toEqual(
    [...before, ...since].map(({ id }, i) => ({ id, n: i + 1 })),
  );
  expect(opened.chat.you.unread).toBe(2);
  tick();
  expect((await say(await connect(me), chatId, "seven")).n).toBe(7);
});

it("has a tab that asked for the chat while it was closed connect again", async () => {
  const me = person("Made Up Me");
  const chatId = await newChat([me]);
  const a = await connect(me);
  const run = uuid();
  await post("start", chatId, { run, newest: 0 });
  await a.ask({ type: "open", requestId: uuid(), chatId });
  await post("finish", chatId, { run, opensWith: "asked" });
  await signed("PUT", callPath("chat", chatId), {
    state: chatOf([seat(me)]),
    lines: [],
    restored: run,
  });
  await closedWith(a, "the tab that asked for it");
});

it("erases what came back of an account that was deleted meanwhile", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam]);
  await say(await connect(sam), chatId, "from Sam");
  const messages = await rowsOf("messages", chatId);
  await inObject(({ storage: { sql } }) => {
    sql.exec("DELETE FROM messages WHERE chat_id = ?", chatId);
    sql.exec("DELETE FROM seats WHERE member_id = ?", sam.memberId);
  });
  const run = uuid();
  await post("start", chatId, { run, newest: 1 });
  await post("rows", chatId, { run, table: "messages", ...messages });
  expect((await rowsOf("messages", chatId)).rows).toHaveLength(1);
  await signed("DELETE", callPath("delete-member", sam.memberId), undefined);
  await post("finish", chatId, { run, opensWith: "asked" });
  expect((await rowsOf("messages", chatId)).rows).toEqual([]);
});

it("keeps a message deleted that was deleted since the copy and then lost", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam]);
  const a = await connect(me);
  const { id: messageId } = await say(a, chatId, "deleted since");
  const messages = await rowsOf("messages", chatId);
  tick();
  await a.ask({ type: "delete", requestId: uuid(), chatId, messageId });
  await inObject(
    ({ storage: { sql } }) =>
      void sql.exec("DELETE FROM messages WHERE id = ?", messageId),
  );
  const run = uuid();
  await post("start", chatId, { run, newest: 1 });
  await post("rows", chatId, { run, table: "messages", ...messages });
  const { columns, rows } = await rowsOf("messages", chatId);
  expect(rows[0]![columns.indexOf("deleted_at")]).toBe(Date.now());
});

it("knows of every table that holds something about a chat", async () => {
  await chapter().status();
  const tables = await inObject(({ storage: { sql } }) =>
    sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%chat_id TEXT%' ORDER BY name",
      )
      .toArray()
      .map(({ name }) => name),
  );
  // A new table either goes in the list to put back, or here with why not.
  const notPutBack = {
    erased_chats: "it only says what mustn't come back",
    removed_for_reports: "the report may be gone since",
    restores: "it's the restore itself",
  };
  expect(tables).toEqual(
    [
      ...RESTORED_TABLES.filter((table) => table !== "chats"),
      ...Object.keys(notPutBack),
    ].sort(),
  );
});
