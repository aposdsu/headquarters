"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { ConfirmDialog } from "../../(shell)/blog/confirm-dialog";
import { Box } from "../../(shell)/groups/parts";
import {
  PersonAvatar,
  PersonRow,
  RowMenuButton,
  WaitingAvatar,
} from "../people";
import {
  newLink,
  remove,
  reset,
  type OtherSystemAdminResult,
  type ShownLink,
} from "./actions";
import { ConfirmYourIdentity, TOO_MANY_CODES } from "../confirm-your-identity";
import { SendSetupLink } from "./send-setup-link";

// The System admins list: everyone's row, with resetting, removing and new
// setup links for the others behind Confirm your identity.

/** A system admin's row, with its small lines already worded. */
export type SystemAdminItem = {
  id: string;
  /** Their name, or their email until they've given one. */
  name: string;
  initials: string;
  email: string;
  setUp: boolean;
  lines: string[];
};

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
    return "Your own sign-in is in Your account, opened from your name.";
  return result.fieldErrors?.[""]?.[0] ?? OFFLINE;
}

type What = "reset" | "link" | "remove";
type Asking = { admin: SystemAdminItem; what: What; step: "code" | "sure" };

/** Each change's own confirmation, after Confirm your identity. */
function sureWords(a: SystemAdminItem, what: What) {
  switch (what) {
    case "reset":
      return {
        title: `Reset ${a.name}'s password and two-step sign-in?`,
        body: "Both stop working and they're signed out everywhere now. You get a setup link to send them, and they can't sign in until they use it. Do this only once you're sure it's them asking. Every system admin gets an email about it.",
        action: "Reset sign-in",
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
        body: "They're signed out everywhere now and can't sign in again. What they changed stays, with their name in the logs. Every system admin gets an email about it.",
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
  admins: SystemAdminItem[];
  you: string;
  /** Until when this session skips Confirm your identity, if it does now. */
  confirmedUntil: string | null;
}) {
  const [sending, setSending] = useState<ShownLink | null>(null);
  const [flash, setFlash] = useState<string>();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [until, setUntil] = useState(confirmedUntil);
  const [busy, setBusy] = useState(false);

  /** Confirm your identity first, unless this session did in the last 15 minutes. */
  function choose(admin: SystemAdminItem, what: What) {
    setAsking({
      admin,
      what, // The server says whether Confirm your identity still holds: one that ran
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
    if ("link" in result.data) setSending(result.data);
    else toast.success(`${result.data.name} was removed.`);
  }

  const sure = asking?.step === "sure" && sureWords(asking.admin, asking.what);

  return (
    <div className="flex flex-col gap-6">
      {flash && <Flash variant="danger">{flash}</Flash>}
      <Box title="System admins" count={admins.length}>
        {admins.map((a) => (
          <PersonRow
            key={a.id}
            avatar={
              a.setUp ? (
                <PersonAvatar initials={a.initials} photoUrl={null} />
              ) : (
                <WaitingAvatar />
              )
            }
            name={a.name}
            labels={
              <>
                {a.id === you && <StatusLabel>You</StatusLabel>}
                {!a.setUp && (
                  <StatusLabel variant="attention">Not set up yet</StatusLabel>
                )}
              </>
            }
            lines={a.lines}
            after={
              a.id === you &&
              admins.length === 1 && (
                <p className={cn("mt-1 text-attention-fg", TYPE.small)}>
                  You&apos;re the only system admin. If you lose your phone and
                  backup codes, nobody can let you back in. Add another.
                </p>
              )
            }
            menu={
              // Your own sign-in is in Your account, and you can't remove
              // yourself, so there's always a system admin.
              a.id !== you && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <RowMenuButton name={a.name} />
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
              )
            }
          />
        ))}
      </Box>
      {asking?.step === "code" && (
        <ConfirmYourIdentity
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
