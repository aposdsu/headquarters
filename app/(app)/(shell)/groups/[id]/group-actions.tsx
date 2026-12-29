"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { saidKeptFirst } from "@/lib/kept-first";
import { namesLine } from "@/lib/names-line";
import { cn, failedText, within15s } from "@/lib/utils";
import type { LeaderChoices } from "@/server/group-form";
import { newPosition, removeGroup } from "../actions";
import type { BoardChange } from "../board-rows";
import { GroupForm } from "../group-form";
import {
  Affected,
  actionBar,
  actionBarButton,
  plural,
  sideButton,
} from "../parts";

// A group's page actions: New position (the primary one), Edit group and
// Delete group.

export function NewPosition({ groupId }: { groupId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  function toggle(next: boolean) {
    if (!next) {
      setName("");
      setError(undefined);
      setId(crypto.randomUUID());
    }
    setOpen(next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the position a name.");
      return;
    }
    setSaving(true);
    const couldnt = "Couldn't add the position.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(newPosition({ id, groupId, name }));
      if (result.ok) {
        saidKeptFirst(result);
        toggle(false);
        router.push(`/groups/${groupId}/positions/${result.data.id}`);
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.name?.[0] ?? failed);
      } else {
        toast.error(failed);
      }
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-bottom-bar className={actionBar}>
      <Button
        variant="primary"
        className={actionBarButton}
        onClick={() => setOpen(true)}
      >
        New position
      </Button>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent
          title="New position"
          onInteractOutside={(e) => saving && e.preventDefault()}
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
                {saving ? "Adding…" : "Add position"}
              </Button>
            </>
          }
        >
          <form id="position-form" noValidate onSubmit={submit}>
            <Field
              id="position-name"
              label="Name"
              hint="Such as Treasurer or Service Chair. HQ never reads anything into the name."
              error={error}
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
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function EditGroup({
  group,
  change,
  leaders,
  term,
  startOpen,
}: {
  group: { id: string; name: string; isExecutiveBoard: boolean };
  change: BoardChange;
  leaders: LeaderChoices;
  term: string | null;
  /** Opened from "Choose a group" on Groups and positions. */
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <Button className={sideButton} onClick={() => setOpen(true)}>
        <Pencil aria-hidden />
        Edit group
      </Button>
      <GroupForm
        open={open}
        onOpenChange={setOpen}
        group={group}
        change={change}
        leaders={leaders}
        term={term}
      />
    </>
  );
}

export function DeleteGroup({
  group,
  endsChat,
  rows,
  led,
}: {
  group: { id: string; name: string; positions: unknown[] };
  /** Nobody would be left in a chat that's for it. */
  endsChat: boolean;
  /** "4 positions · 6 holders · 2 grants". */
  rows: string;
  /** Who leads it, and who stops being part of it with it. */
  led: { position: string; stops: string[] } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  function toggle(next: boolean) {
    setRefusal(null);
    setOpen(next);
  }

  async function remove() {
    setSaving(true);
    const couldnt = "Couldn't delete the group.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(removeGroup({ groupId: group.id }));
      if (result.ok) {
        toast.success("Group deleted.");
        setOpen(false);
        router.push("/groups");
      } else if (result.error === "invalid-input") {
        setRefusal(
          refusalOf(result) ?? result.fieldErrors.groupId?.[0] ?? failed,
        );
      } else {
        toast.error(failed);
      }
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  const n = group.positions.length;
  return (
    <>
      <Button variant="danger-outline" onClick={() => toggle(true)}>
        Delete group…
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && toggle(next)}>
        <DialogContent
          title={`Delete ${group.name}?`}
          description={`Its ${plural(n, "position")} go${n === 1 ? "es" : ""} with it. Their holders lose what those positions give them now. Past terms' records keep them.`}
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
                {saving ? "Deleting…" : "Delete group"}
              </Button>
            </>
          }
        >
          <Affected
            rows={[
              { label: rows },
              ...(led
                ? [
                    {
                      key: "leader",
                      label: `Led by ${led.position}`,
                      note:
                        led.stops.length === 1
                          ? `${led.stops[0]} stops being part of it, and loses what it gives them now.`
                          : led.stops.length
                            ? `${namesLine(led.stops)} stop being part of it, and lose what it gives them now.`
                            : undefined,
                    },
                  ]
                : []),
              ...(endsChat
                ? [
                    {
                      key: "chat",
                      label: (
                        <>
                          Its chat
                          <span
                            className={cn("block text-fg-muted", TYPE.small)}
                          >
                            {
                              "Its people can read it for 30 more days, then it's deleted."
                            }
                          </span>
                        </>
                      ),
                    },
                  ]
                : []),
            ]}
          />
          <RefusalFlash className="mt-3">{refusal}</RefusalFlash>
        </DialogContent>
      </Dialog>
    </>
  );
}
