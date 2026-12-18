"use client";

import { PageFailed } from "../../members/states";

// Member progress failed to load. The shell around it still works.
export default function MemberProgressFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Member progress" retry={retry} />;
}
