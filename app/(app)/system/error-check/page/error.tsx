"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { errorPage } from "../../../_shell/failed";
import { Page } from "../../../_shell/page-frame";

export default errorPage(function PageThrew() {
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
        This page failed on purpose. In PostHog, look for “Error check: page”.
      </Flash>
    </Page>
  );
});
