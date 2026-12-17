import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// Money while it loads: the table's header row and 5 skeleton rows.
export default function MoneyLoading() {
  return (
    <Page title="Money" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default"
      >
        <div className="h-12 border-b border-border-default bg-canvas-subtle" />
        <div className="h-9 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </Page>
  );
}
