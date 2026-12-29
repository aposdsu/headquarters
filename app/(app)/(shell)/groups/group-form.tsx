"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { saidKeptFirst } from "@/lib/kept-first";
import { within15s } from "@/lib/utils";
import type { LeaderChoices } from "@/server/group-form";
import { newGroup, saveGroup } from "./actions";
import { boardRows, type BoardChange } from "./board-rows";
import { LeaderConfirm } from "./leader-confirm";
import { Affected } from "./parts";

// New group and Edit group: a dialog with the name, "This is the executive
// board" and "Led by". There's no field for putting a group inside another:
// groups don't nest. Making a group the executive board changes who's an
// officer, and changing who leads one changes who's in it, so each shows who
// is affected before it saves.

const failed = "Couldn't save the group. Try again.";

export function GroupForm({
  open,
  onOpenChange,
  group,
  change,
  leaders,
  term,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group being edited; none for New group. */
  group?: { id: string; name: string; isExecutiveBoard: boolean };
  /** What changes if this group becomes the executive board. */
  change: BoardChange;
  leaders: LeaderChoices;
  /** This term's name. */
  term: string | null;
}) {
  const router = useRouter();
  const saved = leaders.current ?? "";
  // A new id each time the form opens, so a double submit makes one group.
  const [id, setId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(group?.name ?? "");
  const [board, setBoard] = useState(group?.isExecutiveBoard ?? false);
  const [ledBy, setLedBy] = useState(saved);
  const [error, setError] = useState<string>();
  const [ledByError, setLedByError] = useState<string>();
  const [refused, setRefused] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"board" | "leader">();
  const [saving, setSaving] = useState(false);
  const { withCheck, question } = useAddressCheck();

  function reset(next: boolean) {
    if (!next) {
      setName(group?.name ?? "");
      setBoard(group?.isExecutiveBoard ?? false);
      setLedBy(saved);
      setError(undefined);
      setLedByError(undefined);
      setRefused(null);
      setConfirming(undefined);
      setId(crypto.randomUUID());
    }
    onOpenChange(next);
  }

  // The board has no leader, so its form has no such field.
  const canBeLed = !board && !group?.isExecutiveBoard;
  const leaderChanged = canBeLed && ledBy !== saved;

  async function save() {
    setSaving(true);
    setRefused(null);
    const leader = leaderChanged ? { ledByPositionId: ledBy || null } : {};
    try {
      const result = await withCheck((checked) =>
        within15s(
          group
            ? saveGroup(
                {
                  groupId: group.id,
                  name,
                  isExecutiveBoard: board,
                  ...leader,
                },
                checked,
              )
            : newGroup(
                { id, name, isExecutiveBoard: board, ...leader },
                checked,
              ),
        ),
      );
      if (!result) return setConfirming(undefined);
      if (result.ok) {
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
        setConfirming(undefined);
        const { name: nameError, ledByPositionId } = result.fieldErrors;
        setError(nameError?.[0]);
        setLedByError(ledByPositionId?.[0]);
        setRefused(refusalOf(result));
        if (!nameError && !ledByPositionId && !refusalOf(result)) {
          toast.error(failed);
        }
      } else {
        toast.error(failed);
      }
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  const moves = leaders.changes[ledBy];

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give it a name.");
      return;
    }
    if (board && !group?.isExecutiveBoard) setConfirming("board");
    else if (leaderChanged && moves && moves.start.length + moves.stop.length) {
      setConfirming("leader");
    } else void save();
  }

  const shown = name.trim() || "this group";
  const busy = (e: Event) => saving && e.preventDefault();
  const called = (positionId: string) =>
    leaders.options.find((o) => o.id === positionId)?.name ?? null;
  const noLeaderYet = !leaders.boardName
    ? "Mark a group as the executive board first. Then one of its positions can lead this group."
    : leaders.options.length === 0
      ? `${leaders.boardName} has no positions yet. Add one on its page, then it can lead this group.`
      : null;

  return (
    <Dialog open={open} onOpenChange={reset}>
      {question}
      {confirming === "board" ? (
        <DialogContent
          title={`Make ${shown} the executive board?`}
          // Closing here loses the form behind it.
          changed
          description="Officers are whoever holds an executive board position this term."
          onInteractOutside={busy}
          onEscapeKeyDown={busy}
          footer={
            <>
              <Button
                disabled={saving}
                onClick={() => setConfirming(undefined)}
              >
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
          <Affected rows={boardRows(change, shown)} />
        </DialogContent>
      ) : confirming === "leader" && moves ? (
        <LeaderConfirm
          group={shown}
          position={called(ledBy)}
          before={called(saved)}
          term={term}
          change={moves}
          roles={leaders.roles}
          saving={saving}
          onCancel={() => setConfirming(undefined)}
          onSave={() => void save()}
        />
      ) : (
        <DialogContent
          title={group ? "Edit group" : "New group"}
          changed={
            name !== (group?.name ?? "") ||
            board !== (group?.isExecutiveBoard ?? false) ||
            ledBy !== saved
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
            {canBeLed && (
              <Field
                id="group-led-by"
                label="Led by"
                hint={
                  noLeaderYet ??
                  "Whoever holds this position counts as part of the group, and gets what the group gets."
                }
                error={ledByError}
              >
                {(props) => (
                  <select
                    {...props}
                    disabled={noLeaderYet !== null}
                    value={noLeaderYet ? "" : ledBy}
                    onChange={(e) => {
                      setLedBy(e.target.value);
                      setLedByError(undefined);
                    }}
                    className={fieldClass(ledByError)}
                  >
                    <option value="">Nobody</option>
                    {leaders.options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </form>
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      )}
    </Dialog>
  );
}
