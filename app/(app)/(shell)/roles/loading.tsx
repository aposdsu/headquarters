import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// Permissions while it loads: 3 skeleton rows in a box.
export default function PermissionsLoading() {
  return (
    <Page title="Permissions" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
