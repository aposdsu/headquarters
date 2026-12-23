"use client";

import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";

export default function MessageReportsFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Message reports" width="list">
      <Flash
        variant="danger"
        action={
          <Button size="small" onClick={retry}>
            Try again
          </Button>
        }
      >
        Couldn&rsquo;t load the reports.
      </Flash>
    </Page>
  );
}
