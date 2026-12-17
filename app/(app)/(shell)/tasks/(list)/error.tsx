"use client";

import { PageFailed } from "../../members/states";

// Requirements failed to load. The shell around it still works.
export default function RequirementsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Requirements" retry={retry} />;
}
