"use client";

import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";

// The closing queue when it fails to load: one flash in place of the boxes.
export default function ClosingQueueFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="Closing queue" width="list">
      <Flash
        variant="danger"
        action={
          <Button size="small" onClick={retry}>
            Try again
          </Button>
        }
      >
        Couldn&rsquo;t load the closing queue.
      </Flash>
    </Page>
  );
}
