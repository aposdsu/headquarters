"use client";

import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { useMessagesWindowShown, useOnMessages } from "./messages-bar";

// How many chats have something unread, on the menu, the phone's tab and the
// tablet's rail. It comes from the live connection a moment after the page, so
// showing a page never waits for it or reads the database.

const Count = createContext<number | null>(null);

/** Null until it's known. */
export const useMessagesCount = () => use(Count);

export const countWords = (count: number) =>
  count > 99 ? "99+" : String(count);

/** "Messages, 2 unread"; its name alone while there's nothing new. */
export const withCount = (label: string, count: number | null) =>
  count ? `${label}, ${countWords(count)} unread` : label;

export function MessagesCountProvider({
  me: member,
  everywhere,
  children,
}: {
  /** The member, or null where they don't have Messages. */
  me: string | null;
  /**
   * False once they turn off the Messages bar: a computer then connects only on
   * Messages itself. Phones and tablets, which never have the bar, still count.
   */
  everywhere: boolean;
  children: ReactNode;
}) {
  const [count, setCount] = useState<number | null>(null);
  const onMessages = useOnMessages();
  const windowShown = useMessagesWindowShown();
  const isShown = onMessages || windowShown;
  const isWide = useMedia(DESKTOP);
  const me = everywhere || onMessages || !isWide ? member : null;
  const watching = useRef<{ showing: (messages: boolean) => void }>(undefined);
  const showing = useRef(isShown);

  useEffect(() => {
    showing.current = isShown;
    watching.current?.showing(isShown);
  }, [isShown]);

  useEffect(() => {
    if (!me) return;
    let stop: (() => void) | undefined;
    let left = false;
    // Its code loads after the page, which doesn't need it.
    void import("../(shell)/messages/watch-count").then(({ watchCount }) => {
      if (left) return;
      const watch = watchCount(me, setCount);
      watch.showing(showing.current);
      watching.current = watch;
      stop = watch.stop;
    });
    return () => {
      left = true;
      watching.current = undefined;
      stop?.();
    };
  }, [me]);

  return <Count value={me ? count : null}>{children}</Count>;
}
