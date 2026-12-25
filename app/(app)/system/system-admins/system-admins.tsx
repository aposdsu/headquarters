"use client";

import { Ellipsis } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { CodeToCopy } from "@/components/codes";
import { EarlyForm } from "@/components/early-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { SystemAdminRow } from "@/server/system-admins";
import { ConfirmDialog } from "../../(shell)/blog/confirm-dialog";
import { Box } from "../../(shell)/groups/parts";
import {
  add,
  newLink,
  remove,
  reset,
  type OtherSystemAdminResult,
  type ShownLink,
} from "./actions";
import { ConfirmItsYou, TOO_MANY_CODES } from "./confirm-its-you";

// The System admins list: everyone's row, with adding, and resetting, removing
// and new setup links for the others, behind Confirm it's you. The words outside the
// menu and its confirmations are placeholder copy, still to be worded by the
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
  if (result.error === "forbidden")
    return "Your own sign-in is in Settings, under Your account.";
  return result.fieldErrors?.[""]?.[0] ?? OFFLINE;
}

type What = "reset" | "link" | "remove";
type Asking = { admin: SystemAdminRow; what: What; step: "code" | "sure" };

/** Each change's own confirmation, after Confirm it's you. */
function sureWords(a: SystemAdminRow, what: What) {
  switch (what) {
    case "reset":
      return {
        title: `Reset ${a.name}'s password and two-step sign-in?`,
        body: "Both are cleared and they're signed out everywhere. You get a new setup link to send them.",
        action: "Reset",
        danger: true,
      };
    case "link":
      return {
        title: `Make a new setup link for ${a.email}?`,
        body: "The link you sent before stops working.",
        action: "Make new link",
        danger: false,
      };
    case "remove":
      return {
        title: `Remove ${a.name} as a system admin?`,
        body: "They're signed out everywhere and can't sign in again. What they changed stays, with their name on it.",
        action: "Remove system admin",
        danger: true,
      };
  }
}

const RUN = { reset, link: newLink, remove } satisfies Record<
  What,
  (input: { id: string }) => Promise<unknown>
>;

export function SystemAdmins({
  admins,
  you,
  confirmedUntil,
}: {
  admins: SystemAdminRow[];
  you: string;
  /** Until when this session skips Confirm it's you, if it does now. */
  confirmedUntil: string | null;
}) {
  const [shown, setShown] = useState<ShownLink | null>(null);
  const [sending, setSending] = useState<ShownLink | null>(null);
  const [flash, setFlash] = useState<string>();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [until, setUntil] = useState(confirmedUntil);
  const [busy, setBusy] = useState(false);

  /** Confirm it's you first, unless this session did in the last 15 minutes. */
  function choose(admin: SystemAdminRow, what: What) {
    setAsking({
      admin,
      what, // The server says whether Confirm it's you still holds: one that ran
      // out since is answered "not-confirmed", which asks for the code.
      step: until ? "sure" : "code",
    });
  }

  async function run() {
    if (!asking) return;
    setBusy(true);
    const input = { id: asking.admin.id };
    const result = await within15s<
      OtherSystemAdminResult<ShownLink | { name: string }>
    >(RUN[asking.what](input)).catch(() => null);
    setBusy(false);
    if (result && !result.ok && result.error === "not-confirmed") {
      // The 15 minutes ran out while this was open.
      setUntil(null);
      setAsking({ ...asking, step: "code" });
      return;
    }
    setAsking(null);
    if (!result) return setFlash(OFFLINE);
    if (!result.ok) return setFlash(refusalText(result));
    setFlash(undefined);
    if ("link" in result.data) {
      setShown(null);
      setSending(result.data);
    } else {
      setShown(null);
      toast.success(`${result.data.name} was removed.`);
    }
  }

  const sure = asking?.step === "sure" && sureWords(asking.admin, asking.what);

  return (
    <div className="flex flex-col gap-6">
      {flash && <Flash variant="danger">{flash}</Flash>}
      {shown && <SetupLinkShown shown={shown} />}
      <Box title="System admins" count={admins.length}>
        {admins.map((a) => (
          <li
            key={a.id}
            className="flex min-h-14 items-center gap-2 border-t border-border-muted px-4 py-3 first:border-t-0"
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
              {a.id === you && admins.length === 1 && (
                <p className={cn("text-fg-muted", TYPE.small)}>
                  You&apos;re the only system admin. Add another, so someone can
                  sign in if you lose your phone.
                </p>
              )}
            </div>
            {/* Your own sign-in is in Settings, and you can't remove
                yourself, so there's always a system admin. */}
            {a.id !== you && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`More for ${a.name}`}
                  >
                    <Ellipsis aria-hidden className="text-fg-muted" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => choose(a, a.setUp ? "reset" : "link")}
                  >
                    {a.setUp
                      ? "Reset password and two-step sign-in…"
                      : "Make a new setup link…"}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => choose(a, "remove")}
                    className="text-danger-fg"
                  >
                    Remove system admin…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </Box>
      <AddSystemAdmin
        confirmed={until !== null}
        onConfirmed={setUntil}
        onAdded={(made) => {
          setFlash(undefined);
          setShown(made);
        }}
        onFlash={setFlash}
      />
      {asking?.step === "code" && (
        <ConfirmItsYou
          onConfirmed={(confirmed) => {
            setUntil(confirmed);
            setAsking({ ...asking, step: "sure" });
          }}
          onTooMany={() => {
            setAsking(null);
            setFlash(TOO_MANY_CODES);
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {sure && (
        <ConfirmDialog
          title={sure.title}
          action={sure.action}
          danger={sure.danger}
          busy={busy}
          onConfirm={run}
          onClose={() => setAsking(null)}
        >
          {sure.body}
        </ConfirmDialog>
      )}
      {sending && (
        <SendSetupLink shown={sending} onDone={() => setSending(null)} />
      )}
    </div>
  );
}

/** "Send them their setup link", after a reset or a new link: shown this once. */
function SendSetupLink({
  shown,
  onDone,
}: {
  shown: ShownLink;
  onDone: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onDone()}>
      <DialogContent
        title="Send them their setup link"
        description={`Send this link to ${shown.email}. They choose their name and password with it, then set up two-step sign-in.`}
        changed={false}
        footer={
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-2">
          <CodeToCopy code={shown.link} label="Copy setup link" />
          <p className={cn("text-fg-muted", TYPE.small)}>
            It works once, until {shown.until}. This is the only time it&apos;s
            shown: if it&apos;s lost, make a new one from their row.
          </p>
        </div>
      </DialogContent>
    </Dialog>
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

// Placeholder copy, for the Designer Agent to word.
const WHY_ADDING =
  "Adding a system admin needs a code from your authenticator app first.";

/** Adding someone gives them a full system admin login, so it's behind
 * Confirm it's you too: otherwise anyone at an unlocked computer could add
 * themself, pass it with their own code, and lock the others out. */
function AddSystemAdmin({
  confirmed,
  onConfirmed,
  onAdded,
  onFlash,
}: {
  /** Whether this session did Confirm it's you in the last 15 minutes. */
  confirmed: boolean;
  /** Until when, or null once the server says it ran out. */
  onConfirmed: (until: string | null) => void;
  onAdded: (made: ShownLink) => void;
  onFlash: (message: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!confirmed) return setAsking(true);
    await save();
  }

  async function save() {
    setBusy(true);
    const result = await within15s(add({ email })).catch(() => null);
    setBusy(false);
    if (!result) return onFlash(OFFLINE);
    if (!result.ok && result.error === "not-confirmed") {
      // The 15 minutes ran out since the page last knew.
      onConfirmed(null);
      return setAsking(true);
    }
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
      {asking && (
        <ConfirmItsYou
          why={WHY_ADDING}
          onConfirmed={(until) => {
            setAsking(false);
            onConfirmed(until);
            void save();
          }}
          onTooMany={() => {
            setAsking(false);
            onFlash(TOO_MANY_CODES);
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  );
}
