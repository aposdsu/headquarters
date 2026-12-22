"use client";

import { Share } from "lucide-react";
import { useState } from "react";
import { CodeToCopy } from "@/components/codes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// The event page's Share: HQ's own link, for members, and for whoever can
// edit the event its public Google link, which anyone can open.

export type EventLinks = {
  title: string;
  /** HQ's page for the event. */
  members: string;
  /** Google's page for it; null when there's none, or it isn't theirs to share. */
  public: string | null;
  /** The calendar it's on, when only some people can see it. */
  privateCalendar: string | null;
};

export function ShareEvent({
  links,
  variant,
  className,
}: {
  links: EventLinks;
  /** "link" is the empty sign-up list's words. */
  variant: "default" | "invisible" | "link";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === "link" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn("text-link", className)}
        >
          Share event
        </button>
      ) : (
        <Button
          variant={variant}
          onClick={() => setOpen(true)}
          className={cn("lg:w-full lg:justify-start", className)}
        >
          <Share aria-hidden />
          Share
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Share event" footer={null}>
          <Links links={links} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Drawn only once the dialog opens, so it can ask the browser what it can do. */
function Links({ links }: { links: EventLinks }) {
  const canSend = typeof navigator.share === "function";
  return (
    <div className="flex flex-col gap-4">
      <Link
        label="Link for members"
        link={links.members}
        hint={`Opens the event in HQ, for members who can see ${links.privateCalendar ?? "it"}.`}
      />
      {links.public && (
        <Link
          label="Public link"
          link={links.public}
          hint="Anyone with this link can see the title, time, place and description, and save it to their own calendar."
        />
      )}
      {canSend && (
        <Button
          className="w-full md:hidden"
          onClick={() => {
            // Closing the phone's share sheet rejects, and needs no answer.
            navigator
              .share({ title: links.title, url: links.members })
              .catch(() => {});
          }}
        >
          <Share aria-hidden />
          Share with another app
        </Button>
      )}
    </div>
  );
}

function Link({
  label,
  link,
  hint,
}: {
  label: string;
  link: string;
  hint: string;
}) {
  return (
    <div>
      <p className="font-semibold">{label}</p>
      <p className={cn("mt-1 mb-2 text-fg-muted", TYPE.small)}>{hint}</p>
      <CodeToCopy code={link} label={`Copy ${label.toLowerCase()}`} />
    </div>
  );
}
