"use client";

import { FileSpreadsheet, RefreshCw, Upload } from "lucide-react";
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
import { TABLET_UP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";

// Membership's "Import": new people from a spreadsheet, or updating the
// members HQ already has from its own list. A menu under the button on
// tablet and desktop and a sheet on phones; with only one of the two, the
// button goes straight to it.

const ADD = {
  href: "/members/import",
  label: "New people from a spreadsheet",
  icon: FileSpreadsheet,
};
const UPDATE = {
  href: "/members/update",
  label: "Update members from HQ's list",
  icon: RefreshCw,
};

/** A 40px icon button on phones, the icon and "Import" from tablet up. */
const PHONE_ICON = "max-md:size-10 max-md:p-0";

const inside = (
  <>
    <Upload aria-hidden />
    <span className="max-md:sr-only">Import</span>
  </>
);

export function ImportMenu({ add, update }: { add: boolean; update: boolean }) {
  const wide = useMedia(TABLET_UP);
  const [open, setOpen] = useState(false);
  const choices = [...(add ? [ADD] : []), ...(update ? [UPDATE] : [])];
  if (choices.length === 0) return null;
  if (choices.length === 1) {
    return (
      <Link
        href={choices[0]!.href}
        className={cn(buttonClass("default"), PHONE_ICON)}
      >
        {inside}
      </Link>
    );
  }
  if (wide) {
    return (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button className={PHONE_ICON}>{inside}</Button>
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
    <>
      <Button className={PHONE_ICON} onClick={() => setOpen(true)}>
        {inside}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Import"
          footer={
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
          }
        >
          <ul>
            {choices.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-control-hover"
                >
                  <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
