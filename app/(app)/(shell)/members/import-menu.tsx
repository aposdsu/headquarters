"use client";

import { FileSpreadsheet, RefreshCw, Upload } from "lucide-react";
import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

// Membership's "Import": new people from a spreadsheet, or updating members
// from HQ's own list. Each is there with its permission; with only one, the
// button opens it straight away.

const ITEMS = [
  {
    href: "/members/import",
    label: "New people from a spreadsheet",
    Icon: FileSpreadsheet,
  },
  {
    href: "/members/update",
    label: "Update members from HQ's list",
    Icon: RefreshCw,
  },
] as const;

export function ImportMenu({
  newPeople,
  update,
}: {
  /** Importing new people (invite and import members). */
  newPeople: boolean;
  /** Updating members from HQ's list (manage the roster). */
  update: boolean;
}) {
  const items = ITEMS.filter((i) =>
    i.href === "/members/import" ? newPeople : update,
  );
  if (items.length === 0) return null;
  const face = (
    <>
      <Upload aria-hidden />
      <span className="max-md:sr-only">Import</span>
    </>
  );
  const look = cn(buttonClass("default"), "max-md:size-10 max-md:px-0");
  if (items.length === 1) {
    return (
      <Link href={items[0].href} className={look}>
        {face}
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button className="max-md:size-10 max-md:px-0">{face}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map(({ href, label, Icon }) => (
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
