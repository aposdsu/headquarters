import { env as settings } from "cloudflare:workers";
import { CLOSED, CONNECT_PATH } from "../../../lib/messages/contract.ts";
import { checkCall } from "../../../lib/messages/sign.ts";
import service, { ChapterMessages as Chapter } from "../src/index.ts";
import { keepTimeBy, setAhead } from "./clock.ts";
import type { Failure, Usage } from "./usage.ts";

export { LinkReader } from "../src/index.ts";

// Where its clock was, when a copy that had been moved on is started again.
setAhead(Number((settings as { CLOCK_AHEAD?: string }).CLOCK_AHEAD ?? 0));

/** The real object, counting what it uses, with a way to fill it. */
export class ChapterMessages extends Chapter {
  protected override readonly mostAMinute = Infinity;
  private readonly used: Usage = {
    started: crypto.randomUUID(),
    rowsRead: 0,
    rowsWritten: 0,
    names: 0,
    unread: 0,
    unreadTo100: 0,
    alarms: 0,
    alarmRuns: 0,
    received: 0,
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
              const key = query.replace(/\s+/g, " ").slice(0, 160);
              readsBy.set(key, (readsBy.get(key) ?? 0) + rowsRead);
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

  reads(): [string, number][] {
    return [...readsBy].sort((a, b) => b[1] - a[1]).slice(0, 10);
  }

  /** Tells everyone the day's limit is reached, as it will when it is. */
  pauseEveryone(until: number): void {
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
    this.used.received += 1;
    return super.webSocketMessage(connection, sent);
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
  | { do: "reads" }
  | { do: "clock"; ahead: number }
  | { do: "pause"; until: number }
  | { do: "fill"; chatId: string; senderId: string; count: number }
  | { do: "burn"; most: number };

/** Rows read by each query, for finding what reads the most. */
const readsBy = new Map<string, number>();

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
        case "reads":
          return Response.json(await chapter.reads());
        case "pause":
          pausedUntil = ask.until;
          await chapter.pauseEveryone(ask.until);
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
