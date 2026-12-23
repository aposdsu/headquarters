"use client";

import { Ellipsis, Mail, Upload, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Page } from "@/app/(app)/_shell/page-frame";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn, within15s } from "@/lib/utils";
import type { InvitationState } from "@/server/invitations";
import { resend } from "./actions";
import { ImportMenu } from "../import-menu";
import { EmailDialog } from "./email-dialog";
import { InviteDialog } from "./invite-dialog";

// Placeholder copy where the design has none, such as the empty state's line:
// the designer words it.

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
  waiting: { text: "Waiting", variant: "default" },
  accepted: { text: "Accepted", variant: "success" },
};

const NONE: Record<Exclude<Show, "all">, string> = {
  "not-accepted": "No one is waiting to accept.",
  bouncing: "No invitations are bouncing.",
  "not-sent": "Every invitation went out.",
  expired: "No invitations have expired.",
  "no-email": "Everyone has an email.",
  waiting: "No invitations are waiting.",
  accepted: "No one has accepted yet.",
};

const matches = (show: Show, state: InvitationState) =>
  show === "all" ||
  (show === "not-accepted" ? state !== "accepted" : show === state);

export function InvitationsView({
  items,
  statuses,
  term,
  profilesOn,
  members,
  removed,
  canUpdate,
}: {
  items: InvitationItem[];
  statuses: { id: string; name: string }[];
  term: string | null;
  profilesOn: boolean;
  /** How many members the Members tab lists, or null while it's off. */
  members: number | null;
  /** The Removed tab's count, or null for someone who doesn't see it. */
  removed: number | null;
  /** Whether "Update members from HQ's list" is offered. */
  canUpdate: boolean;
}) {
  const router = useRouter();
  const [show, setShow] = useState<Show>("not-accepted");
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<InvitationItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The person just invited stays first until the page is loaded again.
  const [pinned, setPinned] = useState<string | null>(null);
  const count = (s: Show) => items.filter((i) => matches(s, i.state)).length;
  const shown = items
    .filter((i) => matches(show, i.state))
    .sort(
      (a, b) => Number(b.memberId === pinned) - Number(a.memberId === pinned),
    );
  const options = (
    [
      ["not-accepted", "Not accepted"],
      ["bouncing", "Email bounces"],
      ["not-sent", "Not sent"],
      ["expired", "Expired"],
      ["no-email", "No email"],
      ["waiting", "Waiting"],
      ["accepted", "Accepted"],
      ["all", "All"],
    ] as const
  ).map(([value, label]) => ({ value, label: `${label} (${count(value)})` }));

  async function resendTo(item: InvitationItem) {
    setBusy(item.id);
    try {
      const result = await within15s(resend({ invitationId: item.id }));
      if (result.ok) {
        toast.success(
          item.state === "not-sent"
            ? `Invitation sent to ${item.email}.`
            : "Sent a new invitation. The old link no longer works.",
        );
      } else if (result.error === "invalid-input") {
        toast.error(
          result.fieldErrors.invitationId?.[0] ?? "Couldn't resend it.",
        );
      } else {
        throw new Error(result.error);
      }
    } catch {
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
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onSelect={() => void resendTo(item)}>
          Resend invitation
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setEditing(item)}>
          Change email
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const hasMore = (item: InvitationItem) =>
    item.state === "waiting" || item.state === "not-sent";

  const action = (item: InvitationItem): ReactNode => {
    if (item.state === "bouncing") {
      return (
        <Button size="small" onClick={() => setEditing(item)}>
          Fix email
        </Button>
      );
    }
    if (item.state === "expired" || item.state === "not-sent") {
      return (
        <Button
          size="small"
          busy={busy === item.id}
          onClick={() => void resendTo(item)}
        >
          Resend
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
      <ImportMenu add update={canUpdate} />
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
    <Page title="Membership" width="list" actions={invite}>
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
          </div>

          {shown.length === 0 ? (
            <p className="px-4 py-4 text-fg-muted">
              {NONE[show === "all" ? "not-accepted" : show]}
            </p>
          ) : (
            <>
              <ul className="lg:hidden">
                {shown.map((item) => (
                  <li
                    key={item.id}
                    id={`invitation-${item.id}`}
                    tabIndex={-1}
                    className="flex gap-2 border-border-muted px-4 py-3 not-first:border-t"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            TYPE.itemTitle,
                            "min-w-0 flex-1 truncate",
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
                          {item.sent}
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
  if (item.state === "waiting")
    return `Sent ${item.sent} · expires ${item.ends}`;
  if (item.state === "no-email") return item.sent;
  return item.ends;
}

function Th({ children }: { children: ReactNode }) {
  return (
    <th scope="col" className="px-4 py-2 font-semibold">
      {children}
    </th>
  );
}
