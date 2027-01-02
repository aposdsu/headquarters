import type {
  Command,
  Connection,
  MessagesEvent,
} from "@/lib/messages/contract";
import type { ChatView } from "@/lib/messages/shapes";
import { now } from "@/server/clock";
import type { StandIn } from "@/app/(app)/(shell)/messages/stand-in-service";

// A stand-in connection that can be slow, refuse, or lose its way on purpose,
// for the moments the test-only page shows.

/** A message is refused for one of the limits. */
type LimitMoment = "too-fast" | "day-limit" | "chat-day-limit";
const isLimit = (moment: Moment | null): moment is LimitMoment =>
  moment === "too-fast" ||
  moment === "day-limit" ||
  moment === "chat-day-limit";

export type Moment =
  | "loading"
  | "failed"
  | "empty"
  | "no-one-else"
  | "offline"
  | "lost"
  | "paused"
  | "chat-loading"
  | "chat-failed"
  | "cannot-open"
  | "no-answer"
  | "change-failed"
  | LimitMoment
  | "older-failed"
  | "older-slow"
  | "report-fails"
  | "search-limit"
  | "search-failed"
  | "search-slow"
  | "change-too-fast"
  | "change-day-limit"
  | "links-day-limit"
  | "chats-hour-limit"
  | "looks-day-limit";

export type Staged = Connection & {
  /** Lets go of everything that was waiting for an answer. */
  answer: () => void;
};

/** When the service's day starts again: midnight UTC. */
const nextDay = () => now().setUTCHours(24, 0, 0, 0);

/** Reactions, edits and deletes refused for a limit, at the moments that say so. */
function changeLimit(
  moment: Moment | null,
  type: Command["type"],
): "too-fast" | "day-limit" | null {
  if (type !== "react" && type !== "edit" && type !== "delete") return null;
  if (moment === "change-too-fast") return "too-fast";
  return moment === "change-day-limit" ? "day-limit" : null;
}

export function stage(
  standIn: StandIn,
  real: Connection,
  {
    moment,
    chat,
    muted,
  }: { moment: Moment | null; chat: string | null; muted: readonly string[] },
): Staged {
  const listeners = new Set<(event: MessagesEvent) => void>();
  let held: Command[] = [];
  /** When the day's openings start again, from the first one refused. */
  let looksBack: number | null = null;

  const tell = (event: MessagesEvent) => {
    for (const listener of listeners) listener(event);
  };
  /** What this member did to their own list, which the stand-in doesn't keep. */
  const arranged = (view: ChatView): ChatView =>
    muted.includes(view.chatId)
      ? { ...view, you: { ...view.you, mutedUntil: "for-good" } }
      : view;

  // These moments come once there's something on screen to say it about.
  const later: Partial<Record<Moment, Parameters<StandIn["behave"]>[0]>> = {
    offline: { offline: true },
    lost: { lost: "stopped" },
    paused: { pausedUntil: nextDay() },
  };
  let begins = moment ? later[moment] : undefined;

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
      setTimeout(() => standIn.behave(next));
    }
  });

  /** Whether this command is answered as usual, refused, or not yet. */
  function treat({
    type,
  }: Command): "refuse" | "not-found" | "hold" | "too-fast" | null {
    switch (moment) {
      case "loading":
        return type === "list" ? "hold" : null;
      case "failed":
        return type === "list" ? "refuse" : null;
      case "chat-loading":
        return type === "open" ? "hold" : null;
      case "chat-failed":
        return type === "open" ? "refuse" : null;
      case "looks-day-limit":
        if (type !== "list" && type !== "open") return null;
        looksBack ??= nextDay();
        return now().getTime() < looksBack ? "too-fast" : null;
      case "cannot-open":
        return type === "open" ? "not-found" : null;
      case "no-answer":
        return type === "send" ? "hold" : null;
      case "change-failed":
        return type === "react" || type === "edit" || type === "delete"
          ? "refuse"
          : null;
      case "older-failed":
        return type === "older" ? "refuse" : null;
      case "older-slow":
        return type === "older" ? "hold" : null;
      case "search-failed":
        return type === "search" ? "refuse" : null;
      case "search-slow":
        return type === "search" ? "hold" : null;
      default:
        return null;
    }
  }

  return {
    get state() {
      return real.state;
    },
    address: real.address,
    send(command) {
      if (isLimit(moment) && command.type === "send") {
        const { requestId } = command;
        const until = moment === "too-fast" ? undefined : nextDay();
        setTimeout(() =>
          tell({ type: "refused", requestId, why: moment, until }),
        );
        return "sent";
      }
      const limited = changeLimit(moment, command.type);
      if (limited) {
        const { requestId } = command;
        const until = limited === "too-fast" ? undefined : nextDay();
        setTimeout(() =>
          tell({ type: "refused", requestId, why: limited, until }),
        );
        return "sent";
      }
      if (moment === "links-day-limit" && command.type === "read-link") {
        const { requestId } = command;
        setTimeout(() =>
          tell({
            type: "refused",
            requestId,
            why: "links-day-limit",
            until: nextDay(),
          }),
        );
        return "sent";
      }
      if (moment === "search-limit" && command.type === "search") {
        const { requestId } = command;
        setTimeout(() =>
          tell({
            type: "refused",
            requestId,
            why: "search-day-limit",
            until: nextDay(),
          }),
        );
        return "sent";
      }
      const how = treat(command);
      if (how === "hold") {
        held.push(command);
        return "sent";
      }
      if (how) {
        const why = how === "refuse" ? "failed" : how;
        const { requestId } = command;
        const until = how === "too-fast" ? (looksBack ?? nextDay()) : undefined;
        setTimeout(() => tell({ type: "refused", requestId, why, until }));
        return "sent";
      }
      return real.send(command);
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onState: real.onState,
    retry() {
      standIn.behave({ lost: null });
      real.retry();
    },
    close: real.close,
    answer() {
      const now = held;
      held = [];
      for (const command of now) real.send(command);
    },
  };
}
