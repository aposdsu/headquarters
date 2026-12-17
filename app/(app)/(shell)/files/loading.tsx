import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// Shared files while it loads: 3 skeleton rows in a box.
export default function SharedFilesLoading() {
  return (
    <Page title="Shared files" width="full">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
