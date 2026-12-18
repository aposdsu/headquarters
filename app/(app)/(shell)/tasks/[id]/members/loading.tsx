import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

// Who's done while it loads: the table's header row and 5 skeleton rows. The
// task's title isn't known yet, so the page keeps the name it has when the
// person can't open it.
export default function WhosDoneLoading() {
  return (
    <Page title="Who's done" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="h-9 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </Page>
  );
}
