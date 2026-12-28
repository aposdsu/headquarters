import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

export default function AuditLogLoading() {
  return (
    <Page title="Audit log" width="full">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="h-9 border-b border-border-default bg-canvas-subtle" />
        {/* Eight rows, five on phones. */}
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
        <div className="hidden md:block">
          <SkeletonRows widths={[55, 40, 62]} />
        </div>
      </div>
    </Page>
  );
}
