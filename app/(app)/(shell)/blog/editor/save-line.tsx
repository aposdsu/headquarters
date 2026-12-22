"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { PostState } from "@/lib/blog";
import { timeAgo } from "@/lib/time-ago";
import { now as currentTime } from "@/server/clock";
import { dayAndTime } from "../when";
import type { SaveState } from "./use-autosave";

/** Under the title: whether what's written is saved, and what readers have. */
export function SaveLine({
  save,
  state,
  publishAt,
  publisher,
  timeZone,
}: {
  save: SaveState;
  state: PostState;
  publishAt: string | null;
  publisher: boolean;
  timeZone: string;
}) {
  // "Saved 2 minutes ago" keeps counting while the page is open.
  const [now, setNow] = useState<Date | null>(null);
  const { savedAt } = save;
  useEffect(() => {
    const tick = window.setInterval(() => setNow(currentTime()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  if (save.now === "retrying" || save.now === "refused") {
    return (
      <span className="inline-flex items-center gap-1 text-danger-fg">
        <CircleAlert aria-hidden className="size-4" />
        {save.now === "retrying"
          ? "Couldn't save. HQ keeps trying."
          : // Placeholder copy, not yet worded by the designer.
            "Couldn't save."}
      </span>
    );
  }
  if (save.now === "saving") return "Saving…";
  if (state === "published") {
    return `Published · your changes are a draft until ${publisher ? "you publish them" : "they're approved"}`;
  }
  if (state === "scheduled" && publishAt) {
    return `Scheduled · publishes ${dayAndTime(publishAt, timeZone)}`;
  }
  if (!savedAt) return "Draft";
  const at = new Date(savedAt);
  const ago = timeAgo(at, now && now > at ? now : at);
  return `Draft · Saved ${ago === "just now" ? "a moment ago" : ago}`;
}
