"use client";

import { FolderInput, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { withUndo } from "@/components/ui/undo";
import { failedText, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import {
  disableOnePosition,
  disableQuestion,
  enableOnePosition,
  moveOnePosition,
  moveQuestion,
  removePosition,
  renameOnePosition,
  undoOneChange,
} from "./actions";
import { Affected } from "./parts";
import { listed } from "./words";

type Position = { id: string; name: string };
type Impact = Extract<
  Awaited<ReturnType<typeof disableQuestion>>,
  { ok: true }
>["data"];
type MoveImpact = Extract<
  Awaited<ReturnType<typeof moveQuestion>>,
  { ok: true }
>["data"];
type Refused = Extract<ActionResult<unknown>, { error: "invalid-input" }>;

const fieldError = (result: Refused, field: string) =>
  (result.fieldErrors as Record<string, string[] | undefined>)[field]?.[0];

/** Undo, while the server still takes it. */
const undoing = (position: Position, undoUntil: unknown) =>
  undoUntil
    ? withUndo(async () => {
        const couldnt = "Couldn't undo.";
        try {
          const result = await within15s(
            undoOneChange({ positionId: position.id }),
          );
          if (!result.ok) {
            toast.error(refusalOf(result) ?? `${couldnt} Try again.`);
          }
        } catch (error) {
          toast.error(failedText(error, couldnt));
        }
      })
    : undefined;

/** Rename, Move, and Disable or Delete. */
export function PositionButtons({
  position,
  groupName,
  groups,
  everHeld,
}: {
  position: Position;
  groupName: string;
  /** The groups it can move to. */
  groups: { id: string; name: string }[];
  /** Someone is on record, so it's disabled and never deleted. */
  everHeld: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Rename position={position} />
      <Move position={position} groupName={groupName} groups={groups} />
      {everHeld ? (
        <Disable position={position} />
      ) : (
        <Delete position={position} />
      )}
    </div>
  );
}

function Rename({ position }: { position: Position }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(position.name);
  const [past, setPast] = useState(false);
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter a name.");
    setSaving(true);
    setRefused(null);
    const couldnt = "Couldn't rename the position.";
    try {
      const result = await within15s(
        renameOnePosition({
          positionId: position.id,
          name,
          ...(past && { alsoPastTerms: true }),
        }),
      );
      if (result.ok) {
        toast.success("Renamed.");
        setOpen(false);
      } else if (result.error === "invalid-input") {
        setError(fieldError(result, "name"));
        setRefused(refusalOf(result));
      } else setRefused(`${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        onClick={() => {
          setName(position.name);
          setPast(false);
          setError(undefined);
          setRefused(null);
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
                Save
              </Button>
            </>
          }
        >
          <form
            id="rename-form"
            noValidate
            onSubmit={submit}
            className="flex flex-col gap-4"
          >
            <Field
              id="rename-name"
              label="Name"
              error={error}
              below="Past terms keep the old name."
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
            <CheckboxRow
              checked={past}
              onCheckedChange={setPast}
              detail="For spelling corrections."
            >
              Also change past terms
            </CheckboxRow>
            <RefusalFlash>{refused}</RefusalFlash>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Move({
  position,
  groupName,
  groups,
}: {
  position: Position;
  groupName: string;
  groups: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [groupId, setGroupId] = useState("");
  const [impact, setImpact] = useState<MoveImpact | null>(null);
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const to = groups.find((g) => g.id === groupId);
    if (!to) return setError("Choose a group.");
    setSaving(true);
    setRefused(null);
    const couldnt = "Couldn't move the position.";
    const input = { positionId: position.id, groupId };
    try {
      if (!impact) {
        const asked = await within15s(moveQuestion(input), { read: true });
        if (!asked.ok) return setRefused(`${couldnt} Try again.`);
        if (asked.data.people.length || asked.data.groups.length) {
          return setImpact(asked.data);
        }
      }
      const result = await within15s(moveOnePosition(input));
      if (result.ok) {
        toast.success(
          `Moved to ${to.name}.`,
          undoing(position, result.data.undoUntil),
        );
        setOpen(false);
      } else if (result.error === "invalid-input") {
        setError(fieldError(result, "groupId"));
        setRefused(refusalOf(result));
      } else setRefused(`${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  const rows = impact
    ? [
        ...impact.people.map((p) => ({
          key: p.id,
          label: p.name,
          note: [
            p.officer === "starts" && "Becomes an officer.",
            p.officer === "stops" && "No longer an officer.",
            p.gets.length && `Gets permissions: ${listed(p.gets)}.`,
            p.loses.length && `Loses permissions: ${listed(p.loses)}.`,
          ]
            .filter(Boolean)
            .join(" "),
        })),
        ...impact.groups.map((g) => ({
          key: g,
          label: g,
          note: "No longer led by anyone.",
        })),
      ]
    : [];

  return (
    <>
      <Button
        onClick={() => {
          setGroupId(groups[0]?.id ?? "");
          setImpact(null);
          setError(undefined);
          setRefused(null);
          setOpen(true);
        }}
      >
        <FolderInput aria-hidden />
        Move
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title={`Move ${position.name}`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="move-form"
                variant="primary"
                busy={saving}
                disabled={!groups.length}
              >
                Move
              </Button>
            </>
          }
        >
          <form id="move-form" noValidate onSubmit={submit}>
            <Field
              id="move-group"
              label="Group"
              error={error}
              below={`Past terms stay in ${groupName}.`}
            >
              {(props) => (
                <select
                  {...props}
                  value={groupId}
                  onChange={(e) => {
                    setGroupId(e.target.value);
                    setImpact(null);
                    setError(undefined);
                  }}
                  className={fieldClass(error)}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {rows.length > 0 && <Affected rows={rows} />}
            <RefusalFlash className="mt-3">{refused}</RefusalFlash>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Disable({ position }: { position: Position }) {
  const [impact, setImpact] = useState<Impact | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const couldnt = `Couldn't disable ${position.name}.`;

  async function disable(holderIds: string[]) {
    const result = await within15s(
      disableOnePosition({ positionId: position.id, holderIds }),
    );
    if (result.ok) {
      setImpact(null);
      toast.success(
        `Disabled ${position.name}.`,
        undoing(position, result.data.undoUntil),
      );
    } else {
      const why = refusalOf(result) ?? `${couldnt} Try again.`;
      if (impact) setRefused(why);
      else toast.error(why);
    }
  }

  async function run(work: () => Promise<void>) {
    setSaving(true);
    setRefused(null);
    try {
      await work();
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  /** Asks when someone holds it this term or next, and otherwise just does it. */
  const start = () =>
    run(async () => {
      const asked = await within15s(
        disableQuestion({ positionId: position.id }),
        { read: true },
      );
      if (!asked.ok) return void toast.error(`${couldnt} Try again.`);
      if (asked.data.holderIds.length) setImpact(asked.data);
      else await disable([]);
    });

  const holding = impact?.people.map((p) => p.name) ?? [];
  const rows = impact
    ? [
        ...impact.people.map((p) => ({
          key: p.id,
          label: p.name,
          note: [
            p.officer === "stops" && "No longer an officer.",
            p.loses.length && `Loses permissions: ${p.loses.join(", ")}.`,
          ]
            .filter(Boolean)
            .join(" "),
        })),
        ...impact.later.map((p) => ({
          key: `${p.id} ${p.termName}`,
          label: p.name,
          note: `Removed from ${p.termName}.`,
        })),
        ...impact.groups.map((g) => ({
          key: g,
          label: g,
          note: "No longer led by anyone.",
        })),
        ...(impact.accountEmail
          ? [
              {
                key: "account",
                label: impact.accountEmail,
                note: holding.length
                  ? `Change its password. ${listed(holding)} can still sign in.`
                  : "Change its password.",
              },
            ]
          : []),
        ...(
          [
            ["Treasurer", impact.treasurer],
            ["President", impact.president],
          ] as const
        ).flatMap(([name, is]) =>
          is
            ? [
                {
                  key: name,
                  label: `${name} in Settings`,
                  note: "Not set until another position is chosen.",
                },
              ]
            : [],
        ),
      ]
    : [];

  return (
    <>
      <Button
        variant="danger-outline"
        busy={saving && !impact}
        onClick={() => void start()}
      >
        Disable
      </Button>
      <Dialog
        open={impact !== null}
        onOpenChange={(open) => !open && !saving && setImpact(null)}
      >
        {impact && (
          <DialogContent
            title={`Disable ${position.name}?`}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  onClick={() => void run(() => disable(impact.holderIds))}
                >
                  Disable
                </Button>
              </>
            }
          >
            <Affected rows={rows} />
            <RefusalFlash className="mt-3">{refused}</RefusalFlash>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function Delete({ position }: { position: Position }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  async function remove() {
    setSaving(true);
    setRefused(null);
    const couldnt = `Couldn't delete ${position.name}.`;
    try {
      const result = await within15s(
        removePosition({ positionId: position.id }),
      );
      if (result.ok) {
        toast.success(`Deleted ${position.name}.`);
        setOpen(false);
        router.push("/groups", { scroll: false });
      } else setRefused(refusalOf(result) ?? `${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        variant="danger-outline"
        onClick={() => {
          setRefused(null);
          setOpen(true);
        }}
      >
        Delete
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title={`Delete ${position.name}?`}
          footerWeight="equal"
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
                Delete
              </Button>
            </>
          }
        >
          <RefusalFlash>{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Enabled at once, asking only for what's missing: a group, or a name. */
export function Enable({
  position,
  groups,
  deletedGroup,
}: {
  position: Position;
  groups: { id: string; name: string }[];
  /** Its group's name, when that was deleted. */
  deletedGroup: string | null;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(position.name);
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [needs, setNeeds] = useState<{ name?: string; group?: string }>({});
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const couldnt = `Couldn't enable ${position.name}.`;

  async function enable() {
    setSaving(true);
    setRefused(null);
    try {
      const result = await within15s(
        enableOnePosition({
          positionId: position.id,
          ...(open && needs.name && { name }),
          ...(open && needs.group && { groupId }),
        }),
      );
      if (result.ok) {
        toast.success(`Enabled ${result.data.name}.`);
        setOpen(false);
      } else if (result.error === "invalid-input") {
        const taken = fieldError(result, "name");
        const gone = fieldError(result, "groupId");
        if (taken || gone) {
          setNeeds((n) => ({
            name: taken ?? n.name,
            group: gone ?? n.group,
          }));
          setOpen(true);
        } else toast.error(refusalOf(result) ?? `${couldnt} Try again.`);
      } else toast.error(`${couldnt} Try again.`);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div>
        <Button
          variant="primary"
          busy={saving && !open}
          onClick={() => {
            if (deletedGroup) {
              setNeeds({ group: `${deletedGroup} was deleted.` });
              setOpen(true);
            } else void enable();
          }}
        >
          Enable
        </Button>
      </div>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title={`Enable ${position.name}`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                onClick={() => void enable()}
              >
                Enable
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            {needs.group && (
              <Field id="enable-group" label="Group" below={needs.group}>
                {(props) => (
                  <select
                    {...props}
                    value={groupId}
                    onChange={(e) => setGroupId(e.target.value)}
                    className={fieldClass()}
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            {needs.name && (
              <Field id="enable-name" label="Name" error={needs.name}>
                {(props) => (
                  <input
                    {...props}
                    value={name}
                    maxLength={80}
                    onChange={(e) => setName(e.target.value)}
                    className={fieldClass(needs.name)}
                  />
                )}
              </Field>
            )}
            <RefusalFlash>{refused}</RefusalFlash>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
