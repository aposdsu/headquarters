"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AuthScreen, authLinkClass } from "@/components/auth-screen";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { confirmLink } from "./actions";

type Shown =
  | { kind: "opening" }
  | { kind: "changed"; email: string; googleDisconnected: boolean }
  | { kind: "expired" };

export function ConfirmEmail() {
  const router = useRouter();
  const [shown, setShown] = useState<Shown>({ kind: "opening" });
  // Once: the link works only once, and development renders effects twice.
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    // Read here, not while rendering, so the page is built once at deploy.
    const token = location.pathname.split("/").pop() ?? "";
    confirmLink(token).then(
      (result) => {
        if (!result.ok) {
          if (result.signedIn)
            router.replace("/settings/account?email=expired");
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
      },
      () => setShown({ kind: "expired" }),
    );
  }, [router]);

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
  // Placeholder copy, not yet worded by the designer.
  return <AuthScreen heading="Confirming your email…">{null}</AuthScreen>;
}
