"use client";

import { useRef, useState } from "react";
import { CodeToCopy } from "@/components/codes";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { SystemAdminRow } from "@/server/system-admins";
import { ConfirmDialog } from "../../(shell)/blog/confirm-dialog";
import { Box } from "../../(shell)/groups/parts";
import { add, remove, reset, type ShownLink } from "./actions";

// Every word on this page is placeholder copy, still to be worded by the
// Designer Agent.

const OFFLINE = "Couldn't save. Check your connection and try again.";
const SIGNED_OUT = "You've been signed out. Sign in again to continue.";

type Refusal = {
  ok: false;
  error: string;
  fieldErrors?: Record<string, string[]>;
};

/** What a refusal says, for the page's own flash. */
function refusalText(result: Refusal): string {
  if (result.error === "not-signed-in") return SIGNED_OUT;
  if (result.error === "not-found") return "That system admin is already gone.";
  return result.fieldErrors?.[""]?.[0] ?? OFFLINE;
}

export function SystemAdmins({
  admins,
  you,
}: {
  admins: SystemAdminRow[];
  you: string;
}) {
  const [shown, setShown] = useState<ShownLink | null>(null);
  const [flash, setFlash] = useState<string>();
  const [asking, setAsking] = useState<{
    admin: SystemAdminRow;
    what: "reset" | "remove";
  } | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    if (!asking) return;
    setBusy(true);
    const input = { id: asking.admin.id };
    const result = await within15s<ActionResult<ShownLink | undefined>>(
      asking.what === "reset" ? reset(input) : remove(input),
    ).catch(() => null);
    setBusy(false);
    setAsking(null);
    if (!result) return setFlash(OFFLINE);
    if (!result.ok) return setFlash(refusalText(result));
    setFlash(undefined);
    setShown(result.data ?? null);
  }

  return (
    <div className="flex flex-col gap-6">
      {flash && <Flash variant="danger">{flash}</Flash>}
      {shown && <SetupLinkShown shown={shown} />}
      <Box title="System admins" count={admins.length}>
        {admins.map((a) => (
          <li
            key={a.id}
            className="flex min-h-14 flex-col items-start gap-2 border-t border-border-muted px-4 py-3 first:border-t-0 md:flex-row md:items-center"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("max-w-full truncate", TYPE.itemTitle)}>
                  {a.name}
                </span>
                {a.id === you && <StatusLabel>You</StatusLabel>}
                <StatusLabel variant={a.setUp ? "success" : "attention"}>
                  {a.setUp ? "Set up" : "Not set up yet"}
                </StatusLabel>
              </div>
              {/* Until they give a name, the email is their name above. */}
              {a.name !== a.email && (
                <p className={cn("truncate text-fg-muted", TYPE.small)}>
                  {a.email}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                size="small"
                onClick={() => setAsking({ admin: a, what: "reset" })}
              >
                Reset
              </Button>
              <Button
                size="small"
                onClick={() => setAsking({ admin: a, what: "remove" })}
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </Box>
      <AddSystemAdmin
        onAdded={(made) => {
          setFlash(undefined);
          setShown(made);
        }}
        onFlash={setFlash}
      />
      {asking && (
        <ConfirmDialog
          title={
            asking.what === "reset"
              ? `Reset ${asking.admin.name}?`
              : `Remove ${asking.admin.name}?`
          }
          action={asking.what === "reset" ? "Reset" : "Remove"}
          danger
          busy={busy}
          onConfirm={confirm}
          onClose={() => setAsking(null)}
        >
          {asking.what === "reset"
            ? "Their password and two-step sign-in are cleared, and they're signed out everywhere. You get a new link to send them."
            : "They're signed out everywhere and can't sign in again."}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** A setup link to pass on, shown once, since HQ may not send email yet. */
function SetupLinkShown({ shown }: { shown: ShownLink }) {
  return (
    <section
      aria-label={`Setup link for ${shown.email}`}
      className="flex flex-col gap-2 rounded-md border border-border-default bg-canvas-subtle p-4"
    >
      <p className={TYPE.small}>
        Send this link to them. It works once, until {shown.until}.
      </p>
      <CodeToCopy code={shown.link} label="Copy link" />
    </section>
  );
}

function AddSystemAdmin({
  onAdded,
  onFlash,
}: {
  onAdded: (made: ShownLink) => void;
  onFlash: (message: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await within15s(add({ email })).catch(() => null);
    setBusy(false);
    if (!result) return onFlash(OFFLINE);
    if (result.ok) {
      setEmail("");
      setError(undefined);
      onAdded(result.data);
      return;
    }
    const field =
      result.error === "invalid-input" ? result.fieldErrors.email?.[0] : null;
    if (field) {
      setError(field);
      input.current?.focus();
      return;
    }
    onFlash(refusalText(result));
  }

  return (
    <section className="rounded-md border border-border-default bg-canvas p-4">
      <h2 className={cn("mb-3", TYPE.sectionTitle)}>Add a system admin</h2>
      <EarlyForm
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-3 md:flex-row md:items-end"
      >
        <div className="min-w-0 flex-1">
          <Field id="new-system-admin-email" label="Email" error={error}>
            {(props) => (
              <input
                {...props}
                ref={input}
                type="email"
                autoComplete="off"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={fieldClass(error)}
              />
            )}
          </Field>
        </div>
        <Button type="submit" variant="primary" busy={busy}>
          Add
        </Button>
      </EarlyForm>
    </section>
  );
}
