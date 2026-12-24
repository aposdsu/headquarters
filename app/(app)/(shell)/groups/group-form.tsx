"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { saidKeptFirst } from "@/lib/kept-first";
import { within15s } from "@/lib/utils";
import { newGroup, saveGroup } from "./actions";
import { Affected, plural } from "./parts";

// New group and Edit group: a dialog with the name and "This is the
// executive board". There's no field for putting a group inside another:
// groups don't nest. Making a group the executive board changes who's an
// officer, so it shows who stops and who starts before it saves.

export type BoardChange = { stop: string[]; start: string[] };

const failed = "Couldn't save the group. Try again.";

export function GroupForm({
  open,
  onOpenChange,
  group,
  change,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group being edited; none for New group. */
  group?: { id: string; name: string; isExecutiveBoard: boolean };
  /** Who stops and starts being an officer if this group becomes the executive board. */
  change: BoardChange;
}) {
  const router = useRouter();
  // A new id each time the form opens, so a double submit makes one group.
  const [id, setId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(group?.name ?? "");
  const [board, setBoard] = useState(group?.isExecutiveBoard ?? false);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  function reset(next: boolean) {
    if (!next) {
      setName(group?.name ?? "");
      setBoard(group?.isExecutiveBoard ?? false);
      setError(undefined);
      setConfirming(false);
      setId(crypto.randomUUID());
    }
    onOpenChange(next);
  }

  async function save() {
    setSaving(true);
    try {
      const result = await within15s(
        group
          ? saveGroup({ groupId: group.id, name, isExecutiveBoard: board })
          : newGroup({ id, name, isExecutiveBoard: board }),
      );
      if (result.ok) {
        // Placeholder copy, not yet worded by the designer.
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`/groups/${id}?edit=1`),
          })
        ) {
          toast.success(group ? "Saved." : "Group created.");
        }
        reset(false);
      } else if (result.error === "invalid-input") {
        setConfirming(false);
        setError(result.fieldErrors.name?.[0] ?? failed);
      } else {
        toast.error(failed);
      }
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give it a name.");
      return;
    }
    if (board && !group?.isExecutiveBoard) setConfirming(true);
    else void save();
  }

  const shown = name.trim() || "this group";
  const busy = (e: Event) => saving && e.preventDefault();

  return (
    <Dialog open={open} onOpenChange={reset}>
      {confirming ? (
        <DialogContent
          title={`Make ${shown} the executive board?`}
          // Closing here loses the form behind it.
          changed
          description="Officers are whoever holds an executive board position this term."
          onInteractOutside={busy}
          onEscapeKeyDown={busy}
          footer={
            <>
              <Button disabled={saving} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                busy={saving}
                onClick={() => void save()}
              >
                {saving ? "Saving…" : "Make it the executive board"}
              </Button>
            </>
          }
        >
          <Affected
            rows={[
              {
                label: `${plural(change.stop.length, "person", "people")} stop being officers`,
                names: change.stop,
              },
              {
                label: `${plural(change.start.length, "person", "people")} become officers`,
                names: change.start,
              },
            ]}
          />
        </DialogContent>
      ) : (
        <DialogContent
          title={group ? "Edit group" : "New group"}
          changed={
            name !== (group?.name ?? "") ||
            board !== (group?.isExecutiveBoard ?? false)
          }
          onInteractOutside={busy}
          onEscapeKeyDown={busy}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="group-form"
                variant="primary"
                busy={saving}
              >
                {saving ? "Saving…" : group ? "Save changes" : "Create group"}
              </Button>
            </>
          }
        >
          <form
            id="group-form"
            noValidate
            onSubmit={submit}
            className="flex flex-col gap-4"
          >
            <Field id="group-name" label="Name" error={error}>
              {(props) => (
                <input
                  {...props}
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClass(error)}
                />
              )}
            </Field>
            <CheckboxRow
              checked={board}
              onCheckedChange={setBoard}
              detail="Holders of its positions this term are officers. Only one group can be the executive board."
            >
              This is the executive board
            </CheckboxRow>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
