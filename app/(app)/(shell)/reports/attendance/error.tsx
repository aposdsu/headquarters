"use client";

import { PageFailed } from "../../members/states";

// The report failed to load. The shell around it still works.
export default function AttendanceFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Attendance across events" retry={retry} />;
}
