"use client";

import { useRouter } from "next/navigation";
import { startTransition, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { RefusalFlash, refusalOf, toastRefusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import { PERMISSIONS } from "@/server/permissions/list";
import { useOnLeave } from "@/lib/use-on-leave";
import { Affected, plural } from "../groups/parts";
import { FormButtons } from "../members/form-buttons";
import { newRole, removeRole, saveRole } from "./actions";
import { NeedsJavaScript } from "./parts";

// A role's form: its name and a checkbox per permission under HQ's headings.
// Saving a role that's granted asks first, since the change reaches everyone
// it covers.

const HEADINGS = [...new Set(PERMISSIONS.map((p) => p.heading))];
const LABEL = new Map<string, string>(
  PERMISSIONS.map((p) => [p.name, p.label]),
);

const HELP: Record<string, string> = {
  "edit-all-calendars":
    "Every calendar's events, and who edits each one, without being listed as an editor. Also approves or declines suggested events.",
  "suggest-events":
    "Their events wait in the Closing queue until an editor of the calendar approves them.",
  "download-csvs":
    "Every Download CSV in HQ, on top of the page's own permission.",
  "manage-the-store":
    "The store's items and orders. It doesn't show anyone's dues.",
};

type Errors = { name?: string; permissions?: string };

function check(name: string, chosen: string[]): Errors {
  const errors: Errors = {};
  if (!name.trim()) errors.name = "Give the role a name.";
  if (!chosen.length) errors.permissions = "Choose at least one permission.";
  return errors;
}

export type RoleFormRole = {
  id: string;
  name: string;
  permissions: string[];
  grantCount: number;
  /** People its grants cover, each counted once. */
  covers: number;
};

/** What an empty form holds, as the check before leaving compares it. */
const NOTHING = ["", []];

export const RoleForm = startsAfresh(OpenRoleForm);

function OpenRoleForm({
  role,
  hidden,
}: {
  role?: RoleFormRole;
  /** Permissions not to offer. A role that has one keeps it when saved. */
  hidden: readonly string[];
}) {
  const router = useRouter();
  const [name, setName] = useState(role?.name ?? "");
  const [chosen, setChosen] = useState<string[]>(role?.permissions ?? []);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [name.trim(), [...chosen].sort()],
    showsSaved: !!role,
    saving,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => setSaving(false));
  const [confirming, setConfirming] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const shown = (permissions: string[]) =>
    permissions.filter((p) => !hidden.includes(p));
  // One id for this form, so a double submit or a retry makes one role.
  const [id, setId] = useState(() => crypto.randomUUID());

  const change = (nextName: string, nextChosen: string[]) => {
    setName(nextName);
    setChosen(nextChosen);
    if (checked) setErrors(check(nextName, shown(nextChosen)));
  };
  const toggle = (permission: string, on: boolean) =>
    change(
      name,
      on ? [...chosen, permission] : chosen.filter((c) => c !== permission),
    );

  const adds = chosen.filter((p) => !role?.permissions.includes(p));
  const takes = (role?.permissions ?? []).filter((p) => !chosen.includes(p));

  const focusRefused = useRefusedField();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(name, shown(chosen));
    setChecked(true);
    setErrors(found);
    const first = firstWrong(found);
    if (first) return focusField(first);
    if (role && role.grantCount > 0) {
      setRefused(null);
      setConfirming(true);
    } else void save();
  }

  async function save() {
    setSaving(true);
    try {
      const input = { name, permissions: chosen };
      const result = await within15s(
        role
          ? saveRole({ roleId: role.id, ...input })
          : newRole({ id, ...input }),
      );
      if (result.ok) {
        setConfirming(false);
        // Placeholder copy, not yet worded by the designer.
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`/permissions/roles/${id}`),
          })
        ) {
          toast.success(role ? "Saved." : "Role created.");
        }
        leaving.saved(role ? undefined : NOTHING);
        // Gone back to after making one, it's empty, with a new id, for the next.
        startTransition(() => {
          if (!role) {
            setName("");
            setChosen([]);
            setChecked(false);
            setId(crypto.randomUUID());
          }
          router.push("/permissions");
        });
        return;
      }
      if (refusalOf(result)) {
        // The confirmation stays open to show it; without one, a toast does.
        if (confirming) setRefused(refusalOf(result));
        else toastRefusal(result, "");
      } else if (result.error === "invalid-input") {
        setConfirming(false);
        const found = {
          name: result.fieldErrors.name?.[0],
          permissions: result.fieldErrors.permissions?.[0],
        };
        setErrors(found);
        const first = firstWrong(found);
        if (first) focusRefused(first);
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error(
        role
          ? "Couldn't save the role. Try again."
          : "Couldn't create the role. Try again.",
      );
    }
    setSaving(false);
  }

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      {/* Placeholder copy, not yet worded by the designer. */}
      <NeedsJavaScript>
        Saving a role needs JavaScript. Turn it on in your browser to save it.
      </NeedsJavaScript>
      <div className="flex flex-col gap-6">
        <Field
          id="name"
          label="Name"
          hint="Such as Event organiser or Money team."
          error={errors.name}
        >
          {(props) => (
            <input
              {...props}
              value={name}
              onChange={(e) => change(e.target.value, chosen)}
              autoComplete="off"
              maxLength={80}
              className={fieldClass(errors.name)}
            />
          )}
        </Field>
        <fieldset
          id="permissions"
          aria-describedby={
            errors.permissions
              ? "permissions-count permissions-error"
              : "permissions-count"
          }
        >
          <legend className="font-semibold">Permissions</legend>
          <p
            id="permissions-count"
            className={cn("mt-1 text-fg-muted", TYPE.small)}
          >
            {shown(chosen).length} chosen
          </p>
          {errors.permissions && (
            <FieldError id="permissions-error">{errors.permissions}</FieldError>
          )}
          {HEADINGS.map((heading) => {
            const here = PERMISSIONS.filter(
              (p) => p.heading === heading && !hidden.includes(p.name),
            );
            return (
              <section key={heading} className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className={TYPE.sectionTitle}>{heading}</h2>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() =>
                      change(name, [
                        ...chosen,
                        ...here
                          .map((p) => p.name)
                          .filter((p) => !chosen.includes(p)),
                      ])
                    }
                  >
                    Choose all
                  </button>
                </div>
                <div className="mt-1 md:columns-[10rem_2] md:gap-4">
                  {here.map((p) => (
                    <CheckboxRow
                      key={p.name}
                      checked={chosen.includes(p.name)}
                      onCheckedChange={(on) => toggle(p.name, on)}
                      detail={HELP[p.name]}
                      className="break-inside-avoid"
                    >
                      {p.label}
                    </CheckboxRow>
                  ))}
                </div>
              </section>
            );
          })}
        </fieldset>
      </div>
      <FormButtons
        submit={role ? "Save changes" : "Create role"}
        busy={saving && !confirming}
        busyLabel={role ? "Saving…" : "Creating…"}
        onCancel={() => leaving.go("/permissions")}
      />
      {role && (
        <Dialog
          open={confirming}
          onOpenChange={(o) => !saving && setConfirming(o)}
        >
          <DialogContent
            title={`Save changes to ${role.name}?`}
            description={`It's granted ${plural(role.grantCount, "time")}, covering ${plural(role.covers, "person", "people")}. They get these changes on their next action.`}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  busy={saving}
                  onClick={() => void save()}
                >
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </>
            }
          >
            {(adds.length > 0 || takes.length > 0) && (
              <Affected
                rows={[
                  ...(adds.length ? [{ label: `Adds: ${names(adds)}` }] : []),
                  ...(takes.length
                    ? [{ label: `Takes away: ${names(takes)}` }]
                    : []),
                ]}
              />
            )}
            <RefusalFlash className="mt-3">{refused}</RefusalFlash>
          </DialogContent>
        </Dialog>
      )}
    </form>
  );
}

/** The first field on the form that's wrong. */
const firstWrong = (errors: Errors) =>
  (["name", "permissions"] as const).find((k) => errors[k]);

const names = (permissions: string[]) =>
  permissions.map((p) => LABEL.get(p) ?? p).join(", ");

/** "Delete role…", the last thing on a role's page, and its confirmation. */
export function DeleteRole({ role }: { role: RoleFormRole }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  function toggle(next: boolean) {
    setRefused(null);
    setOpen(next);
  }

  async function remove() {
    setSaving(true);
    setRefused(null);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't delete the role. Try again.";
    try {
      const result = await within15s(removeRole({ roleId: role.id }));
      if (result.ok || result.error === "not-found") {
        // Placeholder copy, not yet worded by the designer.
        toast.success("Role deleted.");
        setOpen(false);
        router.push("/permissions");
      } else if (refusalOf(result)) {
        setRefused(refusalOf(result));
      } else {
        toast.error(failed);
      }
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  const n = role.grantCount;
  const people = plural(role.covers, "person", "people");
  const description =
    n === 0
      ? // Placeholder copy, not yet worded by the designer.
        "It isn't granted to anyone, so nobody loses anything."
      : n === 1
        ? `Its 1 grant goes with it, and the ${people} it covers ${role.covers === 1 ? "loses" : "lose"} these permissions on their next action.`
        : `Its ${n} grants go with it, and the ${people} they cover ${role.covers === 1 ? "loses" : "lose"} these permissions on their next action.`;

  return (
    <>
      <Button variant="danger-outline" onClick={() => toggle(true)}>
        Delete role…
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && toggle(next)}>
        <DialogContent
          title={`Delete ${role.name}?`}
          description={description}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void remove()}
              >
                {saving ? "Deleting…" : "Delete role"}
              </Button>
            </>
          }
        >
          {refused && <RefusalFlash>{refused}</RefusalFlash>}
        </DialogContent>
      </Dialog>
    </>
  );
}
