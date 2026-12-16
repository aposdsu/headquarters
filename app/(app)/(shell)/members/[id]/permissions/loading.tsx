import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../../_shell/page-frame";

export default function MemberPermissionsLoading() {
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
