"use client";

import { KeyRound, Mail, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { postAuth } from "@/lib/sign-in";
import { BACKUP_CODE_COUNT, newCodesText } from "@/lib/two-step";
import { cn } from "@/lib/utils";
import { handOver } from "./two-step/flow";

// Settings › Account › "Two-step sign-in": On, with a row per way in, or Off
// with a button to set it up where the rules make it optional. Every change
// asks for the password in its dialog, and posts to Better Auth (or HQ's
// endpoints beside it) from the browser, so its limits on tries apply.

/** Backup codes this low turn the line `attention-fg`. */
const LOW = 2;

export function TwoStepBox({
  required,
  on,
  app,
  email,
  to,
  appSetUpOn,
  codesLeft,
  googleOn,
}: {
  required: boolean;
  /** The member has it set up. */
  on: boolean;
  /** The kinds the rules allow. */
  app: boolean;
  email: boolean;
  /** Where emailed codes go, masked. */
  to: string;
  /** When the authenticator app was set up, or null when it isn't. */
  appSetUpOn: string | null;
  codesLeft: number;
  /** Whether they can sign in with Google. */
  googleOn: boolean;
}) {
  const router = useRouter();
  return (
    // One region for the box and what sits under it, so "Turn off" and the
    // Required note belong to it.
    <section aria-labelledby="two-step-sign-in" className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
        <div className="flex items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h3
            id="two-step-sign-in"
            className="flex-1 text-base leading-6 font-semibold"
          >
            Two-step sign-in
          </h3>
          {on ? (
            <StatusLabel variant="success">On</StatusLabel>
          ) : (
            <StatusLabel>Off</StatusLabel>
          )}
        </div>
        {on ? (
          <ul>
            {app && (
              <Row
                icon={<Smartphone aria-hidden />}
                title="Authenticator app"
                // Placeholder copy, not yet worded by the designer: set up
                // with emailed codes before apps were allowed.
                line={appSetUpOn ? `Set up ${appSetUpOn}` : "Not set up"}
                action={
                  <PasswordDialog
                    trigger="Change"
                    title="Change authenticator app"
                    description="Your current app keeps working until you've set up the new one."
                    confirm="Continue"
                    // Placeholder copy, not yet worded by the designer.
                    busy="Continuing…"
                    run={async (password) => {
                      const answer = await postAuth("/two-step/change", {
                        password,
                      });
                      if (!answer.ok) return answer;
                      const { totpURI } = answer.data as { totpURI: string };
                      handOver({ kind: "change", uri: totpURI });
                      router.push("/settings/account/two-step/change");
                      return answer;
                    }}
                  />
                }
              />
            )}
            {email && (
              <Row
                icon={<Mail aria-hidden />}
                title="Codes by email"
                line={`Sent to ${to} when you ask for one at sign-in`}
              />
            )}
            <Row
              icon={<KeyRound aria-hidden />}
              title="Backup codes"
              line={
                <span
                  className={cn(
                    codesLeft <= LOW && "font-semibold text-attention-fg",
                  )}
                >
                  {codesLeft} of {BACKUP_CODE_COUNT} left
                </span>
              }
              action={
                <PasswordDialog
                  trigger="Make new codes…"
                  title="Make new backup codes?"
                  description={newCodesText(codesLeft)}
                  confirm="Make new codes"
                  busy="Making codes…"
                  danger
                  run={async (password) => {
                    const answer = await postAuth(
                      "/two-factor/generate-backup-codes",
                      { password },
                    );
                    if (!answer.ok) return answer;
                    const { backupCodes } = answer.data as {
                      backupCodes: string[];
                    };
                    handOver({
                      kind: "codes",
                      codes: backupCodes,
                      saved: "New backup codes saved.",
                    });
                    router.push("/settings/account/two-step/codes");
                    return answer;
                  }}
                />
              }
            />
          </ul>
        ) : (
          <div className="px-4 py-3">
            <p className={cn("text-fg-muted", TYPE.small)}>
              Add a second step when you sign in, so a stolen password
              isn&apos;t enough.
            </p>
            <PasswordDialog
              trigger="Set up two-step sign-in"
              triggerClassName="mt-2"
              title="Set up two-step sign-in"
              confirm="Continue"
              // Placeholder copy, not yet worded by the designer.
              busy="Continuing…"
              run={async (password) => {
                const answer = await postAuth("/two-step/setup", { password });
                if (!answer.ok) return answer;
                const { totpURI, backupCodes } = answer.data as {
                  totpURI: string;
                  backupCodes: string[];
                };
                handOver({
                  kind: "setup",
                  uri: totpURI,
                  codes: backupCodes,
                  app,
                  to,
                });
                router.push("/settings/account/two-step");
                return answer;
              }}
            />
          </div>
        )}
      </div>
      {on && required && (
        <p className={cn("-mt-2 text-fg-muted lg:-mt-4", TYPE.small)}>
          Your chapter requires two-step sign-in, so it can&apos;t be turned
          off.
        </p>
      )}
      {on && !required && (
        <div>
          <PasswordDialog
            trigger="Turn off two-step sign-in…"
            triggerVariant="danger-outline"
            title="Turn off two-step sign-in?"
            description={`You'll sign in with only your password${googleOn ? " or Google" : ""}. Your authenticator app and backup codes stop working.`}
            confirm="Turn off"
            busy="Turning off…"
            danger
            run={async (password) => {
              const answer = await postAuth("/two-factor/disable", {
                password,
              });
              if (answer.ok) {
                toast.success("Two-step sign-in turned off.");
                router.refresh();
              }
              return answer;
            }}
          />
        </div>
      )}
    </section>
  );
}

function Row({
  icon,
  title,
  line,
  action,
}: {
  icon: ReactNode;
  title: string;
  line: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 border-border-muted px-4 py-3 not-first:border-t">
      <span className="shrink-0 self-start pt-0.5 text-fg-muted [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block", TYPE.itemTitle)}>{title}</span>
        <span className={cn("block text-fg-muted", TYPE.small)}>{line}</span>
      </span>
      {action}
    </li>
  );
}

type Answer = Awaited<ReturnType<typeof postAuth>>;

/** A dialog that asks for the password before a change to two-step sign-in. */
function PasswordDialog({
  trigger,
  triggerVariant = "default",
  triggerClassName,
  title,
  description,
  confirm,
  busy: busyLabel,
  danger = false,
  run,
}: {
  trigger: string;
  triggerVariant?: "default" | "danger-outline";
  triggerClassName?: string;
  title: string;
  description?: string;
  confirm: string;
  busy: string;
  danger?: boolean;
  /** The change, with the typed password; Better Auth's answer. */
  run: (password: string) => Promise<Answer>;
}) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    setPassword("");
    setError(undefined);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const answer = await run(password);
    setBusy(false);
    if (answer.ok) {
      setOpen(false);
      setPassword("");
      return;
    }
    setPassword("");
    setError(
      answer.status === 429
        ? "Too many tries. Try again in a few minutes."
        : answer.code === "INVALID_PASSWORD"
          ? "That's not your password."
          : // Placeholder copy, not yet worded by the designer.
            "Couldn't save. Try again.",
    );
    input.current?.focus();
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <Button
        variant={triggerVariant}
        className={triggerClassName}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </Button>
      <DialogContent
        title={title}
        description={description}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              form="two-step-password"
              variant={danger ? "danger" : "primary"}
              busy={busy}
            >
              {busy ? busyLabel : confirm}
            </Button>
          </>
        }
      >
        <form id="two-step-password" onSubmit={submit} noValidate>
          <Field id="two-step-password-field" label="Password" error={error}>
            {(props) => (
              <input
                {...props}
                ref={input}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass(error)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
