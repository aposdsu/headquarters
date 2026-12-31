// Puts one damaged chat of the messages service back as it was at a time in the
// last 30 days, while every other chat goes on. The `messages-restore` workflow
// runs this, and what it's asked for comes in the environment:
//
//   DO     look (only counts, and changes nothing), restore, or open (a chat
//          that a restore left closed, as it is)
//   COPY   previews or live
//   CHAT   the chat's ID
//   TIME   a time with its zone, such as 2027-03-14T09:00:00-07:00. Not for open
//   HQ     for previews: the preview's address, or "none" if it can't be called
//
// It works from Cloudflare's copy of the whole database, which holds every chat.
// So it runs only on a machine that's erased afterwards, and prints nothing but
// counts and the chat's ID.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  createWriteStream,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import type {
  CallAnswer,
  CallBody,
  CallName,
} from "../../lib/messages/contract.ts";
import {
  RESTORED_TABLES,
  ROWS_A_DAY,
} from "../../lib/messages/parts/restore.ts";
import { id } from "../../lib/messages/shapes.ts";
import {
  callMessages,
  MessagesPaused,
  ServiceUnavailable,
  type MessagesService,
} from "../../server/messages/service.ts";
import { CONFIG, parseConfig } from "../check-messages-classes.ts";
import {
  addressOf,
  cloudflare,
  copiesIn,
  Stop,
  unclear,
  type Copy,
  type Env,
} from "../messages-live.ts";

const root = (file: string) => path.join(import.meta.dirname, "..", "..", file);

const OBJECT_CLASS = "ChapterMessages";
const OBJECT_NAME = "chapter";
const DAYS_BACK = 30;
const PAUSES_MS = [2_000, 10_000, 30_000];
const TIMEOUT_MS = 30_000;
/** The service has little time to read each call, so none is big. */
const ROWS_AT_ONCE = 200;
const LETTERS_AT_ONCE = 100_000;

// ---- What it's asked for ----

type About = {
  copy: Copy;
  chatId: string;
  /** HQ's address, or null for a preview that can't be called. */
  hq: string | null;
};
/** A look or a restore works from the copy of a time. */
type FromCopy = About & { does: "look" | "restore"; time: Date };
export type Asked = FromCopy | (About & { does: "open" });

const TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function askedFor(env: Env, now = new Date()): Asked {
  const problems: string[] = [];
  const live = env.COPY === "live";
  if (!live && env.COPY !== "previews")
    problems.push("COPY has to be previews or live.");
  const does = env.DO;
  if (does !== "look" && does !== "restore" && does !== "open")
    problems.push("DO has to be look, restore or open.");
  const chatId = id.safeParse(env.CHAT?.trim());
  if (!chatId.success) problems.push("That isn't a chat's ID.");

  const typed = env.TIME?.trim() ?? "";
  const time = new Date(TIME.test(typed) ? typed : NaN);
  const back = now.getTime() - time.getTime();
  // A chat that's opened as it is needs no copy, and so no time.
  if (does !== "open" && Number.isNaN(back)) {
    problems.push(
      "Write the time with its zone, such as 2027-03-14T09:00:00-07:00.",
    );
  } else if (
    does !== "open" &&
    (back <= 0 || back > DAYS_BACK * 24 * 60 * 60_000)
  ) {
    problems.push(
      `The time has to be in the last ${DAYS_BACK} days: Cloudflare keeps nothing older.`,
    );
  }

  const address = env.HQ?.trim() ?? "";
  const url = URL.parse(address);
  let hq: string | null = null;
  if (live) {
    if (address)
      problems.push(
        "Leave the app's address empty for the live copy: it's known.",
      );
    const agency = JSON.parse(readFileSync(root("agency.json"), "utf8")) as {
      environments: { production_url: string };
    };
    hq = new URL(agency.environments.production_url).origin;
  } else if (url?.protocol === "https:") hq = url.origin;
  else if (address !== "none" && does !== "look")
    problems.push(
      "For previews, the app's address is the preview's address, starting with https://, or \"none\" if GitHub can't open it.",
    );

  const copy = copiesIn(parseConfig(readFileSync(root(CONFIG), "utf8")))[
    live ? "live" : "dev"
  ];
  const missing = ["CLOUDFLARE_DEPLOY_TOKEN", copy.secretName].filter(
    (name) => !env[name],
  );
  if (missing.length > 0)
    problems.push(
      `Missing from the GitHub environment messages-restore: ${missing.join(", ")}.`,
    );
  if (!env.R2_ACCOUNT_ID)
    problems.push("Missing from the repository's secrets: R2_ACCOUNT_ID.");
  if (problems.length > 0) throw new Stop(problems.join("\n"));
  const about = { copy, chatId: chatId.data!, hq };
  return does === "open"
    ? { ...about, does }
    : { ...about, does: does as FromCopy["does"], time };
}

// ---- Cloudflare's copy ----

async function namespaceOf(env: Env, { worker }: Copy): Promise<string> {
  const { status, result } = await cloudflare(
    env,
    "workers/durable_objects/namespaces?per_page=1000",
  );
  if (status !== 200) throw unclear(status);
  const found = (
    result as { id: string; script?: string; class?: string }[]
  ).find((one) => one.script === worker && one.class === OBJECT_CLASS);
  if (!found)
    throw new Stop(
      `Cloudflare has no messages for ${worker}. It may never have been deployed.`,
    );
  return found.id;
}

/** Cloudflare's own number and words for what went wrong. */
async function reasonOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    errors?: { code: number; message: string }[];
  } | null;
  const [error] = body?.errors ?? [];
  return error ? `: ${error.code}, ${error.message}` : "";
}

/** Saves Cloudflare's copy of the database at a time, as the ZIP it sends. */
async function download(
  env: Env,
  { copy, time }: FromCopy,
  file: string,
  pauses: readonly number[],
): Promise<void> {
  const query = new URLSearchParams({
    durable_object_name: OBJECT_NAME,
    jurisdiction: "none",
    timestamp: time.toISOString(),
  });
  const address = `https://api.cloudflare.com/client/v4/accounts/${env.R2_ACCOUNT_ID}/workers/durable_objects/namespaces/${await namespaceOf(env, copy)}/export?${query}`;
  for (let i = 0; ; i += 1) {
    const response = await fetch(address, {
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_DEPLOY_TOKEN}` },
    }).catch(() => null);
    if (response?.ok && response.body) {
      const body = Readable.fromWeb(response.body as ReadableStream);
      const saved = await pipeline(body, createWriteStream(file)).then(
        () => true,
        () => false,
      );
      if (saved) return;
    } else if (
      response &&
      ![409, 429].includes(response.status) &&
      response.status < 500
    ) {
      throw new Stop(
        response.status === 404
          ? "Cloudflare has nothing saved from that time. Nothing was changed."
          : `Cloudflare refused to give the copy (${response.status}${await reasonOf(response)}). Nothing was changed.`,
      );
    }
    const pause = pauses[i];
    if (pause === undefined)
      throw new Stop(
        `Cloudflare couldn't give the copy${response ? ` (${response.status})` : ""}. Nothing was changed. Try again in a few minutes.`,
      );
    const asks = Number(response?.headers.get("Retry-After")) * 1_000;
    await wait(Math.min(Math.max(pause, asks || 0), 5 * 60_000));
  }
}

const run = promisify(execFile);

/** Opens the database in the ZIP. Stops when Cloudflare says it isn't whole. */
async function openCopy(zip: string, folder: string): Promise<DatabaseSync> {
  const broken = new Stop(
    "Cloudflare's copy can't be opened. Nothing was changed. Try again.",
  );
  const unzip = (...args: string[]) =>
    run("unzip", args).catch(() => {
      throw broken;
    });
  const names = (await unzip("-Z1", zip)).stdout.split(/\r?\n/);
  if (names.includes("INCOMPLETE.txt"))
    throw new Stop(
      "Cloudflare says its copy from that time is incomplete. Nothing was changed. Try a time a few minutes earlier or later.",
    );
  const main = "main.sqlite";
  const log = "main.sqlite-wal";
  if (!names.includes(main)) throw broken;
  const files = names.includes(log) ? [main, log] : [main];
  await unzip("-q", zip, ...files, "-d", folder);
  let copy: DatabaseSync | undefined;
  try {
    copy = new DatabaseSync(path.join(folder, main));
    // The newest writes are only in the log. SQLite passes over one that doesn't
    // go with the database, and they'd be missing without a word.
    const { log: taken } = copy.prepare("PRAGMA wal_checkpoint").get()!;
    const logged =
      files.length === 2 && statSync(path.join(folder, log)).size > 0;
    if (logged && !(Number(taken) > 0)) throw broken;
    return copy;
  } catch {
    copy?.close();
    throw broken;
  }
}

type Rows = Pick<CallBody<"restore-rows">, "columns" | "rows">;
type Table = (typeof RESTORED_TABLES)[number];

/** One chat's rows in the copy, by table. */
function rowsIn(copy: DatabaseSync, chatId: string): Map<Table, Rows> {
  const tables = new Map<Table, Rows>();
  for (const table of RESTORED_TABLES) {
    // One that was added since isn't in an earlier copy.
    const there = copy
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!there) continue;
    const found = copy
      .prepare(
        `SELECT * FROM ${table} WHERE ${table === "chats" ? "id" : "chat_id"} = ?
         ${table === "messages" ? "ORDER BY n" : ""}`,
      )
      .all(chatId) as Record<string, string | number | null>[];
    if (found.length === 0) continue;
    const columns = Object.keys(found[0]!);
    const rows = found.map((row) => columns.map((column) => row[column]!));
    tables.set(table, { columns, rows });
  }
  return tables;
}

/** The same rows, some at a time. */
function* inParts({ columns, rows }: Rows): Generator<Rows> {
  let part: Rows["rows"] = [];
  let letters = 0;
  for (const row of rows) {
    const more = JSON.stringify(row).length;
    if (
      part.length === ROWS_AT_ONCE ||
      (part.length > 0 && letters + more > LETTERS_AT_ONCE)
    ) {
      yield { columns, rows: part };
      part = [];
      letters = 0;
    }
    part.push(row);
    letters += more;
  }
  if (part.length > 0) yield { columns, rows: part };
}

// ---- The restore ----

type Call = <N extends CallName>(
  name: N,
  about: string | undefined,
  body: CallBody<N>,
) => Promise<CallAnswer<N>>;

/** Calls that are tried again: each is safe to repeat. */
const callsTo =
  (service: MessagesService, pauses: readonly number[]): Call =>
  async (name, about, body) => {
    for (let i = 0; ; i += 1) {
      try {
        return await callMessages(service, name, {
          about,
          body,
          timeoutMs: TIMEOUT_MS,
        });
      } catch (error) {
        const pause = pauses[i];
        if (!(error instanceof ServiceUnavailable) || pause === undefined)
          throw error;
        await wait(pause);
      }
    }
  };

const number = (count: number) => count.toLocaleString("en-US");
const many = (count: number) =>
  `${number(count)} ${count === 1 ? "message" : "messages"}`;

async function look(
  call: Call,
  { chatId, time }: FromCopy,
  copy: ReadonlyMap<Table, Rows>,
): Promise<string> {
  const { messages: now, closed } = await call("restore-counts", chatId, null);
  const messages = copy.get("messages");
  const kind = messages?.columns.indexOf("kind") ?? -1;
  const had =
    messages?.rows.filter((row) => row[kind] === "message").length ?? 0;
  const would = { missing: 0, damaged: 0, rows: 0 };
  for (const [table, rows] of copy)
    for (const part of inParts(rows)) {
      const found = await call("restore-compare", chatId, { table, ...part });
      would.missing += found.missing;
      would.damaged += found.damaged;
      would.rows += found.rows;
    }
  const days = Math.ceil(would.rows / ROWS_A_DAY);
  const cost = `It would write about ${number(would.rows)} rows, of the ${number(ROWS_A_DAY)} that restores may write in a day${days > 1 ? `, so it takes ${days} days and the chat stays closed until the last` : ""}.`;
  return `Chat ${chatId}: ${many(had)} in the copy from ${time.toISOString()}, ${many(now)} there now. A restore would bring back ${many(would.missing)} and mend ${many(would.damaged)}. ${cost} Nothing was changed.${closed ? " The chat is closed, because a restore of it didn't finish." : ""}`;
}

/** What's said when a chat was closed and something then went wrong. */
const STAYS_CLOSED =
  'Nobody can read or write in the chat until a run finishes. Run it again with the same time: it carries on, and nothing is there twice. To open the chat as it is instead, run it with "open".';

/** Stops unless HQ has the chat, because only HQ's state opens it again. */
async function checkHq(callHq: Call, chatId: string): Promise<void> {
  const answer = await callHq("restorable", chatId, null).catch(
    (error: unknown) => {
      if (error instanceof ServiceUnavailable) return null;
      throw error;
    },
  );
  if (!answer)
    throw new Stop(
      "The app couldn't be reached, and only the app can open the chat again. This run changed nothing.",
    );
  if (!answer.known)
    throw new Stop(
      `The app has no chat ${chatId}, so nothing could open it again. This run changed nothing.`,
    );
}

/**
 * Closes the chat for this run. Stops when HQ deleted it, or when a restore to
 * another time has to be finished or given up first.
 */
async function start(
  call: Call,
  chatId: string,
  from: { restoredTo: Date | null; newest: number },
): Promise<string> {
  const run = randomUUID();
  const { closed, onlyTo } = await call("restore-start", chatId, {
    run,
    restoredTo: from.restoredTo?.getTime() ?? null,
    newest: from.newest,
  });
  if (!closed)
    throw new Stop(
      `The app deleted chat ${chatId}, so it can't be restored. Nothing was changed.`,
    );
  if (onlyTo !== undefined)
    throw new Stop(
      `An earlier restore of chat ${chatId}, to ${new Date(onlyTo).toISOString()}, put people's places back and didn't finish. This run changed nothing, and the chat is still closed. Run it again with that time to finish it. To use another time, open the chat as it is first: run it with "open", then restore it.`,
    );
  return run;
}

/** Ends a run by having HQ open the chat. `done` says what it did until then. */
async function finish(
  call: Call,
  callHq: Call | null,
  chatId: string,
  {
    run,
    restoredTo,
    done,
  }: { run: string; restoredTo: Date | null; done: string },
): Promise<string> {
  await call("restore-finish", chatId, {
    run,
    opensWith: callHq ? "asked" : "newer",
  });
  if (!callHq)
    return `${done} It's still closed. To open it, change something about the chat on the preview, such as its name.`;
  const arrived = await callHq("restored", undefined, {
    chatId,
    restoredTo: restoredTo?.getTime() ?? null,
    run,
  }).then(
    (answer) => answer.arrived,
    (error: unknown) => {
      if (error instanceof ServiceUnavailable) return false;
      throw error;
    },
  );
  if (!arrived)
    throw new Stop(
      `${done}\nThe app couldn't be reached, or couldn't send who's in the chat, so it's still closed. ${STAYS_CLOSED} For a preview that GitHub can't open, write "none" as its address.`,
    );
  return `${done} It's open again.`;
}

async function restore(
  call: Call,
  callHq: Call | null,
  { chatId, time }: FromCopy,
  copy: ReadonlyMap<Table, Rows>,
): Promise<string> {
  if (callHq) await checkHq(callHq, chatId);
  const messages = copy.get("messages");
  const n = messages?.columns.indexOf("n") ?? -1;
  const newest = Number(messages?.rows.at(-1)?.[n] ?? 0);
  const run = await start(call, chatId, { restoredTo: time, newest });

  const done = { added: 0, repaired: 0 };
  const did = () =>
    `This run brought back ${many(done.added)} and mended ${many(done.repaired)}.`;
  for (const [table, rows] of copy) {
    for (const part of inParts(rows)) {
      const { added, repaired, until } = await call("restore-rows", chatId, {
        run,
        table,
        ...part,
      });
      if (until !== undefined)
        throw new Stop(
          `Chat ${chatId} isn't all back yet. ${did()} It stopped because restores have written all they may today, which leaves the rest of the day's limit for everyone else. They may go on from ${new Date(until).toISOString()}. ${STAYS_CLOSED}`,
        );
      done.added += added;
      done.repaired += repaired;
    }
  }
  return finish(call, callHq, chatId, {
    run,
    restoredTo: time,
    done: `Chat ${chatId} is back as it was at ${time.toISOString()}. ${did()}`,
  });
}

/** Opens a chat that a restore left closed, with whatever is there now. */
async function openAsItIs(
  call: Call,
  callHq: Call | null,
  chatId: string,
): Promise<string> {
  const { closed } = await call("restore-counts", chatId, null);
  if (!closed) return `Chat ${chatId} isn't closed. Nothing was changed.`;
  if (callHq) await checkHq(callHq, chatId);
  return finish(call, callHq, chatId, {
    run: await start(call, chatId, { restoredTo: null, newest: 0 }),
    restoredTo: null,
    done: `Chat ${chatId} is left as it is, with what earlier runs brought back.`,
  });
}

/** Looks, restores or opens, and answers with what it did in words. */
export async function restoreChat(
  env: Env,
  { now, pauses = PAUSES_MS }: { now?: Date; pauses?: readonly number[] } = {},
): Promise<string> {
  const asked = askedFor(env, now);
  const secrets = { current: env[asked.copy.secretName]! };
  const service = { address: await addressOf(env, asked.copy), secrets };
  const call = callsTo(service, pauses);
  const callHq = asked.hq
    ? callsTo({ address: asked.hq, secrets }, pauses)
    : null;
  const folder = mkdtempSync(path.join(env.RUNNER_TEMP ?? tmpdir(), "chat-"));
  let copy: DatabaseSync | undefined;
  try {
    if (asked.does === "open")
      return await openAsItIs(call, callHq, asked.chatId);
    const zip = path.join(folder, "copy.zip");
    await download(env, asked, zip, pauses);
    copy = await openCopy(zip, folder);
    const rows = rowsIn(copy, asked.chatId);
    if (!rows.has("chats"))
      throw new Stop(
        `The copy from that time has no chat ${asked.chatId}. Nothing was changed. Check the ID and the time.`,
      );
    return asked.does === "look"
      ? await look(call, asked, rows)
      : await restore(call, callHq, asked, rows);
  } catch (error) {
    if (error instanceof MessagesPaused)
      throw new Stop(
        `The messages service has reached its limit for the day, until ${error.until.toISOString()}. Run this again after that.${asked.does !== "look" ? " If the chat was closed, it stays closed until then." : ""}`,
      );
    if (error instanceof ServiceUnavailable)
      throw new Stop(
        `${error.message} ${asked.does !== "look" ? `If the chat was closed, it still is. ${STAYS_CLOSED}` : "Nothing was changed."}`,
      );
    throw error;
  } finally {
    copy?.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const done = await restoreChat(process.env);
    console.log(done);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${done}\n\n`);
  } catch (error) {
    // Only where anything else went wrong, and never its message: that could
    // hold what was being read.
    const lines =
      error instanceof Stop
        ? error.message.split("\n")
        : [
            "Something went wrong that this didn't expect. If the chat was closed, it stays closed until a run finishes, or one opens it as it is.",
            ...((error as Error).stack?.match(/^\s+at .*$/gm) ?? []),
          ];
    for (const line of lines) console.error(`::error::${line}`);
    process.exitCode = 1;
  }
}
