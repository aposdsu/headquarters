import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

export default function FeatureSwitchesLoading() {
  return (
    <Page title="Feature switches" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="h-9 border-b border-border-default bg-canvas-subtle" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </Page>
  );
}
