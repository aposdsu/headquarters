"use client";

import { Page } from "../../_shell/page-frame";
import { FailedFlash } from "./results";

// The Search page when searching fails (DESIGN.md › Error states › Page
// failed to load). The shell around it still works.
export default function SearchFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Search" width="list">
      <FailedFlash onRetry={retry} />
    </Page>
  );
}
