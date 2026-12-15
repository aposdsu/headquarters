"use client";

import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";

// DESIGN.md › Free time and the create-event form › States › Failed to load.
export default function FreeTimeFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Free time" width="list">
      <Flash
        variant="danger"
        action={
          <Button size="small" onClick={retry}>
            Try again
          </Button>
        }
      >
        Couldn&apos;t load free time.
      </Flash>
    </Page>
  );
}
