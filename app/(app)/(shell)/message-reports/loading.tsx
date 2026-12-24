import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

export default function MessageReportsLoading() {
  return (
    <Page title="Message reports" width="list">
      <div
        aria-busy
        className="mt-16 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
