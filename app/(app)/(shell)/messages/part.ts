// What a feature adds to the Messages screens. Each one is a file in _parts/
// whose default export is a part, and `pnpm lists` builds the list of them, so
// a new feature changes none of the page's own files.
//
// Components can use `useMessages()` and `useModel()` (context.tsx) for the
// model, the people and the sheets; functions are given `Tools`. A part keeps
// state of its own with `model.keep(name, value)`, which draws the page again.
// Everything is drawn in `order`, lower first.

import type { LucideIcon } from "lucide-react";
import type { ButtonWeight } from "@/components/ui/button-group";
import type { ComponentType, ReactNode } from "react";
import type { ChatView, MessageView, Thing } from "@/lib/messages/shapes";
import type { Messages } from "./context";
import type { MessagesModel, SendExtras } from "./model";
import type { MessagesService } from "./service";
import type { Nav } from "./use-view";
import type { Place } from "./words";

type Ordered = { order: number };

/** One line of a menu or a sheet's list. */
export type Choice = {
  label: string;
  /** A second, muted line. */
  note?: string;
  icon: LucideIcon;
  danger?: boolean;
  /** It asks something in a sheet of its own, which takes this one's place. */
  asks?: boolean;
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
  /** How far into the words the cursor is, or was when the field lost it. */
  cursor: () => number;
  /** Sends a message of its own, such as a poll, leaving what's typed. */
  send: (text: string, extras?: SendExtras) => void;
  /** Sends these words as Send does: with whatever goes with the next message, and emptying the box. */
  sendNow: (text: string, extras?: SendExtras) => void;
  focus: () => void;
};

/**
 * The box while a part has it. It shows these words and leaves what was typed
 * for a new message as it was. `plus`, commands and what other parts put above
 * the box wait.
 */
export type TakenBox = {
  /** Above the box, beside "Cancel": "Editing your message". */
  says: string;
  icon: LucideIcon;
  text: string;
  setText: (text: string) => void;
  /** In Send's place: "Save". */
  saves: string;
  /** Whether these words can be saved. */
  ready: boolean;
  save: () => void;
  /** "Cancel", and Escape. */
  cancel: () => void;
  /** The line in red above the box. */
  problem: string | null;
};

/** What the words before the cursor can become, listed above the box: "@Jor". */
export type Completing = {
  /** The list's name for a screen reader, and what it hears as the list changes. */
  label: string;
  says: string;
  /** Where in the text the words begin that a choice takes the place of. */
  from: number;
  choices: readonly {
    key: string;
    /** What's put there, with a space after it. */
    words: string;
    shows: ReactNode;
    chosen?: () => void;
  }[];
};

/** A sheet from the bottom on phones, a dialog on wider screens. Back closes it, and `nav.closeSheet()`. */
export type PartSheet =
  | {
      title: string;
      body: ReactNode;
      /** Its buttons. */
      footer?: ReactNode;
      /** How its buttons share the width: `equal` for a delete or remove question. */
      footerWeight?: ButtonWeight;
    }
  /** One that draws its own `DialogContent`, for a title or buttons that change with what's in it. */
  | { Whole: ComponentType };

/** What every function of a part is given. */
export type Tools = {
  model: MessagesModel;
  showSheet: (sheet: PartSheet) => void;
  /** Null until it has loaded. */
  service: MessagesService | null;
  /** Where the member is. */
  nav: Nav;
};

/** One of a row's choices, which a swipe may show too. */
export type RowChoice = Choice & {
  swipe?: {
    /** The way the finger goes. */
    to: "left" | "right";
    label: string;
    /** Happens at once when the row is swiped most of the way. */
    atOnce?: boolean;
  };
};

type InChat = { chat: ChatView };
type InList = InChat & Tools;
type InMessage = InChat & { message: MessageView; mine: boolean };
type InBox = InChat & { box: Box };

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
  /** What a finger swiping a message to the right does; null when it does nothing. */
  swipeRight?: (
    at: InMessage & Tools,
  ) => Pick<Choice, "icon" | "choose"> | null;
  /** Two quick taps on a message, or two clicks. */
  onDoubleTap?: (at: InMessage & Tools) => void;
  /** Over a message's options: the reactions. */
  AboveOptions?: ComponentType<InMessage & { close: () => void }>;
  /** What can be done with a message; none when it can't be. */
  options?: (at: InMessage & Tools) => readonly (Ordered & Choice)[];
  /** What can still be done with one that was deleted or removed: nothing else a part does reaches it. */
  goneOptions?: (at: InMessage & Tools) => readonly (Ordered & Choice)[];

  // ---- The box ----

  /** What `plus` offers. */
  plus?: readonly (Ordered & {
    label: string;
    icon: LucideIcon;
    choose: (at: InBox & Tools) => void;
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
    run: (at: InBox & { rest: string } & Tools) => void;
  })[];
  /** What's listed for the words at the cursor, while a message is edited too. */
  completes?: (
    at: InChat & { text: string; caret: number } & Tools,
  ) => Completing | null;
  /** The words in a draft that were chosen from that list before it was brought back. */
  completed?: (at: InChat & Tools) => Place[];
  /** Goes with whatever is sent next, whose words are `text`: a reply, photos, a silent message. */
  sendsWith?: (at: InChat & { text: string } & Tools) => SendExtras | null;
  /** Send waits, such as while a photo is still uploading. */
  holdsSend?: (at: InChat & Tools) => boolean;
  /** A message has just been sent from the box, so what went with it can go. */
  afterSend?: (at: InChat & Tools) => void;
  /** Send is pressed and held, with something to send in the box. */
  onHoldSend?: (at: InBox & Tools) => void;
  /** Takes the box over, such as while a sent message is changed. */
  takesBox?: (at: InChat & Tools) => TakenBox | null;
  /** The up arrow in an empty box, on a computer. True when it did something. */
  onUpArrow?: (at: InBox & Tools) => boolean;
  /** In the box's place, such as "You blocked Jordan."; null leaves the box. */
  insteadOfBox?: (
    at: InChat & Tools,
  ) => { words: string; action?: Pick<Choice, "label" | "choose"> } | null;

  // ---- A chat ----

  /** Before the header's own line: "Online". */
  headerSays?: (at: InChat & Tools) => string | null;
  /** In the header, after how many people a group has: "2 online". */
  besidePeople?: (at: InChat & Tools) => string | null;
  /** In front of a whole chat while the sheet of this name is open. The chat waits under it, out of reach. */
  covers?: { sheet: string; Show: ComponentType<InChat> };
  /** Between the header and the messages: the pinned message. */
  UnderHeader?: ComponentType<InChat>;
  /** Over the messages, which it's a sibling of: "@ Hannah mentioned you". */
  OverMessages?: ComponentType<InChat>;
  /** After the newest message, outside what's read out: "Seen", typing. */
  AfterMessages?: ComponentType<InChat>;

  // ---- A chat's page ----

  /** The round buttons under its name: Search, Mute. */
  pageActions?: (
    at: InChat & Tools,
  ) => readonly (Ordered & Pick<Choice, "label" | "icon" | "choose">)[];
  /** Its tabs: People, Media, Settings. Two parts that name the same one share it. */
  pageTabs?: readonly (Ordered & {
    name: string;
    has?: (chat: ChatView, tools: Tools) => boolean;
    Show: ComponentType<InChat>;
  })[];

  // ---- The list ----

  /** In place of a chat's last message; the lowest order that isn't null shows. */
  rowSays?: Ordered & {
    says: (at: InList & Pick<Messages, "nameOf">) => RowSays | null;
  };
  /** What a row's "…", a long press and its swipes offer. */
  rowActions?: (at: InList) => readonly (Ordered & RowChoice)[];
  /** On a person's photo, where it says whether they're there: the green dot. */
  OnPhoto?: ComponentType<{ memberId: string }>;
  /** More lines at the top of New message. */
  newMessage?: (tools: Tools) => readonly (Ordered & Choice)[];
  /** More lines in Message settings. */
  settings?: (tools: Tools) => readonly (Ordered & Choice)[];
};

/** Everything of one kind the parts have, in order. */
export function inOrder<T extends Ordered>(
  all: readonly (readonly T[] | undefined)[],
): T[] {
  return all.flatMap((some) => some ?? []).sort((a, b) => a.order - b.order);
}
