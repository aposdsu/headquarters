import {
  LIMITS,
  type Command,
  type CommandType,
  type Refusal,
} from "../../../lib/messages/contract.ts";
import { nextReset } from "../../../lib/messages/reset.ts";
import type { Connections } from "./connections.ts";
import { logFailure } from "./log.ts";
import { Refused } from "./part.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Things sent over one connection in a minute, whatever they are. */
export const MOST_A_MINUTE = 120;

type Kind = "messages" | "changes" | "searches" | "links" | "looks" | "files";
const MOST: Record<Kind, { minute: number; day: number; why: Refusal }> = {
  messages: { minute: 30, day: 500, why: "day-limit" },
  changes: { minute: 30, day: 500, why: "day-limit" },
  searches: { minute: Infinity, day: 200, why: "search-day-limit" },
  links: { minute: Infinity, day: 100, why: "links-day-limit" },
  // They write nothing, but each reads up to about 250 rows.
  looks: { minute: Infinity, day: 2_000, why: "too-fast" },
  files: {
    minute: Infinity,
    day: LIMITS.filesADay,
    why: "files-day-limit",
  },
};
/** Rows that a member's searches may read in a day. One of a big chat reads 20,000. */
const SEARCHED_ROWS = 300_000;
const KINDS = Object.keys(MOST) as Kind[];

/** What each command counts as. Null for what costs little. */
const COUNTED: Record<CommandType, Kind | null> = {
  send: "messages",
  edit: "changes",
  delete: "changes",
  react: "changes",
  vote: "changes",
  "end-poll": "changes",
  pin: "changes",
  remove: "changes",
  "remove-card": "changes",
  "pin-chat": "changes",
  mute: "changes",
  archive: "changes",
  "delete-chat": "changes",
  mark: "changes",
  search: "searches",
  "read-link": "links",
  // The files in it have a limit of their own as well.
  attach: "changes",
  list: "looks",
  open: "looks",
  voters: "looks",
  leave: null,
  older: null,
  newer: null,
  read: null,
  // Never refused: past the limit, nobody is told of it.
  visible: "looks",
  links: null,
  media: "looks",
  typing: null,
};

/** A quarter of the rows the free plan lets the whole service write in a day. */
const CHAT_ROWS = 25_000;

/**
 * Counting mustn't use up what it protects, so what's counted is kept in memory
 * and on the connection, which costs no row, and is saved only this often. A
 * crash loses at most this much of it.
 */
const SAVE_EVERY = 25;
const SAVE_ROWS_EVERY = 250;
/** A connection has room for more, but not for every chat there is. */
const CHATS_KEPT = 50;

/** How many since midnight UTC, and in the minute that began at `from`. */
type Tally = { today: number; from: number; inMinute: number };
/** What a member has done, all their connections together. */
export type Counts = {
  day: number;
  /** How many things in all today, and at how many it was last saved. */
  all: number;
  saved: number;
  /** The rows their searches read today, and at how many it was last saved. */
  searched: number;
  searchedSaved: number;
} & Record<Kind, Tally>;
/** Rows written in chats through one connection that aren't saved yet. */
export type Unsaved = { day: number; rows: Record<string, number> };

const today = () => Math.floor(Date.now() / DAY);
const none = (): Tally => ({ today: 0, from: 0, inMinute: 0 });
const nothing = (day: number): Counts => ({
  day,
  all: 0,
  saved: 0,
  searched: 0,
  searchedSaved: 0,
  messages: none(),
  changes: none(),
  searches: none(),
  links: none(),
  looks: none(),
  files: none(),
});

/** The same counts on a later day: a minute goes on over midnight. */
function onDay(counts: Counts, day: number): Counts {
  if (counts.day >= day) return counts;
  const next: Counts = {
    ...counts,
    day,
    all: 0,
    saved: 0,
    searched: 0,
    searchedSaved: 0,
  };
  for (const kind of KINDS) next[kind] = { ...counts[kind], today: 0 };
  return next;
}

/** Counts what members and chats do, and refuses what's past a limit. */
export class Limits {
  private readonly members = new Map<string, Counts>();
  private readonly chats = new Map<string, { day: number; rows: number }>();
  private readonly sent = new WeakMap<
    WebSocket,
    { from: number; count: number }
  >();

  constructor(
    private readonly sql: SqlStorage,
    private readonly connections: Connections,
  ) {}

  /** Counts something sent over a connection. False once it's too much. */
  mayGoOn(connection: WebSocket, most: number): boolean {
    const now = Date.now();
    const before = this.sent.get(connection);
    const next =
      before && now - before.from < MINUTE
        ? { from: before.from, count: before.count + 1 }
        : { from: now, count: 1 };
    this.sent.set(connection, next);
    return next.count <= most;
  }

  /** Refuses a command from someone, or in a chat, that's at a limit. */
  check(memberId: string, command: Command, files = 0): void {
    if (
      files > 0 &&
      this.countsOf(memberId).files.today + files > MOST.files.day
    )
      throw new Refused(MOST.files.why, nextReset(Date.now()));
    const kind = COUNTED[command.type];
    if (!kind || command.type === "visible") return;
    const now = Date.now();
    const counts = this.countsOf(memberId);
    const { today: soFar, from, inMinute } = counts[kind];
    const { minute, day, why } = MOST[kind];
    const writes = kind === "messages" || kind === "changes";
    const refusal =
      soFar >= day || (kind === "searches" && !this.maySearch(counts))
        ? new Refused(
            why,
            why === "too-fast" && kind !== "looks"
              ? undefined
              : nextReset(now),
          )
        : now - from < MINUTE && inMinute >= minute
          ? new Refused("too-fast")
          : writes &&
              "chatId" in command &&
              this.rowsIn(command.chatId) >= CHAT_ROWS
            ? new Refused("chat-day-limit", nextReset(now))
            : null;
    if (refusal && !this.isSaved(command)) throw refusal;
  }

  /** Whether someone has any of the day's looks left. */
  mayLook(memberId: string): boolean {
    return this.countsOf(memberId).looks.today < MOST.looks.day;
  }

  /**
   * Counts rows that a search read, and says whether it may read more. The
   * connection has to be open: they're kept on it until the next thing is
   * saved, or it closes.
   */
  mayReadOn(connection: WebSocket, rows: number): boolean {
    const { memberId } = this.connections.attached(connection);
    const counts = this.countsOf(memberId);
    const next = { ...counts, searched: counts.searched + rows };
    this.members.set(memberId, next);
    this.connections.update(connection, { counts: next });
    return this.maySearch(next);
  }

  private maySearch({ searched }: Counts): boolean {
    return searched < SEARCHED_ROWS;
  }

  /** Counts a command that was done, and the rows it wrote. */
  count(
    connection: WebSocket,
    command: Command,
    rows: number,
    /** How many files it asked a place for. */
    files = 0,
  ): void {
    if (rows > 0 && "chatId" in command)
      this.countRows(connection, command.chatId, rows);
    const kind = COUNTED[command.type];
    // What changed nothing, such as a message sent again, costs nothing.
    const isWritten = kind === "messages" || kind === "changes";
    if (!kind || (isWritten && rows === 0)) return;
    const { memberId } = this.connections.attached(connection);
    // Saying again that a tab is on screen would go on writing rows.
    if (kind === "looks" && !this.mayLook(memberId)) return;
    const now = Date.now();
    const counts = this.countsOf(memberId);
    const tally = counts[kind];
    const sameMinute = now - tally.from < MINUTE;
    const next: Counts = {
      ...counts,
      all: counts.all + 1,
      [kind]: {
        ...tally,
        today: tally.today + 1,
        // Only with a limit for it, or this would keep when they last looked.
        ...(MOST[kind].minute < Infinity && {
          from: sameMinute ? tally.from : now,
          inMinute: sameMinute ? tally.inMinute + 1 : 1,
        }),
      },
      ...(files > 0 && {
        files: { ...counts.files, today: counts.files.today + files },
      }),
    };
    if (next.all - next.saved >= SAVE_EVERY) this.save(memberId, next);
    this.members.set(memberId, next);
    this.connections.update(connection, { counts: next });
  }

  /**
   * Keeps what a connection holds when it closes: on another one, which costs
   * nothing. A member's counts are saved when they have no other.
   */
  leaving(connection: WebSocket): void {
    try {
      const { memberId, unsaved } = this.connections.attached(connection);
      const counts = this.countsOf(memberId, connection);
      const [other] = this.connections
        .of(memberId)
        .filter((one) => one !== connection);
      if (other) this.connections.update(other, { counts });
      else if (
        counts.all > counts.saved ||
        counts.searched > counts.searchedSaved
      ) {
        const next = { ...counts };
        this.save(memberId, next);
        this.members.set(memberId, next);
        // It can be heard to close twice.
        this.connections.update(connection, { counts: next });
      }
      if (!unsaved) return;
      this.connections.update(connection, { unsaved: undefined });
      if (unsaved.day !== today()) return;
      const [anyone] = this.connections
        .all()
        .filter((one) => one !== connection);
      // With nobody left it's let go: it's too little to be worth a row.
      if (!anyone) return;
      for (const [chatId, rows] of Object.entries(unsaved.rows))
        this.keepRows(anyone, chatId, rows);
    } catch (error) {
      // A count that's lost lets someone do a little more, and that's all.
      logFailure("keep the counts of a connection", error);
    }
  }

  // ---- Members ----

  /**
   * What someone has done today, from wherever the newest count is. That can be
   * a connection that's closing, which isn't among theirs any more.
   */
  private countsOf(memberId: string, closing?: WebSocket): Counts {
    const day = today();
    const known = this.members.get(memberId);
    if (known) return onDay(known, day);
    const [row] = this.sql.exec<{ counts: string | null }>(
      "SELECT counts FROM members WHERE id = ?",
      memberId,
    );
    const newest = [
      row?.counts ? (JSON.parse(row.counts) as Counts) : null,
      // The object may have slept, or it was put here as another one closed.
      ...[...this.connections.of(memberId), ...(closing ? [closing] : [])].map(
        (one) => this.connections.attached(one).counts,
      ),
    ]
      .filter((one) => one != null)
      .sort((a, b) => b.day - a.day || b.all - a.all || b.searched - a.searched)
      .at(0);
    // What was saved before a kind was added doesn't have it.
    const counts = onDay({ ...nothing(day), ...newest }, day);
    this.members.set(memberId, counts);
    return counts;
  }

  private save(memberId: string, counts: Counts): void {
    counts.saved = counts.all;
    counts.searchedSaved = counts.searched;
    this.sql.exec(
      "UPDATE members SET counts = ? WHERE id = ?",
      JSON.stringify(counts),
      memberId,
    );
  }

  /** A message sent again because its answer was lost. It was saved, and is answered so. */
  private isSaved(command: Command): boolean {
    return (
      command.type === "send" &&
      this.sql
        .exec("SELECT 1 FROM messages WHERE id = ?", command.messageId)
        .toArray().length > 0
    );
  }

  // ---- Chats ----

  /** The rows written in a chat today. */
  private rowsIn(chatId: string): number {
    const day = today();
    const known = this.chats.get(chatId);
    if (known?.day === day) return known.rows;
    let rows = this.savedRows(chatId, day);
    for (const one of this.connections.all()) {
      const { unsaved } = this.connections.attached(one);
      if (unsaved?.day === day) rows += unsaved.rows[chatId] ?? 0;
    }
    this.chats.set(chatId, { day, rows });
    return rows;
  }

  private countRows(connection: WebSocket, chatId: string, rows: number): void {
    const day = today();
    this.chats.set(chatId, { day, rows: this.rowsIn(chatId) + rows });
    this.keepRows(connection, chatId, rows);
  }

  /** Keeps rows on a connection until they're worth saving. */
  private keepRows(connection: WebSocket, chatId: string, rows: number): void {
    const day = today();
    const { unsaved } = this.connections.attached(connection);
    const held = unsaved?.day === day ? { ...unsaved.rows } : {};
    held[chatId] = (held[chatId] ?? 0) + rows;
    const isFull = Object.keys(held).length > CHATS_KEPT;
    for (const [id, some] of Object.entries(held)) {
      if (!isFull && some < SAVE_ROWS_EVERY) continue;
      this.saveRows(id, some);
      delete held[id];
    }
    this.connections.update(connection, { unsaved: { day, rows: held } });
  }

  private savedRows(chatId: string, day: number): number {
    const [chat] = this.sql.exec<{ spent_day: number; spent_rows: number }>(
      "SELECT spent_day, spent_rows FROM chats WHERE id = ?",
      chatId,
    );
    return chat?.spent_day === day ? chat.spent_rows : 0;
  }

  private saveRows(chatId: string, rows: number): void {
    const day = today();
    this.sql.exec(
      "UPDATE chats SET spent_day = ?, spent_rows = ? WHERE id = ?",
      day,
      this.savedRows(chatId, day) + rows,
      chatId,
    );
  }
}
