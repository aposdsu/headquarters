import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// The two import pages while they load.
export function ImportLoading({ title }: { title: string }) {
  return (
    <Page title={title} width="list">
      <div
        aria-busy
        className="max-w-[640px] overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
