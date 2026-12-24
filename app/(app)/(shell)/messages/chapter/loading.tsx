import { SkeletonRows } from "@/components/ui/skeleton";
import { CouldNotLoad } from "../states";

/** In a sheet, until HQ answers or when it didn't. */
export function Loading({
  what,
  failed,
  onRetry,
}: {
  /** What's missing if it fails: "this chat's settings". */
  what: string;
  failed: "refused" | "unanswered" | null;
  onRetry: () => void;
}) {
  if (failed) {
    return (
      <CouldNotLoad
        what={what}
        onRetry={onRetry}
        answered={failed === "refused"}
      />
    );
  }
  return (
    <div role="status" aria-label="Loading…">
      <SkeletonRows />
    </div>
  );
}
