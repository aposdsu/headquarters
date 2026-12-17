import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

export default function ReportsLoading() {
  return (
    <Page title="Reports" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="h-12 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[50]} />
      </div>
    </Page>
  );
}
