"use client";

import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { MOST_ON_A_PHONE } from "./audit-view-limits";

export function ShowMore({
  shown,
  total,
  onMore,
}: {
  shown: number;
  total: number;
  onMore: () => void;
}) {
  if (shown >= total) return null;
  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
        {shown} of {total}
      </p>
      {shown < MOST_ON_A_PHONE && (
        <Button
          aria-label={`Show more changes, ${shown} of ${total} shown`}
          onClick={onMore}
        >
          Show more
        </Button>
      )}
    </div>
  );
}
