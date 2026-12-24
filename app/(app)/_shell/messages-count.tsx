"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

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
  me,
  children,
}: {
  /** The member, or null where they don't have Messages. */
  me: string | null;
  children: ReactNode;
}) {
  const [count, setCount] = useState<number | null>(null);
  const onMessages = /^\/messages(\/|$)/.test(usePathname());
  const watching = useRef<{ showing: (messages: boolean) => void }>(undefined);
  const showing = useRef(onMessages);

  useEffect(() => {
    showing.current = onMessages;
    watching.current?.showing(onMessages);
  }, [onMessages]);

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
