import type { MessagesEvent } from "../../../lib/messages/contract.ts";
import type { Counts, Unsaved } from "./limits.ts";
import { logFailure } from "./log.ts";

/**
 * What's kept on a connection, so it's still known after the object has slept.
 * 16 KB at most.
 */
export interface Attached {
  memberId: string;
  /** When HQ made the token it goes back to. */
  signedInAt: number;
  /** Where its page is, and where it reached the service: neither is ever read for a card. */
  own: string[];
  openedAt: number;
  /** Whether the tab says it's on screen. */
  visible: boolean;
  /** Whether it's showing Messages. */
  messages: boolean;
  /** On screen, but its member had no looks left that day, so nobody was told. */
  untold?: boolean;
  /** The chat on screen. */
  chatId: string | null;
  /** What its member has done today and this minute. */
  counts?: Counts;
  /** Rows written through it that no chat's total has yet. */
  unsaved?: Unsaved;
}

/** With when it last said it's on screen: its first ping comes only after that. */
type Kept = Attached & { shownAt: number };

/**
 * Every open tab. Cloudflare holds them open while the object sleeps. One that
 * was closed stays with Cloudflare until the tab answers, which a lost phone
 * never does, so only those still open are given out.
 */
export class Connections {
  constructor(private readonly ctx: DurableObjectState) {}

  accept(
    connection: WebSocket,
    {
      memberId,
      signedInAt,
      own,
    }: Pick<Attached, "memberId" | "signedInAt" | "own">,
  ): void {
    const now = Date.now();
    // Two can open in the same millisecond, and one of them came first.
    const openedAt = Math.max(
      now,
      ...this.of(memberId).map((one) => this.attached(one).openedAt + 1),
    );
    this.ctx.acceptWebSocket(connection, [memberId]);
    connection.serializeAttachment({
      memberId,
      signedInAt,
      own,
      openedAt,
      visible: false,
      messages: false,
      chatId: null,
      shownAt: now,
    } satisfies Kept);
  }

  attached(connection: WebSocket): Attached {
    return this.kept(connection);
  }

  /** Changes what's kept on a connection. It writes no row. */
  update(connection: WebSocket, changes: Partial<Attached>): void {
    connection.serializeAttachment({
      ...this.kept(connection),
      ...changes,
      ...(changes.visible && { shownAt: Date.now() }),
    } satisfies Kept);
  }

  /**
   * When a tab on screen was last known to be there: it said so, or its ping
   * was answered. The object sleeps through pings, so Cloudflare keeps that.
   */
  heardAt(connection: WebSocket): number {
    const ping = this.ctx.getWebSocketAutoResponseTimestamp(connection);
    return Math.max(this.kept(connection).shownAt, ping?.getTime() ?? 0);
  }

  all(): WebSocket[] {
    return this.ctx.getWebSockets().filter(isOpen);
  }

  of(memberId: string): WebSocket[] {
    return this.ctx.getWebSockets(memberId).filter(isOpen);
  }

  /** The members with a tab open. */
  memberIds(): Set<string> {
    return new Set(this.all().map((one) => this.attached(one).memberId));
  }

  send(connection: WebSocket, event: MessagesEvent): void {
    if (!isOpen(connection)) return;
    try {
      connection.send(JSON.stringify(event));
    } catch (error) {
      // It closed just now. The rest still get theirs, and this tab catches up
      // when it reconnects.
      logFailure("send to a connection", error);
    }
  }

  close(connection: WebSocket, code: number): void {
    try {
      connection.close(code);
    } catch (error) {
      logFailure("close a connection", error);
    }
  }

  private kept(connection: WebSocket): Kept {
    return connection.deserializeAttachment() as Kept;
  }
}

export const isOpen = (connection: WebSocket) =>
  connection.readyState === WebSocket.OPEN;
