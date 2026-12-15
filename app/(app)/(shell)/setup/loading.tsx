import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// The checklist while it loads: the progress line and bar, then 7 rows.
export default function SetupLoading() {
  return (
    <Page title="Setup checklist" width="list">
      <div aria-busy>
        <div className="mb-2 h-3 w-40 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none" />
        <div className="mb-4 h-2 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none" />
        <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <SkeletonRows widths={[60, 45, 70, 50, 65, 55, 40]} />
        </div>
      </div>
    </Page>
  );
}
