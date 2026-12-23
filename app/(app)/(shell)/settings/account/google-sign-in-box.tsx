"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { GoogleMark } from "@/components/google-mark";
import { Button, wrapsLabel } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { useInsideAnotherApp } from "@/lib/in-app-browser";
import { cn, saved } from "@/lib/utils";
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
          That Google account is connected to another HQ account. Choose a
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
          action={
            <form action={connectGoogleSignIn}>
              <ConnectButton size="small">Try again</ConnectButton>
            </form>
          }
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
              Connect your Google account to sign in with it instead of your
              password.
            </p>
            {insideAnApp && (
              <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                Google may not work inside this app. Open HQ in Safari or Chrome
                to connect it.
              </p>
            )}
            <form action={connectGoogleSignIn} className="mt-2">
              <ConnectButton className={cn(wrapsLabel, "w-full lg:w-auto")}>
                Continue with Google
              </ConnectButton>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}

function ConnectButton({
  children,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" busy={pending} {...props}>
      {!pending && <GoogleMark />}
      {pending ? "Connecting…" : children}
    </Button>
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
        {!hasPassword && (
          <Link
            href="/settings/account/password"
            className={cn(
              "mt-1 inline-block text-link hover:underline",
              TYPE.small,
            )}
          >
            Set a password
          </Link>
        )}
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
