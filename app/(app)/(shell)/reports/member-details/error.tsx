"use client";

import { PageFailed } from "../../members/states";

// The report failed to load. The shell around it still works.
export default function MemberDetailsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Member details" retry={retry} />;
}
