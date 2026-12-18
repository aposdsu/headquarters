"use client";

import { PageFailed } from "../../members/states";

// The page failed to load. The shell around it still works.
export default function Failed({ retry }: { retry: () => void }) {
  return <PageFailed title="Custom reports" retry={retry} />;
}
