"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AuthenticatorKey,
  BackupCodesStep,
  useEmailedCode,
  useSetupCode,
} from "@/components/two-step";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { FormButtons } from "../../../members/form-buttons";
import { forget, received, type Handover } from "./flow";

// The form pages the Account page's two-step dialogs open: setting it up,
// changing the authenticator app, and saving new backup codes. Each holds the
// setup steps in a box, with Verify under it (in the action bar on phones).

const ACCOUNT = "/settings/account";
const BOX =
  "flex flex-col gap-4 rounded-md border border-border-default bg-canvas p-4";

/** The handover from Account, or back to Account when there's none (a reload). */
function useHandover<K extends Handover["kind"]>(kind: K) {
  const router = useRouter();
  const [handover] = useState(() => received(kind));
  useEffect(() => {
    if (!handover) router.replace(ACCOUNT);
  }, [handover, router]);
  return handover;
}

function useBack() {
  const router = useRouter();
  return (message?: string) => {
    forget();
    if (message) toast.success(message);
    router.push(ACCOUNT);
    router.refresh();
  };
}

/** Step 2 and the buttons, for a new authenticator app. */
function AppForm({
  uri,
  path,
  onVerified,
}: {
  uri: string;
  path: string;
  onVerified: () => void;
}) {
  const back = useBack();
  const [flash, setFlash] = useState<string>();
  const { field, busy, verify } = useSetupCode(path, onVerified, setFlash);
  return (
    <form onSubmit={verify} noValidate className="pb-24 lg:pb-0">
      {flash && (
        <Flash variant="danger" className="mb-4">
          {flash}
        </Flash>
      )}
      <div className={BOX}>
        <AuthenticatorKey uri={uri} />
        <hr className="border-border-default" />
        <p>
          <strong>2.</strong> Enter the 6-digit code the app shows.
        </p>
        {field}
      </div>
      <FormButtons
        submit="Verify"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Verifying…"
        busy={busy}
        quiet
        onCancel={() => back()}
      />
    </form>
  );
}

/** Emailed codes, when they're the only kind allowed. */
function EmailForm({ to, onVerified }: { to: string; onVerified: () => void }) {
  const back = useBack();
  const [flash, setFlash] = useState<string>();
  const { field, busy, verify } = useSetupCode(
    "/two-factor/verify-otp",
    onVerified,
    setFlash,
  );
  const { send, link } = useEmailedCode(setFlash);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void send();
  }, [send]);
  return (
    <form onSubmit={verify} noValidate className="pb-24 lg:pb-0">
      {flash && (
        <Flash variant="danger" className="mb-4">
          {flash}
        </Flash>
      )}
      <div className={BOX}>
        <p>Enter the 6-digit code we emailed to {to}.</p>
        {field}
        <p className={TYPE.small}>{link}</p>
      </div>
      <FormButtons
        submit="Verify"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Verifying…"
        busy={busy}
        quiet
        onCancel={() => back()}
      />
    </form>
  );
}

export function SetUp() {
  const handover = useHandover("setup");
  const back = useBack();
  const [verified, setVerified] = useState(false);
  if (!handover) return null;
  if (verified) {
    return (
      <BackupCodesStep
        codes={handover.codes}
        button="Continue"
        className={cn(BOX)}
        // Placeholder copy, not yet worded by the designer.
        onDone={() => back("Two-step sign-in turned on.")}
      />
    );
  }
  return handover.app ? (
    <AppForm
      uri={handover.uri}
      path="/two-factor/verify-totp"
      onVerified={() => setVerified(true)}
    />
  ) : (
    <EmailForm to={handover.to} onVerified={() => setVerified(true)} />
  );
}

export function Change() {
  const handover = useHandover("change");
  const back = useBack();
  if (!handover) return null;
  return (
    <AppForm
      uri={handover.uri}
      path="/two-step/change/verify"
      onVerified={() => back("Authenticator app changed.")}
    />
  );
}

export function NewCodes() {
  const handover = useHandover("codes");
  const back = useBack();
  if (!handover) return null;
  return (
    <BackupCodesStep
      codes={handover.codes}
      button="Done"
      className={BOX}
      onDone={() => back("New backup codes saved.")}
    />
  );
}
