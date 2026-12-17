"use client";

import { PageFailed } from "../members/states";

// Leaderboards failed to load. The shell around it still works.
export default function LeaderboardsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Leaderboards" retry={retry} />;
}
