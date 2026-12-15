"use client";

import { PageFailed } from "../members/states";

// A setup page that failed to load. The shell around it still works.
export default function SetupFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Setup checklist" retry={retry} />;
}
