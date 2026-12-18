import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { Page } from "../../_shell/page-frame";

// The closing queue while it loads: its box header and 3 skeleton rows.
export default function ClosingQueueLoading() {
  return (
    <Page title="Closing queue" width="list">
      <section
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-2">
          <h2 className={TYPE.sectionTitle}>Waiting to be closed</h2>
        </div>
        <SkeletonRows />
      </section>
    </Page>
  );
}
