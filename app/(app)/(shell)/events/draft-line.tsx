"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { timeAgo } from "@/lib/time-ago";
import { now as currentTime } from "@/server/clock";
import type { DraftSave } from "./use-event-draft";

/** Under a new event's title: whether what's typed is saved as a draft. */
export function DraftLine({ save }: { save: DraftSave }) {
  // "Saved 2 minutes ago" keeps counting while the page is open.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(currentTime()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  if (save.now === "retrying" || save.now === "refused") {
    return (
      <span className="inline-flex items-center gap-1 text-danger-fg">
        <CircleAlert aria-hidden className="size-4" />
        {save.now === "retrying"
          ? "Couldn't save. Trying again."
          : "Couldn't save. Reload the page, then try again."}
      </span>
    );
  }
  if (save.now === "offline") {
    return "You're offline. It saves when you're back.";
  }
  if (save.now === "saving") return "Saving…";
  if (!save.savedAt) return "Draft";
  const at = new Date(save.savedAt);
  const ago = timeAgo(at, now && now > at ? now : at);
  return `Draft · Saved ${ago === "just now" ? "a moment ago" : ago}`;
}
