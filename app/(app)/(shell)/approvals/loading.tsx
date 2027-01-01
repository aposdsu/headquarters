import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// Approvals while it loads: its box and 3 skeleton rows.
export default function ApprovalsLoading() {
  return (
    <Page title="Approvals" width="full">
      <section
        aria-busy
        aria-label="Waiting for approval"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </section>
    </Page>
  );
}
