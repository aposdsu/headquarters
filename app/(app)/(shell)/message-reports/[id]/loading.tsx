import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../_shell/page-frame";

export default function MessageReportLoading() {
  return (
    <Page title="Message report" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows widths={[60, 45, 70, 55, 40, 65]} />
      </div>
    </Page>
  );
}
