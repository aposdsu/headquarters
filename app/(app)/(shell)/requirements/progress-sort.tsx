"use client";

import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { ProgressSort } from "@/server/progress";
import { sortProgress } from "../tasks/actions";

// The "…" menu beside a member's own progress, holding Sort. The choice is
// saved to their account, so Home and Requirements share it.

const LABELS: Record<ProgressSort, string> = {
  behind: "Most behind first",
  needed: "Most still needed",
  name: "Name",
};

export function ProgressSortMenu({
  sort,
  of,
}: {
  sort: ProgressSort;
  /** The title of what it sorts, for the button's name: "My progress". */
  of: string;
}) {
  const [chosen, setChosen] = useState(sort);

  async function choose(next: ProgressSort) {
    const before = chosen;
    setChosen(next);
    try {
      const result = await within15s(sortProgress({ sort: next }));
      if (!result.ok) throw new Error(result.error);
    } catch {
      setChosen(before);
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't change the order. Try again.");
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More for ${of}`}
        className={buttonClass("invisible", "small", "w-7 px-0")}
      >
        <Ellipsis aria-hidden className="text-fg-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <div
          className={cn("px-2 pb-1 font-semibold text-fg-muted", TYPE.small)}
        >
          Sort
        </div>
        <DropdownMenuRadioGroup
          value={chosen}
          onValueChange={(v) => void choose(v as ProgressSort)}
        >
          {(Object.keys(LABELS) as ProgressSort[]).map((s) => (
            <DropdownMenuRadioItem key={s} value={s}>
              {LABELS[s]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
