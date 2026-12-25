import { DurableObject } from "cloudflare:workers";
import {
  CLOSED,
  PING,
  PONG,
  readCommand,
  type CallAnswer,
  type CallName,
  type CommandType,
  type EventOf,
  type MessagesEvent,
} from "../../../lib/messages/contract.ts";
import type { Copy } from "../../../lib/messages/files.ts";
import { pauseEnds } from "../../../lib/messages/reset.ts";
import {
  accessEnded,
  signInAgainAt,
  signPass,
  type SignIn,
} from "../../../lib/messages/sign.ts";
import { Connections, type Attached, isOpen } from "./connections.ts";
import { rowsWritten, watched, type Cursor } from "./counting.ts";
import { isDailyLimit } from "./daily-limit.ts";
import { Due } from "./due.ts";
import { askHq } from "./hq.ts";
import { Limits, MOST_A_MINUTE } from "./limits.ts";
import { logFailure } from "./log.ts";
import { measureFrom, targetIn } from "./measure.ts";
import { readOnce, Refused, type Chapter, type Later } from "./part.ts";
import { letIn } from "./parts/access.ts";
import { gone } from "./presence.ts";
import * as registry from "./registry.ts";
import { isClosed } from "./restoring.ts";
import { runSteps } from "./steps.ts";
import {
  FILE_WORK,
  fileSigner,
  newFilesIn,
  takeUpload,
  uploadStored,
} from "./storage.ts";
import { tables } from "./tables.ts";
import { unseenChat } from "./unseen.ts";
import { keepReadsOf, Unwritten } from "./unwritten.ts";
import { mayUse, visible } from "./visible.ts";

/** Who a connection the Worker let through is for. Never passed on from outside. */
export const WHO_HEADER = "X-App-Who";
/** With the address the service was reached at, which only the Worker knows. */
export type Who = SignIn & { service: string };
/** Until when messages are paused, on an answer that lets nobody in. */
export const PAUSED_HEADER = "X-App-Paused";

/** HQ's calls that read or change a chat's messages. */
const ABOUT_MESSAGES: readonly CallName[] = ["report", "remove-reported"];

/** Does something with a connection, now or once what's written is kept. */
type Do = (act: () => void) => void;

const sayPaused = (until: number) =>
  new Response(null, {
    status: 503,
    headers: { [PAUSED_HEADER]: String(until) },
  });

type Asked = { requestId: string | null; type: CommandType };

/** What the sender of a command is told when it isn't done. */
function refusedFor(
  error: unknown,
  { requestId, type }: Asked,
): EventOf<"refused"> {
  if (error instanceof Refused)
    return {
      type: "refused",
      requestId,
      why: error.why,
      ...(error.until !== undefined && { until: error.until }),
    };
  logFailure(`command ${type}`, error);
  return isDailyLimit(error)
    ? {
        type: "refused",
        requestId,
        why: "paused",
        until: pauseEnds(Date.now()),
      }
    : { type: "refused", requestId, why: "failed" };
}

/** How long how far someone has read waits in memory, so reading on is one row. */
const WRITE_READS_AFTER = 3000;
/** The commands that leave the rows holding how far people have read as they are. */
const KEEPS_READS = new Set<string>([
  "send",
  "list",
  "open",
  "leave",
  "older",
  "newer",
  "read",
  "visible",
  "typing",
  "search",
  "voters",
  "links",
  "media",
  "read-link",
]);

/** Every chat in the chapter. There's one of these, named "chapter". */
export class ChapterMessages extends DurableObject<Env> {
  private readonly connections: Connections;
  private readonly due: Due;
  private readonly limits: Limits;
  private readonly unwritten: Unwritten;
  private writeTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly signFile: Chapter["signFile"];
  /** The day's limit is reached, and nothing works until then. */
  private pausedUntil: number | null = null;
  /** A change just asked for something to be done in the bucket. */
  private filesToDo = false;
  /** The load test sends more over one connection than any tab does. */
  protected readonly mostAMinute: number = MOST_A_MINUTE;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.connections = new Connections(ctx);
    this.limits = new Limits(ctx.storage.sql, this.connections);
    this.unwritten = new Unwritten(ctx.storage.sql);
    keepReadsOf(ctx.storage.sql, this.unwritten);
    this.signFile = fileSigner(env.MESSAGES_SECRET);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    const chapter = this.chapter((act) => act());
    this.due = new Due(
      ctx.storage,
      new Map(
        [...registry.due].map(([kind, handler]) => [
          kind,
          (what) => handler(chapter, what),
        ]),
      ),
    );
    void ctx.blockConcurrencyWhile(async () => {
      runSteps(ctx.storage, [tables, ...registry.parts]);
      measureFrom(ctx.storage.sql);
      await this.due.recover();
    });
  }

  /** Opens a connection the Worker has already checked. */
  async fetch(request: Request): Promise<Response> {
    try {
      const paused = await this.paused();
      if (paused !== null) return sayPaused(paused);
      const who = JSON.parse(
        decodeURIComponent(request.headers.get(WHO_HEADER)!),
      ) as Who;
      // Signed first: a call that ends their access could arrive meanwhile.
      const pass = await signPass(
        { current: this.env.MESSAGES_SECRET },
        who,
        Date.now(),
      );
      if (!this.keep((chapter) => letIn(chapter, who)))
        return new Response(null, { status: 401 });
      const { 0: browser, 1: service } = new WebSocketPair();
      this.connections.accept(service, {
        ...who,
        own: [who.origin, who.service],
      });
      this.connections.send(service, { type: "pass", pass, until: who.endsAt });
      return new Response(null, { status: 101, webSocket: browser });
    } catch (error) {
      logFailure("open a connection", error);
      if (isDailyLimit(error)) return sayPaused(this.pause());
      return new Response(null, { status: 503 });
    }
  }

  async webSocketMessage(
    connection: WebSocket,
    sent: string | ArrayBuffer,
  ): Promise<void> {
    // One that was closed can go on sending until it answers.
    if (!isOpen(connection)) return;
    if (!this.limits.mayGoOn(connection, this.mostAMinute)) {
      this.leaving(connection);
      this.connections.close(connection, CLOSED.tooFast);
      return;
    }
    const answer = this.answer(
      connection,
      typeof sent === "string" ? sent : "",
    );
    // Not waited for here: this tab's next message may not wait for it either.
    if ("later" in answer)
      this.ctx.waitUntil(this.answerLater(connection, answer));
    else await this.give(connection, answer);
  }

  private async give(
    connection: WebSocket,
    event: MessagesEvent,
  ): Promise<void> {
    if (this.filesToDo) await this.doFiles();
    this.connections.send(connection, event);
    if (event.type === "refused" && event.why === "paused") this.pause();
  }

  webSocketClose(connection: WebSocket): void {
    if (this.pausedUntil === null) this.leaving(connection);
  }

  /** One that breaks is as good as closed. It can be told of both. */
  webSocketError(connection: WebSocket): void {
    this.webSocketClose(connection);
  }

  /** Until when messages are paused, or null. */
  async status(): Promise<number | null> {
    return this.paused();
  }

  /**
   * Uses up an address that sends a file, and then notes that the file is in the
   * bucket. False when the Worker mustn't take it, or keep it.
   */
  async upload(
    does: "takes" | "stored",
    id: string,
    copy: Copy,
  ): Promise<boolean | { pausedUntil: number }> {
    const paused = await this.paused();
    if (paused !== null) return { pausedUntil: paused };
    const note = does === "takes" ? takeUpload : uploadStored;
    try {
      return note(this.ctx.storage.sql, id, copy);
    } catch (error) {
      if (!isDailyLimit(error)) throw error;
      logFailure("note an upload", error);
      return { pausedUntil: this.pause() };
    }
  }

  /** Where the service's own errors go, for the Worker in front to ask. */
  measuresTo() {
    return targetIn(this.ctx.storage.sql);
  }

  /** Does one of HQ's calls. "unknown" when nothing here handles it yet. */
  async call(
    name: CallName,
    about: string | null,
    body: unknown,
  ): Promise<
    | { answer: CallAnswer<CallName> }
    | { pausedUntil: number }
    | "unknown"
    | "failed"
  > {
    const handler = registry.calls.get(name);
    if (!handler) return "unknown";
    this.writeReads();
    try {
      const paused = await this.paused();
      if (paused !== null) return { pausedUntil: paused };
      // HQ asks again later, when the chat is open.
      if (
        ABOUT_MESSAGES.includes(name) &&
        isClosed(this.ctx.storage.sql, about ?? "")
      )
        return "failed";
      const answer = this.keep((chapter) =>
        handler(chapter, about ?? "", body),
      );
      if (this.filesToDo) await this.doFiles();
      return { answer };
    } catch (error) {
      // Caught here and not by the Worker: Cloudflare logs whatever an object
      // throws, with its message.
      logFailure(`call ${name}`, error);
      return isDailyLimit(error) ? { pausedUntil: this.pause() } : "failed";
    }
  }

  async alarm(): Promise<void> {
    this.writeReads();
    try {
      await this.due.run();
    } catch (error) {
      logFailure("alarm", error);
      // In a minute and not at once: one that always fails mustn't use up the
      // day's writes. It isn't thrown for Cloudflare to try again, which would
      // log its message.
      await this.ctx.storage
        .setAlarm(isDailyLimit(error) ? this.pause() : Date.now() + 60_000)
        .catch((again) => logFailure("set the alarm again", again));
    }
  }

  /**
   * Does what a change asked for in the bucket before it's answered, so a
   * deleted photo's address leads nowhere by then. What fails, or is too much
   * for one go, is left to the alarm.
   */
  private async doFiles(): Promise<void> {
    this.filesToDo = false;
    try {
      await this.due.run(FILE_WORK);
    } catch (error) {
      logFailure("work on files", error);
      if (isDailyLimit(error)) this.pause();
    }
  }

  /**
   * Until when messages are paused, or null. Once that's over, whatever was due
   * and couldn't set its alarm is taken up again.
   */
  private async paused(): Promise<number | null> {
    if (this.pausedUntil === null) return null;
    if (Date.now() < this.pausedUntil) return this.pausedUntil;
    this.pausedUntil = null;
    await this.due.recover();
    return null;
  }

  /**
   * Writes how far people have read that is still only in memory, or only one
   * person's. Done before
   * anything else that writes the same rows, when a tab closes and when the
   * object has other work, and otherwise a moment after the first.
   */
  private writeReads(only?: string): void {
    if (only === undefined) {
      clearTimeout(this.writeTimer ?? null);
      this.writeTimer = undefined;
    }
    if (!this.unwritten.waiting) return;
    try {
      this.unwritten.write(only);
    } catch (error) {
      logFailure("keep how far people have read", error);
      if (isDailyLimit(error)) this.pause();
    }
  }

  /** What a connection leaves behind when it closes. */
  private leaving(connection: WebSocket): void {
    // A connection that never finished opening has nothing attached.
    this.writeReads(
      (this.connections.attached(connection) as Attached | null)?.memberId,
    );
    this.limits.leaving(connection);
    try {
      gone(
        this.chapter((act) => act()),
        connection,
      );
    } catch (error) {
      // Their dot stays until those tabs are next told who's online.
      logFailure("tell that a connection closed", error);
    }
  }

  /** Tells every tab that messages are paused, and closes it. */
  private pause(): number {
    const until = pauseEnds(Date.now());
    this.pausedUntil = until;
    for (const one of this.connections.all()) {
      this.connections.send(one, { type: "paused", until });
      this.connections.close(one, CLOSED.paused);
    }
    return until;
  }

  /** Does one command. Whatever goes wrong in it is its sender's alone. */
  private answer(
    connection: WebSocket,
    sent: string,
  ): MessagesEvent | (Later & Asked) {
    const read = readCommand(sent);
    const { requestId } = read;
    if (!read.ok) return { type: "refused", requestId, why: read.why };
    const command = read.value;
    try {
      const { memberId } = this.connections.attached(connection);
      if (!mayUse(this.ctx.storage.sql, memberId))
        throw new Refused("not-allowed");
      const place =
        "chatId" in command
          ? visible(this.ctx.storage.sql, memberId, command.chatId)
          : undefined;
      if (place === null) throw new Refused("not-found");
      if (place && isClosed(this.ctx.storage.sql, place.chatId)) {
        // Kept, so this tab loads the chat when it opens again.
        if (command.type === "open")
          this.connections.update(connection, { chatId: place.chatId });
        throw new Refused("closed");
      }
      const handler = registry.commands.get(command.type);
      if (!handler) throw new Error("Nothing handles this command");
      // What these do never touches the rows that hold how far people have read.
      if (!KEEPS_READS.has(command.type)) this.writeReads();
      const files =
        command.type === "attach"
          ? newFilesIn(this.ctx.storage.sql, memberId, command)
          : 0;
      this.limits.check(memberId, command, files);
      const cursors: Cursor[] = [];
      const event = this.keep(
        (chapter) => {
          // Only a command about a chat has a place, and its handler asks for one.
          const answer = handler(
            chapter,
            { memberId, connection, place: place! },
            command,
          );
          this.limits.count(connection, command, rowsWritten(cursors), files);
          return answer;
        },
        watched(this.ctx.storage.sql, cursors),
      );
      if (event && "later" in event)
        return { ...event, requestId, type: command.type };
      return event ?? { type: "done", requestId: command.requestId };
    } catch (error) {
      return refusedFor(error, { requestId, type: command.type });
    }
  }

  /** Answers a command that has to wait for something first. */
  private async answerLater(
    connection: WebSocket,
    { later, ...asked }: Later & Asked,
  ): Promise<void> {
    let event: MessagesEvent;
    try {
      const { memberId } = this.connections.attached(connection);
      const make = await later();
      event = this.keep((chapter) => {
        // Their access may have ended meanwhile.
        if (!mayUse(chapter.sql, memberId)) throw new Refused("not-allowed");
        return make(chapter);
      });
    } catch (error) {
      event = refusedFor(error, asked);
    }
    await this.give(connection, event);
  }

  /** Keeps all that's written, or none of it when it throws, then sends. */
  private keep<T>(run: (chapter: Chapter) => T, sql?: SqlStorage): T {
    const waiting: (() => void)[] = [];
    const result = this.ctx.storage.transactionSync(() =>
      run(this.chapter((act) => waiting.push(act), sql)),
    );
    for (const act of waiting) act();
    if (this.unwritten.waiting && this.writeTimer === undefined)
      this.writeTimer = setTimeout(() => this.writeReads(), WRITE_READS_AFTER);
    return result;
  }

  private chapter(then: Do, sql = this.ctx.storage.sql): Chapter {
    const send = (to: WebSocket, event: MessagesEvent) =>
      then(() => this.connections.send(to, event));
    const afterKept = (act: () => void) => then(act);
    const close = (connection: WebSocket, code: number) =>
      then(() => {
        this.leaving(connection);
        this.connections.close(connection, code);
      });
    const chapter: Chapter = {
      sql,
      connections: this.connections,
      update: (connection, changes) =>
        this.connections.update(connection, changes),
      mayLook: (memberId) => this.limits.mayLook(memberId),
      mayReadOn: (connection, rows) => this.limits.mayReadOn(connection, rows),
      close,
      send,
      end: (memberId, endedAt) => {
        for (const one of this.connections.of(memberId)) {
          const { signedInAt } = this.connections.attached(one);
          if (!accessEnded(signedInAt, endedAt)) continue;
          send(one, { type: "ended", askAgainAt: signInAgainAt(endedAt) });
          close(one, CLOSED.ended);
        }
      },
      later: (at, kind, what) => {
        this.due.add(at, kind, what);
        if (kind === FILE_WORK) this.filesToDo = true;
      },
      bucket: this.env.FILES,
      signFile: this.signFile,
      askHq: (name, body) =>
        askHq(sql, { current: this.env.MESSAGES_SECRET }, name, body),
      afterKept,
      tell: (memberId, event) => {
        for (const to of this.connections.of(memberId)) send(to, event);
      },
      // Asked of each member with a tab open, not of everyone in the chat: that
      // reads one row for each, however big the chat is.
      tellChat: (chatId, { n, sentAt }, eventFor, besides) => {
        // Everyone gets all of it when it opens.
        if (isClosed(sql, chatId)) return;
        const unseen = unseenChat(sql, chatId);
        for (const memberId of this.connections.memberIds()) {
          const place = visible(sql, memberId, chatId);
          if (!place?.seat.inChat || !place.mayRead(n, sentAt)) continue;
          if (unseen && unseen.startedBy !== memberId) continue;
          const event = eventFor(place);
          for (const to of this.connections.of(memberId))
            if (to !== besides) send(to, event);
        }
      },
      fill: (place, messages, once = readOnce()) => {
        for (const part of registry.parts)
          part.fill?.(chapter, place, messages, once);
      },
      eraseKept: (chatId, messageId) => {
        for (const part of registry.parts)
          part.erased?.message?.(chapter, chatId, messageId);
      },
      eraseKeptOfMember: (memberId) => {
        for (const part of registry.parts)
          part.erased?.member?.(chapter, memberId);
      },
      eraseKeptOfChat: (chatId) => {
        for (const part of registry.parts) part.erased?.chat?.(chapter, chatId);
      },
    };
    return chapter;
  }
}
