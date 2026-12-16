"use client";

import { PageFailed } from "../states";

// The Removed tab failed to load. The shell around it still works.
export default function RemovedFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Membership" retry={retry} />;
}
