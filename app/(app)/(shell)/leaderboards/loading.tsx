import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// Leaderboards while they load: the title and a box of 5 skeleton rows.
export default function LeaderboardsLoading() {
  return (
    <Page title="Leaderboards" width="list">
      <div
        aria-busy
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="hidden h-9 border-b border-border-default bg-canvas-subtle md:block" />
        <SkeletonRows widths={[60, 45, 70, 50, 65]} />
      </div>
    </Page>
  );
}
