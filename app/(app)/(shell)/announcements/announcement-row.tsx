"use client";

import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState, type ReactNode } from "react";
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
  const when = view.postedAt
    ? whenText(view.postedAt, now, timeZone)
    : `Posts ${postTimeText(view.postAt!, timeZone)}`;
  const line = [when, view.audienceLine, view.edited && "Edited"]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      id={`announcement-${view.id}`}
      className="grid scroll-mt-16 grid-cols-[32px_1fr] gap-x-3 border-border-muted px-4 py-3 not-first:border-t"
    >
      <MemberAvatar
        initials={view.poster.initials}
        photoUrl={view.poster.photoUrl}
        size={32}
      />
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 lg:max-w-[720px]">
        <div className="min-w-0 flex-1">
          <p className={TYPE.itemTitle}>{view.poster.name}</p>
          <p className={cn("text-fg-muted", TYPE.small)}>{line}</p>
        </div>
        {(view.priority === "important" ||
          view.execBoard ||
          (windows && (view.banner?.live || view.popup?.live))) && (
          <span className="flex flex-wrap gap-2 max-md:order-last max-md:mt-2 max-md:w-full">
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
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col bg-canvas md:inset-auto md:top-1/2 md:left-[calc(50%+48px)] md:max-h-[90dvh] md:w-[min(960px,calc(100vw-144px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:border-border-default md:shadow-overlay lg:left-1/2 lg:w-[min(960px,calc(100vw-48px))]"
        >
          <div className="flex justify-end p-2">
            <Dialog.Title className="sr-only">{image.description}</Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="flex size-10 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover lg:size-8"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-4 pt-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- served by HQ's own checked route */}
            <img
              src={image.url}
              alt={image.description}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
