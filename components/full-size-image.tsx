"use client";

import { buttonClass } from "@/components/ui/button";
import { X } from "lucide-react";
import { Dialog } from "radix-ui";

/**
 * An image opened full size: the dialog's content, for a `Dialog.Root` whose
 * trigger is the small image.
 */
export function FullSizeImage({
  url,
  description,
}: {
  url: string;
  description: string;
}) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
      <Dialog.Content
        aria-describedby={undefined}
        className="fixed inset-0 z-50 flex flex-col bg-canvas md:inset-auto md:top-1/2 md:left-[calc(50%+48px)] md:max-h-[90dvh] md:w-[min(960px,calc(100vw-144px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:border-border-default md:shadow-overlay lg:left-1/2 lg:w-[min(960px,calc(100vw-48px))]"
      >
        <div className="flex justify-end p-2">
          <Dialog.Title className="sr-only">{description}</Dialog.Title>
          <Dialog.Close
            aria-label="Close"
            className={buttonClass("invisible", "icon", "text-fg-muted")}
          >
            <X aria-hidden className="size-4" />
          </Dialog.Close>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center p-4 pt-0">
          {/* eslint-disable-next-line @next/next/no-img-element -- served by HQ's own checked route */}
          <img
            src={url}
            alt={description}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  );
}
