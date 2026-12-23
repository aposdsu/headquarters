"use client";

import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { useEffect, useState } from "react";
import { AuthScreen } from "@/components/auth-screen";
import {
  AuthenticatorSetup,
  BackupCodesStep,
  EmailedSetup,
  nextEmailed,
  setupLine,
  SignOutLink,
  type Emailed,
} from "@/components/two-step";
import { Flash } from "@/components/ui/flash";
import { Toaster } from "@/components/ui/toaster";

// A full load, so every page reads the session with two-step sign-in on.
const open = () => window.location.replace("/");

export function RequiredSetup({
  app,
  to,
  uri,
  codes,
}: {
  /** Authenticator apps are allowed; otherwise only emailed codes. */
  app: boolean;
  /** Where emailed codes go, masked. */
  to: string;
  /** The new authenticator key's link, and the backup codes that come with it. */
  uri: string;
  codes: string[];
}) {
  const [verified, setVerified] = useState(false);
  const [flash, setFlash] = useState<string>();
  const [emailed, setEmailed] = useState<Emailed>("sending");

  useEffect(() => {
    if (verified) document.getElementById("page-title")?.focus();
  }, [verified]);

  const done = () => {
    setFlash(undefined);
    setVerified(true);
  };
  return (
    <AuthScreen
      heading={verified ? "Save your backup codes" : "Set up two-step sign-in"}
      line={
        verified
          ? undefined
          : app
            ? "Your account needs it before you continue."
            : setupLine(emailed, to)
      }
    >
      {flash && (
        <Flash variant="danger" className="mt-4">
          {flash}
        </Flash>
      )}
      <NeedsJavaScriptNote>
        Setting up two-step sign-in needs JavaScript. Turn it on in your browser
        to continue.
      </NeedsJavaScriptNote>
      {verified ? (
        <BackupCodesStep codes={codes} button="Continue" onDone={open} />
      ) : (
        <>
          {app ? (
            <AuthenticatorSetup
              uri={uri}
              onFlash={setFlash}
              onVerified={done}
            />
          ) : (
            <EmailedSetup
              onFlash={setFlash}
              onVerified={done}
              onEmailed={(news) => setEmailed((now) => nextEmailed(now, news))}
            />
          )}
          <SignOutLink
            onFlash={setFlash}
            onSignedOut={() => window.location.replace("/")}
          />
        </>
      )}
      <Toaster />
    </AuthScreen>
  );
}
