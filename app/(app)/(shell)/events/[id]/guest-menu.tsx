"use client";

import { Ellipsis, UserMinus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { GuestAnswer } from "@/server/events";
import { answerForGuest, removeGuestFromEvent } from "./guest-actions";

// The organisers' "…" on a guest's row: their answer, and taking them off.

const ANSWERS: { value: GuestAnswer; label: string }[] = [
  { value: "yes", label: "Going" },
  { value: "maybe", label: "Maybe" },
  { value: "no", label: "Not going" },
];

/** Runs an action: true when it saved, otherwise a toast says it didn't. */
async function saves(
  call: Promise<{ ok: boolean }>,
  done: string,
  failed: string,
): Promise<boolean> {
  try {
    if ((await within15s(call)).ok) {
      toast.success(done);
      return true;
    }
  } catch {
    // The toast below says it.
  }
  toast.error(failed);
  return false;
}

export function GuestMenu({
  guest,
}: {
  guest: {
    id: string;
    name: string;
    answer: GuestAnswer;
    /** Google holds them too, so a change reaches their calendar. */
    inGoogle: boolean;
  };
}) {
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  async function answer(value: GuestAnswer) {
    if (busy || value === guest.answer) return;
    setBusy(true);
    await saves(
      answerForGuest({ guestId: guest.id, answer: value }),
      guest.inGoogle ? "Saved. Google Calendar was updated." : "Saved.",
      `Couldn't save ${guest.name}'s answer. Try again.`,
    );
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    if (
      await saves(
        removeGuestFromEvent({ guestId: guest.id }),
        "Removed.",
        `Couldn't remove ${guest.name}. Try again.`,
      )
    ) {
      setRemoving(false);
    }
    setBusy(false);
  }

  return (
    <>
      {/* Not modal: a modal menu hides the rest of the page from screen readers. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          aria-label={`Options for ${guest.name}`}
          disabled={busy}
          className={buttonClass("invisible", "icon", "-my-2 -mr-2")}
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <div
            className={cn("px-2 pb-1 font-semibold text-fg-muted", TYPE.small)}
          >
            Answer
          </div>
          <DropdownMenuRadioGroup
            value={guest.answer}
            onValueChange={(v) => void answer(v as GuestAnswer)}
          >
            {ANSWERS.map((a) => (
              <DropdownMenuRadioItem key={a.value} value={a.value}>
                {a.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-danger-fg [&_svg]:text-danger-fg"
            onSelect={() => setRemoving(true)}
          >
            <UserMinus aria-hidden />
            Remove guest…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={removing} onOpenChange={(o) => !busy && setRemoving(o)}>
        <DialogContent
          title={`Remove ${guest.name}?`}
          description={
            guest.inGoogle
              ? "Google tells them they're no longer invited."
              : "They come off the list."
          }
          footerWeight="equal"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={busy}
                onClick={() => void remove()}
              >
                {busy ? "Removing…" : "Remove guest"}
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
