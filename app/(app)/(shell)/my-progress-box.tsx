import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Flash } from "@/components/ui/flash";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { Box, MutedRow } from "./groups/parts";
import { ownProgress } from "./requirements/own-progress";
import { TryAgain } from "./requirements/try-again";
import {
  OWES_NOTHING,
  ProgressRows,
  ProgressSummary,
} from "./requirements/progress-rows";

/** My progress while it loads: its header and 3 skeleton rows. */
export function MyProgressLoading() {
  return (
    <Box title="My progress">
      <li aria-busy>
        <SkeletonRows />
      </li>
    </Box>
  );
}

/** Home's My progress box: every requirement the member owes this term. */
export async function MyProgressBox() {
  let rows: Awaited<ReturnType<typeof ownProgress>>;
  try {
    rows = await ownProgress();
  } catch {
    // Only this box failed: the rest of Home still works.
    return (
      <Box title="My progress">
        <li className="p-4">
          <Flash variant="danger" action={<TryAgain />}>
            Couldn&rsquo;t load your progress.
          </Flash>
        </li>
      </Box>
    );
  }
  if (!rows) return null;
  return (
    <Box title="My progress" aside={<ProgressSummary rows={rows} />}>
      {rows.length === 0 ? (
        <MutedRow>{OWES_NOTHING}</MutedRow>
      ) : (
        <ProgressRows rows={rows} own />
      )}
      <li className="border-t border-border-muted">
        <Link
          href="/tasks"
          className={cn(
            "flex items-center justify-between px-4 py-2.5 text-link hover:bg-control-hover",
            TYPE.body,
          )}
        >
          See all in Requirements
          <ChevronRight aria-hidden className="size-4 text-fg-muted" />
        </Link>
      </li>
    </Box>
  );
}
