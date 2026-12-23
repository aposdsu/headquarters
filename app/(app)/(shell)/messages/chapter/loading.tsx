import { SkeletonRows } from "@/components/ui/skeleton";
import { CouldNotLoad } from "../states";

/** In a sheet, until HQ answers or when it didn't. */
export function Loading({
  failed,
  onRetry,
}: {
  failed: boolean;
  onRetry: () => void;
}) {
  // Placeholder copy, not yet worded by the designer.
  if (failed) return <CouldNotLoad what="this" onRetry={onRetry} />;
  return (
    <div role="status" aria-label="Loading…">
      <SkeletonRows />
    </div>
  );
}
