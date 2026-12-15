"use client";

import { Plus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GroupForm } from "./group-form";

/**
 * "New group": green in the header on tablet and desktop, a `plus` icon
 * button on phones; a default button in the empty state.
 */
export function NewGroupButton({
  officers,
  variant = "primary",
}: {
  /** This term's officers, who stop being officers if the new group is marked. */
  officers: string[];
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
        className={cn(header ? "max-md:size-10 max-md:px-0" : "mt-2")}
      >
        {header && <Plus aria-hidden className="md:hidden" />}
        <span aria-hidden className={cn(header && "max-md:hidden")}>
          New group
        </span>
      </Button>
      <GroupForm
        open={open}
        onOpenChange={setOpen}
        change={{ stop: officers, start: [] }}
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
