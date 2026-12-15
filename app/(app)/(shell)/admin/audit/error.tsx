"use client";

import { Page } from "@/app/(app)/_shell/page-frame";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";

export default function AuditLogFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Audit log" width="full">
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
