import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { reportBlockError } from "@/server/home-block-errors";
import { Box, MutedRow } from "./groups/parts";
import { ownProgress } from "./requirements/own-progress";
import { ProgressSortMenu } from "./requirements/progress-sort";
import { TryAgain } from "./requirements/try-again";
import {
  OWES_NOTHING,
  ProgressRows,
  ProgressSummary,
} from "./requirements/progress-rows";

/** Home's My progress box: every requirement the member owes this term. */
export async function MyProgressBox() {
  let progress: Awaited<ReturnType<typeof ownProgress>>;
  try {
    progress = await ownProgress();
  } catch (error) {
    reportBlockError(error);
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
  if (!progress) return null;
  const { rows, sort } = progress;
  return (
    <Box
      title="My progress"
      aside={
        rows.length > 0 && (
          <span className="flex items-center gap-2">
            <ProgressSummary rows={rows} />
            <ProgressSortMenu sort={sort} of="My progress" />
          </span>
        )
      }
    >
      {rows.length === 0 ? (
        <MutedRow>{OWES_NOTHING}</MutedRow>
      ) : (
        <ProgressRows rows={rows} own />
      )}
      <li className="border-t border-border-muted">
        <Link
          href="/tasks"
          aria-label="See all in Requirements"
          className={cn(
            "flex items-center justify-between px-4 py-2.5 text-link focus-inside hover:bg-control-hover",
            TYPE.body,
          )}
        >
          See all
          <ChevronRight aria-hidden className="size-4 text-fg-muted" />
        </Link>
      </li>
    </Box>
  );
}
