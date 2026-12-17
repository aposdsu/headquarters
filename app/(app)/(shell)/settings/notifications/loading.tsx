import { SkeletonRows } from "@/components/ui/skeleton";

/** The table's header row and 5 skeleton rows. */
export default function NotificationSettingsLoading() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="h-9 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[60, 45, 70, 50, 65]} />
    </div>
  );
}
