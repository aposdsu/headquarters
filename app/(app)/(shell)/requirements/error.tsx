"use client";

import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";

// Manage requirements when a page fails to load (DESIGN.md › Error states ›
// Page failed to load): the flash in place of the content, with "Try
// again". The shell around it still works.
export default function RequirementsFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Manage requirements" width="list">
      <Flash
        variant="danger"
        action={
          <Button size="small" onClick={retry}>
            Try again
          </Button>
        }
      >
        HQ couldn&rsquo;t load this page. Check your connection and try again.
      </Flash>
    </Page>
  );
}
