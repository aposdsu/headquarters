"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Page } from "../../../_shell/page-frame";

// Placeholder copy, not yet worded by the designer.
export default function PageThrew() {
  return (
    <Page title="Error check" width="reading">
      <Flash
        variant="danger"
        action={
          <Link href="/system/error-check" className={buttonClass()}>
            Back to Error check
          </Link>
        }
      >
        {'Thrown. Look for "Error check: page" in PostHog.'}
      </Flash>
    </Page>
  );
}
