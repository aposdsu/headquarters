"use client";

import { ChevronRight, Minus, Plus, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { PERMISSIONS } from "@/server/permissions/list";
import { addOverride, removeOverride } from "../../../actions";
import { Box, MutedRow, plural } from "../../../parts";

// A position's permissions: the roles that reach it, then its overrides,
// which add a permission to its holders or take one away whatever their
// roles give. Only people who can change permissions add or remove them.

type Effect = "add" | "take-away";

export type OverrideRow = {
  id: string;
  permission: string;
  effect: Effect;
  /** "Set by Diego Flores, Mar 2". */
  meta: string;
};

const HEADINGS = [...new Set(PERMISSIONS.map((p) => p.heading))];
const labelOf = (name: string) =>
  PERMISSIONS.find((p) => p.name === name)?.label ?? name;
const EFFECTS = [
  { value: "add", label: "Add it" },
  { value: "take-away", label: "Take it away" },
] as const;

/** An error toast: the last-admin refusal in its two lines, or `failed`. */
function refused(
  result: { error: string; fieldErrors?: Record<string, string[]> },
  failed: string,
) {
  toast.error(
    <span className="whitespace-pre-line">
      {result.fieldErrors?.[""]?.[0] ?? failed}
    </span>,
  );
}

export function PositionPermissions({
  positionId,
  positionName,
  holderCount,
  roles,
  overrides,
  givenBy,
  editable,
  linkRoles,
}: {
  positionId: string;
  positionName: string;
  /** This term's holders. */
  holderCount: number;
  /** Each grant that reaches the position this term. */
  roles: { id: string; roleId: string; roleName: string; meta: string }[];
  overrides: OverrideRow[];
  /** For each permission its roles give, whose grant gives it ("Executive Board"). */
  givenBy: Record<string, string>;
  /** Whether they can add and remove overrides here. */
  editable: boolean;
  /** Whether the From roles rows open the role's page. */
  linkRoles: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [permission, setPermission] = useState("");
  const [effect, setEffect] = useState<Effect | "">("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  function start() {
    setPermission("");
    setEffect("");
    setErrors({});
    setOpen(true);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({
      permission: permission ? undefined : "Choose a permission.",
      effect: effect ? undefined : "Choose whether it adds or takes away.",
    });
    if (!permission || !effect) return;
    setSaving(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't add the override. Try again.";
    try {
      const result = await within15s(
        addOverride({ positionId, permission, effect }),
      );
      if (result.ok) setOpen(false);
      else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          permission: f.permission?.[0],
          effect: f.effect?.[0],
          "": f[""]?.[0],
        });
      } else setErrors({ "": failed });
    } catch {
      setErrors({ "": failed });
    } finally {
      setSaving(false);
    }
  }

  /** Puts a removed override back, from the toast's Undo. */
  async function undo(o: OverrideRow, failed: string) {
    try {
      const result = await within15s(
        addOverride({ positionId, permission: o.permission, effect: o.effect }),
      );
      if (!result.ok) refused(result, failed);
    } catch {
      toast.error(failed);
    }
  }

  async function remove(o: OverrideRow) {
    setRemoving(o.id);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't remove the override. Try again.";
    try {
      const result = await within15s(removeOverride({ overrideId: o.id }));
      if (result.ok) {
        toast.success("Override removed.", {
          action: {
            label: "Undo",
            // Placeholder copy, not yet worded by the designer.
            onClick: () =>
              void undo(o, "Couldn't put the override back. Try again."),
          },
        });
      } else refused(result, failed);
    } catch {
      toast.error(failed);
    } finally {
      setRemoving(null);
    }
  }

  const label = permission ? labelOf(permission) : "";
  const action = label.charAt(0).toLowerCase() + label.slice(1);
  const holders = `${positionName}'s ${plural(holderCount, "holder")}`;
  const note =
    permission && effect
      ? effect === "add"
        ? `${holders} will be able to ${action}.`
        : `${holders} won't be able to ${action}${
            givenBy[permission]
              ? `, even though ${givenBy[permission]}'s role gives it`
              : ""
          }.`
      : null;

  const heading = (text: string) => (
    <li
      className={cn(
        "border-t border-border-muted bg-canvas-subtle px-4 py-1.5 font-semibold text-fg-muted first:border-0",
        TYPE.small,
      )}
    >
      {text}
    </li>
  );

  return (
    <>
      <Box title="What this position can do">
        {heading("From roles")}
        {roles.length === 0 && (
          <MutedRow>No roles reach this position.</MutedRow>
        )}
        {roles.map((r) => {
          const text = (
            <span className="min-w-0 flex-1">
              <span className={cn(TYPE.itemTitle, "block")}>{r.roleName}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {r.meta}
              </span>
            </span>
          );
          return (
            <li key={r.id} className="border-t border-border-muted">
              {linkRoles ? (
                <Link
                  href={`/permissions/roles/${r.roleId}`}
                  prefetch={false}
                  className="flex min-h-14 items-center gap-2 px-4 py-2 focus-inside hover:bg-control-hover"
                >
                  {text}
                  <ChevronRight aria-hidden className="size-4 text-fg-muted" />
                </Link>
              ) : (
                <div className="flex min-h-14 items-center px-4 py-2">
                  {text}
                </div>
              )}
            </li>
          );
        })}
        {heading("Overrides")}
        {overrides.length === 0 && <MutedRow>No overrides.</MutedRow>}
        {overrides.map((o) => (
          <li
            key={o.id}
            className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2"
          >
            <span className="min-w-0 flex-1">
              <span className={cn(TYPE.itemTitle, "block")}>
                {labelOf(o.permission)}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {o.meta}
              </span>
            </span>
            <StatusLabel>
              <span className="inline-flex items-center gap-1">
                {o.effect === "add" ? (
                  <Plus aria-hidden className="size-3" />
                ) : (
                  <Minus aria-hidden className="size-3" />
                )}
                {o.effect === "add" ? "Added" : "Taken away"}
              </span>
            </StatusLabel>
            {editable && (
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove override: ${labelOf(o.permission)}`}
                busy={removing === o.id}
                disabled={removing !== null}
                onClick={() => void remove(o)}
                className="-mr-2"
              >
                <X aria-hidden className="text-fg-muted" />
              </Button>
            )}
          </li>
        ))}
        {editable && (
          <li className="border-t border-border-muted">
            <button
              type="button"
              onClick={start}
              className="flex min-h-11 w-full items-center gap-2 px-4 text-link focus-inside hover:bg-control-hover"
            >
              <Plus aria-hidden className="size-4" />
              Add an override
            </button>
          </li>
        )}
      </Box>

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title="Add an override"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="override-form"
                variant="primary"
                busy={saving}
              >
                {saving ? "Adding…" : "Add override"}
              </Button>
            </>
          }
        >
          <form
            id="override-form"
            noValidate
            onSubmit={submit}
            className="flex flex-col gap-4"
          >
            <Field
              id="override-permission"
              label="Permission"
              error={errors.permission}
            >
              {(props) => (
                <select
                  {...props}
                  value={permission}
                  onChange={(e) => setPermission(e.target.value)}
                  className={fieldClass(errors.permission)}
                >
                  {/* Placeholder copy, not yet worded by the designer. */}
                  <option value="">Choose a permission</option>
                  {HEADINGS.map((h) => (
                    <optgroup key={h} label={h}>
                      {PERMISSIONS.filter((p) => p.heading === h).map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
            </Field>
            <Field
              id="override-effect"
              label="What it does"
              error={errors.effect}
            >
              {(props) => (
                <SegmentedControl
                  {...props}
                  label="What it does"
                  value={effect}
                  options={EFFECTS}
                  onChange={setEffect}
                />
              )}
            </Field>
            {note && <p className={cn("text-fg-muted", TYPE.small)}>{note}</p>}
            {errors[""] && (
              <Flash variant="danger" className="whitespace-pre-line">
                {errors[""]}
              </Flash>
            )}
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
