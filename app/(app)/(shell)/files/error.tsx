"use client";

import { PageFailed } from "../members/states";

// A Shared files page that failed to load. The shell around it still works.
export default function SharedFilesFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Shared files" retry={retry} />;
}
