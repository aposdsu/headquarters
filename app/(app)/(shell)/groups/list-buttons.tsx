"use client";

import { Plus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LeaderChoices } from "@/server/group-form";
import type { BoardChange } from "./board-rows";
import { GroupForm } from "./group-form";

/**
 * "New group": green in the header on tablet and desktop, a `plus` icon
 * button on phones; a default button in the empty state.
 */
export function NewGroupButton({
  change,
  leaders,
  variant = "primary",
}: {
  /** What changes if the new group is marked as the executive board. */
  change: BoardChange;
  leaders: LeaderChoices;
  variant?: "primary" | "default";
}) {
  const [open, setOpen] = useState(false);
  const header = variant === "primary";
  return (
    <>
      <Button
        variant={variant}
        aria-label="New group"
        onClick={() => setOpen(true)}
        className={cn(header ? "max-md:size-9 max-md:px-0" : "mt-2")}
      >
        {header && <Plus aria-hidden className="md:hidden" />}
        <span aria-hidden className={cn(header && "max-md:hidden")}>
          New group
        </span>
      </Button>
      <GroupForm
        open={open}
        onOpenChange={setOpen}
        change={change}
        leaders={leaders}
        // A new group has nothing to give yet, so it's never asked about.
        term={null}
      />
    </>
  );
}

/** "Assign positions": in the header on tablet and desktop, full width under the title on phones. */
export function AssignButton({ className }: { className?: string }) {
  return (
    <Link
      href="/groups/assign"
      className={buttonClass("default", "control", className)}
    >
      <Users aria-hidden />
      Assign positions
    </Link>
  );
}
