"use client";

import GroupFailed from "@/app/(app)/system/settings/error";
import { useReportCaughtError } from "@/lib/report-caught-error";

// A Settings page that failed to load. The Settings frame around it still has
// its title and sub-navigation.
export default function SettingsPageFailed({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useReportCaughtError(error);
  return <GroupFailed retry={retry} />;
}
