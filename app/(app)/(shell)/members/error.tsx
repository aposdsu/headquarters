"use client";

import { PageFailed } from "./states";

// A member page that failed to load. The shell around it still works.
export default function MembersFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Members" retry={retry} />;
}
