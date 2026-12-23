"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthScreen, authLinkClass } from "@/components/auth-screen";
import { Button, buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { PUSH_DEVICE_HEADER, pushDeviceHeader } from "@/lib/push-device";
import { cn, within15s } from "@/lib/utils";
import { confirmLink } from "./actions";

type Shown =
  | { kind: "opening" }
  | { kind: "changed"; email: string; googleDisconnected: boolean }
  | { kind: "expired" }
  // HQ didn't answer (offline, or too slow): the link may still work.
  | { kind: "failed" };

export function ConfirmEmail() {
  const router = useRouter();
  const [shown, setShown] = useState<Shown>({ kind: "opening" });

  const open = useCallback(async () => {
    setShown({ kind: "opening" });
    // Read here, not while rendering, so the page is built once at deploy.
    const token = location.pathname.split("/").pop() ?? "";
    let result: Awaited<ReturnType<typeof confirmLink>>;
    try {
      const device = (await pushDeviceHeader())[PUSH_DEVICE_HEADER];
      result = await within15s(confirmLink(token, device));
    } catch {
      setShown({ kind: "failed" });
      return;
    }
    if (!result.ok) {
      if (result.signedIn) router.replace("/settings/account?email=expired");
      else setShown({ kind: "expired" });
      return;
    }
    const { email, byOfficer, googleDisconnected, setPasswordToken } =
      result.data;
    // Google was their only way in: they set a password to sign in with.
    if (setPasswordToken) {
      router.replace(`/reset-password?token=${setPasswordToken}`);
    } else if (!byOfficer) {
      router.replace("/settings/account?email=changed");
    } else setShown({ kind: "changed", email, googleDisconnected });
  }, [router]);

  // Once: the link works only once, and development runs effects twice.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void open();
  }, [open]);

  if (shown.kind === "changed") {
    return (
      <AuthScreen
        heading="Email changed"
        line={
          shown.googleDisconnected
            ? `You sign in with ${shown.email} now, and Google sign-in is disconnected. To use Google again, connect an account that uses this address in Settings, under Account.`
            : `You sign in with ${shown.email} now.`
        }
      >
        <Link
          href="/"
          className={cn(buttonClass("primary"), "mt-4 h-10 w-full lg:h-10")}
        >
          Continue to HQ
        </Link>
      </AuthScreen>
    );
  }
  if (shown.kind === "expired") {
    return (
      <AuthScreen
        heading="This link has expired"
        // Placeholder copy: the design words it for an officer's change, with
        // the address, which an unknown link doesn't give.
        line="To try again, change your email again, or ask an officer to send a new link."
      >
        <p className="mt-4 text-center">
          <Link href="/" className={authLinkClass}>
            Back to sign in
          </Link>
        </p>
      </AuthScreen>
    );
  }
  // Placeholder copy throughout, not yet worded by the designer.
  return (
    <AuthScreen
      heading={
        shown.kind === "failed"
          ? "Couldn't confirm your email"
          : "Confirming your email…"
      }
    >
      <noscript>
        <Flash variant="attention" className="mt-4">
          Confirming your email needs JavaScript. Turn it on in your browser and
          open the link again.
        </Flash>
      </noscript>
      {shown.kind === "failed" && (
        <>
          <Flash variant="danger" className="mt-4">
            HQ didn&apos;t answer. Check your connection and try again.
          </Flash>
          <Button
            type="button"
            onClick={() => void open()}
            className="mt-4 h-10 w-full lg:h-10"
          >
            Try again
          </Button>
        </>
      )}
    </AuthScreen>
  );
}
