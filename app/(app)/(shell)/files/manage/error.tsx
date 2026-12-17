"use client";

import { PageFailed } from "../../members/states";

// A Manage shared files page that failed to load. The shell around it still works.
export default function ManageSharedFilesFailed({
  retry,
}: {
  retry: () => void;
}) {
  return <PageFailed title="Manage shared files" retry={retry} />;
}
