// What a feature adds to the Messages screens. Each one is a file in _parts/
// whose default export is a part, and `pnpm lists` builds the list of them, so
// a new feature changes none of the page's own files.
//
// Components and functions here are called while the page draws, so they can use
// `useMessages()` (context.tsx) for the model, the people and the sheets.
// Everything is drawn in `order`, lower first.

import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { ChatView, MessageView, Thing } from "@/lib/messages/shapes";
import type { Messages } from "./context";
import type { MessagesModel, SendExtras } from "./model";

type Ordered = { order: number };

/** One line of a menu or a sheet's list. */
export type Choice = {
  label: string;
  /** A second, muted line. */
  note?: string;
  icon: LucideIcon;
  danger?: boolean;
  choose: () => void;
};

/** The message box, for what's put in it. */
export type Box = {
  /** What's typed now. */
  text: string;
  /** Changes what's typed, and puts the cursor at its end. */
  setText: (text: string) => void;
  /** Puts words in at the cursor. */
  insert: (words: string) => void;
  /** Sends a message of its own, such as a poll, leaving what's typed. */
  send: (text: string, extras?: SendExtras) => void;
  focus: () => void;
};

type InChat = { chat: ChatView };
type InList = InChat & { model: MessagesModel };
type InMessage = InChat & { message: MessageView; mine: boolean };
type InBox = InChat & { box: Box };

/** Something else being written in the box for now, such as a change to a message. */
export type Taken = {
  /** Said above the box: "Editing your message". */
  says: string;
  icon: LucideIcon;
  text: string;
  setText: (text: string) => void;
  /** Its button's name, in Send's place. */
  saves: string;
  save: () => void;
  saving: boolean;
  /** Puts back what was in the box before. */
  cancel: () => void;
};

/** "**Draft:** Do you want them", or words alone. */
export type RowSays = {
  lead?: string;
  words: string;
  tone?: "danger" | "strong";
};

export type ScreenPart = {
  /** Runs while Messages is on the page, such as to listen for its own events. Returns how to stop. */
  start?: (model: MessagesModel) => () => void;

  // ---- A message ----

  /** What a message holds: a photo, a card, a poll. */
  holds?: readonly (Ordered & {
    /** Whether this message has it. */
    has: (message: MessageView) => boolean;
    /** Above or under the words, or in their place. */
    place: "above" | "under" | "instead";
    Show: ComponentType<InMessage>;
  })[];
  /** What a message without words says in the list: "3 photos", "Poll: Where should we eat?". */
  says?: (message: MessageView) => string | null;
  /** On the bubble's lower edge or under it: reactions, "Edited". */
  UnderMessage?: ComponentType<InMessage>;
  /** What can be done with a message; none when it can't be. */
  options?: (
    at: InMessage & Pick<Messages, "model" | "showSheet">,
  ) => readonly (Ordered & Choice)[];

  /** Over a message's options: the reactions to choose from. */
  AboveOptions?: ComponentType<InMessage & { close: () => void }>;
  /** Two quick taps on a message, on a phone or tablet. */
  onDoubleTap?: (at: InMessage & { model: MessagesModel }) => void;

  // ---- The box ----

  /**
   * Takes the box over while it answers something: its text shows and what was
   * typed waits, with nothing else above the box. It's a hook, called each time
   * the box is drawn.
   */
  useTaken?: (at: InChat & { model: MessagesModel }) => Taken | null;
  /** The up arrow in an empty box on a computer. */
  onUpArrow?: (at: InChat & { model: MessagesModel }) => void;
  /** What `plus` offers. */
  plus?: readonly (Ordered & {
    label: string;
    icon: LucideIcon;
    choose: (at: InBox & { model: MessagesModel }) => void;
  })[];
  /** Above the box: a reply, photos waiting to be sent, a link's card. */
  AboveBox?: ComponentType<InBox>;
  /** At the end of the field: the emoji button. */
  InBox?: ComponentType<InBox>;
  /** What "/" lists. */
  commands?: readonly (Ordered & {
    /** Without the "/". */
    name: string;
    says: string;
    icon: LucideIcon;
    /** What has to be allowed in the chat for it to be listed. Writing, when left out. */
    needs?: Thing;
    /** Runs with what was typed after the name; the box is empty by then. */
    run: (at: InBox & { rest: string; model: MessagesModel }) => void;
  })[];
  /** Goes with whatever is sent next: a reply, photos, a silent message. */
  sendsWith?: (at: InChat & { model: MessagesModel }) => SendExtras | null;
  /** In the box's place, such as "You blocked Jordan."; null leaves the box. */
  insteadOfBox?: (
    at: InChat & { model: MessagesModel },
  ) => { words: string; action?: Pick<Choice, "label" | "choose"> } | null;

  // ---- A chat ----

  /** Before the header's own line: "Online". */
  headerSays?: (at: InChat & { model: MessagesModel }) => string | null;
  /** Between the header and the messages: the pinned message. */
  UnderHeader?: ComponentType<InChat>;
  /** After the newest message, outside what's read out: "Seen", typing. */
  AfterMessages?: ComponentType<InChat>;

  // ---- A chat's page ----

  /** The round buttons under its name: Search, Mute. */
  pageActions?: (
    at: InChat & { model: MessagesModel },
  ) => readonly (Ordered & Pick<Choice, "label" | "icon" | "choose">)[];
  /** Its tabs: People, Media, Settings. Two parts that name the same one share it. */
  pageTabs?: readonly (Ordered & {
    name: string;
    has?: (chat: ChatView) => boolean;
    Show: ComponentType<InChat>;
  })[];

  // ---- The list ----

  /**
   * In place of a chat's last message; the lowest order that isn't null shows.
   * It's a hook, called each time a row is drawn.
   */
  rowSays?: Ordered & { useSays: (at: InList) => RowSays | null };
  /** What a row's "…", a long press and its swipes offer. */
  rowActions?: (at: InList) => readonly (Ordered & Choice)[];
  /** On a person's photo: the green dot. */
  OnPhoto?: ComponentType<{ memberId: string }>;
  /** More lines at the top of New message. */
  newMessage?: (model: MessagesModel) => readonly (Ordered & Choice)[];
  /** More lines in Message settings. */
  settings?: (model: MessagesModel) => readonly (Ordered & Choice)[];
};

/** Everything of one kind the parts have, in order. */
export function inOrder<T extends Ordered>(
  all: readonly (readonly T[] | undefined)[],
): T[] {
  return all.flatMap((some) => some ?? []).sort((a, b) => a.order - b.order);
}
