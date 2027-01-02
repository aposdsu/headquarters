import type { Picked, UnsentMessage } from "@/lib/messages/drafts";
import type {
  Command,
  CommandOf,
  ConnectionState,
  EventOf,
  Refusal,
} from "@/lib/messages/contract";
import type { ChatItem, ChatView, PersonView } from "@/lib/messages/shapes";

/** A message of this member's that the service hasn't answered yet. */
export type Unsent = UnsentMessage;
export type SendExtras = Unsent["extras"];

export type Load = "loading" | "slow" | "failed" | "ready";
export type Only = CommandOf<"list">["only"];

export type Room = {
  /** "closed" is while it's put back as it was, when nobody may read it. */
  load: Load | "not-found" | "closed";
  people: PersonView[];
  /** Oldest first. */
  items: ChatItem[];
  older: "none" | "more" | "loading" | "failed";
  /** Anything but "none" while these are from further back than the newest. */
  newer: "none" | "more" | "loading" | "failed";
  /** There are earlier ones this member isn't shown. */
  hidden: boolean;
  /**
   * Where the chat was last asked to go: the message that's outlined, or null
   * for the newest. `turn` goes up each time, so the same one can be gone to
   * again.
   */
  goesTo: { id: string | null; turn: number };
  /** The first message under the "New" line. */
  newFrom: string | null;
};

export type State = {
  connection: ConnectionState;
  /** What the bands say about the connection. */
  trouble: "offline" | "reconnecting" | "lost" | null;
  you: EventOf<"list">["you"] | null;
  /** Chats with something new, but for muted and archived ones. Null until it's known. */
  unread: number | null;
  list: {
    load: Load;
    only: Only;
    search: string;
    /** The chats this list has, in no order. */
    ids: ReadonlySet<string>;
    more: boolean;
    loadingMore: boolean;
    /** Waiting for the chats a new filter or search has. */
    asking: boolean;
    /** Enough chats for the filters to help. */
    many: boolean;
    archived: number;
    archivedUnread: number;
  };
  chats: Readonly<Record<string, ChatView>>;
  rooms: Readonly<Record<string, Room>>;
  unsent: readonly Unsent[];
  /** What's typed and not sent, for each chat. */
  drafts: Readonly<Record<string, string>>;
  /** Whom this member picked last for each name they mentioned, by chat. */
  picked: Picked;
  /** Why the last message to a chat was refused, for the line above the box. */
  refused: Readonly<Record<string, { why: Refusal; until?: number }>>;
  /** When opening lists and chats works again, once the day's are used up. */
  looksUntil: number | null;
  /** What the parts keep for themselves, by the part's name (`model.keep`). */
  kept: Readonly<Record<string, unknown>>;
};

export const NOWHERE: Room = {
  load: "loading",
  people: [],
  items: [],
  older: "none",
  newer: "none",
  hidden: false,
  goesTo: { id: null, turn: 0 },
  newFrom: null,
};

export const START: State = {
  connection: { is: "connecting" },
  trouble: null,
  you: null,
  unread: null,
  list: {
    load: "loading",
    only: undefined,
    search: "",
    ids: new Set(),
    more: false,
    loadingMore: false,
    asking: false,
    many: false,
    archived: 0,
    archivedUnread: 0,
  },
  chats: {},
  rooms: {},
  unsent: [],
  drafts: {},
  picked: {},
  refused: {},
  looksUntil: null,
  kept: {},
};

/** The "open" that was asked for last. */
export type Opened = {
  id: string;
  chatId: string;
  /** The message it goes to, when it isn't the newest. */
  around?: string;
  /** It was answered once, so another answer is for a new connection. */
  answered?: true;
  /** The connection was asked for another place since, which couldn't be gone to. */
  replaced?: true;
};

/** Those whose name is in a draft: the rest needn't outlast the page. */
export function pickedInDrafts({ drafts, picked }: State): Picked | undefined {
  const chats = Object.entries(picked).flatMap(([chatId, names]) => {
    const there = Object.entries(names).filter(([name]) =>
      drafts[chatId]?.includes(`@${name}`),
    );
    return there.length > 0 ? [[chatId, Object.fromEntries(there)]] : [];
  });
  return chats.length > 0 ? Object.fromEntries(chats) : undefined;
}

/** A command as the screens write it: the model numbers it. */
type Unnumbered<C> = C extends unknown ? Omit<C, "requestId"> : never;
export type Asked = Unnumbered<Command>;
