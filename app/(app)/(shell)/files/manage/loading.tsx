import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../_shell/page-frame";

// Manage shared files while it loads: 3 skeleton rows in a box, and on desktop the table's
// header row and 5 rows. The page can't know the view the address asks for
// before it loads, so tiles have no skeleton of their own.
export default function ManageSharedFilesLoading() {
  return (
    <Page title="Manage shared files" width="full">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div
          aria-hidden
          className="hidden border-b border-border-muted bg-canvas-subtle px-4 py-3 md:block"
        >
          <div className="h-3 w-24 animate-pulse rounded-full bg-border-muted motion-reduce:animate-none" />
        </div>
        <div className="[&>div>div:nth-child(n+4)]:hidden md:[&>div>div:nth-child(n+4)]:block">
          <SkeletonRows widths={[60, 45, 70, 55, 65]} />
        </div>
      </div>
    </Page>
  );
}
