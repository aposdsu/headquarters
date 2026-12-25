import type {
  CallAnswer,
  CallBody,
  CallName,
  CommandOf,
  CommandType,
  MessagesEvent,
  MessageView,
  Refusal,
} from "../../../lib/messages/contract.ts";
import type { FileGrant } from "../../../lib/messages/sign.ts";
import type { Attached, Connections } from "./connections.ts";
import type { StepsOf } from "./steps.ts";
import type { Visible } from "./visible.ts";

/** Reads something the first time it's asked for by this name, and gives it again after. */
export type Once = <T>(name: string, read: () => T) => T;

/** One for each change, and never kept longer: what it read would be old. */
export function readOnce(): Once {
  const known = new Map<string, unknown>();
  return <T>(name: string, read: () => T) => {
    if (!known.has(name)) known.set(name, read());
    return known.get(name) as T;
  };
}

/** What a part has to work with. */
export interface Chapter {
  readonly sql: SqlStorage;
  /** The open ones, to look at. */
  readonly connections: Pick<
    Connections,
    "all" | "of" | "attached" | "heardAt"
  >;
  /**
   * Keeps something on a connection, at once and without writing a row. It
   * stays when the command then fails, so do it last.
   */
  update(connection: WebSocket, changes: Partial<Attached>): void;
  /**
   * Whether a member has any of the day's looks left. Past them, what working
   * out who's online and who has read would cost isn't spent on them.
   */
  mayLook(memberId: string): boolean;
  /**
   * Counts rows a search read against its member's day, and says whether it may
   * read more. Only for a connection that's open.
   */
  mayReadOn(connection: WebSocket, rows: number): boolean;
  /** Closes a connection, after everything sent to it before. */
  close(connection: WebSocket, code: number): void;
  /**
   * Tells and closes a member's connections that access ending at this time
   * ends. It doesn't stop them coming back.
   */
  end(memberId: string, endedAt: number): void;
  /** Notes something for a part's `due` to do at a time. */
  later(at: number, kind: string, what: string): void;
  /** Where photos and files are. Only what's `due` changes it: nothing else can wait for it. */
  readonly bucket: R2Bucket;
  /** Signs an address that shows a file or takes one in. */
  signFile(grant: FileGrant): string;
  /** Makes one of the signed calls HQ answers. Throws when it isn't answered well. */
  askHq<N extends CallName>(name: N, body: CallBody<N>): Promise<CallAnswer<N>>;
  /** Does this once what the command did is kept, and not if it isn't. */
  afterKept(act: () => void): void;
  /** Sends to one connection. */
  send(to: WebSocket, event: MessagesEvent): void;
  /** Sends to every connection of one member. */
  tell(memberId: string, event: MessagesEvent): void;
  /**
   * Sends to every connection of the people in a chat now who may read this
   * message or line of it, each their own version of it. `besides` is left out,
   * and so is everyone who doesn't know of the chat yet.
   */
  tellChat(
    chatId: string,
    about: { n: number; sentAt: number },
    eventFor: (place: Visible) => MessagesEvent,
    besides?: WebSocket,
  ): void;
  /**
   * Lets every part add what it holds of these messages, for one person.
   * `once` is the same for all who are told of one change.
   */
  fill(place: Visible, messages: MessageView[], once?: Once): void;
  /** Has every part erase what it keeps of a message, by its `erased.message`. */
  eraseKept(chatId: string, messageId: string): void;
  /** The same for a member, by `erased.member`. */
  eraseKeptOfMember(memberId: string): void;
  /** The same for a chat, by `erased.chat`. */
  eraseKeptOfChat(chatId: string): void;
}

/**
 * What a command gives when its answer has to wait for something outside. The
 * waiting starts once all the command wrote is kept, and nobody else's messages
 * wait for it. What it gives is run like a command, and makes the answer.
 */
export type Later = {
  later: () => Promise<(chapter: Chapter) => MessagesEvent>;
};

/** Who sent a command. */
export type From<T extends CommandType> = {
  memberId: string;
  connection: WebSocket;
} & (CommandOf<T> extends { chatId: string }
  ? /** What they may read in the chat it names: already looked up. */
    { place: Visible }
  : unknown);

/**
 * One feature of the service, in a file of its own in parts/, whose default
 * export is a part. `pnpm lists` builds the list of them, so a new feature
 * changes no shared file.
 */
export interface Part extends StepsOf {
  /**
   * What each command does. All it writes is kept or, when it throws, none of
   * it, and nothing is sent until it's kept. It answers with an event, "done" for
   * nothing, or later. Someone who was never in the chat a command names doesn't get
   * this far.
   */
  commands?: {
    [T in CommandType]?: (
      chapter: Chapter,
      from: From<T>,
      command: CommandOf<T>,
    ) => MessagesEvent | Later | void;
  };
  /**
   * What each of HQ's calls does, kept or not in the same way. `about` is the
   * id in the call's path. A call can come twice, or late.
   */
  calls?: {
    [N in CallName]?: (
      chapter: Chapter,
      about: string,
      body: CallBody<N>,
    ) => CallAnswer<N>;
  };
  /**
   * What to do when something noted with `later` comes up, by its kind. It can
   * run twice, and what it writes is kept as it goes.
   */
  due?: Record<
    string,
    (chapter: Chapter, what: string) => void | Promise<void>
  >;
  /**
   * Adds what this part holds to messages about to be shown to one person: its
   * reactions, its files. They're all of one chat. What's the same for everyone
   * is read with `once`, so a change isn't read again for each person told.
   */
  fill?: (
    chapter: Chapter,
    place: Visible,
    messages: MessageView[],
    once: Once,
  ) => void;
  /**
   * Erases what this part keeps when a message, a member or a chat is erased.
   * Whatever erases one runs every part's.
   */
  erased?: {
    message?: (chapter: Chapter, chatId: string, messageId: string) => void;
    member?: (chapter: Chapter, memberId: string) => void;
    chat?: (chapter: Chapter, chatId: string) => void;
  };
}

/** Thrown to refuse a command. The sender is told why, and nothing is kept. */
export class Refused extends Error {
  constructor(
    readonly why: Refusal,
    readonly until?: number,
  ) {
    super(why);
  }
}
