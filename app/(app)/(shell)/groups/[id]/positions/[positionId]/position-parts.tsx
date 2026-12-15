"use client";

import { Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  MemberSearch,
  PickerFooter,
  type PickableMember,
} from "@/components/member-picker";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import {
  addPositionHolders,
  removePosition,
  removePositionHolder,
  renameOnePosition,
} from "../../../actions";
import { Affected, Box, MutedRow, plural, sideButton } from "../../../parts";

// A position's page: a term's holders (remove one, add several; next term's
// are shown read only), Rename and Delete position.

type Holder = { id: string; name: string; initials: string; also?: string };

export function Holders({
  positionId,
  positionName,
  term,
  aside,
  holders,
  members,
  editable = true,
}: {
  positionId: string;
  positionName: string;
  term: { id: string; name: string };
  /** "Jan 20 to May 22" or "From Aug 24". */
  aside: string;
  holders: Holder[];
  /** Who can be added: everyone with an HQ account. */
  members: PickableMember[];
  /** False for next term's holders, which are set on Assign positions. */
  editable?: boolean;
}) {
  const [removing, setRemoving] = useState<Holder | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const held = new Set(holders.map((h) => h.id));
  const addable = members.filter((m) => !held.has(m.id));

  async function remove(h: Holder) {
    setSaving(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't remove them. Try again.";
    try {
      const result = await within15s(
        removePositionHolder({ positionId, termId: term.id, memberId: h.id }),
      );
      if (result.ok) {
        // Placeholder copy, not yet worded by the designer.
        toast.success("Removed.");
        setRemoving(null);
      } else toast.error(failed);
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  async function add() {
    setSaving(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't add them. Try again.";
    try {
      const result = await within15s(
        addPositionHolders({ positionId, termId: term.id, memberIds: chosen }),
      );
      if (result.ok) {
        // Placeholder copy, not yet worded by the designer.
        toast.success("Added.");
        setAdding(false);
        setChosen([]);
      } else toast.error(failed);
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Box title={`${term.name} holders`} count={holders.length} aside={aside}>
        {holders.length === 0 && (
          <MutedRow>No one holds this position in {term.name}.</MutedRow>
        )}
        {holders.map((h) => (
          <li
            key={h.id}
            className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
          >
            <MemberAvatar initials={h.initials} size={32} />
            <span className="min-w-0 flex-1">
              <span className={cn(TYPE.itemTitle, "block truncate")}>
                {h.name}
              </span>
              {h.also && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {h.also}
                </span>
              )}
            </span>
            {editable && (
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove ${h.name}`}
                onClick={() => setRemoving(h)}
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
              onClick={() => setAdding(true)}
              className="flex min-h-11 w-full items-center gap-2 px-4 text-link hover:bg-control-hover"
            >
              <Plus aria-hidden className="size-4" />
              Add holders
            </button>
          </li>
        )}
      </Box>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => !open && !saving && setRemoving(null)}
      >
        {removing && (
          <DialogContent
            title={`Remove ${removing.name} from ${positionName}?`}
            description={`They lose what ${positionName} gives them now. Past records keep that they held it in ${term.name}.`}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  onClick={() => void remove(removing)}
                >
                  {saving ? "Removing…" : "Remove"}
                </Button>
              </>
            }
          />
        )}
      </Dialog>

      <Dialog
        open={adding}
        onOpenChange={(open) => {
          if (saving) return;
          setAdding(open);
          if (!open) setChosen([]);
        }}
      >
        <DialogContent
          title={`Add holders for ${term.name}`}
          className="h-[90dvh] md:h-[min(560px,90dvh)]"
          footer={
            <PickerFooter count={chosen.length}>
              <DialogClose asChild>
                <Button disabled={saving} className="max-md:hidden">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                disabled={chosen.length === 0}
                onClick={() => void add()}
              >
                Add {plural(chosen.length, "holder")}
              </Button>
            </PickerFooter>
          }
        >
          <MemberSearch
            members={addable}
            chosen={chosen}
            onToggle={(id) =>
              setChosen((c) =>
                c.includes(id) ? c.filter((x) => x !== id) : [...c, id],
              )
            }
            label={`Add holders for ${term.name}`}
            noMatchHint="Someone new joins through Membership first."
            autoFocus
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RenamePosition({
  position,
}: {
  position: { id: string; name: string };
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(position.name);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the position a name.");
      return;
    }
    setSaving(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't rename the position. Try again.";
    try {
      const result = await within15s(
        renameOnePosition({ positionId: position.id, name }),
      );
      if (result.ok) {
        toast.success("Renamed.");
        setOpen(false);
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.name?.[0] ?? failed);
      } else toast.error(failed);
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        className={sideButton}
        onClick={() => {
          setName(position.name);
          setError(undefined);
          setOpen(true);
        }}
      >
        <Pencil aria-hidden />
        Rename
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title="Rename position"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="rename-form"
                variant="primary"
                busy={saving}
              >
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          }
        >
          <form id="rename-form" noValidate onSubmit={submit}>
            <Field
              id="rename-name"
              label="Name"
              error={error}
              below="Its holders, grants and history stay with it."
            >
              {(props) => (
                <input
                  {...props}
                  value={name}
                  maxLength={80}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClass(error)}
                />
              )}
            </Field>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DeletePosition({
  position,
  groupId,
  holders,
  grants,
}: {
  position: { id: string; name: string };
  groupId: string;
  /** Who holds it this term or later, by name. */
  holders: string[];
  /** The roles granted to it, by name. */
  grants: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  async function remove() {
    setSaving(true);
    // Placeholder copy, not yet worded by the designer.
    const failed = "Couldn't delete the position. Try again.";
    try {
      const result = await within15s(
        removePosition({ positionId: position.id }),
      );
      if (result.ok) {
        // Placeholder copy, not yet worded by the designer.
        toast.success("Position deleted.");
        setOpen(false);
        router.push(`/groups/${groupId}`);
      } else toast.error(failed);
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  const listed = (n: number, one: string, names: string[]) =>
    n ? `${plural(n, one)}: ${names.join(", ")}` : plural(n, one);

  return (
    <>
      <Button variant="danger-outline" onClick={() => setOpen(true)}>
        Delete position…
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title={`Delete ${position.name}?`}
          description={`Its holders lose what ${position.name} gives them now, and its grants go. Past terms' records keep the position.`}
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
                {saving ? "Deleting…" : "Delete position"}
              </Button>
            </>
          }
        >
          <Affected
            rows={[
              { label: listed(holders.length, "holder", holders) },
              { label: listed(grants.length, "grant", grants) },
            ]}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
