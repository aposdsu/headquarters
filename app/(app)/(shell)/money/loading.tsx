import { Suspense } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";
import { WithTotalsShapes } from "./loading-shape";

// Money while it loads: the table's header row and 5 skeleton rows, with the
// totals' shapes beside them.
export default function MoneyLoading() {
  const table = (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="h-12 border-b border-border-default bg-canvas-subtle" />
      <div className="h-9 border-b border-border-default bg-canvas-subtle" />
      <SkeletonRows widths={[60, 45, 70, 50, 65]} />
    </div>
  );
  return (
    <Page title="Money" width="list">
      {/* The address says which tab is loading. */}
      <Suspense fallback={table}>
        <WithTotalsShapes>{table}</WithTotalsShapes>
      </Suspense>
    </Page>
  );
}
