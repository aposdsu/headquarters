"use client";

import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, failedText, within15s } from "@/lib/utils";
import { DISABLED_POSITION } from "@/lib/position-changes";
import {
  deleteGroupQuestion,
  enableOnePosition,
  newPosition,
  removeGroup,
} from "./actions";
import { DetailBox } from "./box";
import { GroupForm, type GroupFormData } from "./group-form";
import { Affected, plural } from "./parts";

type Group = {
  id: string;
  name: string;
  executive: boolean;
  ledBy: string | null;
};

/** "New group": the page's one green button, a `plus` on phones. */
export function NewGroupButton({
  data,
  variant = "primary",
}: {
  data: GroupFormData;
  variant?: "primary" | "default";
}) {
  const [open, setOpen] = useState(false);
  const header = variant === "primary";
  return (
    <>
      <Button
        variant={variant}
        aria-label="New group"
        onClick={() => setOpen(true)}
        className={cn(header ? "max-md:size-9 max-md:px-0" : "mt-2")}
      >
        {header && <Plus aria-hidden className="md:hidden" />}
        <span aria-hidden className={cn(header && "max-md:hidden")}>
          New group
        </span>
      </Button>
      <GroupForm open={open} onOpenChange={setOpen} data={data} />
    </>
  );
}

/** New position, Edit, and who leads the group. */
export function GroupButtons({
  group,
  data,
  startOpen,
  leader,
}: {
  group: Group;
  data: GroupFormData;
  /** Opened from "Choose a group": Edit with "Executive board" ticked. */
  startOpen: boolean;
  /** The leading position and its holders; absent where none can lead. */
  leader?: { id: string; name: string; holders: string[] } | null;
}) {
  const [editing, setEditing] = useState(startOpen);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <NewPosition groupId={group.id} />
        <Button onClick={() => setEditing(true)}>
          <Pencil aria-hidden />
          Edit
        </Button>
      </div>
      {leader !== undefined && (
        <DetailBox title="Led by">
          <div className="flex min-h-12 items-center gap-3 px-4 py-2">
            {leader ? (
              <span className="min-w-0 flex-1 wrap-anywhere">
                <Link
                  href={`/groups?position=${leader.id}`}
                  scroll={false}
                  className="block text-link underline"
                >
                  {leader.name}
                </Link>
                <span className="block text-fg-muted">
                  {leader.holders.join(", ")}
                </span>
              </span>
            ) : (
              <span className="min-w-0 flex-1 text-fg-muted">Not assigned</span>
            )}
            <Button size="small" onClick={() => setEditing(true)}>
              {leader ? "Change" : "Assign"}
            </Button>
          </div>
        </DetailBox>
      )}
      <GroupForm
        open={editing}
        onOpenChange={setEditing}
        group={group}
        data={data}
        startBoard={startOpen}
      />
    </>
  );
}

function NewPosition({ groupId }: { groupId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  /** A disabled position with the typed name, and that name. */
  const [disabled, setDisabled] = useState<{ id: string; name: string }>();
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggle(next: boolean) {
    if (!next) {
      setName("");
      setError(undefined);
      setDisabled(undefined);
      setRefused(null);
      setId(crypto.randomUUID());
    }
    setOpen(next);
  }

  const show = (positionId: string) => {
    toggle(false);
    router.push(`/groups?position=${positionId}`, { scroll: false });
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter a name.");
    setSaving(true);
    setRefused(null);
    const couldnt = "Couldn't add the position.";
    try {
      const result = await within15s(
        newPosition({
          id,
          groupId,
          name,
          // Adding again after being told one is disabled makes a new one.
          ...(disabled?.name === name && { separate: true }),
        }),
      );
      if (result.ok) {
        saidKeptFirst(result);
        show(result.data.id);
      } else if (result.error === "invalid-input") {
        const f: Record<string, string[] | undefined> = result.fieldErrors;
        setError(f.name?.[0]);
        const found = f[DISABLED_POSITION]?.[0];
        setDisabled(found ? { id: found, name } : undefined);
        setRefused(refusalOf(result));
      } else setRefused(`${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  async function enable(positionId: string) {
    setSaving(true);
    const couldnt = "Couldn't enable the position.";
    try {
      const result = await within15s(enableOnePosition({ positionId }));
      if (result.ok) {
        toast.success(`Enabled ${result.data.name}.`);
        show(positionId);
      } else setRefused(refusalOf(result) ?? `${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        New position
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && toggle(next)}>
        <DialogContent
          title="New position"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="position-form"
                variant="primary"
                busy={saving}
              >
                Add
              </Button>
            </>
          }
        >
          <form id="position-form" noValidate onSubmit={submit}>
            <Field id="position-name" label="Name" error={error}>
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
            {disabled && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void enable(disabled.id)}
                className="mt-2 rounded-sm text-link underline"
              >
                Enable it
              </button>
            )}
            <RefusalFlash className="mt-3">{refused}</RefusalFlash>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

type Impact = Extract<
  Awaited<ReturnType<typeof deleteGroupQuestion>>,
  { ok: true }
>["data"];

export function DeleteGroup({
  group,
  leader,
  endsChat,
}: {
  group: { id: string; name: string };
  /** The position that leads it. */
  leader: string | null;
  /** Nobody would be left in a chat that's for it. */
  endsChat: boolean;
}) {
  const router = useRouter();
  const [impact, setImpact] = useState<Impact | null>(null);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const couldnt = "Couldn't delete the group.";

  async function ask() {
    setSaving(true);
    setRefused(null);
    try {
      const result = await within15s(
        deleteGroupQuestion({ groupId: group.id }),
        { read: true },
      );
      if (result.ok) setImpact(result.data);
      else toast.error(`${couldnt} Try again.`);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  async function remove(asked: Impact) {
    setSaving(true);
    setRefused(null);
    try {
      const result = await within15s(
        removeGroup({
          groupId: group.id,
          holderIds: asked.people.map((p) => p.id),
        }),
      );
      if (result.ok) {
        toast.success(`Deleted ${group.name}.`);
        setImpact(null);
        router.push("/groups", { scroll: false });
      } else if (result.error === "invalid-input") {
        const f: Record<string, string[] | undefined> = result.fieldErrors;
        setRefused(
          refusalOf(result) ?? f.groupId?.[0] ?? `${couldnt} Try again.`,
        );
      } else setRefused(`${couldnt} Try again.`);
    } catch (error) {
      setRefused(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  const rows = impact
    ? [
        ...(impact.people.length
          ? [
              {
                key: "people",
                label: plural(
                  impact.people.length,
                  "member loses these positions",
                  "members lose these positions",
                ),
                note: impact.people.map((p) => p.name).join(", "),
              },
            ]
          : []),
        ...(impact.disabled.length
          ? [
              {
                key: "disabled",
                label: `${plural(impact.disabled.length, "position")} disabled`,
                note: "History is kept.",
              },
            ]
          : []),
        ...(impact.deleted.length
          ? [
              {
                key: "deleted",
                label: `${plural(impact.deleted.length, "position")} deleted`,
                note: "No holders on record.",
              },
            ]
          : []),
        ...(leader
          ? [
              {
                key: "leader",
                label: leader,
                note: "Loses the group's permissions.",
              },
            ]
          : []),
        ...(endsChat
          ? [{ key: "chat", label: "Chat", note: "Deleted after 30 days." }]
          : []),
      ]
    : [];

  return (
    <div>
      <button
        type="button"
        disabled={saving}
        onClick={() => void ask()}
        className={buttonClass("danger-outline")}
      >
        Delete group
      </button>
      <Dialog
        open={impact !== null}
        onOpenChange={(open) => !open && !saving && setImpact(null)}
      >
        {impact && (
          <DialogContent
            title={`Delete ${group.name}?`}
            footerWeight="equal"
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  onClick={() => void remove(impact)}
                >
                  Delete
                </Button>
              </>
            }
          >
            {rows.length > 0 && <Affected rows={rows} />}
            <RefusalFlash className="mt-3">{refused}</RefusalFlash>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
