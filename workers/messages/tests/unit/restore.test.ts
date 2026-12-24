// What a restore does when a chat lost its own row too, and which tables it
// has to know about.
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callPath, type ChatState } from "../../../../lib/messages/contract.ts";
import {
  RESTORED_TABLES,
  ROWS_A_DAY,
} from "../../../../lib/messages/parts/restore.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  begin,
  chatOf,
  closedWith,
  end,
  list,
  newChat,
  openChat,
  putChat,
  read,
  say,
  seat,
  startClock,
  tick,
  HOUR,
} from "../acceptance/helpers.ts";
import { cardIn, fakeWeb, readLink, sendLink } from "../acceptance/linking.ts";
import {
  chapter,
  connect,
  inObject,
  person,
  putMember,
  request,
  SECRETS,
  sendCommand,
  signed,
  uuid,
  type Person,
} from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

/** The time of the copy, when it doesn't matter which. */
const COPIED = 1_000;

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
  name: "start" | "rows" | "finish" | "compare",
  id: string,
  body: object,
): Promise<unknown> {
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
  return response.json();
}

const sql = (query: string, ...values: (string | number)[]) =>
  inObject(({ storage }) => void storage.sql.exec(query, ...values));

/** Every row of the chat, by table, in the order they're put back. */
async function take(chatId: string): Promise<Map<string, Rows>> {
  const copy = new Map<string, Rows>();
  for (const table of RESTORED_TABLES) {
    const found = await rowsOf(table, chatId);
    if (found.rows.length > 0) copy.set(table, found);
  }
  return copy;
}

/** Closes the chat and puts all of the copy back, without opening it. */
async function putBack(
  chatId: string,
  copy: Map<string, Rows>,
  newest: number,
  restoredTo = COPIED,
): Promise<string> {
  const run = uuid();
  expect(await post("start", chatId, { run, restoredTo, newest })).toEqual({
    closed: true,
  });
  for (const [table, rows] of copy)
    await post("rows", chatId, { run, table, ...rows });
  return run;
}

/** Ends a restore with the state HQ sends for it. */
async function open(chatId: string, run: string, state: ChatState) {
  await post("finish", chatId, { run, opensWith: "asked" });
  await signed("PUT", callPath("chat", chatId), {
    state,
    lines: [],
    restored: run,
  });
}

const writtenToday = () =>
  inObject(
    ({ storage }) =>
      storage.sql
        .exec<{ rows: number }>("SELECT rows FROM restored_rows")
        .toArray()
        .at(0)?.rows ?? 0,
  );

it("puts a chat that lost everything before what was said since, and keeps what's new to each person", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam]);
  const a = await connect(me);
  const b = await connect(sam);
  const before = [];
  for (const text of ["one", "two", "three"])
    before.push(await say(a, chatId, text));
  await read(b, chatId, before[1]!.id);
  const copy = await take(chatId);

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

  await open(chatId, await putBack(chatId, copy, 3), state);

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
  await post("start", chatId, { run, restoredTo: COPIED, newest: 0 });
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
  await post("start", chatId, { run, restoredTo: COPIED, newest: 1 });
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
  await post("start", chatId, { run, restoredTo: COPIED, newest: 1 });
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
    chat_photos: "without its row a chat shows its people instead",
    erased_chats: "it only says what mustn't come back",
    gone_messages: "it only says what mustn't come back",
    removed_for_reports: "the report may be gone since",
    report_files: "a report keeps its own copies, whatever happens to the chat",
    restores: "it's the restore itself",
    uploads: "it's only for a message not sent yet",
  };
  expect(tables).toEqual(
    [
      ...RESTORED_TABLES.filter((table) => table !== "chats"),
      ...Object.keys(notPutBack),
    ].sort(),
  );
});

it("stops once restores have written their share of a day, and carries on the next", async () => {
  const me = person("Made Up Me");
  const chatId = await newChat([me]);
  const other = await newChat([me]);
  const a = await connect(me);
  const said = [await say(a, chatId, "one"), await say(a, chatId, "two")];
  const copy = await take(chatId);
  await sql("DELETE FROM messages WHERE chat_id = ?", chatId);
  await sql(
    "INSERT INTO restored_rows (day, rows) VALUES (?, ?)",
    Math.floor(Date.now() / (24 * HOUR)),
    ROWS_A_DAY,
  );
  const run = uuid();
  const messages = { run, table: "messages", ...copy.get("messages")! };
  await post("start", chatId, { run, restoredTo: COPIED, newest: 2 });
  // The clock starts at noon UTC.
  const until = Date.now() - (Date.now() % (24 * HOUR)) + 24 * HOUR;
  expect(await post("rows", chatId, messages)).toEqual({
    added: 0,
    repaired: 0,
    until,
  });
  expect((await rowsOf("messages", chatId)).rows).toEqual([]);
  // Everyone else goes on.
  await say(a, other, "elsewhere");

  tick(12 * HOUR);
  expect(await post("rows", chatId, messages)).toEqual({
    added: 2,
    repaired: 0,
  });
  expect(await writtenToday()).toBeLessThan(20);
  await open(chatId, run, chatOf([seat(me)]));
  const opened = await openChat(await connect(me), chatId);
  expect(opened.items.map(({ id }) => id)).toEqual(said.map(({ id }) => id));
});

it("says beforehand about how many rows a restore writes", async () => {
  const people = [person("Made Up Me"), person("Made Up Sam")];
  const [me, sam] = people as [Person, Person];
  const chatId = await newChat(people);
  const a = await connect(me);
  const b = await connect(sam);
  for (let i = 0; i < 20; i += 1) {
    const { id: messageId } = await say(a, chatId, `message ${i}`);
    await b.ask({
      type: "react",
      requestId: uuid(),
      chatId,
      messageId,
      emoji: "\u{1F44D}",
    });
  }
  const copy = await take(chatId);
  await sql("DELETE FROM reactions WHERE chat_id = ?", chatId);
  await sql("DELETE FROM messages WHERE chat_id = ?", chatId);
  await sql("DELETE FROM seats WHERE chat_id = ?", chatId);

  let expected = 0;
  for (const [table, rows] of copy) {
    const { rows: some } = (await post("compare", chatId, {
      table,
      ...rows,
    })) as { rows: number };
    expected += some;
  }
  await putBack(chatId, copy, 20);
  const written = await writtenToday();
  expect(expected).toBeGreaterThanOrEqual(80);
  // The rest is what keeps count of it and remembers the copy.
  expect(written - expected).toBeGreaterThanOrEqual(0);
  expect(written - expected).toBeLessThan(15);
});

it("tells someone who left since the copy only how the chat looked in it", async () => {
  const [me, sam, pat] = [
    person("Made Up Me"),
    person("Made Up Sam"),
    person("Made Up Pat"),
  ];
  const chatId = await newChat([me, sam], { name: "The old name" });
  await say(await connect(me), chatId, "one");
  const copy = await take(chatId);
  await sql(
    "DELETE FROM seats WHERE chat_id = ? AND member_id = ?",
    chatId,
    sam.memberId,
  );
  await putMember(pat);
  const left = seat(sam, {
    inChat: false,
    leftHow: "left",
    periods: [{ from: 1_000, until: Date.now() }],
  });
  await putChat(
    chatId,
    chatOf([seat(me), seat(pat)], { version: 2, name: "The new name" }),
  );
  // One that stopped, and the one that carries on.
  await putBack(chatId, copy, 1);
  const run = await putBack(chatId, copy, 1);
  // Until HQ says who's in it, their list can't give away what's newer.
  const theirs = await connect(sam);
  const meanwhile = JSON.stringify(await list(theirs));
  expect(meanwhile).not.toContain("The new name");
  expect(meanwhile).not.toContain(pat.name);
  const search = { type: "list", requestId: uuid(), search: "pat" } as const;
  expect(await theirs.ask(search)).toMatchObject({ type: "list", chats: [] });
  await open(
    chatId,
    run,
    chatOf([seat(me), seat(pat), left], { version: 3, name: "The new name" }),
  );
  const { chat } = await openChat(await connect(sam), chatId);
  expect(chat.name).toBe("The old name");
  expect(chat.first.map(({ name }) => name)).toEqual([me.name]);
});

it("carries on only with the same copy once places are back, until the chat is opened", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam], { name: "The first name" });
  await say(await connect(me), chatId, "one");
  const copy = await take(chatId);
  const { rows: before } = await rowsOf("seats", chatId);
  const start = (restoredTo: number | null) => {
    const run = uuid();
    const answer = post("start", chatId, { run, restoredTo, newest: 1 });
    return answer.then((said) => ({ run, said }));
  };
  const closed = { closed: true };

  // Nobody's place was lost, so nothing ties it to the first copy.
  await putBack(chatId, copy, 1, 1_000);
  expect((await start(2_000)).said).toEqual(closed);

  await sql(
    "DELETE FROM seats WHERE chat_id = ? AND member_id = ?",
    chatId,
    sam.memberId,
  );
  const run = await putBack(chatId, copy, 1, 2_000);
  expect((await rowsOf("seats", chatId)).rows).toHaveLength(before.length);
  const refused = await start(3_000);
  expect(refused.said).toEqual({ closed: true, onlyTo: 2_000 });
  // The run that was there goes on.
  await post("rows", chatId, { run, table: "chats", ...copy.get("chats")! });
  expect((await start(2_000)).said).toEqual(closed);

  // Opening it as it is counts only once HQ's state has opened it.
  const opening = await start(null);
  expect(opening.said).toEqual(closed);
  expect((await start(3_000)).said).toEqual({ closed: true, onlyTo: 2_000 });
  await open(chatId, opening.run, chatOf([seat(me), seat(sam)]));
  expect((await start(3_000)).said).toEqual(closed);
});

it("keeps what was archived or cleared after the damage that way, though newer messages come back", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam]);
  const a = await connect(me);
  const b = await connect(sam);
  const first = await say(a, chatId, "one");
  const last = await say(a, chatId, "two");
  const copy = await take(chatId);
  await sql("DELETE FROM messages WHERE id = ?", last.id);
  tick();
  await a.ask({ type: "archive", requestId: uuid(), chatId, archived: true });
  await b.ask({ type: "delete-chat", requestId: uuid(), chatId });

  const run = await putBack(chatId, copy, 2);
  await open(chatId, run, chatOf([seat(me), seat(sam)]));

  const mine = await openChat(await connect(me), chatId);
  expect(mine.items.map(({ id }) => id)).toEqual([first.id, last.id]);
  expect(mine.chat.you.archived).toBe(true);
  const sams = await connect(sam);
  const { items, chat } = await openChat(sams, chatId);
  expect(items).toEqual([]);
  expect(chat.you.unread).toBe(0);
  await say(await connect(me), chatId, "three");
  expect((await openChat(sams, chatId)).chat.you.unread).toBe(1);
});

it("forgets that a message was deleted only after longer than a copy reaches back", async () => {
  const me = person("Made Up Me");
  const chatId = await newChat([me]);
  const a = await connect(me);
  const { id: messageId } = await say(a, chatId, "deleted");
  await a.ask({ type: "delete", requestId: uuid(), chatId, messageId });
  const marks = async () => (await rowsOf("gone_messages", chatId)).rows.length;
  for (const [days, left] of [
    [31, 1],
    [30, 0],
  ] as const) {
    tick(days * 24 * HOUR);
    // The first erases what's old, or the words. The next does what it noted.
    for (let i = 0; i < 3; i += 1) await runDurableObjectAlarm(chapter());
    expect(await marks()).toBe(left);
  }
});

it("doesn't mark a closed chat read, or tell HQ to email about it", async () => {
  const [me, sam] = [person("Made Up Me"), person("Made Up Sam")];
  const chatId = await newChat([me, sam]);
  await say(await connect(me), chatId, "one");
  const b = await connect(sam);
  const copy = await take(chatId);
  const run = await putBack(chatId, copy, 1);
  const unread = async () => {
    const response = await signed("POST", callPath("unread"), {
      memberIds: [sam.memberId],
    });
    const { members } = (await response.json()) as { members: unknown[] };
    return members.length;
  };
  await b.ask({
    type: "mark",
    requestId: uuid(),
    chatIds: [chatId],
    unread: false,
    upTo: Date.now(),
  });
  expect(await unread()).toBe(0);
  await open(chatId, run, chatOf([seat(me), seat(sam)]));
  expect(await unread()).toBe(1);
});

it("puts back who a lost message mentions, still unread and still quiet if an edit added them", async () => {
  const [me, sam, kim] = [person("Me"), person("Sam"), person("Kim")];
  const chatId = await newChat([me, sam, kim]);
  const a = await connect(me);
  tick();
  const at = (who: Person, start: number) => ({
    memberId: who.memberId,
    start,
    length: 4,
  });
  const { messageId, ...sent } = sendCommand(chatId, "@Sam come");
  await a.ask({ ...sent, messageId, mentions: [at(sam, 0)] });
  const mentions = [at(sam, 0), at(kim, 5)];
  await a.ask({
    type: "edit",
    requestId: uuid(),
    chatId,
    messageId,
    text: "@Sam @Kim come",
    mentions,
  });
  const copy = await take(chatId);
  await sql("DELETE FROM messages WHERE chat_id = ?", chatId);
  const run = await putBack(chatId, copy, 1);
  await open(chatId, run, chatOf([seat(me), seat(sam), seat(kim)]));

  const seenBy = async (who: Person) => {
    const { chat, items } = await openChat(await connect(who), chatId);
    expect(items.at(-1)).toMatchObject({ mentions });
    return chat.you.mentionedIn;
  };
  expect(await seenBy(sam)).toBe(messageId);
  expect(await seenBy(kim)).toBeNull();
});

it("leaves a link's card off when it was taken off after the copy", async () => {
  const web = fakeWeb();
  web.titled("https://news.example.org/a", "Made up title");
  const me = person("Made Up Me");
  const chatId = await newChat([me]);
  const a = await connect(me);
  const sent = [];
  for (const words of ["kept", "taken off"]) {
    await readLink(a, "https://news.example.org/a");
    sent.push(await sendLink(a, chatId, `${words} https://news.example.org/a`));
  }
  const [kept, off] = sent as [string, string];
  const copy = await take(chatId);
  await a.ask({
    type: "remove-card",
    requestId: uuid(),
    chatId,
    messageId: off,
    removed: true,
  });

  const state = chatOf([seat(me)], { version: 2 });
  await open(chatId, await putBack(chatId, copy, 2), state);

  const again = await connect(me);
  expect(await cardIn(again, chatId, kept)).toMatchObject({
    title: "Made up title",
  });
  expect(await cardIn(again, chatId, off)).toBeNull();
});
