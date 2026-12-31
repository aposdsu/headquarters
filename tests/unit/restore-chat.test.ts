import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { crc32 } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  matchCall,
  type CallBody,
  type CallName,
} from "../../lib/messages/contract.ts";
import { checkCall } from "../../lib/messages/sign.ts";
import { Stop, type Env } from "../../scripts/messages-live.ts";
import { askedFor, restoreChat } from "../../scripts/messages/restore-chat.ts";

const CHAT = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const PREVIEW = "https://preview.example.test";
const SECRET = "d".repeat(40);
const NOW = new Date("2027-03-14T18:00:00Z");
const TIME = "2027-03-14T09:00:00-07:00";
const pauses = [0, 0];

let folder: string;
let env: Env;
/** What Cloudflare answers when it's asked for the copy, first to last. */
let exports: (() => Response)[];
let asked: URL[];
/** Every signed call, in order. */
let calls: { name: CallName; body: unknown }[];
let answers: Partial<Record<CallName, (body: never) => unknown>>;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "restore-test-"));
  env = {
    DO: "restore",
    COPY: "previews",
    CHAT,
    TIME,
    HQ: PREVIEW,
    CLOUDFLARE_DEPLOY_TOKEN: "made-up-token",
    R2_ACCOUNT_ID: "made-up-account",
    MESSAGES_SECRET_DEV: SECRET,
    RUNNER_TEMP: folder,
  };
  exports = [() => copyOf(250)];
  asked = [];
  calls = [];
  answers = {
    "restore-counts": () => ({ messages: 9, files: 0, closed: false }),
    "restore-compare": ({ table, rows }: CallBody<"restore-compare">) =>
      table === "messages"
        ? { missing: rows.length - 1, damaged: 1, rows: 2 * rows.length }
        : { missing: 0, damaged: 0, rows: 1 },
    "restore-start": () => ({ closed: true }),
    "restore-rows": ({ table, rows }: CallBody<"restore-rows">) => ({
      added: table === "messages" ? rows.length : 0,
      repaired: 0,
    }),
    "restore-finish": () => ({ ok: true }),
    restorable: () => ({ known: true }),
    restored: () => ({ arrived: true }),
  };
  vi.stubGlobal("fetch", answer);
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(folder, { recursive: true, force: true });
});

async function answer(input: string, init: RequestInit = {}) {
  const url = new URL(input);
  if (url.host === "api.cloudflare.com") {
    if (url.pathname.endsWith("/subdomain"))
      return Response.json({ result: { subdomain: "made-up" } });
    if (url.pathname.endsWith("/namespaces"))
      return Response.json({
        result: [
          { id: "live", script: "app-messages", class: "ChapterMessages" },
          { id: "links", script: "app-messages-dev", class: "LinkReader" },
          { id: "dev", script: "app-messages-dev", class: "ChapterMessages" },
        ],
      });
    asked.push(url);
    return (exports.length > 1 ? exports.shift()! : exports[0]!)();
  }
  const toHq = url.origin === PREVIEW;
  if (!toHq) expect(url.host).toBe("app-messages-dev.made-up.workers.dev");
  const { call } = matchCall(
    toHq ? "hq" : "service",
    init.method!,
    url.pathname,
  )!;
  const body = init.body as string | undefined;
  const signed = await checkCall(
    { current: SECRET },
    { method: init.method!, path: url.pathname, body },
    new Headers(init.headers),
    Date.now(),
    "restore",
  );
  expect(signed, call.name).toBe(true);
  const read = body === undefined ? null : JSON.parse(body);
  calls.push({ name: call.name, body: read });
  const said = answers[call.name]!(read as never);
  return said instanceof Response ? said : Response.json(said);
}

/** A ZIP that packs nothing, which is how Cloudflare sends one. */
function zip(files: Record<string, Buffer>): Response {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const file = [Buffer.from("PK\x03\x04"), about, Buffer.from(name), data];
    parts.push(...file);
    list.push(
      Buffer.from("PK\x01\x02\x14\0", "latin1"),
      about,
      place,
      Buffer.from(name),
    );
    at += Buffer.concat(file).length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  return new Response(Buffer.concat([...parts, names, end]));
}

/** A copy with this many messages in the chat, all of them still in the log. */
function copyOf(count: number, more: Record<string, Buffer> = {}): Response {
  const file = path.join(folder, "made.sqlite");
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
    CREATE TABLE chats (id TEXT PRIMARY KEY, version INTEGER);
    CREATE TABLE messages (chat_id TEXT, n INTEGER, id TEXT, kind TEXT, text TEXT);
    CREATE TABLE seats (member_id TEXT, chat_id TEXT);
    INSERT INTO chats VALUES ('${CHAT}', 4), ('${OTHER}', 2);
    INSERT INTO seats VALUES ('pat', '${CHAT}'), ('pat', '${OTHER}');
    INSERT INTO messages VALUES ('${OTHER}', 1, 'theirs', 'message', 'Not this one');`);
  const insert = db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?, ?)");
  // Saved out of order, to be sent in order.
  for (let n = count; n > 0; n -= 1)
    insert.run(CHAT, n, `m${n}`, "message", `Private words ${n}`);
  const files = {
    "main.sqlite": readFileSync(file),
    "main.sqlite-wal": readFileSync(`${file}-wal`),
    ...more,
  };
  db.close();
  rmSync(file);
  return zip(files);
}

const go = () => restoreChat(env, { now: NOW, pauses });
const names = () => calls.map((call) => call.name);
const sent = (name: CallName) =>
  calls.filter((call) => call.name === name).map((call) => call.body);

it("only looks, and says how much would come back", async () => {
  env.DO = "look";
  const said = await go();
  expect(said).toContain("250 messages in the copy");
  expect(said).toContain("9 messages there now");
  expect(said).toContain("bring back 248 messages and mend 2 messages");
  expect(said).toContain("about 502 rows, of the 50,000");
  expect(said).not.toContain("days");
  expect(said).not.toContain("Private words");
  expect(new Set(names())).toEqual(
    new Set(["restore-counts", "restore-compare"]),
  );
  expect(asked[0]!.pathname).toContain("/namespaces/dev/export");
  expect(Object.fromEntries(asked[0]!.searchParams)).toEqual({
    durable_object_name: "chapter",
    jurisdiction: "none",
    timestamp: "2027-03-14T16:00:00.000Z",
  });
});

it("sends only this chat's rows, some at a time and in order, then has HQ open it", async () => {
  expect(await go()).toContain("brought back 250 messages");
  const rows = sent("restore-rows") as CallBody<"restore-rows">[];
  expect(rows.map(({ table, rows }) => [table, rows.length])).toEqual([
    ["chats", 1],
    ["messages", 200],
    ["messages", 50],
    ["seats", 1],
  ]);
  const messages = rows.filter(({ table }) => table === "messages");
  expect(messages.flatMap((part) => part.rows.map((row) => row[1]))).toEqual(
    Array.from({ length: 250 }, (_, i) => i + 1),
  );
  expect(JSON.stringify(rows)).not.toContain(OTHER);

  const [start] = sent("restore-start") as CallBody<"restore-start">[];
  expect(start).toMatchObject({
    newest: 250,
    restoredTo: Date.parse("2027-03-14T16:00:00Z"),
  });
  expect(sent("restore-finish")).toEqual([
    { run: start!.run, opensWith: "asked" },
  ]);
  expect(sent("restored")).toEqual([
    {
      chatId: CHAT,
      restoredTo: Date.parse("2027-03-14T16:00:00Z"),
      run: start!.run,
    },
  ]);
  expect(readdirSync(folder), "nothing is left of the copy").toEqual([]);
});

it("leaves a preview that can't be called to open the chat itself", async () => {
  env.HQ = "none";
  expect(await go()).toContain("still closed");
  expect(sent("restore-finish")).toMatchObject([{ opensWith: "newer" }]);
  expect(names()).not.toContain("restored");
});

it("fails, and says the chat stays closed, when HQ can't be reached", async () => {
  for (const said of [
    () => ({ arrived: false }),
    () => new Response(null, { status: 401 }),
  ]) {
    answers.restored = said;
    await expect(go()).rejects.toThrow(/still closed/);
  }
});

it("restores nothing from a copy that's incomplete, broken or without the chat", async () => {
  for (const [copy, why] of [
    [() => copyOf(3, { "INCOMPLETE.txt": Buffer.from("!") }), /incomplete/],
    [() => new Response("not a ZIP"), /can't be opened/],
    [() => new Response(null, { status: 404 }), /nothing saved/],
  ] as const) {
    exports = [copy];
    await expect(go()).rejects.toThrow(why);
  }
  env.CHAT = "00000000-0000-4000-8000-000000000009";
  exports = [() => copyOf(3)];
  await expect(go()).rejects.toThrow(/has no chat/);
  expect(calls).toEqual([]);
  expect(readdirSync(folder)).toEqual([]);
});

it("restores nothing when the log isn't the database's, because the newest writes are only there", async () => {
  const file = path.join(folder, "plain.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE chats (id TEXT PRIMARY KEY)");
  db.close();
  const plain = readFileSync(file);
  rmSync(file);
  exports = [
    () => zip({ "main.sqlite": plain, "main.sqlite-wal": Buffer.from("log") }),
  ];
  await expect(go()).rejects.toThrow(/can't be opened/);
});

it("asks again when Cloudflare is busy, and gives its reason when it refuses", async () => {
  exports = [() => new Response(null, { status: 503 }), () => copyOf(1)];
  expect(await go()).toContain("brought back 1 message ");
  exports = [
    () =>
      Response.json(
        { errors: [{ code: 1234, message: "Not on this plan" }] },
        { status: 403 },
      ),
  ];
  await expect(go()).rejects.toThrow("403: 1234, Not on this plan");
});

it("stops when HQ deleted the chat, and when the day's limit is reached", async () => {
  answers["restore-start"] = () => ({ closed: false });
  await expect(go()).rejects.toThrow(/The app deleted/);
  expect(names()).toEqual(["restorable", "restore-start"]);
  answers["restore-start"] = () =>
    Response.json(
      { ok: false, pausedUntil: 1_805_000_000_000 },
      { status: 503 },
    );
  await expect(go()).rejects.toThrow(/limit for the day/);
});

it("sends nothing while a restore to another time isn't finished, and says which", async () => {
  answers["restore-start"] = () => ({
    closed: true,
    onlyTo: Date.parse("2027-03-13T16:00:00Z"),
  });
  await expect(go()).rejects.toThrow(
    /to 2027-03-13T16:00:00.000Z.*open the chat as it is first/,
  );
  expect(names()).toEqual(["restorable", "restore-start"]);
});

it("says when a restore takes more than a day", async () => {
  env.DO = "look";
  answers["restore-compare"] = () => ({ missing: 0, damaged: 0, rows: 20_000 });
  expect(await go()).toContain("about 80,000 rows");
  expect(await go()).toContain("it takes 2 days");
});

it("stops once restores have written all they may today, and never ends that run", async () => {
  const until = Date.parse("2027-03-15T00:00:00Z");
  let sent = 0;
  answers["restore-rows"] = ({ rows }: CallBody<"restore-rows">) =>
    (sent += 1) > 2
      ? { added: 0, repaired: 0, until }
      : { added: rows.length, repaired: 0 };
  await expect(go()).rejects.toThrow(
    /isn't all back yet.*from 2027-03-15T00:00:00.000Z/,
  );
  expect(names()).not.toContain("restore-finish");
});

it("closes nothing unless HQ has the chat and answers", async () => {
  for (const [said, why] of [
    [() => ({ known: false }), /The app has no chat/],
    [() => new Response(null, { status: 503 }), /The app couldn't be reached/],
  ] as const) {
    for (const what of ["restore", "open"]) {
      env.DO = what;
      answers["restore-counts"] = () => ({
        messages: 9,
        files: 0,
        closed: true,
      });
      answers.restorable = said;
      await expect(go(), what).rejects.toThrow(why);
      expect(names()).not.toContain("restore-start");
    }
  }
});

it("opens a chat as it is, without a time or a copy", async () => {
  env.DO = "open";
  env.TIME = "";
  expect(await go()).toContain("isn't closed");
  answers["restore-counts"] = () => ({ messages: 9, files: 0, closed: true });
  expect(await go()).toContain("open again");
  expect(asked, "no copy is asked for").toEqual([]);
  expect(names()).not.toContain("restore-rows");
  expect(sent("restore-start")).toMatchObject([{ restoredTo: null }]);
  expect(sent("restored")).toMatchObject([{ chatId: CHAT, restoredTo: null }]);
});

it("says everything that's wrong with what it was asked", () => {
  const problems = (over: Env) => {
    try {
      askedFor({ ...env, ...over }, NOW);
    } catch (error) {
      expect(error).toBeInstanceOf(Stop);
      return (error as Stop).message;
    }
    return null;
  };
  expect(problems({})).toBeNull();
  expect(problems({ CHAT: "the chat" })).toContain("a chat's ID");
  expect(problems({ TIME: "2027-03-14T09:00:00" })).toContain("with its zone");
  expect(problems({ TIME: "2027-01-01T09:00:00Z" })).toContain("30 days");
  expect(problems({ TIME: "2027-03-15T09:00:00Z" })).toContain("30 days");
  expect(problems({ HQ: "" })).toContain("the preview's address");
  expect(problems({ MESSAGES_SECRET_DEV: "" })).toContain(
    "MESSAGES_SECRET_DEV",
  );
  const live = { COPY: "live", MESSAGES_SECRET: "l".repeat(40) };
  expect(problems({ ...live, HQ: "" })).toBeNull();
  expect(problems(live)).toContain("empty for the live copy");
});
