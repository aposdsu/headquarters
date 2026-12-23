import type {
  Command,
  Connection,
  ConnectionState,
  MessagesEvent,
} from "@/lib/messages/contract";
import type { ChatView } from "@/lib/messages/shapes";

// A stand-in connection that can be slow, refuse, or lose its way on purpose,
// for the moments the test-only page shows.

export type Moment =
  | "loading"
  | "failed"
  | "empty"
  | "offline"
  | "lost"
  | "paused"
  | "chat-loading"
  | "chat-failed"
  | "cannot-open"
  | "no-answer"
  | "older-failed"
  | "older-slow";

export type Staged = Connection & {
  /** Shows this state, whatever the stand-in's own is; null goes back to it. */
  pretend: (state: ConnectionState | null) => void;
  /** Lets go of everything that was waiting for an answer. */
  answer: () => void;
};

/** When the service's day starts again: midnight UTC. */
const nextDay = () => new Date().setUTCHours(24, 0, 0, 0);

export function stage(
  real: Connection,
  {
    moment,
    chat,
    muted,
  }: { moment: Moment | null; chat: string | null; muted: readonly string[] },
): Staged {
  const eventListeners = new Set<(event: MessagesEvent) => void>();
  const stateListeners = new Set<(state: ConnectionState) => void>();
  let pretended: ConnectionState | null = null;
  let held: Command[] = [];
  const waiting: Command[] = [];

  const tell = (event: MessagesEvent) => {
    for (const listener of eventListeners) listener(event);
  };
  const state = () => pretended ?? real.state;
  const tellState = () => {
    for (const listener of stateListeners) listener(state());
  };
  /** What this member did to their own list, which the stand-in doesn't keep. */
  const arranged = (view: ChatView): ChatView =>
    muted.includes(view.chatId)
      ? { ...view, you: { ...view.you, mutedUntil: "for-good" } }
      : view;

  function pretend(next: ConnectionState | null) {
    pretended = next;
    tellState();
    if (state().is === "open")
      for (const command of waiting.splice(0)) real.send(command);
  }

  // These moments come once there's something on screen to say it about.
  const later: Partial<Record<Moment, () => ConnectionState>> = {
    offline: () => ({ is: "offline" }),
    lost: () => ({ is: "stopped" }),
    paused: () => ({ is: "paused", until: nextDay() }),
  };
  let begins = moment ? later[moment] : undefined;

  real.onState(() => {
    if (!pretended) tellState();
  });
  real.onEvent((event) => {
    if (event.type === "list") {
      tell({
        ...event,
        ...(moment === "empty"
          ? { chats: [], more: false, unread: 0 }
          : { chats: event.chats.map(arranged) }),
      });
    } else if (event.type === "chat") {
      tell({ ...event, chat: arranged(event.chat) });
    } else if (event.type === "changed" && event.chat) {
      tell({ ...event, chat: arranged(event.chat) });
    } else tell(event);
    if (begins && event.type === (chat ? "chat" : "list")) {
      const next = begins;
      begins = undefined;
      setTimeout(() => pretend(next()));
    }
  });

  /** Whether this command is answered as usual, refused, or not yet. */
  function treat({ type }: Command): "refuse" | "not-found" | "hold" | null {
    switch (moment) {
      case "loading":
        return type === "list" ? "hold" : null;
      case "failed":
        return type === "list" ? "refuse" : null;
      case "chat-loading":
        return type === "open" ? "hold" : null;
      case "chat-failed":
        return type === "open" ? "refuse" : null;
      case "cannot-open":
        return type === "open" ? "not-found" : null;
      case "no-answer":
        return type === "send" ? "hold" : null;
      case "older-failed":
        return type === "older" ? "refuse" : null;
      case "older-slow":
        return type === "older" ? "hold" : null;
      default:
        return null;
    }
  }

  return {
    get state() {
      return state();
    },
    send(command) {
      const how = treat(command);
      if (how === "hold") {
        held.push(command);
        return "sent";
      }
      if (how) {
        const why = how === "refuse" ? "failed" : how;
        const { requestId } = command;
        setTimeout(() => tell({ type: "refused", requestId, why }));
        return "sent";
      }
      if (!pretended) return real.send(command);
      if (command.type !== "send" || pretended.is === "paused")
        return "not-sent";
      waiting.push(command);
      return "waiting";
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => void eventListeners.delete(listener);
    },
    onState(listener) {
      stateListeners.add(listener);
      return () => void stateListeners.delete(listener);
    },
    retry() {
      if (pretended) pretend(null);
      else real.retry();
    },
    close() {
      real.close();
      eventListeners.clear();
      stateListeners.clear();
    },
    pretend,
    answer() {
      const now = held;
      held = [];
      for (const command of now) real.send(command);
    },
  };
}
