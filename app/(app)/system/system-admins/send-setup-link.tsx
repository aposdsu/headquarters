"use client";

import { CodeToCopy } from "@/components/codes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ShownLink } from "./actions";

/**
 * "Send them their setup link", after adding, a reset or a new link: shown
 * this once, since the app sends no email with it.
 */
export function SendSetupLink({
  shown,
  onDone,
}: {
  shown: ShownLink;
  onDone: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onDone()}>
      <DialogContent
        title="Send them their setup link"
        description={`Send this link to ${shown.email}. They choose their name and password with it, then set up two-step sign-in.`}
        changed={false}
        footer={
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <CodeToCopy code={shown.link} label="Copy setup link" />
          <p className={cn("text-fg-muted", TYPE.small)}>
            It works once, until {shown.until}. This is the only time it&apos;s
            shown: if it&apos;s lost, make a new one from their row.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
