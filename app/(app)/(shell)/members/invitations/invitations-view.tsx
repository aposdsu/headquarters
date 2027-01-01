"use client";

import { Ellipsis, Mail, Trash2, Upload, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Page } from "@/app/(app)/_shell/page-frame";
import { dayLimitOf } from "@/components/refusal";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn, within15s } from "@/lib/utils";
import type { PnmSight } from "@/server/family-sight";
import type { EmailState } from "@/server/email/state";
import type { InvitationState } from "@/server/invitations";
import { resend } from "./actions";
import { CancelDialog } from "./cancel-dialog";
import { ImportMenu } from "../import-menu";
import { sentOrWaits } from "../invitations-go-out";
import { GoingOutFlash } from "./going-out-flash";
import { EmailDialog } from "./email-dialog";
import { InviteDialog } from "./invite-dialog";
import { SendAllDialog } from "./send-all-dialog";

export type InvitationItem = {
  id: string;
  memberId: string;
  name: string;
  email: string | null;
  state: InvitationState;
  /** "Bounced Mar 13", or null. */
  bounced: string | null;
  /** "Not sent Jan 1. Their link had run out.", or null. */
  notSent: string | null;
  /** Not sent, but its email left the app with a link in it. */
  hasLink: boolean;
  /** "Goes out Jan 1" or, from that day on, "Due Jan 1", until its email goes. */
  goesOut: string | null;
  /** "Mar 12". */
  sent: string;
  /** "Mar 19", "Expired Mar 11" or "Accepted Mar 9". */
  ends: string;
};

type Show =
  | "not-accepted"
  | "bouncing"
  | "not-sent"
  | "expired"
  | "no-email"
  | "held"
  | "going-out"
  | "waiting"
  | "accepted"
  | "all";

const LABEL: Record<
  InvitationState,
  { text: string; variant: "default" | "success" | "attention" | "danger" }
> = {
  bouncing: { text: "Email bounces", variant: "danger" },
  expired: { text: "Expired", variant: "attention" },
  "not-sent": { text: "Not sent", variant: "attention" },
  "no-email": { text: "No email", variant: "default" },
  held: { text: "Not invited yet", variant: "default" },
  "going-out": { text: "Going out", variant: "default" },
  waiting: { text: "Waiting", variant: "default" },
  accepted: { text: "Accepted", variant: "success" },
};

const NONE: Record<Exclude<Show, "all">, string> = {
  "not-accepted": "None waiting.",
  bouncing: "No invitations are bouncing.",
  "not-sent": "Every invitation went out.",
  expired: "No invitations have expired.",
  "no-email": "Everyone has an email.",
  // Placeholder copy for the designer.
  held: "No one is waiting to be invited.",
  "going-out": "No invitations are going out.",
  waiting: "No invitations are waiting.",
  accepted: "None accepted.",
};

const matches = (show: Show, state: InvitationState) =>
  show === "all" ||
  (show === "not-accepted"
    ? state !== "accepted"
    : // Someone with no email is not invited yet either.
      show === state || (show === "held" && state === "no-email"));

export function InvitationsView({
  items,
  due,
  email,
  statuses,
  term,
  profilesOn,
  members,
  removed,
  initialShow,
  pnmsSee,
  canUpdate,
}: {
  items: InvitationItem[];
  /** How many are due and haven't gone out yet. */
  due: number;
  /** Whether the app can send email now. */
  email: EmailState;
  statuses: { id: string; name: string }[];
  term: string | null;
  profilesOn: boolean;
  /** How many members the Members tab lists, or null while it's off. */
  members: number | null;
  /** The Removed tab's count, or null for someone who doesn't see it. */
  removed: number | null;
  /** What the page opens on. */
  initialShow: Show;
  /** What PNMs see of the family tree, for someone who may change it. */
  pnmsSee: PnmSight | null;
  /** Whether "Update members from HQ's list" is offered. */
  canUpdate: boolean;
}) {
  const router = useRouter();
  const [show, setShow] = useState<Show>(initialShow);
  const [sendingAll, setSendingAll] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<InvitationItem | null>(null);
  const [cancelling, setCancelling] = useState<InvitationItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The person just invited stays first until the page is loaded again.
  const [pinned, setPinned] = useState<string | null>(null);
  // One just sent from here is gone in a moment, so the list is read once more
  // then. Only once: a page left open doesn't go on asking.
  const dueBefore = useRef(due);
  useEffect(() => {
    const more = due > dueBefore.current;
    dueBefore.current = due;
    if (!more || email !== "works") return;
    const soon = setTimeout(() => router.refresh(), 5_000);
    return () => clearTimeout(soon);
  }, [due, email, router]);
  const count = (s: Show) => items.filter((i) => matches(s, i.state)).length;
  const shown = items
    .filter((i) => matches(show, i.state))
    .sort(
      (a, b) => Number(b.memberId === pinned) - Number(a.memberId === pinned),
    );
  const heldCount = count("held");
  const sendable = items.filter((i) => i.state === "held").length;
  const sendAllLabel = `Send ${sendable} ${sendable === 1 ? "invitation" : "invitations"}`;
  const options = (
    [
      ["not-accepted", "Not accepted"],
      ["bouncing", "Email bounces"],
      ["not-sent", "Not sent"],
      ["expired", "Expired"],
      ["no-email", "No email"],
      ["held", "Not invited yet"],
      ["going-out", "Going out"],
      ["waiting", "Waiting"],
      ["accepted", "Accepted"],
      ["all", "All"],
    ] as const
  ).map(([value, label]) => ({ value, label: `${label} (${count(value)})` }));

  // Resending or cancelling takes the button away, and the row too when it's no longer what
  // Show lists. Focus goes to the row's next control, or to the row that takes
  // its place, or to Show.
  const resent = useRef<{
    id: string;
    at: number;
    /** What the row was, until the list says otherwise. */
    from: InvitationState | null;
  } | null>(null);
  useEffect(() => {
    if (!resent.current || busy) return;
    const { id, at, from } = resent.current;
    const row = shown.find((i) => i.id === id);
    const settled = row?.state !== from || from === "waiting";
    const active = document.activeElement;
    if (active && active !== document.body) {
      if (settled || !active.closest(`[data-invitation="${id}"]`)) {
        resent.current = null;
      }
      return;
    }
    const next = row ?? shown[Math.min(at, shown.length - 1)];
    [
      ...document.querySelectorAll<HTMLElement>(
        next
          ? `[data-invitation="${next.id}"] :is(a, button)`
          : "#invitations-show",
      ),
    ]
      // The list is drawn for phones and for desktop, with one of them hidden.
      .find((control) => control.offsetParent !== null)
      ?.focus({ preventScroll: true });
    if (settled) resent.current = null;
  });

  async function resendTo(item: InvitationItem) {
    const from = item.state;
    resent.current = { id: item.id, at: shown.indexOf(item), from };
    setBusy(item.id);
    try {
      const result = await within15s(resend({ invitationId: item.id }));
      // Nothing in the list changes when it couldn't be sent.
      if (!result.ok && resent.current) resent.current.from = null;
      if (result.ok && result.data.goingOut) {
        // On a page opened before it was going out again.
        toast.info("Not sent yet. It's sent automatically.");
      } else if (result.ok) {
        toast.success(
          sentOrWaits(
            result.data,
            result.email,
            (item.state === "not-sent" && !item.hasLink) ||
              item.state === "held"
              ? `Invitation sent to ${item.email}.`
              : "Sent a new invitation. The old link no longer works.",
          ),
        );
      } else if (result.error === "invalid-input") {
        toast.error(
          dayLimitOf(result) ??
            result.fieldErrors.invitationId?.[0] ??
            "Couldn't resend it.",
        );
      } else if (result.error === "not-found") {
        toast.error("This invitation was removed.");
        router.refresh();
      } else {
        throw new Error(result.error);
      }
    } catch {
      if (resent.current) resent.current.from = null;
      toast.error("Couldn't send the invitation. Try again.");
    } finally {
      setBusy(null);
    }
  }

  function showInvitation(invitationId: string) {
    setInviting(false);
    setEditing(null);
    setShow("all");
    // After the list has drawn the row.
    requestAnimationFrame(() => {
      const row = document.getElementById(`invitation-${invitationId}`);
      row?.scrollIntoView({ block: "center" });
      row?.focus();
    });
  }

  // Resend waits for its menu to close. An answer that came while the menu was
  // still fading would find the focus in it, and then nothing would have it.
  const resendOnClose = useRef(false);

  const more = (item: InvitationItem) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={busy === item.id}>
        <Button
          variant="invisible"
          size="icon"
          aria-label={`More for ${item.name}`}
          className="-mr-2"
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-48"
        onCloseAutoFocus={() => {
          if (!resendOnClose.current) return;
          resendOnClose.current = false;
          void resendTo(item);
        }}
      >
        {!["going-out", "bouncing", "no-email"].includes(item.state) && (
          <DropdownMenuItem
            onSelect={() => {
              resendOnClose.current = true;
            }}
          >
            {item.state === "held" ? "Send invitation" : "Resend invitation"}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setEditing(item)}>
          {item.state === "no-email" ? "Add email" : "Change email"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => setCancelling(item)}
          className="text-danger-fg [&_svg]:text-danger-fg"
        >
          <Trash2 aria-hidden />
          Cancel invitation…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const hasMore = (item: InvitationItem) => item.state !== "accepted";

  const action = (item: InvitationItem): ReactNode => {
    if (item.state === "bouncing") {
      return (
        <Button size="small" onClick={() => setEditing(item)}>
          Fix email
        </Button>
      );
    }
    if (
      item.state === "expired" ||
      item.state === "not-sent" ||
      item.state === "held"
    ) {
      return (
        <Button
          size="small"
          busy={busy === item.id}
          onClick={() => void resendTo(item)}
        >
          {item.state === "held" ? "Send invitation" : "Resend"}
        </Button>
      );
    }
    if (item.state === "no-email") {
      return (
        <Button size="small" onClick={() => setEditing(item)}>
          Add email
        </Button>
      );
    }
    return null;
  };

  const nameCell = (item: InvitationItem) =>
    item.state === "accepted" && profilesOn ? (
      <Link href={`/members/${item.memberId}`} className="text-link">
        {item.name}
      </Link>
    ) : (
      item.name
    );

  const invite = (
    <>
      <ImportMenu add update={canUpdate} pnmsSee={pnmsSee} />
      <Button
        variant="primary"
        onClick={() => setInviting(true)}
        className="hidden md:inline-flex"
      >
        Invite someone
      </Button>
      <Button
        variant="primary"
        size="icon"
        aria-label="Invite someone"
        onClick={() => setInviting(true)}
        className="md:hidden"
      >
        <UserPlus aria-hidden />
      </Button>
    </>
  );

  return (
    <Page title="Membership" width="full" actions={invite}>
      <UnderlineTabs
        label="Membership"
        tabs={[
          ...(members === null
            ? []
            : [{ value: "members", label: "Members", count: members }]),
          {
            value: "invitations",
            label: "Invitations",
            count: count("not-accepted"),
          },
          ...(removed === null
            ? []
            : [{ value: "removed", label: "Removed", count: removed }]),
        ]}
        value="invitations"
        onChange={(tab) => {
          if (tab === "members") router.push("/members/manage");
          if (tab === "removed") router.push("/members/removed");
        }}
        className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
      />
      <GoingOutFlash due={due} email={email} />
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <Mail aria-hidden className="size-6 text-fg-muted" />
          <p className={TYPE.sectionTitle}>No invitations yet</p>
          <p className="text-fg-muted">
            Invite people one at a time, or import a spreadsheet.
          </p>
          <Button onClick={() => setInviting(true)} className="mt-2">
            Invite someone
          </Button>
        </div>
      ) : (
        <section
          aria-labelledby="invitations-box"
          className="overflow-hidden rounded-md border border-border-default"
        >
          <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
            <h2 id="invitations-box" className={TYPE.sectionTitle}>
              Invitations
            </h2>
            <label htmlFor="invitations-show" className="ml-auto text-fg-muted">
              Show
            </label>
            <Select
              id="invitations-show"
              value={show}
              onChange={(v) => setShow(v as Show)}
              options={options}
              className="w-48"
            />
            {heldCount > 0 && (
              <Button
                variant="primary"
                disabled={sendable === 0}
                onClick={() => setSendingAll(true)}
                className="max-md:hidden"
              >
                {sendAllLabel}
              </Button>
            )}
          </div>
          {heldCount > 0 && (
            <div className="border-b border-border-default px-4 py-3 md:hidden">
              <Button
                variant="primary"
                disabled={sendable === 0}
                onClick={() => setSendingAll(true)}
                className="w-full"
              >
                {sendAllLabel}
              </Button>
            </div>
          )}
          {heldCount > 0 && sendable === 0 && (
            <p className={cn("px-4 pt-3 text-fg-muted", TYPE.small)}>
              Add emails to send them.
            </p>
          )}

          {shown.length === 0 ? (
            <p className="px-4 py-4 text-fg-muted">
              {show === "not-sent" && count("going-out") > 0
                ? "None so far."
                : NONE[show === "all" ? "not-accepted" : show]}
            </p>
          ) : (
            <>
              <ul className="lg:hidden">
                {shown.map((item) => (
                  <li
                    key={item.id}
                    id={`invitation-${item.id}`}
                    data-invitation={item.id}
                    tabIndex={-1}
                    className="flex gap-2 border-border-muted px-4 py-3 not-first:border-t"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            TYPE.itemTitle,
                            "min-w-20 flex-1 truncate",
                          )}
                        >
                          {nameCell(item)}
                        </span>
                        <StatusLabel variant={LABEL[item.state].variant}>
                          {LABEL[item.state].text}
                        </StatusLabel>
                      </div>
                      <p className={cn("truncate text-fg-muted", TYPE.small)}>
                        {item.email ?? "No email"}
                      </p>
                      <p
                        className={cn(
                          TYPE.small,
                          item.bounced ? "text-danger-fg" : "text-fg-muted",
                        )}
                      >
                        {item.bounced ?? item.notSent ?? when(item)}
                      </p>
                      {(item.state === "bouncing" ||
                        item.state === "expired" ||
                        item.state === "held" ||
                        item.state === "not-sent" ||
                        item.state === "no-email") && (
                        <div className="mt-2">{action(item)}</div>
                      )}
                    </div>
                    {hasMore(item) && more(item)}
                  </li>
                ))}
              </ul>

              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className={cn("text-fg-muted", TYPE.small)}>
                      <Th>Name</Th>
                      <Th>Email</Th>
                      <Th>Status</Th>
                      <Th>Sent</Th>
                      <Th>Expires</Th>
                      <th className="w-12 px-4 py-2">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((item) => (
                      <tr
                        key={item.id}
                        id={`invitation-${item.id}`}
                        data-invitation={item.id}
                        tabIndex={-1}
                        className="border-t border-border-muted align-middle"
                      >
                        <td className={cn("px-4 py-2", TYPE.itemTitle)}>
                          {nameCell(item)}
                        </td>
                        <td className="px-4 py-2">
                          {item.email ?? (
                            <span className="text-fg-muted">No email</span>
                          )}
                          {item.bounced && (
                            <span
                              className={cn("block text-danger-fg", TYPE.small)}
                            >
                              {item.bounced}
                            </span>
                          )}
                          {item.notSent && (
                            <span
                              className={cn("block text-fg-muted", TYPE.small)}
                            >
                              {item.notSent}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <StatusLabel variant={LABEL[item.state].variant}>
                            {LABEL[item.state].text}
                          </StatusLabel>
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          {item.goesOut ?? item.sent}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          {item.ends}
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center justify-end gap-1">
                            {action(item)}
                            {hasMore(item) && more(item)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {sendingAll && (
        <SendAllDialog
          count={sendable}
          leftOut={items.filter((i) => i.state === "no-email").length}
          onClose={() => setSendingAll(false)}
        />
      )}
      {inviting && (
        <InviteDialog
          statuses={statuses}
          term={term}
          profilesOn={profilesOn}
          onClose={() => setInviting(false)}
          onInvited={(memberId) => {
            setPinned(memberId);
            setShow("not-accepted");
            setInviting(false);
          }}
          onShowInvitation={showInvitation}
        />
      )}
      {cancelling && (
        <CancelDialog
          invitationId={cancelling.id}
          name={cancelling.name}
          hasEmail={cancelling.email !== null}
          onClose={() => setCancelling(null)}
          onCancelled={() => {
            resent.current = {
              id: cancelling.id,
              at: shown.findIndex((i) => i.id === cancelling.id),
              from: cancelling.state,
            };
          }}
        />
      )}
      {editing && (
        <EmailDialog
          memberId={editing.memberId}
          name={editing.name}
          current={editing.email ?? ""}
          kind={
            editing.state === "bouncing"
              ? "fix"
              : editing.state === "no-email"
                ? "add"
                : "change"
          }
          profilesOn={profilesOn}
          onClose={() => setEditing(null)}
          onShowInvitation={showInvitation}
        />
      )}
    </Page>
  );
}

/** The third line of a phone row: when it was sent and when it ends. */
function when(item: InvitationItem): string {
  if (item.goesOut)
    return item.goesOut.startsWith("Due")
      ? `${item.goesOut} · sent automatically`
      : item.goesOut;
  if (item.state === "waiting")
    return `Sent ${item.sent} · expires ${item.ends}`;
  if (item.state === "no-email" || item.state === "held") return item.sent;
  return item.ends;
}

function Th({ children }: { children: ReactNode }) {
  return (
    <th scope="col" className="px-4 py-2 font-semibold">
      {children}
    </th>
  );
}
