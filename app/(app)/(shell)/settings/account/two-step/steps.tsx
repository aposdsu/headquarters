"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AuthenticatorKey,
  BackupCodesStep,
  setupLine,
  useEmailedCode,
  CodeMayNotCome,
  useSetupCode,
  type Emailed,
} from "@/components/two-step";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { FormButtons } from "../../../members/form-buttons";
import {
  forget,
  handOver,
  handoverSerial,
  received,
  type Handover,
} from "./flow";

// The form pages the Account page's two-step dialogs open: setting it up,
// changing the authenticator app, and saving new backup codes. Each holds the
// setup steps in a box, with Verify under it (in the action bar on phones).

const ACCOUNT = "/settings/account";
const BOX =
  "flex flex-col gap-4 rounded-md border border-border-default bg-canvas p-4";

/**
 * The handover from Account, or back to Account when there's none (a
 * reload). A page opened again picks up the newer handover; key its steps by
 * `serial` so they start afresh.
 */
function useHandover<K extends Handover["kind"]>(kind: K) {
  const router = useRouter();
  const [current, setCurrent] = useState(() => ({
    serial: handoverSerial(),
    handover: received(kind),
  }));
  const latest = received(kind);
  if (latest && handoverSerial() !== current.serial) {
    setCurrent({ serial: handoverSerial(), handover: latest });
  }
  useEffect(() => {
    if (!current.handover) router.replace(ACCOUNT);
  }, [current.handover, router]);
  return current;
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
        <AuthenticatorKey uri={uri} inApp />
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
  const [flash, setFlash] = useState<React.ReactNode>();
  const { field, input, busy, verify } = useSetupCode(
    "/two-factor/verify-otp",
    onVerified,
    setFlash,
  );
  const [emailed, setEmailed] = useState<Emailed>("sending");
  const { send, link } = useEmailedCode(emailed, setFlash, setEmailed, input);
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
      {emailed === "maybe" && (
        <div className="mb-4 *:mt-0">
          <CodeMayNotCome app={false} backup={false} />
        </div>
      )}
      <div className={BOX}>
        <p role="status">{setupLine(emailed, to)}</p>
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
  const { handover, serial } = useHandover("setup");
  const router = useRouter();
  if (!handover) return null;
  // Then the backup codes, on their own page.
  const setVerified = () => {
    handOver({
      kind: "codes",
      codes: handover.codes,
      // Placeholder copy, not yet worded by the designer.
      saved: "Two-step sign-in turned on.",
    });
    router.replace("/settings/account/two-step/codes");
  };
  return handover.app ? (
    <AppForm
      key={serial}
      uri={handover.uri}
      path="/two-factor/verify-totp"
      onVerified={setVerified}
    />
  ) : (
    <EmailForm key={serial} to={handover.to} onVerified={setVerified} />
  );
}

export function Change() {
  const { handover, serial } = useHandover("change");
  const back = useBack();
  if (!handover) return null;
  return (
    <AppForm
      key={serial}
      uri={handover.uri}
      path="/two-step/change/verify"
      onVerified={() => back("Authenticator app changed.")}
    />
  );
}

export function NewCodes() {
  const { handover, serial } = useHandover("codes");
  const back = useBack();
  if (!handover) return null;
  return (
    <BackupCodesStep
      key={serial}
      codes={handover.codes}
      button="Done"
      className={BOX}
      inApp
      onDone={() => back(handover.saved)}
    />
  );
}
