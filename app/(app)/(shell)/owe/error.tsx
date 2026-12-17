"use client";

import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";

// What I owe when it fails to load: the flash, with "Try again".
export default function WhatIOweFailed({ retry }: { retry: () => void }) {
  return (
    <Page title="What I owe" width="list">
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
