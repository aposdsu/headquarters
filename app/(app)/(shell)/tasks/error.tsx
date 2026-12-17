"use client";

import { PageFailed } from "../members/states";

// A task page failed to load. The shell around it still works.
export default function TaskFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Tasks" retry={retry} />;
}
