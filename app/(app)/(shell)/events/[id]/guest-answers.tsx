"use client";

import { useEffect, useState } from "react";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { readGuestAnswersFromGoogle } from "./guest-actions";

/**
 * Asks HQ to read guests' answers from Google once the event page shows, so
 * the page never waits on Google. The list updates if an answer changed; if
 * Google can't be reached, a line says when the ones shown were read.
 */
export function GuestAnswersRefresh({
  eventId,
  readAt,
}: {
  eventId: string;
  /** When the answers shown were read, in words; null if they never were. */
  readAt: string | null;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    within15s(readGuestAnswersFromGoogle({ eventId })).then(
      (result) => {
        if (!gone) setFailed(result.ok && result.data.status === "failed");
      },
      () => {
        // HQ itself couldn't be reached in time, so the answers shown are old too.
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
    };
  }, [eventId]);
  if (!failed) return null;
  return (
    <li
      className={cn(
        "border-t border-border-muted px-4 py-3 text-fg-muted",
        TYPE.small,
      )}
    >
      {/* Not on the <li>: there it would replace the list item's own role. */}
      <span role="status">
        {readAt
          ? `Couldn't check Google for guests' answers. Last checked ${readAt}.`
          : "Couldn't check Google for guests' answers. They'll show here once the app reads them."}
      </span>
    </li>
  );
}
