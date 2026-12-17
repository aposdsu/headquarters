import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../../_shell/page-frame";

// The dues form while it loads: the amounts box with 3 skeleton rows.
export default function SetDuesLoading() {
  return (
    <Page title="Set dues" width="form">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
