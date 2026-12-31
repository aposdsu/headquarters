"use client";

import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { Dialog } from "radix-ui";
import { Pin } from "lucide-react";
import { useState, type ReactNode } from "react";
import { FullSizeImage } from "@/components/full-size-image";
import { LinkPreviewCard } from "@/components/link-preview-card";
import { MemberAvatar } from "@/components/ui/avatar";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { AnnouncementView } from "@/server/announcements";
import { whenText } from "../notifications/notification-row";

/** The "Banner" label's variant for each tone. */
const BANNER_LABEL = {
  urgent: "danger",
  warning: "attention",
  notice: "accent",
} as const;

/** "Fri, Mar 19, 9:00 AM" in the chapter's time zone. */
const postTimeText = (iso: string, timeZone: string) =>
  format(new TZDate(iso, timeZone), "EEE, MMM d, h:mm a");

/** "2h · Actives, PNMs · Edited": when it posted or will, and who it's for. */
export const whenAndWho = (
  view: AnnouncementView,
  now: Date,
  timeZone: string,
) =>
  [
    view.postedAt
      ? whenText(view.postedAt, now, timeZone)
      : `Posts ${postTimeText(view.postAt!, timeZone)}`,
    view.audienceLine,
    view.edited && "Edited",
  ]
    .filter(Boolean)
    .join(" · ");

/**
 * One announcement: the poster's avatar, their name and the labels, when and
 * who it's for, the text, its link cards and its image. On home (`brief`) the
 * text only. A scheduled one says when it posts in place of when it did.
 */
export function AnnouncementRow({
  view,
  now,
  timeZone,
  brief = false,
  windows = false,
  menu,
  below,
}: {
  view: AnnouncementView;
  now: Date;
  timeZone: string;
  brief?: boolean;
  /** Manage announcements: also label a banner or pop-up that's still running. */
  windows?: boolean;
  /** Manage announcements' "…" button, at the end of the name line. */
  menu?: ReactNode;
  /** Buttons under the text. */
  below?: ReactNode;
}) {
  return (
    <li
      id={`announcement-${view.id}`}
      className="grid scroll-mt-[max(4px,64px-var(--top-room))] grid-cols-[32px_1fr] gap-x-3 border-border-muted px-4 py-3 not-first:border-t"
    >
      <MemberAvatar
        initials={view.poster.initials}
        photoUrl={view.poster.photoUrl}
        size={32}
      />
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 lg:max-w-[720px]">
        <div className="min-w-0 flex-1">
          <p className={TYPE.itemTitle}>{view.poster.name}</p>
          <p className={cn("text-fg-muted", TYPE.small)}>
            {whenAndWho(view, now, timeZone)}
          </p>
        </div>
        {(view.pinned ||
          view.priority === "important" ||
          view.execBoard ||
          (windows && (view.banner?.live || view.popup?.live))) && (
          <span className="flex flex-wrap gap-2 max-md:order-last max-md:mt-2 max-md:w-full">
            {view.pinned && (
              <StatusLabel className="gap-1">
                <span className="flex items-center gap-1">
                  <Pin aria-hidden className="size-3" />
                  <span>Pinned</span>
                </span>
              </StatusLabel>
            )}
            {view.priority === "important" && (
              <StatusLabel variant="attention">Important</StatusLabel>
            )}
            {windows && view.banner?.live && (
              <StatusLabel variant={BANNER_LABEL[view.banner.tone]}>
                Banner
              </StatusLabel>
            )}
            {windows && view.popup?.live && <StatusLabel>Pop-up</StatusLabel>}
            {view.execBoard && <StatusLabel>Exec board</StatusLabel>}
          </span>
        )}
        {menu}
      </div>
      <div className="col-span-2 mt-2 min-w-0 md:col-start-2 lg:max-w-[720px]">
        <p className={cn("break-words whitespace-pre-wrap", TYPE.body)}>
          {view.text}
        </p>
        {!brief && view.cards.length > 0 && (
          <div className="mt-3 flex flex-col gap-2">
            {view.cards.map((c) => (
              <LinkPreviewCard key={c.url} preview={c.preview} />
            ))}
          </div>
        )}
        {!brief && view.image && <Picture image={view.image} />}
        {below && <div className="mt-2 flex gap-2">{below}</div>}
      </div>
    </li>
  );
}

/** The image at its own shape, up to 320px tall; tapping opens it full size. */
function Picture({ image }: { image: { url: string; description: string } }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger className="mt-3 flex max-h-80 w-full justify-center overflow-hidden rounded-md bg-canvas-subtle outline outline-1 -outline-offset-1 outline-border-muted">
        {/* eslint-disable-next-line @next/next/no-img-element -- served by HQ's own checked route */}
        <img
          src={image.url}
          alt={image.description}
          className="max-h-80 w-auto max-w-full object-contain"
        />
      </Dialog.Trigger>
      <FullSizeImage url={image.url} description={image.description} />
    </Dialog.Root>
  );
}
