import { SkeletonRows } from "@/components/ui/skeleton";

// Skeleton rows beside the sub-navigation while a settings group is read.
export default function SettingsGroupLoading() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <SkeletonRows />
    </div>
  );
}
