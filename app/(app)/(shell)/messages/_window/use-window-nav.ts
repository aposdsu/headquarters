"use client";

import { useState } from "react";
import { stepBack, type WindowView } from "@/lib/messages/window";
import { MESSAGES, type Nav } from "../use-view";

/**
 * Where the small window is. The page behind it owns the address and the
 * browser's Back, so none of its steps touch either.
 */
export function useWindowNav(
  { chatId, about }: WindowView,
  show: (view: WindowView) => void,
): Nav {
  const [sheet, setSheet] = useState<string | null>(null);
  const view = { chatId, about };
  return {
    view,
    // For opening one in a tab of its own.
    hrefOf: (to) => MESSAGES.write(to, new URLSearchParams()),
    go(to) {
      show(to);
      setSheet(null);
    },
    up() {
      const back = stepBack(view);
      if (back) show(back);
    },
    sheet,
    openSheet(name, over) {
      if (over) show(over);
      setSheet(name);
    },
    closeSheet: (name) =>
      setSheet((now) => (name && now !== name ? now : null)),
  };
}
