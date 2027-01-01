import type {
  ChatState,
  CommandOf,
  Connection,
  ConnectionState,
  Line,
  MemberState,
  MessageView,
  MessagesEvent,
  Refusal,
  ServiceSettings,
  ShownLine,
} from "../contract.ts";
import type { ReportedMessage } from "../parts/reports.ts";

/** How the connections behave. */
export type Behavior = {
  /** Everything arrives this much later. */
  slowMs: number;
  offline: boolean;
  /** The connection was lost: still trying, or given up until `retry`. */
  lost: "reconnecting" | "stopped" | null;
  /** Every command is refused with "failed". */
  failing: boolean;
  pausedUntil: number | null;
};

/** How HQ's calls are treated: answered, refused with 500, or never answered. */
export type CallBehavior = "answer" | "fail" | "silent";

export type Message = {
  kind: "message";
  id: string;
  n: number;
  at: number;
  from: string;
  sent: Omit<CommandOf<"send">, "type" | "requestId" | "chatId" | "messageId">;
  editedAt: number | null;
  /** What it said before each edit, oldest first: only for a report. */
  earlier: (ReportedMessage["earlier"][number] & {
    mentions: MessageView["mentions"];
  })[];
  /** Whom an edit added a mention of, who aren't told. */
  quiet?: ReadonlySet<string>;
  deleted: boolean;
  /** Each person's, in the order they were made. */
  reactions: Map<string, { emoji: string; at: number }>;
  /** What each person chooses in its poll. */
  votes: Map<string, { options: number[]; at: number }>;
  pollEndedAt: number | null;
  /** Its link's card was taken off. */
  plain?: boolean;
  /** Removed for everyone, its words kept only for a report. */
  removed?: true;
  /** The report it was removed for. */
  removedFor?: string;
};
export type SavedLine = {
  kind: "line";
  id: string;
  n: number;
  at: number;
  line: ShownLine;
};
export type Item = Message | SavedLine;

export type Chat = {
  id: string;
  state: ChatState;
  /**
   * The chat as it was when each person who's out of it went: all they're shown
   * of it, so nothing that changes later reaches them.
   */
  asTheyLeft: Map<string, ChatState>;
  items: Item[];
  /** The number of the last message each member has read. */
  read: Map<string, number>;
  /** What each member did to it on their own list. */
  arranged: Map<string, Arranged>;
  /** The id of the message pinned for everyone. */
  pinned: string | null;
  /** The id of the one it took the place of. */
  replaced: string | null;
};

export type Arranged = {
  pinnedAt: number | null;
  mutedUntil: number | "for-good" | null;
  mentions: boolean;
  /** The number of the newest message when they archived or deleted it. */
  archivedN: number | null;
  clearedN: number | null;
  marked: boolean;
};

/** One connection, from the service's side. */
export type Tab = {
  memberId: string;
  signedInAt: number;
  /** The chat on screen. */
  openChat: string | null;
  /** Access ended or was never there, so nothing waits to be sent. */
  shut: boolean;
  tell(event: MessagesEvent): void;
  set(state: ConnectionState): void;
};

type ChangeOf<
  T extends
    | "react"
    | "vote"
    | "end-poll"
    | "edit"
    | "remove-card"
    | "delete"
    | "remove",
> = Omit<CommandOf<T>, "requestId">;

export type StandIn = {
  /** A tab's connection for this member, already signed in. */
  connect(memberId: string): Connection;
  behave(change: Partial<Behavior>): void;
  answerCalls(how: CallBehavior): void;
  /** Answers HQ's signed calls: give it to HQ's code in place of `fetch`. */
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
  /** Someone else writes, whatever the chat allows. A link they write has its card. */
  write(message: {
    chatId: string;
    from: string;
    text: string;
    /** The event it shares. */
    event?: string;
    /** The id of the message it answers. */
    replyTo?: string;
  }): void;
  /**
   * Someone reacts, votes, ends a poll, edits, deletes or removes, as if from a
   * tab of theirs. Answers why not when it's refused.
   */
  change(
    memberId: string,
    command:
      | ChangeOf<"react">
      | ChangeOf<"vote">
      | ChangeOf<"end-poll">
      | ChangeOf<"edit">
      | ChangeOf<"remove-card">
      | ChangeOf<"delete">
      | ChangeOf<"remove">,
  ): Refusal | null;
  /** Sends any event to a member's tabs, for what the stand-in doesn't do itself. */
  tell(memberId: string, event: MessagesEvent): void;
  /** Someone pins a message, or unpins it with null. Answers why not when it's refused. */
  pin(
    memberId: string,
    pin: { chatId: string; messageId: string | null },
  ): Refusal | null;
  /** What HQ's calls have left it holding, for tests. */
  readonly held: {
    chat(id: string): ChatState | null;
    /** The id of the newest message in a chat that says exactly this now. */
    messageSaying(chatId: string, text: string): string | null;
    /** The lines HQ sent for a chat, in the order they came. */
    lines(id: string): Line[];
    member(id: string): MemberState | null;
    readonly settings: ServiceSettings | null;
  };
};
