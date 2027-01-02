import { SkeletonRows } from "@/components/ui/skeleton";

/**
 * An event's own pages while they load: rows in a box, without the list's
 * title, so opening an event never flashes the Events list.
 */
export function DetailLoading() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <SkeletonRows />
    </div>
  );
}
