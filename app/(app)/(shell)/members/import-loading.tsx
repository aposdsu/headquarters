import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../_shell/page-frame";

// The two import pages while they load. Without JavaScript this is as far as
// either one gets, and both read the chosen file in the browser, so the note
// that says so lives here.
export function ImportLoading({ title }: { title: string }) {
  return (
    <Page title={title} width="list">
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Importing needs JavaScript. Turn it on in your browser to add or
          update members from a spreadsheet.
        </p>
      </noscript>
      <div
        aria-busy
        className="max-w-[640px] overflow-hidden rounded-md border border-border-default bg-canvas noscript:hidden"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
