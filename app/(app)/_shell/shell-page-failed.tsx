"use client";

import { usePathname } from "next/navigation";
import { useReportCaughtError } from "@/lib/report-caught-error";
import { topLevelName } from "@/server/menu";
import { PageFailed } from "../(shell)/members/states";
import { useShell } from "./nav";

/**
 * A page in the shell that failed and has no error page nearer to it. The menu
 * around it still works. A page below a top-level one has its way back above
 * the title, which says where it is.
 */
export function ShellPageFailed({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useReportCaughtError(error);
  const name = topLevelName(usePathname(), useShell().menu);
  return <PageFailed title={name ?? "Something went wrong"} retry={retry} />;
}
