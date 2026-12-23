"use client";

import { PageFailed } from "../../members/states";

// The Profiles tab failed to load. The shell around it still works.
export default function ProfilesFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Reports" retry={retry} />;
}
