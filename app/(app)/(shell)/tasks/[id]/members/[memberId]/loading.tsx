import { Page } from "@/app/(app)/_shell/page-frame";
import { SkeletonRows } from "@/components/ui/skeleton";

// One member's answers while they load. The member's name isn't known yet, so
// the page keeps the name it has when the person can't open it.
export default function SubmissionLoading() {
  return (
    // Placeholder copy, not yet worded by the designer.
    <Page title="Answers" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <SkeletonRows widths={[60, 45, 70]} />
      </div>
    </Page>
  );
}
