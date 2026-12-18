"use client";

import { SentFailed } from "./sent-list";

// A Group email page that failed to load. The shell around it still works.
export default function GroupEmailFailed({ retry }: { retry: () => void }) {
  return <SentFailed retry={retry} />;
}
