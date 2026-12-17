"use client";

import { PageFailed } from "../members/states";

// Reports failed to load. The shell around it still works.
export default function ReportsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Reports" retry={retry} />;
}
