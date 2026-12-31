"use client";

import { PageMark } from "@/components/logo-mark";
import { buttonClass } from "@/components/ui/button";
import { useReportCaughtError } from "@/lib/report-caught-error";

// What shows when the app itself failed: the frame around every page, or a page
// outside it. It stands on nothing the rest of HQ loads, not even the menu.
export function AppFailed({ error }: { error: unknown }) {
  useReportCaughtError(error);
  return (
    <main className="flex flex-1 flex-col items-center bg-canvas px-4 pt-12 pb-8 text-[0.9375rem] leading-5.5 lg:text-sm lg:leading-5">
      {/* Here because an error page can't export metadata. */}
      <title>Something went wrong</title>
      <div className="w-full max-w-[340px]">
        <PageMark className="mx-auto block size-12" />
        <h1
          id="page-title"
          tabIndex={-1}
          className="mt-4 text-center text-2xl leading-8 font-normal outline-none"
        >
          Something went wrong
        </h1>
        <p className="mt-1 text-center text-fg-muted">
          Reload the page to try again. If it keeps happening, tell an officer.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={buttonClass("default", "page", "mt-4")}
        >
          Reload the page
        </button>
      </div>
    </main>
  );
}
