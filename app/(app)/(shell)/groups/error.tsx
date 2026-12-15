"use client";

import { PageFailed } from "../members/states";

// A Groups and positions page that failed to load. The shell around it still works.
export default function GroupsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Groups and positions" retry={retry} />;
}
