"use client";

import type { ComponentProps, ComponentType, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import {
  isLostConnection,
  useReportCaughtError,
} from "@/lib/report-caught-error";
import { Page } from "./page-frame";

// Every error page (error.tsx) in HQ's frame is made here, with `pageFailed`
// or, when it draws something of its own, `errorPage`. That's what reports the
// error, so a page made any other way fails the test of error pages.

export type Failure = { error: unknown; retry: () => void };

/** An error page that reports what it caught. */
export function errorPage(Failed: ComponentType<Failure>) {
  return function ErrorPage(failure: Failure) {
    useReportCaughtError(failure.error);
    return <Failed {...failure} />;
  };
}

/**
 * What a failed page says in place of its content. `children` is a screen's
 * own words for it, such as "Couldn't load free time."
 */
export function FailedFlash({
  error,
  retry,
  children,
}: Failure & { children?: ReactNode }) {
  const own = !children && !isLostConnection(error);
  return (
    <Flash
      variant="danger"
      action={
        <Button onClick={own ? () => window.location.reload() : retry}>
          {own ? "Reload page" : "Try again"}
        </Button>
      }
    >
      {children ??
        (own
          ? "Something went wrong on this page. Reload it to try again."
          : "HQ couldn’t load this page. Check your connection and try again.")}
    </Flash>
  );
}

/** The page under its title, with the menu around it still working. */
export function PageFailed({
  title,
  width = "list",
  children,
  ...failure
}: Failure & {
  title: string;
  width?: ComponentProps<typeof Page>["width"];
  children?: ReactNode;
}) {
  return (
    <Page title={title} width={width}>
      <FailedFlash {...failure}>{children}</FailedFlash>
    </Page>
  );
}

/** The error page of a page with this title, with its own words if it has any. */
export function pageFailed(
  title: string,
  options: { width?: ComponentProps<typeof Page>["width"]; says?: string } = {},
) {
  return errorPage(function Failed(failure) {
    return (
      <PageFailed title={title} width={options.width} {...failure}>
        {options.says}
      </PageFailed>
    );
  });
}
