"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthScreen, authLinkClass } from "@/components/auth-screen";
import { Button, buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { openNewEmailLink } from "./actions";

// Placeholder copy throughout, not yet worded by the designer.

type Shown =
  | { kind: "opening" }
  | { kind: "changed"; email: string }
  | { kind: "expired" }
  // No answer came back (offline, or too slow): the link may still work.
  | { kind: "failed" };

export function NewEmail() {
  const [shown, setShown] = useState<Shown>({ kind: "opening" });

  const open = useCallback(async () => {
    setShown({ kind: "opening" });
    // Read here, not while rendering, so the page is built once at deploy.
    const token = location.pathname.split("/").pop() ?? "";
    try {
      const result = await within15s(openNewEmailLink(token));
      setShown(
        result.ok
          ? { kind: "changed", email: result.email }
          : { kind: "expired" },
      );
    } catch {
      setShown({ kind: "failed" });
    }
  }, []);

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
        line={`You sign in with ${shown.email} now.`}
      >
        <Link
          href="/system/account"
          className={buttonClass("primary", "page", "mt-4")}
        >
          Continue to Your account
        </Link>
      </AuthScreen>
    );
  }
  if (shown.kind === "expired") {
    return (
      <AuthScreen
        heading="This link has expired"
        line="Links to a new email work for 24 hours, and only once. To try again, change your email again in Your account."
      >
        <p className="mt-4 text-center">
          <Link href="/system/sign-in" className={authLinkClass}>
            Back to sign in
          </Link>
        </p>
      </AuthScreen>
    );
  }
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
            The app didn&apos;t answer. Check your connection and try again.
          </Flash>
          <Button
            type="button"
            onClick={() => void open()}
            size="page"
            className="mt-4"
          >
            Try again
          </Button>
        </>
      )}
    </AuthScreen>
  );
}
