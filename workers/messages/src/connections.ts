import type { MessagesEvent } from "../../../lib/messages/contract.ts";
import { logFailure } from "./log.ts";

/**
 * What's kept on a connection, so it's still known after the object has slept.
 * 16 KB at most.
 */
export interface Attached {
  memberId: string;
  /** When HQ made the token it goes back to. */
  signedInAt: number;
}

/** Every open tab. Cloudflare holds them open while the object sleeps. */
export class Connections {
  constructor(private readonly ctx: DurableObjectState) {}

  accept(connection: WebSocket, attached: Attached): void {
    this.ctx.acceptWebSocket(connection, [attached.memberId]);
    connection.serializeAttachment(attached);
  }

  attached(connection: WebSocket): Attached {
    return connection.deserializeAttachment() as Attached;
  }

  of(memberId: string): WebSocket[] {
    return this.ctx.getWebSockets(memberId);
  }

  /** The members with a tab open. */
  memberIds(): Set<string> {
    return new Set(
      this.ctx.getWebSockets().map((one) => this.attached(one).memberId),
    );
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
}

export const isOpen = (connection: WebSocket) =>
  connection.readyState === WebSocket.OPEN;
