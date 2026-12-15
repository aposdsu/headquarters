"use client";

import { PageFailed } from "../states";

// The invitations page failed to load. The shell around it still works.
export default function InvitationsFailed({ retry }: { retry: () => void }) {
  return <PageFailed title="Membership" retry={retry} />;
}
