"use client";

import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../_shell/page-frame";

export default function FeatureSwitchesFailed({
  retry,
}: {
  retry: () => void;
}) {
  return (
    <Page title="Feature switches" width="list">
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
