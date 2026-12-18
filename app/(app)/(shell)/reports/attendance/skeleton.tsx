import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

/** The table while it loads: its first two headings, then rows to come. */
export function AttendanceSkeleton() {
  return (
    <>
      <div
        className={cn(
          "flex h-9 items-center border-b border-border-default bg-canvas-subtle px-4 font-semibold text-fg-muted",
          TYPE.label,
        )}
      >
        <span className="flex-1">Member</span>
        <span>Attended</span>
      </div>
      <SkeletonRows widths={[60, 45, 70, 50, 65]} />
    </>
  );
}
