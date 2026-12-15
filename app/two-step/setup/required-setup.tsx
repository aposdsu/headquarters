"use client";

import { useEffect, useRef, useState } from "react";
import { AuthScreen } from "@/components/auth-screen";
import {
  AuthenticatorSetup,
  BackupCodesStep,
  EmailedSetup,
  failure,
  OFFLINE,
  SignOutLink,
} from "@/components/two-step";
import { Flash } from "@/components/ui/flash";
import { Toaster } from "@/components/ui/toaster";
import { postAuth } from "@/lib/sign-in";

type Step =
  | { name: "starting" }
  | { name: "setup"; uri: string; codes: string[] }
  | { name: "codes"; codes: string[] };

// A full load, so every page reads the session with two-step sign-in on.
const open = () => window.location.replace("/");

export function RequiredSetup({
  app,
  to,
}: {
  /** Authenticator apps are allowed; otherwise only emailed codes. */
  app: boolean;
  /** Where emailed codes go, masked. */
  to: string;
}) {
  const [step, setStep] = useState<Step>({ name: "starting" });
  const [flash, setFlash] = useState<string>();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void postAuth("/two-step/setup", {}).then((answer) => {
      if (!answer.ok) {
        setFlash(failure(answer.status) ?? OFFLINE);
        return;
      }
      const { totpURI, backupCodes } = answer.data as {
        totpURI: string;
        backupCodes: string[];
      };
      setStep({ name: "setup", uri: totpURI, codes: backupCodes });
    });
  }, []);

  useEffect(() => {
    if (step.name === "codes") document.getElementById("page-title")?.focus();
  }, [step.name]);

  const signedOut = () => window.location.replace("/");
  return (
    <AuthScreen
      heading={
        step.name === "codes"
          ? "Save your backup codes"
          : "Set up two-step sign-in"
      }
      line={
        step.name === "codes"
          ? undefined
          : app
            ? "Your account needs it before you continue."
            : `Enter the 6-digit code we emailed to ${to}.`
      }
    >
      {flash && (
        <Flash variant="danger" className="mt-4">
          {flash}
        </Flash>
      )}
      {step.name === "setup" && (
        <>
          {app ? (
            <AuthenticatorSetup
              uri={step.uri}
              onFlash={setFlash}
              onVerified={() => {
                setFlash(undefined);
                setStep({ name: "codes", codes: step.codes });
              }}
            />
          ) : (
            <EmailedSetup
              onFlash={setFlash}
              onVerified={() => {
                setFlash(undefined);
                setStep({ name: "codes", codes: step.codes });
              }}
            />
          )}
        </>
      )}
      {step.name === "codes" ? (
        <BackupCodesStep codes={step.codes} button="Continue" onDone={open} />
      ) : (
        <SignOutLink onFlash={setFlash} onSignedOut={signedOut} />
      )}
      <Toaster />
    </AuthScreen>
  );
}
