"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { PickOne } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, failedText, within15s } from "@/lib/utils";
import { plural } from "../groups/parts";
import { newGrant } from "../permissions/actions";
import {
  readGiveRoleOptions,
  type GiveRoleChoice,
  type GiveRoleOptions,
} from "./actions";

// Assign a role: one dialog (a sheet on phones) wherever it's offered, with the
// recipient chosen already where the page knows it.

type Kind = GiveRoleChoice["kind"];
export type Recipient = { kind: Kind; id: string; name: string };

const FIELD: Record<Kind, string> = {
  group: "groupId",
  position: "positionId",
  "account-type": "accountTypeId",
  member: "memberId",
};
const KIND_NAME: Record<Kind, string> = {
  group: "Group",
  position: "Position",
  "account-type": "Account type",
  member: "Member",
};

// Past this many, the line stops at the first five.
const SHOWN = 5;

export function GiveRole({
  recipient,
  roleId,
  children,
}: {
  /** Who it's for, when the page knows. */
  recipient?: Recipient;
  /** A role chosen already. */
  roleId?: string;
  /** What opens the dialog. */
  children: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(() => setOpen(true))}
      <GiveRoleDialog
        recipient={recipient}
        roleId={roleId}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

/** The dialog alone, for a page that opens it from a menu. */
export function GiveRoleDialog({
  recipient,
  roleId,
  open,
  onOpenChange: setOpen,
}: {
  recipient?: Recipient;
  roleId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [options, setOptions] = useState<GiveRoleOptions | null>(null);
  const [role, setRole] = useState(roleId ?? "");
  const [holder, setHolder] = useState<string | null>(
    recipient ? `${recipient.kind}:${recipient.id}` : null,
  );
  const [termId, setTermId] = useState("");
  const [errors, setErrors] = useState<{ roleId?: string; holder?: string }>(
    {},
  );
  const [refused, setRefused] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { withCheck, question } = useAddressCheck();

  // A fresh start each time it opens, adjusted while rendering.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setRole(roleId ?? "");
      setHolder(recipient ? `${recipient.kind}:${recipient.id}` : null);
      setErrors({});
      setRefused(undefined);
    }
  }
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || options) return;
    let current = true;
    within15s(readGiveRoleOptions())
      .then((read) => {
        if (!current) return;
        if (!read) return setLoadFailed(true);
        setOptions(read);
        setTermId(read.termId);
      })
      .catch(() => current && setLoadFailed(true));
    return () => {
      current = false;
    };
  }, [open, options, attempt]);

  const chosenRole = options?.roles.find((r) => r.id === role);
  const choice: GiveRoleChoice | undefined =
    options?.choices.find((c) => `${c.kind}:${c.id}` === holder) ??
    (recipient ? { ...recipient, initials: "" } : undefined);
  const counts = options?.reach[termId] ?? {};
  const covers = (c: GiveRoleChoice) =>
    c.kind === "member" ? 1 : (counts[`${c.kind}:${c.id}`] ?? 0);

  async function save() {
    if (busy || !options) return;
    const found = {
      roleId: role ? undefined : "Choose a role.",
      holder: choice ? undefined : "Choose who gets it.",
    };
    setErrors(found);
    if (found.roleId || found.holder || !choice) return;
    setBusy(true);
    setRefused(undefined);
    try {
      const result = await withCheck((checked) =>
        within15s(
          newGrant(
            { roleId: role, termId, [FIELD[choice.kind]]: choice.id },
            checked,
          ),
        ),
      );
      if (!result) return setBusy(false);
      if (result.ok) {
        const termName = options.terms.find((t) => t.id === termId)?.name;
        toast.success(
          `Assigned ${chosenRole?.name} to ${choice.called ?? choice.name} for ${termName}.`,
        );
        setOpen(false);
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({ roleId: f.roleId?.[0], holder: f.holder?.[0] });
        setRefused(f[""]?.[0] ?? f.termId?.[0]);
      } else if (result.error === "forbidden") {
        setRefused(
          "Only someone who can assign roles can do this.\nAsk an admin to do it.",
        );
      } else {
        setRefused("Couldn't assign the role. Try again.");
      }
    } catch (error) {
      setRefused(failedText(error, "Couldn't assign the role."));
    }
    setBusy(false);
  }

  const title = recipient
    ? `Assign a role to ${recipient.name}`
    : roleId
      ? "Assign this role"
      : "Assign a role";

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent
          title={title}
          onInteractOutside={(e) => busy && e.preventDefault()}
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={busy}
                disabled={!options}
                onClick={() => void save()}
              >
                {busy ? "Assigning…" : "Assign"}
              </Button>
            </>
          }
        >
          {!options && !loadFailed && (
            <p className={cn("text-fg-muted", TYPE.small)}>Loading…</p>
          )}
          {!options && loadFailed && (
            <>
              <Flash variant="danger">
                Couldn&apos;t load the roles. Try again.
              </Flash>
              <Button
                className="mt-3"
                onClick={() => {
                  setLoadFailed(false);
                  setAttempt((n) => n + 1);
                }}
              >
                Try again
              </Button>
            </>
          )}
          {options && (
            <div className="flex flex-col gap-4">
              <Field
                id="give-role"
                label="Role"
                error={errors.roleId}
                below={
                  chosenRole?.allows.length ? (
                    chosenRole.allows.length <= SHOWN + 1 ? (
                      chosenRole.allows.join(", ")
                    ) : (
                      <>
                        {chosenRole.allows.slice(0, SHOWN).join(", ")},{" "}
                        <Link
                          href={`/permissions/roles/${chosenRole.id}`}
                          className="text-link underline"
                        >
                          and {chosenRole.allows.length - SHOWN} more
                        </Link>
                      </>
                    )
                  ) : undefined
                }
              >
                {(props) => (
                  <select
                    {...props}
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className={fieldClass(errors.roleId)}
                  >
                    <option value="">Choose a role</option>
                    {options.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {recipient ? (
                <p>
                  <span className={TYPE.itemTitle}>{recipient.name}</span>{" "}
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    {KIND_NAME[recipient.kind]}: {recipient.name}
                  </span>
                </p>
              ) : (
                <Field id="give-holder" label="Recipient" error={errors.holder}>
                  {(props) => (
                    <PickOne
                      id={props.id}
                      describedBy={props["aria-describedby"]}
                      items={options.choices.map((c) => ({
                        id: `${c.kind}:${c.id}`,
                        kind: c.kind,
                        name: c.name,
                        called: c.called,
                        initials: c.initials,
                        detail:
                          c.kind === "member"
                            ? (c.detail ?? "")
                            : c.kind === "position"
                              ? `${c.groupName} · ${plural(covers(c), "holder")}`
                              : plural(covers(c), "member"),
                      }))}
                      value={holder}
                      onChange={(next) => {
                        setHolder(next);
                        setErrors((e) => ({ ...e, holder: undefined }));
                      }}
                      label="Recipient"
                      title="Recipient"
                      placeholder="Search people, groups and positions"
                      noMatch={(s) => `No one matches "${s}".`}
                      error={errors.holder}
                    />
                  )}
                </Field>
              )}
              {choice && (
                <p className={cn("text-fg-muted", TYPE.small)}>
                  Covers {plural(covers(choice), "member")}
                </p>
              )}
              <Field
                id="give-term"
                label="Term"
                hint="The assignment ends with the term."
              >
                {(props) => (
                  <select
                    {...props}
                    value={termId}
                    onChange={(e) => setTermId(e.target.value)}
                    className={fieldClass()}
                  >
                    {options.terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
          )}
          {question}
          {refused && (
            <Flash variant="danger" className="mt-4 whitespace-pre-line">
              {refused}
            </Flash>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
