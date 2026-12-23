"use client";

import { useState } from "react";
import { toast } from "sonner";
import { AnnouncementBannerStrip } from "@/components/announcement-banner";
import { cn } from "@/lib/utils";
import { closeAnnouncementBanner } from "./announcement-actions";
import { useBannerFolded } from "./banner-fold";
import { useShell } from "./nav";

/**
 * The announcement banners live for this member, one area that pages through
 * them latest first. The shell read them when the page loaded; closing one
 * hides it at once and saves it for every device. Nothing here checks a
 * window on a timer: one past its end is gone the next time a page loads.
 */
export function AnnouncementBanners() {
  const { banners } = useShell();
  const [closed, setClosed] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const folded = useBannerFolded();
  const live = banners.filter((b) => !closed.includes(b.id));
  if (!live.length) return null;
  const index = Math.min(at, live.length - 1);
  const banner = live[index]!;

  async function close() {
    setClosed((ids) => [...ids, banner.id]);
    try {
      const result = await closeAnnouncementBanner({
        announcementId: banner.id,
      });
      // Gone already (deleted, or no longer for them): nothing to undo.
      if (result.ok || result.error === "not-found") return;
    } catch {
      // Falls through to the message below.
    }
    setClosed((ids) => ids.filter((id) => id !== banner.id));
    // Placeholder copy, not yet worded by the designer.
    toast.error("Couldn't close the banner. Try again.");
  }

  // Folding takes the area's height, and then everything in it.
  return (
    <div
      inert={folded}
      className={cn(
        "grid transition-[grid-template-rows,visibility] duration-200 ease-out motion-reduce:transition-none",
        folded ? "invisible grid-rows-[0fr]" : "grid-rows-[1fr]",
      )}
    >
      <div
        className={cn(
          "min-h-0 min-w-0",
          // The banner reaches past the page's padding, so this does too.
          folded && "-mx-4 overflow-hidden px-4",
        )}
      >
        <AnnouncementBannerStrip
          tone={banner.tone}
          poster={banner.poster}
          execBoard={banner.execBoard}
          text={banner.text}
          readItHref={`/announcements#announcement-${banner.id}`}
          position={
            live.length > 1
              ? {
                  at: index + 1,
                  of: live.length,
                  onPrevious: () => setAt(index - 1),
                  onNext: () => setAt(index + 1),
                }
              : undefined
          }
          onClose={() => void close()}
        />
      </div>
    </div>
  );
}
