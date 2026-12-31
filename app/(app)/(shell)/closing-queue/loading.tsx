import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// The closing queue while it loads: its box and 3 skeleton rows.
export default function ClosingQueueLoading() {
  return (
    <Page title="Closing queue" width="full">
      <section
        aria-busy
        aria-label="Waiting to be closed"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </section>
    </Page>
  );
}
