import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../_shell/page-frame";

// Manage shared files while it loads: 3 skeleton rows in a box.
export default function ManageSharedFilesLoading() {
  return (
    <Page title="Manage shared files" width="full">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
