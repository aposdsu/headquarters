"use client";

import { PageFailed } from "../members/states";

// A Permissions page that failed to load. The shell around it still works.
export default function PermissionsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Permissions" retry={retry} />;
}
