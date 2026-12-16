import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

export default function RemovedLoading() {
  return (
    <Page title="Membership" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="h-12 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70]} />
      </div>
    </Page>
  );
}
