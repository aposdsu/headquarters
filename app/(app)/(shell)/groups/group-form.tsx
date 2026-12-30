"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { saidKeptFirst } from "@/lib/kept-first";
import { failedText, within15s } from "@/lib/utils";
import { newGroup, saveGroup } from "./actions";
import { Affected, plural } from "./parts";

// New group and Edit group: the name, who leads it and "Executive board".
// Making a group the executive board, or changing who leads one, says who it
// changes before it saves. There's no field for putting a group inside
// another: groups don't nest.

/** Who would start and stop being part of a group under a leader. */
export type Leader = {
  /** The position, or "" for nobody. */
  id: string;
  name: string;
  starts: string[];
  stops: string[];
};

export type GroupFormData = {
  /** The executive board as it is. */
  board: { id: string; name: string } | null;
  /** Who stops and starts being an officer if this group becomes the board. */
  change: { stop: string[]; start: string[]; unled: number };
  /** "Not assigned" first, then the executive board's positions. */
  leaders: Leader[];
};

const some = (names: string[]) =>
  names.length > 3
    ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
    : names.join(", ");

/** The rows the question about a new executive board shows. */
function boardRows({ stop, start, unled }: GroupFormData["change"]) {
  return [
    {
      key: "stop",
      label:
        stop.length === 1
          ? "1 member stops being an officer"
          : `${stop.length} members no longer officers`,
      note: some(stop),
    },
    {
      key: "start",
      label: plural(
        start.length,
        "member becomes an officer",
        "members become officers",
      ),
      note: some(start),
    },
    ...(unled
      ? [
          {
            key: "unled",
            label: plural(
              unled,
              "group no longer led by anyone",
              "groups no longer led by anyone",
            ),
          },
        ]
      : []),
  ];
}

export function GroupForm({
  open,
  onOpenChange,
  group,
  data,
  startBoard = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group being edited; none for New group. */
  group?: {
    id: string;
    name: string;
    executive: boolean;
    ledBy: string | null;
  };
  data: GroupFormData;
  /** Opened from "Choose a group", with "Executive board" ticked. */
  startBoard?: boolean;
}) {
  const router = useRouter();
  // A new id each time the form opens, so a double submit makes one group.
  const [id, setId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(group?.name ?? "");
  const [board, setBoard] = useState(startBoard || !!group?.executive);
  const [leader, setLeader] = useState(group?.ledBy ?? "");
  const [past, setPast] = useState(false);
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState<string | null>(null);
  const [asking, setAsking] = useState<"board" | "leader" | null>(null);
  const [saving, setSaving] = useState(false);

  function reset(next: boolean) {
    if (!next) {
      setName(group?.name ?? "");
      setBoard(!!group?.executive);
      setLeader(group?.ledBy ?? "");
      setPast(false);
      setError(undefined);
      setRefused(null);
      setAsking(null);
      setId(crypto.randomUUID());
    }
    onOpenChange(next);
  }

  const onBoard = !!group?.executive;
  const makesBoard = board && !onBoard;
  const newLeader = !board && leader !== (group?.ledBy ?? "");
  const chosen = data.leaders.find((l) => l.id === leader);
  const rename = !!group && name.trim() !== group.name;

  async function save() {
    setSaving(true);
    setRefused(null);
    const couldnt = "Couldn't save the group.";
    const ledBy = newLeader ? { ledByPositionId: leader || null } : {};
    try {
      const result = await within15s(
        group
          ? saveGroup({
              groupId: group.id,
              ...(rename && { name }),
              ...(rename && past && { alsoPastTerms: true }),
              ...(board !== onBoard && { isExecutiveBoard: board }),
              ...ledBy,
            })
          : newGroup({ id, name, isExecutiveBoard: board, ...ledBy }),
      );
      if (result.ok) {
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`/groups?group=${id}&edit=1`),
          })
        ) {
          toast.success(group ? "Saved." : "Group created.");
        }
        reset(false);
      } else if (result.error === "invalid-input") {
        const f: Record<string, string[] | undefined> = result.fieldErrors;
        setAsking(null);
        setError(f.name?.[0]);
        setRefused(refusalOf(result) ?? f.ledByPositionId?.[0] ?? null);
      } else setRefused(`${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter a name.");
    if (makesBoard) setAsking("board");
    else if (
      group &&
      newLeader &&
      (chosen?.starts.length || chosen?.stops.length)
    ) {
      setAsking("leader");
    } else void save();
  }

  const shown = name.trim() || "this group";
  const busy = (e: Event) => saving && e.preventDefault();

  return (
    <Dialog open={open} onOpenChange={reset}>
      {asking ? (
        <DialogContent
          title={
            asking === "board"
              ? `Make ${shown} the executive board?`
              : `Change who leads ${shown}?`
          }
          // Closing here loses the form behind it.
          changed
          onInteractOutside={busy}
          onEscapeKeyDown={busy}
          footer={
            <>
              <Button disabled={saving} onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                variant={asking === "board" ? "danger" : "primary"}
                busy={saving}
                onClick={() => void save()}
              >
                Save
              </Button>
            </>
          }
        >
          <Affected
            rows={
              asking === "board"
                ? boardRows(data.change)
                : [
                    ...chosen!.starts.map((n) => ({
                      key: n,
                      label: n,
                      note: "Gets the group's permissions.",
                    })),
                    ...chosen!.stops.map((n) => ({
                      key: n,
                      label: n,
                      note: "Loses the group's permissions.",
                    })),
                  ]
            }
          />
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      ) : (
        <DialogContent
          title={group ? "Edit group" : "New group"}
          changed={
            name !== (group?.name ?? "") ||
            board !== onBoard ||
            leader !== (group?.ledBy ?? "")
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
                {group ? "Save" : "Create"}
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
            <Field
              id="group-name"
              label="Name"
              error={error}
              below={group && "Past terms keep the old name."}
            >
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
            {group && (
              <CheckboxRow
                checked={past}
                onCheckedChange={setPast}
                detail="For spelling corrections."
              >
                Also change past terms
              </CheckboxRow>
            )}
            {!board && (
              <Field
                id="group-leader"
                label="Led by"
                below={
                  !data.board
                    ? "Requires an executive board."
                    : data.leaders.length < 2
                      ? "The executive board has no positions."
                      : "Gets the group's permissions."
                }
              >
                {(props) => (
                  <select
                    {...props}
                    value={leader}
                    disabled={data.leaders.length < 2}
                    onChange={(e) => setLeader(e.target.value)}
                    className={fieldClass()}
                  >
                    {data.leaders.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            {!onBoard && (
              <CheckboxRow
                checked={board}
                onCheckedChange={setBoard}
                detail={
                  data.board
                    ? `Holders are officers. Replaces ${data.board.name}.`
                    : "Holders are officers."
                }
              >
                Executive board
              </CheckboxRow>
            )}
            <RefusalFlash>{refused}</RefusalFlash>
          </form>
        </DialogContent>
      )}
    </Dialog>
  );
}
