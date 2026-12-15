"use client";

import { PageFailed } from "../members/states";

// Your profile, when it failed to load. The shell around it still works.
export default function ProfileFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Your profile" retry={retry} />;
}
