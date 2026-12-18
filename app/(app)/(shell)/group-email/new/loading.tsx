import { Page } from "../../../_shell/page-frame";

// New email draws its form at once when it arrives, so there's no skeleton.
// Without JavaScript this is as far as the page gets, and the draft lives in
// the browser, so the note that says so lives here.
export default function NewEmailLoading() {
  return (
    <Page title="New email" width="form">
      <noscript>
        {/* Placeholder copy, not yet worded by the designer. */}
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Group email needs JavaScript. Turn it on in your browser to write and
          send an email.
        </p>
      </noscript>
    </Page>
  );
}
