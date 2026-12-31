"use client";

import {
  Ellipsis,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { PnmSight } from "@/server/family-sight";
import { WhatPnmsSee } from "./what-pnms-see";

// Membership's "PNM visibility" and "Import": new people from a spreadsheet,
// or updating the members HQ already has from its own list. Import is a menu
// under the button on tablet and desktop and a sheet on phones; with only one
// of the two, the button goes straight to it. On phones, someone who also has
// PNM visibility gets "…" in place of both, whose sheet names each: an eye or
// a tray alone can't say what it does.

const ADD = {
  href: "/members/import",
  label: "New people from a spreadsheet",
  icon: FileSpreadsheet,
};
const UPDATE = {
  href: "/members/update",
  label: "Update members from the member list",
  icon: RefreshCw,
};

/** A 40px icon button on phones, the icon and "Import" from tablet up. */
const PHONE_ICON = "max-md:size-9 max-md:p-0";

const SHEET_ROW =
  "flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-control-hover";

const inside = (
  <>
    <Upload aria-hidden />
    <span className="max-md:sr-only">Import</span>
  </>
);

export function ImportMenu({
  add,
  update,
  pnmsSee,
}: {
  add: boolean;
  update: boolean;
  /** PNM visibility now, for someone who may change it; null leaves it out. */
  pnmsSee: PnmSight | null;
}) {
  const wide = useMedia(TABLET_UP);
  // Until the scripts run the buttons of both widths are drawn, and the styles
  // show the ones that fit.
  const hydrated = useHydrated();
  const onWide = !hydrated || wide;
  const onPhone = !hydrated || !wide;
  const [open, setOpen] = useState(false);
  const [pnmsOpen, setPnmsOpen] = useState(false);
  const choices = [...(add ? [ADD] : []), ...(update ? [UPDATE] : [])];

  const imports = () => {
    if (choices.length === 0) return null;
    // With PNM visibility, a phone has "…" in this button's place.
    const trigger = cn(PHONE_ICON, pnmsSee && "max-md:hidden");
    if (choices.length === 1) {
      return (
        <Link
          href={choices[0]!.href}
          // Without JavaScript "…" does nothing, so phones keep the link.
          className={cn(
            buttonClass("default"),
            trigger,
            pnmsSee && "max-md:noscript:inline-flex",
          )}
        >
          {inside}
        </Link>
      );
    }
    if (wide) {
      return (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button className={trigger}>{inside}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {choices.map(({ href, label, icon: Icon }) => (
              <DropdownMenuItem key={href} asChild>
                <Link href={href}>
                  <Icon aria-hidden />
                  {label}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      );
    }
    return (
      <Button className={trigger} onClick={() => setOpen(true)}>
        {inside}
      </Button>
    );
  };

  return (
    <>
      {pnmsSee && onWide && (
        <Button
          size="control"
          onClick={() => setPnmsOpen(true)}
          className="max-md:hidden"
        >
          <Eye aria-hidden />
          PNM visibility
        </Button>
      )}
      {(!pnmsSee || onWide) && imports()}
      {pnmsSee && onPhone && (
        <Button
          size="icon"
          aria-label="More for Membership"
          onClick={() => setOpen(true)}
          className={cn(
            "max-md:order-last md:hidden",
            choices.length === 1 && "noscript:hidden",
          )}
        >
          <Ellipsis aria-hidden />
        </Button>
      )}
      {!wide && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            title={pnmsSee ? "Membership" : "Import"}
            footer={
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
            }
          >
            <ul>
              {choices.map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link href={href} className={SHEET_ROW}>
                    <Icon
                      aria-hidden
                      className="size-4 shrink-0 text-fg-muted"
                    />
                    {label}
                  </Link>
                </li>
              ))}
              {pnmsSee && (
                <li>
                  <button
                    type="button"
                    className={SHEET_ROW}
                    onClick={() => {
                      setOpen(false);
                      setPnmsOpen(true);
                    }}
                  >
                    <Eye
                      aria-hidden
                      className="size-4 shrink-0 text-fg-muted"
                    />
                    PNM visibility
                  </button>
                </li>
              )}
            </ul>
          </DialogContent>
        </Dialog>
      )}
      {pnmsSee && (
        <WhatPnmsSee
          opensOn={pnmsSee}
          open={pnmsOpen}
          onOpenChange={setPnmsOpen}
        />
      )}
    </>
  );
}
