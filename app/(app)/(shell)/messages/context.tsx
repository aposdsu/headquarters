"use client";

import {
  createContext,
  use,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { MessageView } from "@/lib/messages/shapes";
import { now } from "@/server/clock";
import type { MessagesModel, State } from "./model";
import type { PartSheet, ScreenPart, Tools } from "./part";
import type { MessagesService, Person } from "./service";
import type { Nav } from "./use-view";

// What every piece of the Messages screens reaches: the model, who's who, where
// the member is, and the parts other features add.

export type Messages = {
  model: MessagesModel;
  service: MessagesService | null;
  /** The member looking; blank until the service is there. */
  me: string;
  timeZone: string;
  parts: readonly ScreenPart[];
  /** Everyone who has Messages, by id. Null until they're loaded. */
  people: ReadonlyMap<string, Person> | null;
  peopleFailed: boolean;
  loadPeople: () => void;
  nav: Nav;
  /** Opens New message with this already searched for. */
  findInNewMessage: (name: string) => void;
  newMessageSearch: string;
  /** Opens a sheet with a part's own content, which Back closes. */
  showSheet: (sheet: PartSheet) => void;
  /** Someone's name wherever they're met, "Former member" when nobody knows it. */
  nameOf: (memberId: string, chatId?: string) => string;
  /** The small window's own buttons, at the end of each screen's top row. */
  corner?: ReactNode;
  /** Whether a chat may put the focus in itself: not while they're on the page behind the window. */
  mayTakeFocus: () => boolean;
  /** Their session ended while the page was open. */
  signedOut: boolean;
  /** What a message without words says on one line. */
  says: (message: MessageView) => string | null;
};

const Context = createContext<Messages | null>(null);
export const MessagesProvider = Context.Provider;

export function useMessages(): Messages {
  const messages = use(Context);
  if (!messages) throw new Error("useMessages is only for the Messages page.");
  return messages;
}

/** Something from the model, drawn again when it changes. It must answer the same thing for the same state. */
export function useModel<T>(pick: (state: State) => T): T {
  const { model } = useMessages();
  return useSyncExternalStore(
    model.subscribe,
    () => pick(model.state),
    () => pick(model.state),
  );
}

/** The parts, for asking them something while drawing: again whenever one changes what it keeps. */
export function useParts(): Messages["parts"] {
  useModel((state) => state.kept);
  return useMessages().parts;
}

/** What the parts' functions are given. */
export function useTools(): Tools {
  const { model, showSheet, service, nav } = useMessages();
  return { model, showSheet, service, nav };
}

const MINUTE = 60_000;
const minute = () => Math.floor(now().getTime() / MINUTE) * MINUTE;

function everyMinute(change: () => void) {
  const timer = setInterval(change, MINUTE / 4);
  return () => clearInterval(timer);
}

/** The current minute, so "Today" becomes "Yesterday" by itself. */
export const useNow = () => useSyncExternalStore(everyMinute, minute, minute);
