"use client";

import type { ReactNode } from "react";
import { toast } from "sonner";
import { forgetMember, leaveFor } from "@/lib/leave";
import { pushDeviceHeader } from "@/lib/push-device";
import { MEMBER_AUTH_PATH, SYSTEM_AUTH_PATH } from "@/lib/sign-in";
import { signOutAction, systemSignOutAction } from "./sign-out-action";

/**
 * Ends the session with Better Auth, then opens the sign-in screen at `to`.
 * `system` signs a system admin out with their own Better Auth, which leaves
 * a member signed in on this browser as they were, with what they typed and
 * their push.
 */
export async function signOut({
  to = "/",
  onFail,
  system = false,
}: { to?: string; onFail?: () => void; system?: boolean } = {}) {
  const device = system ? {} : await pushDeviceHeader();
  const base = system ? SYSTEM_AUTH_PATH : MEMBER_AUTH_PATH;
  const ended = await fetch(`${base}/sign-out`, {
    method: "POST",
    headers: { ...device, "content-type": "application/json" },
    body: "{}",
    // A request that hangs counts as failed.
    signal: AbortSignal.timeout(15_000),
  }).then(
    (res) => res.ok,
    () => false,
  );
  if (!ended) {
    // The session is still live, so stay on the page and say so.
    onFail?.();
    toast.error("Couldn't sign out. Check your connection and try again.", {
      id: "sign-out",
    });
    return;
  }
  if (system) {
    window.location.replace(to);
    return;
  }
  await forgetMember();
  leaveFor(() => window.location.replace(to));
}

/** A Sign out button. It posts without JavaScript; with it, `signOut` runs. */
export function SignOutForm({
  to,
  onFail,
  system,
  className,
  children,
}: {
  to?: string;
  onFail?: () => void;
  system?: boolean;
  className: string;
  children: ReactNode;
}) {
  return (
    <form
      action={system ? systemSignOutAction : signOutAction}
      onSubmit={(e) => {
        e.preventDefault();
        void signOut({ to, onFail, system });
      }}
    >
      <button type="submit" className={className}>
        {children}
      </button>
    </form>
  );
}
