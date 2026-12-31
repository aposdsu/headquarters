"use client";

import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { toastRefusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import { cn, failedText, within15s } from "@/lib/utils";
import { PERMISSIONS } from "@/server/permissions/list";
import { GiveRole } from "../roles/give-role";
import { RemoveGrant } from "../roles/grants-table";
import { GrantSheet } from "../roles/roles-box";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { addOverride, removeOverride } from "./actions";
import { DetailBox } from "./box";

type Effect = "add" | "take-away";
export type Override = { id: string; permission: string; effect: Effect };
export type Reaching = {
  id: string;
  roleId: string;
  roleName: string;
  /** "Edit all calendars, Close events". */
  allows: string;
  /** "Group", "Position" or "Leads Service Team". */
  from: string;
};

const HEADINGS = [...new Set(PERMISSIONS.map((p) => p.heading))];
const labelOf = (name: string) =>
  PERMISSIONS.find((p) => p.name === name)?.label ?? name;

/**
 * What a position can do: the roles that reach it, then the permissions
 * changed for it alone, which only those who can change permissions edit.
 */
export function Permissions({
  positionId,
  positionName,
  canAssign,
  roles,
  overrides,
  hidden,
  editable,
  linkRoles,
}: {
  positionId: string;
  positionName: string;
  /** Whoever can assign roles gives them here and takes away the position's own. */
  canAssign: boolean;
  roles: Reaching[];
  overrides: Override[];
  /** Permissions that aren't offered. */
  hidden: readonly string[];
  editable: boolean;
  /** Whether a role opens its page. */
  linkRoles: boolean;
}) {
  const [open, setOpen] = useState(false);
  const desktop = useMedia(DESKTOP, false);
  const [removingGrant, setRemovingGrant] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Reaching | null>(null);
  const [permission, setPermission] = useState("");
  const [effect, setEffect] = useState<Effect>("add");
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setRefused(undefined);
    if (!permission) return setError("Choose a permission.");
    setSaving(true);
    const couldnt = "Couldn't save the change.";
    try {
      const result = await within15s(
        addOverride({ positionId, permission, effect }),
      );
      if (result.ok) setOpen(false);
      else if (result.error === "invalid-input") {
        const f: Record<string, string[] | undefined> = result.fieldErrors;
        setError(f.permission?.[0]);
        setRefused(f[""]?.[0] ?? f.effect?.[0]);
      } else setRefused(`${couldnt} Try again.`);
    } catch (e) {
      setRefused(failedText(e, couldnt));
    } finally {
      setSaving(false);
    }
  }

  async function undo(o: Override) {
    const couldnt = "Couldn't put the change back.";
    try {
      const result = await within15s(
        addOverride({ positionId, permission: o.permission, effect: o.effect }),
      );
      if (!result.ok) toastRefusal(result, `${couldnt} Try again.`);
    } catch (e) {
      toast.error(failedText(e, couldnt));
    }
  }

  async function remove(o: Override) {
    setRemoving(o.id);
    const couldnt = "Couldn't undo the change.";
    try {
      const result = await within15s(removeOverride({ overrideId: o.id }));
      if (result.ok) {
        toast.success(
          "Removed the change.",
          withUndo(() => void undo(o)),
        );
      } else toastRefusal(result, `${couldnt} Try again.`);
    } catch (e) {
      toast.error(failedText(e, couldnt));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <>
      <DetailBox
        title="Permissions"
        aside={
          editable && (
            <Button
              variant="invisible"
              size="small"
              onClick={() => {
                setPermission("");
                setEffect("add");
                setError(undefined);
                setRefused(undefined);
                setOpen(true);
              }}
            >
              Edit
            </Button>
          )
        }
      >
        <ul className="divide-y divide-border-muted">
          {roles.length === 0 && overrides.length === 0 && (
            <li className="px-4 py-3 text-fg-muted">None</li>
          )}
          {roles.map((r) => {
            const words = (
              <>
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className={cn(TYPE.itemTitle, "block")}>
                    {r.roleName}
                  </span>
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {r.allows}
                  </span>
                </span>
                <span className={cn("text-fg-muted", TYPE.small)}>
                  {r.from}
                </span>
              </>
            );
            const sheeted = canAssign && r.from === "Position" && !desktop;
            return (
              <li key={r.id} className="flex items-center">
                {sheeted ? (
                  <button
                    type="button"
                    onClick={() => setSheet(r)}
                    className="flex min-h-12 flex-1 items-center gap-3 px-4 py-2 text-left focus-inside hover:bg-control-hover"
                  >
                    {words}
                  </button>
                ) : linkRoles ? (
                  <Link
                    href={`/permissions/roles/${r.roleId}`}
                    prefetch={false}
                    className="flex min-h-12 items-center gap-3 px-4 py-2 focus-inside hover:bg-control-hover"
                  >
                    {words}
                  </Link>
                ) : (
                  <div className="flex min-h-12 items-center gap-3 px-4 py-2">
                    {words}
                  </div>
                )}
                {canAssign && r.from === "Position" && desktop && (
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Remove ${r.roleName} from ${positionName}`}
                    onClick={() => setRemovingGrant(r.id)}
                    className="mr-2"
                  >
                    <X aria-hidden className="text-fg-muted" />
                  </Button>
                )}
              </li>
            );
          })}
          {canAssign && (
            <li>
              <GiveRole
                recipient={{
                  kind: "position",
                  id: positionId,
                  name: positionName,
                }}
              >
                {(open) => (
                  <button
                    type="button"
                    onClick={open}
                    className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-link focus-inside hover:bg-control-hover"
                  >
                    <Plus aria-hidden className="size-4" />
                    <span className="flex-1">Assign a role</span>
                  </button>
                )}
              </GiveRole>
            </li>
          )}
          {overrides.map((o) => (
            <li key={o.id} className="flex min-h-12 items-center gap-3 px-4">
              <span className="min-w-0 flex-1">{labelOf(o.permission)}</span>
              <StatusLabel>
                {o.effect === "add" ? "Added" : "Removed"}
              </StatusLabel>
              {editable && (
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Undo the change to ${labelOf(o.permission)}`}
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
        </ul>
      </DetailBox>
      <GrantSheet
        grant={sheet}
        recipient={positionName}
        onClose={() => setSheet(null)}
        onRemove={(g) => {
          setSheet(null);
          setRemovingGrant(g.id);
        }}
      />
      <RemoveGrant
        grant={removingGrant ? { id: removingGrant, covers: null } : null}
        onClose={() => setRemovingGrant(null)}
      />

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title="Edit permissions"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="permissions-form"
                variant="primary"
                busy={saving}
              >
                Save
              </Button>
            </>
          }
        >
          <form
            id="permissions-form"
            noValidate
            onSubmit={submit}
            className="flex flex-col gap-4"
          >
            <Field id="edit-permission" label="Permission" error={error}>
              {(props) => (
                <select
                  {...props}
                  value={permission}
                  onChange={(e) => {
                    setPermission(e.target.value);
                    setError(undefined);
                  }}
                  className={fieldClass(error)}
                >
                  <option value="">Choose</option>
                  {HEADINGS.map((h) => (
                    <optgroup key={h} label={h}>
                      {PERMISSIONS.filter(
                        (p) => p.heading === h && !hidden.includes(p.name),
                      ).map((p) => (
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
              id="edit-effect"
              label="Change"
              below="Applies to later holders too."
            >
              {(props) => (
                <select
                  {...props}
                  value={effect}
                  onChange={(e) => setEffect(e.target.value as Effect)}
                  className={fieldClass()}
                >
                  <option value="add">Add</option>
                  <option value="take-away">Remove</option>
                </select>
              )}
            </Field>
            {refused && (
              <Flash variant="danger" className="whitespace-pre-line">
                {refused}
              </Flash>
            )}
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
