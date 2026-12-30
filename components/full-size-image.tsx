"use client";
import { buttonClass } from "@/components/ui/button";
import { BIGGER, SMALLER, ZoomImage } from "@/components/ui/zoom-image";
import { X, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
/**
 * An image opened full size: the dialog's content, for a `Dialog.Root` whose
 * trigger is the small image.
 */
export function FullSizeImage(props: { url: string; description: string }) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
      <Dialog.Content
        aria-describedby={undefined}
        className="fixed inset-0 z-50 flex flex-col bg-canvas max-md:pb-(--toast-room,0px) md:inset-auto md:top-[calc(50%-var(--toast-room,0px)/2)] md:left-[calc(50%+48px)] md:max-h-[min(90dvh,calc(100dvh-var(--toast-room,0px)-8px))] md:w-[min(960px,calc(100vw-144px))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:border-border-default md:shadow-overlay lg:left-1/2 lg:w-[min(960px,calc(100vw-48px))]"
      >
        <Shown {...props} />
      </Dialog.Content>
    </Dialog.Portal>
  );
}

/** Its own, so it's its usual size each time it opens. */
function Shown({ url, description }: { url: string; description: string }) {
  const [big, setBig] = useState(false);
  const button = buttonClass("invisible", "icon", "text-fg-muted");
  return (
    <>
      <div className="flex justify-end gap-1 p-2">
        <Dialog.Title className="sr-only">{description}</Dialog.Title>
        <button
          type="button"
          aria-label={big ? SMALLER : BIGGER}
          onClick={() => setBig(!big)}
          className={button}
        >
          {big ? (
            <ZoomOut aria-hidden className="size-4" />
          ) : (
            <ZoomIn aria-hidden className="size-4" />
          )}
        </button>
        <Dialog.Close aria-label="Close" className={button}>
          <X aria-hidden className="size-4" />
        </Dialog.Close>
      </div>
      <div className="flex min-h-0 flex-1 p-4 pt-0">
        <ZoomImage
          src={url}
          alt={description}
          big={big}
          onBig={setBig}
          boxClassName="h-auto min-w-0"
          className={
            big
              ? undefined
              : "md:max-h-[calc(min(90dvh,100dvh-var(--toast-room,0px)-8px)-4.5rem)]"
          }
        />
      </div>
    </>
  );
}
