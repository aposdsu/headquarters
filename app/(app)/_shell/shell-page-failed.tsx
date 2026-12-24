"use client";

import { usePathname } from "next/navigation";
import { topLevelName } from "@/server/menu";
import { errorPage, PageFailed } from "./failed";
import { useShell } from "./nav";

/**
 * A page in the shell that failed and has no error page nearer to it. The menu
 * around it still works. A page below a top-level one has its way back above
 * the title, which says where it is.
 */
export const ShellPageFailed = errorPage(function Failed(failure) {
  const name = topLevelName(usePathname(), useShell().menu);
  return <PageFailed title={name ?? "Something went wrong"} {...failure} />;
});
