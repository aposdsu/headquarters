import { env as settings } from "cloudflare:workers";
import {
  CLOSED,
  CONNECT_PATH,
  readCommand,
} from "../../../lib/messages/contract.ts";
import { checkCall } from "../../../lib/messages/sign.ts";
import service, { ChapterMessages as Chapter } from "../src/index.ts";
import type { Attached } from "../src/connections.ts";
import type { Chapter as Parts } from "../src/part.ts";
import { itemsFor, MESSAGE_COLUMNS, type MessageRow } from "../src/view.ts";
import { visible } from "../src/visible.ts";
import { keepTimeBy, setAhead } from "./clock.ts";
import type { Failure, Usage } from "./usage.ts";

export { LinkReader } from "../src/index.ts";

const SEARCHED = 20_000;
const AT_A_TIME = 5_000;

// Where its clock was, when a copy that had been moved on is started again.
setAhead(Number((settings as { CLOCK_AHEAD?: string }).CLOCK_AHEAD ?? 0));

/** The real object, counting what it uses, with a search and a way to fill it. */
export class ChapterMessages extends Chapter {
  private readonly used: Usage = {
    started: crypto.randomUUID(),
    rowsRead: 0,
    rowsWritten: 0,
    names: 0,
    unread: 0,
    unreadTo100: 0,
    alarms: 0,
    alarmRuns: 0,
  };

  constructor(ctx: DurableObjectState, env: Env) {
    keepTimeBy(ctx);
    super(ctx, env);
    const { storage } = ctx;
    const { sql } = storage;
    const { exec } = sql;
    let open: {
      cursor: SqlStorageCursor<Record<string, SqlStorageValue>>;
      query: string;
    }[] = [];
    Object.defineProperty(sql, "exec", {
      configurable: true,
      value: (query: string, ...values: unknown[]) => {
        const cursor = exec.call(sql, query, ...values);
        // Counted once whoever asked has gone through it, which is always done
        // without waiting for anything.
        if (open.push({ cursor, query }) === 1)
          queueMicrotask(() => {
            for (const { cursor, query } of open) {
              const { rowsRead, rowsWritten } = cursor;
              this.used.rowsRead += rowsRead;
              this.used.rowsWritten += rowsWritten;
              if (query.includes("MIN(n) AS first")) {
                this.used.unread += rowsRead;
                this.used.unreadTo100 += Math.min(rowsRead, 100);
              } else if (/FROM seats\s+JOIN members[^]*here = 1$/.test(query)) {
                this.used.names += rowsRead;
              }
            }
            open = [];
          });
        return cursor;
      },
    });
    const { setAlarm } = storage;
    Object.defineProperty(storage, "setAlarm", {
      configurable: true,
      value: (at: number | Date) => {
        this.used.alarms += 1;
        return setAlarm.call(storage, at);
      },
    });
  }

  usage(): Usage {
    return { ...this.used };
  }

  /** Tells everyone the day's limit is reached, as it will when it is. */
  pause(until: number): void {
    for (const connection of this.ctx.getWebSockets()) {
      connection.send(JSON.stringify({ type: "paused", until }));
      connection.close(CLOSED.paused);
    }
  }

  /** Moves the clock on. What has come up since then is done at once. */
  async moveOn(ahead: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    setAhead(ahead);
    if (alarm !== null) await this.ctx.storage.setAlarm(alarm);
  }

  async alarm(): Promise<void> {
    this.used.alarmRuns += 1;
    await super.alarm();
  }

  async webSocketMessage(
    connection: WebSocket,
    sent: string | ArrayBuffer,
  ): Promise<void> {
    const read = readCommand(String(sent));
    if (!read.ok || read.value.type !== "search")
      return super.webSocketMessage(connection, sent);
    const { requestId, chatId, text } = read.value;
    const { memberId } = connection.deserializeAttachment() as Attached;
    const found = await this.search(memberId, chatId, text.toLowerCase());
    connection.send(
      JSON.stringify({ type: "found", requestId, chatId, messages: found }),
    );
  }

  /**
   * Reads as the real search is planned to: the newest 20,000, in code, 5,000 at
   * a time, letting everyone else's messages through in between.
   */
  private async search(memberId: string, chatId: string, words: string) {
    const { sql } = this.ctx.storage;
    const place = visible(sql, memberId, chatId)!;
    const found: MessageRow[] = [];
    let before = Number.MAX_SAFE_INTEGER;
    for (let read = 0; read < SEARCHED; read += AT_A_TIME) {
      const rows = sql
        .exec<MessageRow>(
          `SELECT ${MESSAGE_COLUMNS} FROM messages
           WHERE ${place.where} ORDER BY n DESC LIMIT ?`,
          ...place.values({ before }),
          AT_A_TIME,
        )
        .toArray();
      for (const row of rows)
        if (row.text?.toLowerCase().includes(words)) found.push(row);
      if (rows.length < AT_A_TIME) break;
      before = rows.at(-1)!.n;
      await scheduler.wait(0);
    }
    const nothingToAdd = { fill: () => {} } as unknown as Parts;
    return itemsFor(nothingToAdd, place, found.slice(0, 50));
  }

  /** Puts made-up messages in a chat, for a search to go through. */
  fill(chatId: string, senderId: string, count: number): void {
    this.ctx.storage.sql.exec(
      `WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ?3)
       INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at)
       SELECT ?1, base + i, lower(hex(randomblob(16))), 'message', ?2,
         'Made-up message ' || (base + i) || ' ' || hex(randomblob(30)), ?4
       FROM made, (SELECT COALESCE(MAX(n), 0) AS base FROM messages WHERE chat_id = ?1)`,
      chatId,
      senderId,
      count,
      Date.now(),
    );
  }

  /** Writes rows until the day's limit stops it, and says how. */
  burn(most: number): { rows: number; failure: Failure | null } {
    const { sql } = this.ctx.storage;
    let rows = 0;
    try {
      sql.exec("CREATE TABLE IF NOT EXISTS burnt (i INTEGER PRIMARY KEY)");
      while (rows < most) {
        sql.exec(
          `WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < 1000)
           INSERT INTO burnt SELECT NULL FROM made`,
        );
        rows += 1_000;
      }
      return { rows, failure: null };
    } catch (error) {
      return { rows, failure: failureOf(error) };
    }
  }
}

/**
 * What Cloudflare said went wrong, which is what the limits part is there to
 * find out. It's told only to whoever signed the call, about made-up data.
 */
const failureOf = (error: unknown): Failure =>
  error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: "unknown", message: "" };

type Ask =
  | { do: "usage" }
  | { do: "clock"; ahead: number }
  | { do: "pause"; until: number }
  | { do: "fill"; chatId: string; senderId: string; count: number }
  | { do: "burn"; most: number };

/** Until when nobody gets in, made up: nothing here has the real limit. */
let pausedUntil = 0;

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === CONNECT_PATH && Date.now() < pausedUntil)
      return new Response(null, { status: 503 });
    if (pathname !== "/load") return service.fetch(request, env);
    const body = await request.text();
    const signed = await checkCall(
      { current: env.MESSAGES_SECRET },
      { method: request.method, path: pathname, body },
      request.headers,
      Date.now(),
    );
    if (!signed) return new Response(null, { status: 401 });
    const ask = JSON.parse(body) as Ask;
    const chapter = env.CHAPTER.getByName(
      "chapter",
    ) as unknown as DurableObjectStub<ChapterMessages>;
    try {
      switch (ask.do) {
        case "usage":
          return Response.json(await chapter.usage());
        case "pause":
          pausedUntil = ask.until;
          await chapter.pause(ask.until);
          return Response.json({ ok: true });
        case "clock":
          await chapter.moveOn(ask.ahead);
          // The object can run somewhere else than this does.
          setAhead(ask.ahead);
          return Response.json({ ok: true });
        case "fill":
          await chapter.fill(ask.chatId, ask.senderId, ask.count);
          return Response.json({ ok: true });
        case "burn":
          return Response.json(await chapter.burn(ask.most));
      }
    } catch (error) {
      return Response.json({ failure: failureOf(error) }, { status: 503 });
    }
  },
} satisfies ExportedHandler<Env>;
