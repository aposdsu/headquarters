"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { GoogleMark } from "@/components/google-mark";
import { Button, wrapsLabel } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { useInsideAnotherApp } from "@/lib/in-app-browser";
import { onRestored } from "@/lib/navigation";
import { cn, saved, within15s } from "@/lib/utils";
import { connectGoogleSignIn, disconnectGoogle } from "./actions";

// Settings › Account › "Sign in with Google": not connected, coming back
// from Google, connected, connected with no password, and disconnecting.

const PAGE = "/settings/account";

export type GoogleBack =
  | { kind: "connected" | "cancelled" | "taken" | "failed" }
  | { kind: "wrong-address"; google: string }
  | null;

/** What Google said coming back, above the page's first box. */
export function GoogleFlashes({
  email,
  cameBack,
}: {
  /** The member's sign-in email. */
  email: string;
  cameBack: GoogleBack;
}) {
  const router = useRouter();
  // "Connected." once, then the address loses its ?connected=1.
  const toasted = useRef(false);
  useEffect(() => {
    if (cameBack?.kind !== "connected" || toasted.current) return;
    toasted.current = true;
    toast.success("Connected.");
    router.replace(PAGE);
  }, [cameBack, router]);

  return (
    <>
      {cameBack?.kind === "cancelled" && (
        <Flash variant="attention">
          Google wasn&apos;t connected. Connect it when you&apos;re ready.
        </Flash>
      )}
      {cameBack?.kind === "taken" && (
        <Flash variant="danger">
          That Google account is connected to another account. Choose a
          different one.
        </Flash>
      )}
      {cameBack?.kind === "wrong-address" && (
        <Flash variant="danger">
          <p>That Google account uses {cameBack.google}.</p>
          <p>
            Choose the Google account for {email}, or change your email to{" "}
            {cameBack.google} first.
          </p>
        </Flash>
      )}
      {cameBack?.kind === "failed" && (
        <Flash
          variant="danger"
          action={<ConnectButton size="small">Try again</ConnectButton>}
        >
          Couldn&apos;t connect to Google. Try again.
        </Flash>
      )}
    </>
  );
}

export function GoogleSignInBox({
  connection,
  hasPassword,
  calendarConnected,
}: {
  connection: { email: string; connectedOn: string } | null;
  hasPassword: boolean;
  calendarConnected: boolean;
}) {
  const insideAnApp = useInsideAnotherApp();
  return (
    <section
      aria-labelledby="sign-in-with-google"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h3
        id="sign-in-with-google"
        className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
      >
        Sign in with Google
      </h3>
      {connection ? (
        <Connected
          connection={connection}
          hasPassword={hasPassword}
          calendarConnected={calendarConnected}
        />
      ) : (
        <div className="flex items-start gap-3 px-4 py-3">
          {/* The icon's 16px stays empty: the button carries Google's G. */}
          <span aria-hidden className="size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className={TYPE.itemTitle}>Not connected</p>
            <p className={cn("text-fg-muted", TYPE.small)}>
              {hasPassword
                ? "Connect your Google account to sign in with it instead of your password."
                : "Set a password first. Then you can connect Google."}
            </p>
            {!hasPassword && <SetPasswordLink />}
            <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
              Google gives the app your name, email address and profile picture.
              They&apos;re used only to sign you in.{" "}
              <Link href="/privacy" className="text-link underline">
                Privacy notice
              </Link>
            </p>
            {hasPassword && insideAnApp && (
              <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                Google may not work inside this app. Open this page in Safari or
                Chrome to connect it.
              </p>
            )}
            {hasPassword && (
              <ConnectButton
                className={cn(wrapsLabel, "mt-2 w-full lg:w-auto")}
              >
                Continue with Google
              </ConnectButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Opens Google's screen. */
function ConnectButton({
  children,
  size,
  className,
}: {
  children: string;
  size?: "small";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  // Back from Google's screen, the browser can show this page as it was left.
  useEffect(() => onRestored(() => setBusy(false)), []);
  const connect = async () => {
    if (busy) return;
    setBusy(true);
    const answer = await within15s(connectGoogleSignIn()).catch(() => null);
    if (answer?.ok) {
      // The button stays busy until Google's screen opens.
      window.location.assign(answer.url);
      return;
    }
    setBusy(false);
    toast.error(
      answer
        ? "Couldn't connect Google sign-in. Try again."
        : "Couldn't connect Google sign-in. Check your connection and try again.",
    );
  };
  return (
    <Button size={size} className={className} busy={busy} onClick={connect}>
      {!busy && <GoogleMark />}
      {busy ? "Connecting…" : children}
    </Button>
  );
}

function SetPasswordLink() {
  return (
    <Link
      href="/settings/account/password"
      className={cn("mt-1 inline-block text-link hover:underline", TYPE.small)}
    >
      Set a password
    </Link>
  );
}

function Connected({
  connection,
  hasPassword,
  calendarConnected,
}: {
  connection: { email: string; connectedOn: string };
  hasPassword: boolean;
  calendarConnected: boolean;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3 px-4 py-3">
      <GoogleMark className="mt-0.5" />
      <div className="min-w-20 flex-1">
        <p className={cn("truncate", TYPE.itemTitle)}>{connection.email}</p>
        <p className={cn("text-fg-muted", TYPE.small)}>
          Connected {connection.connectedOn}
          {!hasPassword &&
            ". Set a password before you disconnect it, so you can still sign in."}
        </p>
        {!hasPassword && <SetPasswordLink />}
      </div>
      {hasPassword && (
        <DisconnectButton calendarConnected={calendarConnected} />
      )}
    </div>
  );
}

function DisconnectButton({
  calendarConnected,
}: {
  calendarConnected: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, startDisconnect] = useTransition();
  const confirm = () =>
    startDisconnect(async () => {
      if (!(await saved(disconnectGoogle()))) {
        toast.error("Couldn't disconnect. Try again.");
        return;
      }
      setOpen(false);
      toast.success("Disconnected.");
      router.refresh();
    });
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <Button variant="danger-outline" onClick={() => setOpen(true)}>
        Disconnect…
      </Button>
      <DialogContent
        title="Disconnect Google sign-in?"
        description={
          <>
            You&apos;ll sign in with your email and password.
            {calendarConnected && " Google Calendar stays connected."}
          </>
        }
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy} autoFocus>
                Cancel
              </Button>
            </DialogClose>
            <Button variant="danger" busy={busy} onClick={confirm}>
              {busy ? "Disconnecting…" : "Disconnect"}
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
