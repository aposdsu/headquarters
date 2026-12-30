// Putting one damaged chat back from a copy of itself. The copy is the chat's
// own rows, taken before a test damages them with SQL; the restore calls then
// carry it back, and what people can see is read the way a screen reads it.
//
// Files aren't in the service yet, so nothing here covers them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  readAnswer,
  type CallName,
  type ChatState,
  type Command,
  type MessageView,
} from "../../../../lib/messages/contract.ts";
import { RESTORED_TABLES } from "../../../../lib/messages/parts/restore.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  connect,
  everything,
  inObject,
  person,
  putMember,
  putSettings,
  request,
  savedWith,
  SECRETS,
  sendCommand,
  signed,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  alarm,
  begin,
  chatOf,
  closedWith,
  end,
  HOUR,
  list,
  MINUTE,
  newChat,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
  type Said,
} from "./helpers.ts";
import {
  by,
  deletion,
  done,
  editTo,
  reactionsOf,
  reactWith,
} from "./changing.ts";
import { cardIn, fakeWeb, readLink, sendLink } from "./linking.ts";
import { ask, vote } from "./polling.ts";
import { file, share } from "./uploading.ts";

const DAY_MS = 24 * HOUR;

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

// ---- The restore calls ----

/** A call signed with the key only a restore uses. */
async function restoreCall(method: string, path: string, body?: unknown) {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const headers = await signCall(
    SECRETS,
    { method, path, body: text ?? "" },
    Date.now(),
    "restore",
  );
  return request(method, path, text, headers);
}

async function answerOf<T>(name: CallName, response: Response): Promise<T> {
  const text = await response.text();
  expect(response.status, `${name}: ${text}`).toBe(200);
  const answer = readAnswer(name, text);
  expect(answer.ok, `${name}: ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

const counts = async (chatId: string) =>
  answerOf<{ messages: number; files: number; closed: boolean }>(
    "restore-counts",
    await restoreCall("GET", callPath("restore-counts", chatId)),
  );

type Rows = { columns: string[]; rows: (string | number | null)[][] };
/** The chat's rows in the copy, by table, in the order they're sent. */
type Copy = { table: (typeof TABLES)[number]; data: Rows }[];

const TABLES = RESTORED_TABLES;

function take(chatId: string): Promise<Copy> {
  return inObject((state) =>
    TABLES.flatMap((table) => {
      const found = state.storage.sql
        .exec<Record<string, string | number | null>>(
          `SELECT * FROM ${table}
           WHERE ${table === "chats" ? "id" : "chat_id"} = ?
           ${table === "messages" ? "ORDER BY n" : ""}`,
          chatId,
        )
        .toArray();
      if (found.length === 0) return [];
      const columns = Object.keys(found[0]!);
      return [
        {
          table,
          data: {
            columns,
            rows: found.map((row) => columns.map((column) => row[column]!)),
          },
        },
      ];
    }),
  );
}

const rowsOf = (copy: Copy, table: string) =>
  copy.find((one) => one.table === table)!.data;

const newestOf = (copy: Copy) => {
  const { columns, rows } = rowsOf(copy, "messages");
  return Math.max(...rows.map((row) => Number(row[columns.indexOf("n")])));
};

const compare = async (
  chatId: string,
  copy: Copy,
  table: (typeof TABLES)[number] = "messages",
) =>
  answerOf<{ missing: number; damaged: number; rows: number }>(
    "restore-compare",
    await restoreCall("POST", callPath("restore-compare", chatId), {
      table,
      ...rowsOf(copy, table),
    }),
  );

const start = async (chatId: string, copy: Copy, run: string) =>
  answerOf<{ closed: boolean }>(
    "restore-start",
    await restoreCall("POST", callPath("restore-start", chatId), {
      run,
      restoredTo: Date.now(),
      newest: newestOf(copy),
    }),
  );

const sendRows = (chatId: string, run: string, table: string, data: Rows) =>
  restoreCall("POST", callPath("restore-rows", chatId), {
    run,
    table,
    ...data,
  });

/** Sends every table of the copy. Answers what was done with the messages. */
async function load(chatId: string, copy: Copy, run: string) {
  const messages = { added: 0, repaired: 0 };
  for (const { table, data } of copy) {
    const answer = await answerOf<{ added: number; repaired: number }>(
      "restore-rows",
      await sendRows(chatId, run, table, data),
    );
    if (table !== "messages") continue;
    messages.added += answer.added;
    messages.repaired += answer.repaired;
  }
  return messages;
}

const finish = async (
  chatId: string,
  run: string,
  opensWith: "asked" | "newer" = "asked",
) =>
  answerOf(
    "restore-finish",
    await restoreCall("POST", callPath("restore-finish", chatId), {
      run,
      opensWith,
    }),
  );

/** HQ sending the chat's state, with the run when a restore asked for it. */
const fromHq = async (chatId: string, state: ChatState, restored?: string) =>
  answerOf<{ version: number; closed?: true }>(
    "chat",
    await signed("PUT", callPath("chat", chatId), {
      state,
      lines: [],
      ...(restored && { restored }),
    }),
  );

/** A whole restore: start, rows, finish, and the state it asked HQ for. */
async function restore(chatId: string, copy: Copy, state: ChatState) {
  const run = uuid();
  expect(await start(chatId, copy, run)).toEqual({ closed: true });
  const messages = await load(chatId, copy, run);
  await finish(chatId, run);
  expect(await fromHq(chatId, state, run)).toEqual({ version: state.version });
  return messages;
}

// ---- Damage, and what's seen afterwards ----

const sql = (query: string, ...values: (string | number)[]) =>
  inObject((state) => void state.storage.sql.exec(query, ...values));

/** Takes messages away altogether, with what's kept of them. */
async function lose(...messages: Said[]): Promise<void> {
  for (const { id } of messages) {
    await sql("DELETE FROM reactions WHERE message_id = ?", id);
    await sql("DELETE FROM votes WHERE message_id = ?", id);
    await sql("DELETE FROM earlier_wording WHERE message_id = ?", id);
    await sql("DELETE FROM messages WHERE id = ?", id);
  }
}

const garble = (message: Said) =>
  sql("UPDATE messages SET text = ? WHERE id = ?", "#%&!", message.id);

/** The chat's messages as someone who connects now sees them. */
async function seen(who: Person, chatId: string): Promise<MessageView[]> {
  const opened = await openChat(await connect(who), chatId);
  return opened.items.filter(
    (item): item is MessageView => item.kind === "message",
  );
}

const words = (messages: MessageView[]) =>
  messages.map(({ id, text }) => ({ id, text }));
const asSaid = (...said: Said[]) => said.map(({ id, text }) => ({ id, text }));

async function keptOf(chatId: string) {
  const all = (await everything()) as Record<string, Record<string, unknown>[]>;
  return Object.fromEntries(
    TABLES.map((table) => [
      table,
      all[table]!.filter(
        (row) => row[table === "chats" ? "id" : "chat_id"] === chatId,
      ),
    ]),
  );
}

/** Three people, and a chat of theirs with each one's connection. */
async function three() {
  const me = person("Made Up Me");
  const sam = person("Made Up Sam");
  const lee = person("Made Up Lee");
  const people = [me, sam, lee];
  const chatId = await newChat(people);
  const state = chatOf(people.map((one) => seat(one)));
  const a = await connect(me);
  const b = await connect(sam);
  const c = await connect(lee);
  return { me, sam, lee, people, chatId, state, a, b, c };
}

async function refusedAsClosed(
  tab: Tab,
  command: Parameters<Tab["ask"]>[0],
): Promise<void> {
  expect(await tab.ask(command), command.type).toEqual({
    type: "refused",
    requestId: command.requestId,
    why: "closed",
  });
}

/** Something a member does to the chat on their own list, a moment later. */
async function arrange(
  tab: Tab,
  what:
    | { type: "mute"; until: "for-good"; mentions: boolean }
    | { type: "pin-chat"; pinned: boolean }
    | { type: "archive"; archived: boolean }
    | { type: "delete-chat" },
  chatId: string,
): Promise<void> {
  tick();
  const command = { ...what, requestId: uuid(), chatId } as Command;
  expect(await tab.ask(command), what.type).toEqual({
    type: "done",
    requestId: command.requestId,
  });
}

/** The chat's row for someone who connects now, archived or not. */
async function rowFor(who: Person, chatId: string) {
  const tab = await connect(who);
  const listed = await list(tab);
  const archived = await tab.ask({
    type: "list",
    requestId: uuid(),
    only: "archived",
  });
  expect(archived.type).toBe("list");
  return [
    ...listed.chats,
    ...(archived as { chats: typeof listed.chats }).chats,
  ].find((chat) => chat.chatId === chatId);
}

// ---- The tests ----

describe("Restoring one damaged chat", () => {
  it("Confirm missing and damaged messages come back in order with their reactions, later messages stay and another chat isn't touched", async () => {
    const { me, sam, chatId, state, a, b } = await three();
    const m1 = await say(a, chatId, "one");
    const m2 = await say(b, chatId, "two");
    const m3 = await say(a, chatId, "three");
    const m4 = await say(b, chatId, "four");
    const m5 = await say(a, chatId, "five");
    await done(b, reactWith(chatId, m2.id, "👍"));
    await done(b, reactWith(chatId, m4.id, "🎉"));
    tick();
    await done(a, editTo(chatId, m3.id, "three, reworded"));
    const other = await newChat([me, sam]);
    await say(a, other, "elsewhere, before the copy");
    const copy = await take(chatId);

    const m6 = await say(a, chatId, "six, since the copy");
    const m7 = await say(b, chatId, "seven, since the copy");
    await say(a, other, "elsewhere, since the copy");

    await lose(m2, m3);
    await garble(m4);
    await sql("UPDATE chats SET name = ? WHERE id = ?", "#%&!", chatId);
    await sql(
      "DELETE FROM seats WHERE chat_id = ? AND member_id = ?",
      chatId,
      sam.memberId,
    );
    const otherBefore = await keptOf(other);

    expect(await counts(chatId)).toEqual({
      messages: 5,
      files: 0,
      closed: false,
    });
    expect(await compare(chatId, copy)).toMatchObject({
      missing: 2,
      damaged: 1,
    });

    expect(await restore(chatId, copy, state)).toEqual({
      added: 2,
      repaired: 1,
    });

    expect(await keptOf(other), "the other chat").toEqual(otherBefore);
    const after = await seen(sam, chatId);
    expect(words(after)).toEqual(
      asSaid(m1, m2, { ...m3, text: "three, reworded" }, m4, m5, m6, m7),
    );
    expect(reactionsOf(after[1]!)).toEqual([by("👍", sam)]);
    expect(reactionsOf(after[3]!)).toEqual([by("🎉", sam)]);
    const top = await openChat(await connect(me), chatId);
    expect(top.chat.name).toBe("Made Up Group");
    expect(await counts(chatId)).toEqual({
      messages: 7,
      files: 0,
      closed: false,
    });
  });

  it("Confirm a lost poll comes back with its votes, and never a vote of an account deleted since the copy", async () => {
    const { me, sam, lee, chatId, a, b, c } = await three();
    const poll = await ask(a, chatId, "Where to eat?", ["Tacos", "Pho"]);
    await done(a, vote(chatId, poll.id, [0]));
    await done(b, vote(chatId, poll.id, [1]));
    await done(c, vote(chatId, poll.id, [1]));
    const copy = await take(chatId);

    for (let erased = false; !erased;) {
      const response = await signed(
        "DELETE",
        callPath("delete-member", lee.memberId),
        undefined,
      );
      erased = ((await response.json()) as { done: boolean }).done;
    }
    await lose(poll);
    const state = chatOf(
      [
        seat(me),
        seat(sam),
        seat(lee, {
          inChat: false,
          leftHow: "removed",
          gone: "account-deleted",
          periods: [{ from: 1_000, until: Date.now() }],
        }),
      ],
      { version: 2 },
    );

    await restore(chatId, copy, state);

    const [back] = await seen(sam, chatId);
    expect(back!.poll).toMatchObject({
      options: [
        { text: "Tacos", votes: 1 },
        { text: "Pho", votes: 1 },
      ],
      voters: 2,
      yours: [1],
    });
    expect(JSON.stringify((await keptOf(chatId)).votes)).not.toContain(
      lee.memberId,
    );
  });

  it("Confirm a lost link card comes back with its message", async () => {
    const page = "https://news.example.org/food-drive";
    const web = fakeWeb();
    web.titled(page, "Spring Food Drive Wrap-up");
    await putSettings({
      version: 1,
      appUrl: "https://app.made-up.org",
      appName: "Made Up App",
    });
    const { sam, chatId, state, a, b } = await three();
    await readLink(a, page);
    const id = await sendLink(a, chatId, page);
    const shown = await cardIn(b, chatId, id);
    expect(shown).toMatchObject({ kind: "link", address: page });
    const copy = await take(chatId);

    await lose({ id, text: page } as Said);
    expect(words(await seen(sam, chatId))).toEqual([]);
    await restore(chatId, copy, state);

    const [back] = await seen(sam, chatId);
    expect(back).toMatchObject({ id, text: page, card: shown });
  });

  it("Confirm someone who changed their vote since the copy is counted once, with their newest choice", async () => {
    const { me, chatId, state, a, b } = await three();
    const poll = await ask(a, chatId, "Where to eat?", ["Tacos", "Pho"]);
    await done(b, vote(chatId, poll.id, [0]));
    const lost = await say(a, chatId, "lost in the damage");
    const copy = await take(chatId);
    tick();
    await done(b, vote(chatId, poll.id, [1]));
    await lose(lost);

    await restore(chatId, copy, state);

    const [back] = await seen(me, chatId);
    expect(back!.poll).toMatchObject({
      options: [
        { text: "Tacos", votes: 0 },
        { text: "Pho", votes: 1 },
      ],
      voters: 1,
    });
  });

  it("Confirm nothing deleted, removed or edited since the copy is undone", async () => {
    const { me, chatId, state, a } = await three();
    const gone = await say(a, chatId, "Vantablack deleted");
    const removed = await say(a, chatId, "Vantablack removed");
    const edited = await say(a, chatId, "the old words");
    const lost = await say(a, chatId, "lost in the damage");
    const copy = await take(chatId);

    tick();
    await done(a, deletion(chatId, gone.id));
    const taken = await signed("POST", callPath("remove-reported", chatId), {
      reportId: uuid(),
      messageId: removed.id,
    });
    expect(await taken.json()).toEqual({ removed: true });
    await done(a, editTo(chatId, edited.id, "the newest words"));
    await lose(lost);

    expect(await compare(chatId, copy)).toMatchObject({
      missing: 1,
      damaged: 0,
    });
    await restore(chatId, copy, state);

    const after = await seen(me, chatId);
    expect(after.map(({ id, text, gone }) => ({ id, text, gone }))).toEqual([
      { id: gone.id, text: "", gone: "deleted" },
      { id: removed.id, text: "", gone: "removed" },
      { id: edited.id, text: "the newest words", gone: null },
      { id: lost.id, text: "lost in the damage", gone: null },
    ]);
  });

  it("Confirm nothing of an account deleted since the copy comes back", async () => {
    const { me, sam, lee, chatId, a, c } = await three();
    const mine = await say(a, chatId, "mine to keep");
    const theirs = await say(c, chatId, "Vantablack from Lee");
    await done(c, reactWith(chatId, mine.id, "👍"));
    const copy = await take(chatId);

    for (let erased = false; !erased;) {
      const response = await signed(
        "DELETE",
        callPath("delete-member", lee.memberId),
        undefined,
      );
      erased = ((await response.json()) as { done: boolean }).done;
    }
    await lose(mine);
    const state = chatOf(
      [
        seat(me),
        seat(sam),
        seat(lee, {
          inChat: false,
          leftHow: "removed",
          gone: "account-deleted",
          periods: [{ from: 1_000, until: Date.now() }],
        }),
      ],
      { version: 2 },
    );

    expect(await compare(chatId, copy)).toMatchObject({
      missing: 1,
      damaged: 0,
    });
    await restore(chatId, copy, state);

    const after = await seen(me, chatId);
    expect(words(after)).toEqual(asSaid(mine));
    expect(after[0]!.reactions).toEqual([]);
    expect(await savedWith(theirs.text)).toBe(0);
    const kept = await keptOf(chatId);
    expect(
      JSON.stringify([kept.messages, kept.reactions, kept.earlier_wording]),
    ).not.toContain(lee.memberId);
    expect(JSON.stringify(kept.seats)).not.toContain(lee.memberId);
  });

  it("Confirm a message past 12 months doesn't come back", async () => {
    const { me, chatId, state, a } = await three();
    const old = await say(a, chatId, "Vantablack from last year");
    tick(366 * DAY_MS);
    const recent = await say(await connect(me), chatId, "from this week");
    const copy = await take(chatId);
    await lose(old, recent);

    expect(await compare(chatId, copy)).toMatchObject({
      missing: 1,
      damaged: 0,
    });
    expect(await restore(chatId, copy, state)).toEqual({
      added: 1,
      repaired: 0,
    });
    expect(words(await seen(me, chatId))).toEqual(asSaid(recent));
    expect(await savedWith(old.text)).toBe(0);
  });

  it("Confirm how far someone has read is kept as it was just before the restore", async () => {
    const { me, chatId, state, a, b } = await three();
    const said: Said[] = [];
    for (const text of ["one", "two", "three", "four"])
      said.push(await say(b, chatId, text));
    const copy = await take(chatId);
    await a.ask({
      type: "read",
      requestId: uuid(),
      chatId,
      upTo: said[2]!.id,
    });
    await lose(said[0]!);

    await restore(chatId, copy, state);

    const listed = await list(await connect(me));
    expect(listed.chats.find((chat) => chat.chatId === chatId)).toMatchObject({
      you: { unread: 1 },
    });
  });

  it("Confirm HQ's state decides who is in a restored chat and what each person can read", async () => {
    const { me, sam, lee, chatId, a } = await three();
    const m1 = await say(a, chatId, "before");
    const m2 = await say(a, chatId, "also before");
    tick();
    const narrowedAt = Date.now();
    const m3 = await say(a, chatId, "after");
    const copy = await take(chatId);
    await lose(m1, m3);
    const pat = person("Made Up Pat");
    await signed("PUT", callPath("member", pat.memberId), {
      version: 1,
      name: pat.name,
      mayUse: true,
      maySend: true,
      showSeen: true,
      showOnline: true,
      blocked: [],
      devices: [],
      push: false,
    });
    // Since the damage: Sam reads only from then on, Lee is gone, Pat is new.
    const state = chatOf(
      [
        seat(me),
        seat(sam, { periods: [{ from: narrowedAt, until: null }] }),
        seat(pat),
      ],
      { version: 2, name: "Renamed since" },
    );

    await restore(chatId, copy, state);

    expect(words(await seen(me, chatId))).toEqual(asSaid(m1, m2, m3));
    expect(words(await seen(sam, chatId))).toEqual(asSaid(m3));
    expect(words(await seen(pat, chatId))).toEqual(asSaid(m1, m2, m3));
    const out = await connect(lee);
    expect(
      await out.ask({ type: "open", requestId: uuid(), chatId }),
    ).toMatchObject({ type: "refused", why: "not-found" });
    const top = await openChat(await connect(me), chatId);
    expect(top.chat.name).toBe("Renamed since");
  });

  it("Confirm a reaction taken back on a message that's still there isn't put back", async () => {
    const { me, chatId, state, a, b } = await three();
    const still = await say(a, chatId, "still here");
    const lost = await say(a, chatId, "lost in the damage");
    await done(b, reactWith(chatId, still.id, "👍"));
    const copy = await take(chatId);
    tick();
    await done(b, reactWith(chatId, still.id, null));
    await lose(lost);

    await restore(chatId, copy, state);

    const after = await seen(me, chatId);
    expect(words(after)).toEqual(asSaid(still, lost));
    expect(after[0]!.reactions).toEqual([]);
  });

  it("Confirm a restore that stopped partway finishes when it's run again, with nothing there twice", async () => {
    const { me, sam, chatId, state, a, b } = await three();
    const said: Said[] = [];
    for (let i = 1; i <= 8; i += 1)
      said.push(await say(a, chatId, `message ${i}`));
    for (const one of said) await done(b, reactWith(chatId, one.id, "👍"));
    const copy = await take(chatId);
    await lose(...said);

    const first = uuid();
    await start(chatId, copy, first);
    const half = rowsOf(copy, "messages");
    await load(
      chatId,
      copy.map((one) =>
        one.table === "messages"
          ? { ...one, data: { ...half, rows: half.rows.slice(0, 4) } }
          : one,
      ),
      first,
    );

    const second = uuid();
    expect(await start(chatId, copy, second)).toEqual({ closed: true });
    const late = await sendRows(chatId, first, "messages", half);
    expect(late.status, "rows of the run taken over").toBeGreaterThanOrEqual(
      400,
    );
    expect(await load(chatId, copy, second)).toEqual({
      added: 4,
      repaired: 0,
    });
    expect(await load(chatId, copy, second), "the same rows again").toEqual({
      added: 0,
      repaired: 0,
    });
    await finish(chatId, second);
    expect(await fromHq(chatId, state, second)).toEqual({ version: 1 });

    const after = await seen(me, chatId);
    expect(words(after)).toEqual(asSaid(...said));
    for (const message of after)
      expect(reactionsOf(message)).toEqual([by("👍", sam)]);
  });

  it("Confirm a deleted chat can't be restored", async () => {
    const { chatId, a } = await three();
    const said = await say(a, chatId, "Vantablack in a deleted chat");
    const copy = await take(chatId);
    const erased = await signed(
      "DELETE",
      callPath("delete-chat", chatId),
      undefined,
    );
    expect(erased.status).toBe(200);

    const run = uuid();
    expect(await start(chatId, copy, run)).toEqual({ closed: false });
    const sent = await sendRows(
      chatId,
      run,
      "messages",
      rowsOf(copy, "messages"),
    );
    expect(sent.status).toBeGreaterThanOrEqual(400);
    expect(await savedWith(said.text)).toBe(0);
    expect((await keptOf(chatId)).chats).toEqual([]);
  });

  it("Confirm a chat being restored can't be read or written, while every other chat works", async () => {
    const { me, sam, chatId, state, a, b } = await three();
    const said = await say(b, chatId, "unread by me");
    const other = await newChat([me, sam]);
    const copy = await take(chatId);
    expect(await start(chatId, copy, uuid())).toEqual({ closed: true });
    expect((await counts(chatId)).closed).toBe(true);

    const refused = async () => {
      await refusedAsClosed(a, { type: "open", requestId: uuid(), chatId });
      await refusedAsClosed(a, sendCommand(chatId, "let me in"));
      await refusedAsClosed(a, {
        type: "read",
        requestId: uuid(),
        chatId,
        upTo: said.id,
      });
      await refusedAsClosed(a, reactWith(chatId, said.id, "👍"));
    };
    await refused();

    const listed = await list(a);
    expect(listed.chats.find((chat) => chat.chatId === chatId)).toMatchObject({
      last: null,
      you: { unread: 0 },
    });
    const report = await signed("POST", callPath("report", chatId), {
      reportId: uuid(),
      messageId: said.id,
      reporterId: me.memberId,
    });
    expect(report.status, "a report while it's closed").toBe(503);

    const elsewhere = await say(a, other, "the other chat works");
    expect(words(await seen(sam, other))).toEqual(asSaid(elsewhere));

    const renamed = { ...state, version: 2, name: "Renamed while closed" };
    expect(await fromHq(chatId, renamed)).toEqual({
      version: 2,
      closed: true,
    });
    await refused();
  });

  it("Confirm only the state this restore asked for opens the chat, never an older one, and tabs that had it open load it again", async () => {
    const { me, chatId, state, a } = await three();
    const held = { ...state, version: 3 };
    await putChat(chatId, held);
    const said = await say(a, chatId, "one");
    await openChat(a, chatId);
    const copy = await take(chatId);
    const run = uuid();
    await start(chatId, copy, run);
    await load(chatId, copy, run);
    expect(await fromHq(chatId, held, run), "before it's finished").toEqual({
      version: 3,
      closed: true,
    });
    await finish(chatId, run);

    const older = { ...state, version: 2 };
    const newer = { ...state, version: 4 };
    for (const [what, sent, restored, version] of [
      ["an older one that was late", older, undefined, 3],
      ["an older one for this run", older, run, 3],
      ["the same one by itself", held, undefined, 3],
      ["the same one for another run", held, uuid(), 3],
      ["a newer one by itself", newer, undefined, 4],
      ["the one that's now older, for this run", held, run, 4],
    ] as const) {
      expect(await fromHq(chatId, sent, restored), what).toEqual({
        version,
        closed: true,
      });
    }

    expect(await fromHq(chatId, newer, run)).toEqual({ version: 4 });
    await closedWith(a, "the tab that had the chat open");
    expect(words(await seen(me, chatId))).toEqual(asSaid(said));
  });

  it("Confirm the version already held opens the chat when this restore asked for it", async () => {
    const { me, chatId, state, a } = await three();
    const said = await say(a, chatId, "one");
    await restore(chatId, await take(chatId), state);
    expect(words(await seen(me, chatId))).toEqual(asSaid(said));
  });

  it("Confirm a copy of HQ that can't be asked opens the chat with its next newer state", async () => {
    const { me, chatId, state, a } = await three();
    const held = { ...state, version: 3 };
    await putChat(chatId, held);
    const said = await say(a, chatId, "one");
    const copy = await take(chatId);
    const run = uuid();
    await start(chatId, copy, run);
    await load(chatId, copy, run);
    await finish(chatId, run, "newer");

    for (const version of [2, 3]) {
      expect(await fromHq(chatId, { ...state, version })).toEqual({
        version: 3,
        closed: true,
      });
    }
    expect(await fromHq(chatId, { ...state, version: 4 })).toEqual({
      version: 4,
    });
    expect(words(await seen(me, chatId))).toEqual(asSaid(said));
  });

  it("Confirm looking at what a restore would do changes nothing", async () => {
    const { chatId, a } = await three();
    const one = await say(a, chatId, "one");
    const two = await say(a, chatId, "two");
    const copy = await take(chatId);
    await lose(one);
    await garble(two);
    const before = await everything();

    expect(await counts(chatId)).toEqual({
      messages: 1,
      files: 0,
      closed: false,
    });
    expect(await compare(chatId, copy)).toMatchObject({
      missing: 1,
      damaged: 1,
    });
    let rows = 0;
    for (const { table } of copy)
      rows += (await compare(chatId, copy, table)).rows;
    expect(rows, "rows that putting it back would write").toBeGreaterThan(0);

    expect(await everything()).toEqual(before);
  });

  it("Confirm a chat with nothing lost or damaged would have no rows written", async () => {
    const { chatId, a, b } = await three();
    const one = await say(a, chatId, "one");
    await say(a, chatId, "two");
    await done(b, reactWith(chatId, one.id, "👍"));
    tick();
    await done(a, editTo(chatId, one.id, "one, reworded"));
    const poll = await ask(a, chatId, "Pizza?", ["Yes", "No"]);
    await done(b, vote(chatId, poll.id, [1]));
    await share(a, chatId, [file()]);
    const copy = await take(chatId);

    expect(copy.map(({ table }) => table).sort()).toEqual([...TABLES].sort());
    for (const { table } of copy)
      expect(await compare(chatId, copy, table), table).toEqual({
        missing: 0,
        damaged: 0,
        rows: 0,
      });
  });

  it("Confirm the restore calls refuse every key but their own, HQ's calling key included", async () => {
    const { chatId, a } = await three();
    await say(a, chatId, "one");
    const copy = await take(chatId);
    const run = uuid();
    const messages = rowsOf(copy, "messages");
    const calls: [string, CallName, unknown][] = [
      ["GET", "restore-counts", undefined],
      ["POST", "restore-compare", { table: "messages", ...messages }],
      [
        "POST",
        "restore-start",
        { run, restoredTo: Date.now(), newest: newestOf(copy) },
      ],
      ["POST", "restore-rows", { run, table: "messages", ...messages }],
      ["POST", "restore-finish", { run, opensWith: "asked" }],
    ];
    const before = await everything();

    for (const [method, name, body] of calls) {
      const path = callPath(name, chatId);
      const text = body === undefined ? undefined : JSON.stringify(body);
      const withKey = async (current: string, use: "call" | "restore") =>
        request(
          method,
          path,
          text,
          await signCall(
            { current },
            { method, path, body: text ?? "" },
            Date.now(),
            use,
          ),
        );
      expect(
        (await withKey(SECRETS.current, "call")).status,
        `${name} with HQ's calling key`,
      ).toBe(401);
      expect(
        (await withKey("another-made-up-secret-altogether-x", "restore"))
          .status,
        `${name} with another secret`,
      ).toBe(401);
      expect(
        (await request(method, path, text)).status,
        `${name} unsigned`,
      ).toBe(401);
    }

    expect(await everything()).toEqual(before);
  });

  it("Confirm rows for a run that didn't start are refused and nothing is written", async () => {
    const { chatId, a } = await three();
    const said = await say(a, chatId, "one");
    const copy = await take(chatId);
    await lose(said);
    const before = await everything();

    const sent = await sendRows(
      chatId,
      uuid(),
      "messages",
      rowsOf(copy, "messages"),
    );

    expect(sent.status).toBeGreaterThanOrEqual(400);
    expect(await everything()).toEqual(before);
  });

  it("Confirm each person's mute, pin and archive stay as they were just before the restore", async () => {
    const { me, sam, lee, chatId, state, a, b, c } = await three();
    const lost = await say(a, chatId, "lost in the damage");
    await say(a, chatId, "two");
    const copy = await take(chatId);
    await arrange(
      a,
      { type: "mute", until: "for-good", mentions: true },
      chatId,
    );
    await arrange(b, { type: "pin-chat", pinned: true }, chatId);
    await arrange(c, { type: "archive", archived: true }, chatId);
    const people = [me, sam, lee];
    const before = [];
    for (const who of people) before.push((await rowFor(who, chatId))?.you);
    expect(before[0]).toMatchObject({ mutedUntil: "for-good" });
    expect(before[1]!.pinnedAt).not.toBeNull();
    expect(before[2]).toMatchObject({ archived: true });
    await lose(lost);

    await restore(chatId, copy, state);

    for (const [i, who] of people.entries()) {
      const you = (await rowFor(who, chatId))?.you;
      expect(you, who.name).toMatchObject({
        mutedUntil: before[i]!.mutedUntil,
        pinnedAt: before[i]!.pinnedAt,
        archived: before[i]!.archived,
      });
    }
  });

  it("Confirm a chat someone deleted for themselves since the copy stays cleared for them", async () => {
    const { me, sam, chatId, state, a, b } = await three();
    const m1 = await say(a, chatId, "one");
    const m2 = await say(a, chatId, "two");
    const copy = await take(chatId);
    await arrange(b, { type: "delete-chat" }, chatId);
    await lose(m1);

    await restore(chatId, copy, state);

    expect(words(await seen(sam, chatId))).toEqual([]);
    expect(words(await seen(me, chatId))).toEqual(asSaid(m1, m2));
  });

  it("Confirm what someone had cleared stays hidden from them when the damage lost how far that was", async () => {
    const { me, sam, chatId, state, a, b } = await three();
    const m1 = await say(a, chatId, "one");
    const m2 = await say(a, chatId, "two");
    await arrange(b, { type: "delete-chat" }, chatId);
    const m3 = await say(a, chatId, "three, after it was cleared");
    const copy = await take(chatId);
    await sql(
      "UPDATE seats SET cleared_n = NULL WHERE chat_id = ? AND member_id = ?",
      chatId,
      sam.memberId,
    );

    await restore(chatId, copy, state);

    expect(words(await seen(sam, chatId))).toEqual(asSaid(m3));
    expect(words(await seen(me, chatId))).toEqual(asSaid(m1, m2, m3));
  });

  it("Confirm someone who left since the copy learns nothing newer when the damage lost their place", async () => {
    const { me, sam, lee, chatId, a } = await three();
    await say(a, chatId, "while everyone was here");
    const copy = await take(chatId);
    tick();
    const left = seat(sam, {
      inChat: false,
      leftHow: "left",
      periods: [{ from: 1_000, until: Date.now() }],
    });
    await putChat(chatId, chatOf([seat(me), left, seat(lee)], { version: 2 }));
    tick();
    const pat = person("Made Up Newcomer");
    await putMember(pat);
    const state = chatOf([seat(me), left, seat(lee), seat(pat)], {
      version: 3,
      name: "Renamed after they left",
    });
    await putChat(chatId, state);
    await sql(
      "DELETE FROM seats WHERE chat_id = ? AND member_id = ?",
      chatId,
      sam.memberId,
    );

    await restore(chatId, copy, state);

    const theirs = await connect(sam);
    const got = JSON.stringify([
      await list(theirs),
      await theirs.ask({ type: "open", requestId: uuid(), chatId }),
    ]);
    expect(got).not.toContain("Renamed after they left");
    expect(got).not.toContain(pat.name);
    const mine = await openChat(await connect(me), chatId);
    expect(mine.chat.name).toBe("Renamed after they left");
  });

  it("Confirm a message deleted or removed 20 days ago stays that way when its row was lost", async () => {
    const { me, chatId, state, a } = await three();
    const deleted = await say(a, chatId, "Vantablack deleted long ago");
    const removed = await say(a, chatId, "Ultramarine removed long ago");
    const copy = await take(chatId);
    tick();
    await done(a, deletion(chatId, deleted.id));
    const taken = await signed("POST", callPath("remove-reported", chatId), {
      reportId: uuid(),
      messageId: removed.id,
    });
    expect(await taken.json()).toEqual({ removed: true });
    tick(20 * DAY_MS);
    for (let i = 0; i < 3; i += 1) {
      tick(MINUTE);
      await alarm();
    }
    await lose(deleted, removed);

    await restore(chatId, copy, state);

    const after = await seen(me, chatId);
    expect(after.map(({ id, text, gone }) => ({ id, text, gone }))).toEqual([
      { id: deleted.id, text: "", gone: "deleted" },
      { id: removed.id, text: "", gone: "removed" },
    ]);
    expect(await savedWith(deleted.text)).toBe(0);
    expect(await savedWith(removed.text)).toBe(0);
  });
});
