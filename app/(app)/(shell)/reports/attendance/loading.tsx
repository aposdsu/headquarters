import { SlidersHorizontal } from "lucide-react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { Button } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { AttendanceSkeleton } from "./skeleton";

// The filter row shows at once, not yet usable, over the table to come.
export default function AttendanceLoading() {
  return (
    <Page title="Attendance across events" width="full">
      <div className="flex flex-wrap items-end gap-2 max-md:hidden">
        {(["From", "To", "Requirement"] as const).map((label) => (
          <div key={label} className="flex flex-col gap-1">
            <span className="font-semibold">{label}</span>
            <div
              className={cn(
                fieldClass(),
                "opacity-50",
                label === "Requirement"
                  ? "w-[200px]"
                  : "md:w-[140px] lg:w-[160px]",
              )}
            />
          </div>
        ))}
      </div>
      <div className="md:hidden">
        <Button disabled className="w-full">
          <SlidersHorizontal aria-hidden />
          Filter
        </Button>
      </div>
      <div
        aria-busy
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="h-12 border-b border-border-default bg-canvas-subtle" />
        <AttendanceSkeleton />
      </div>
    </Page>
  );
}
