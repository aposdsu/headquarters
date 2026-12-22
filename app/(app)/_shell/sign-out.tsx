"use client";

import type { ReactNode } from "react";
import { toast } from "sonner";
import { forgetMember, leaveFor } from "@/lib/leave";
import { pushDeviceHeader } from "@/lib/push-device";
import { signOutAction } from "./sign-out-action";

/** Ends the session with Better Auth, then opens the sign-in screen at `to`. */
export async function signOut({
  to = "/",
  onFail,
}: { to?: string; onFail?: () => void } = {}) {
  const device = await pushDeviceHeader();
  const ended = await fetch("/api/auth/sign-out", {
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
  await forgetMember();
  leaveFor(() => window.location.replace(to));
}

/** A Sign out button. It posts without JavaScript; with it, `signOut` runs. */
export function SignOutForm({
  to,
  onFail,
  className,
  children,
}: {
  to?: string;
  onFail?: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <form
      action={signOutAction}
      onSubmit={(e) => {
        e.preventDefault();
        void signOut({ to, onFail });
      }}
    >
      <button type="submit" className={className}>
        {children}
      </button>
    </form>
  );
}
