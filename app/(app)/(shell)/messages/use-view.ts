"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

// What's on screen: the list, a chat or a chat's page, each at an address of
// its own, and a sheet over it. All of them are steps in the browser's history,
// so Back, a phone's back swipe and the page's own Back close one at a time.

export type View = {
  chatId: string | null;
  /** The chat's page is open. */
  about: boolean;
};

/** Which address shows what. */
export type Addresses = {
  read: (pathname: string, search: URLSearchParams) => View;
  write: (view: View, search: URLSearchParams) => string;
};

export const MESSAGES: Addresses = {
  read: (pathname, search) => {
    const chatId = pathname.split("/")[2];
    return {
      chatId: chatId ? decodeURIComponent(chatId) : null,
      about: Boolean(chatId) && search.has("about"),
    };
  },
  write: ({ chatId, about }) =>
    `/messages${chatId ? `/${encodeURIComponent(chatId)}` : ""}${about ? "?about" : ""}`,
};

type Step = {
  /** How many steps into Messages this one is, so Back has one to go to. */
  messagesDepth?: number;
  messagesSheet?: string;
};
const step = (): Step => (window.history.state as Step | null) ?? {};

export function useView(addresses: Addresses) {
  const pathname = usePathname();
  const search = useSearchParams();
  const view = addresses.read(pathname, search);
  const [sheet, setSheet] = useState<string | null>(null);

  useEffect(() => {
    const moved = () => setSheet(step().messagesSheet ?? null);
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);

  const hrefOf = (to: View) =>
    addresses.write(to, new URLSearchParams(search.toString()));

  function go(to: View, { replace = false } = {}) {
    const { messagesDepth = 0, messagesSheet } = step();
    // A sheet's own step becomes the page it leads to.
    if (replace || messagesSheet) {
      window.history.replaceState({ messagesDepth }, "", hrefOf(to));
    } else {
      const next: Step = { messagesDepth: messagesDepth + 1 };
      window.history.pushState(next, "", hrefOf(to));
    }
    setSheet(null);
  }

  return {
    view,
    hrefOf,
    go,
    /** One step back: from a chat's page to the chat, and from a chat to the list. */
    up() {
      if (step().messagesDepth) return window.history.back();
      go(
        view.about
          ? { chatId: view.chatId, about: false }
          : { chatId: null, about: false },
        { replace: true },
      );
    },
    sheet,
    /** Opens one over what's on screen, or over another view, which then takes this one's place. */
    openSheet(name: string, over?: View) {
      const { messagesDepth = 0, messagesSheet } = step();
      const href = over && hrefOf(over);
      // Back from it leads to that view, also when this one is the first step.
      if (over && !messagesDepth)
        window.history.replaceState({ messagesDepth }, "", href);
      const takesPlace = messagesSheet || (over && messagesDepth > 0);
      const next: Step = {
        messagesDepth: messagesDepth + (takesPlace ? 0 : 1),
        messagesSheet: name,
      };
      if (takesPlace) window.history.replaceState(next, "", href);
      else window.history.pushState(next, "", href);
      setSheet(name);
    },
    /** Closes the sheet, or only this one, when it may have led to another. */
    closeSheet(name?: string) {
      if (name && step().messagesSheet !== name) return;
      // Closed first, so it doesn't take this for someone else's Back.
      setSheet(null);
      if (step().messagesSheet) window.history.back();
    },
  };
}

export type Nav = ReturnType<typeof useView>;
