"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { MemberPicker } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, saved as succeeded } from "@/lib/utils";
import type { SwitchState } from "@/server/features/store";
import type { Choice } from "@/server/features/switches";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import { save as saveSwitch } from "../actions";

const STATES = [
  {
    value: "off",
    label: "Off",
    detail: "Nobody sees it. Its pages answer not found.",
  },
  {
    value: "some",
    label: "Some people",
    detail:
      "Only the people you choose. Members who aren't chosen don't see it.",
  },
  { value: "everyone", label: "Everyone", detail: "Every member sees it." },
] as const;

const NOBODY = "Choose at least one person, group, position or account type.";

const key = (c: { kind: string; id: string }) => `${c.kind}:${c.id}`;

export function SwitchForm({
  name,
  label,
  saved,
  savedChosen,
  choices,
  names,
}: {
  name: string;
  label: string;
  saved: SwitchState;
  savedChosen: string[];
  choices: Choice[];
  /** Every member's id and name, A to Z. */
  names: [string, string][];
}) {
  const router = useRouter();
  const [state, setState] = useState(saved);
  // What the server holds. Kept here too, because the new page can arrive
  // after the save's answer, and the next save must still ask first.
  const [stored, setStored] = useState(saved);
  const items = choices.map((c) => ({ ...c, id: key(c) }));
  // A choice since deleted is no longer offered, so it drops out here.
  const [chosen, setChosen] = useState(() =>
    savedChosen.filter((id) => items.some((i) => i.id === id)),
  );
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState<"off" | "everyone" | null>(null);
  const [busy, setBusy] = useState(false);

  const picked = choices.filter((c) => chosen.includes(key(c)));
  const reached = new Set(picked.flatMap((c) => c.reach));

  async function save() {
    if (busy) return;
    setBusy(true);
    const ids = (kind: Choice["kind"]) =>
      picked.filter((c) => c.kind === kind).map((c) => c.id);
    const ok = await succeeded(
      saveSwitch({
        name,
        state,
        groupIds: ids("group"),
        positionIds: ids("position"),
        accountTypeIds: ids("account-type"),
        memberIds: ids("member"),
      }),
    );
    setBusy(false);
    setConfirm(null);
    if (!ok) {
      toast.error(`Couldn't change ${label}. Try again.`);
      return;
    }
    setStored(state);
    toast.success("Saved.");
    router.refresh();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (state === "some" && picked.length === 0) return setError(true);
    if (state !== "some" && state !== stored) setConfirm(state);
    else void save();
  }

  return (
    <form onSubmit={submit} noValidate>
      <fieldset>
        <legend className={TYPE.label}>Who sees it</legend>
        {STATES.map((o) => (
          <div key={o.value}>
            <label className="flex min-h-11 cursor-pointer items-start gap-2 py-1 lg:min-h-8">
              <input
                type="radio"
                name="state"
                value={o.value}
                checked={state === o.value}
                onChange={() => {
                  setState(o.value);
                  setError(false);
                }}
                className="mt-1 size-4 shrink-0 accent-accent-emphasis"
              />
              <span>
                {o.label}
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {o.detail}
                </span>
              </span>
            </label>
            {o.value === "some" && state === "some" && (
              <div className="mb-2 ml-6">
                <MemberPicker
                  members={items}
                  chosen={chosen}
                  onChange={(next) => {
                    setChosen(next);
                    setError(false);
                  }}
                  label="Add people, groups, positions or account types"
                  placeholder="Add people, groups, positions or account types"
                  title="Choose who sees it"
                />
                {error && <FieldError id="nobody-error">{NOBODY}</FieldError>}
                {picked.length > 0 && <Reach reached={reached} names={names} />}
              </div>
            )}
          </div>
        ))}
      </fieldset>
      <FormButtons
        submit="Save changes"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Saving…"
        busy={busy && !confirm}
        onCancel={() => router.push("/system/feature-switches")}
      />
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !busy && !open && setConfirm(null)}
      >
        {confirm && (
          <DialogContent
            title={
              confirm === "off"
                ? `Turn off ${label}?`
                : `Turn on ${label} for everyone?`
            }
            description={
              confirm === "off"
                ? "People stop seeing its pages within a minute. Nothing in it is deleted."
                : "Every member sees it within a minute."
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy} autoFocus>
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  variant={confirm === "off" ? "danger" : "primary"}
                  busy={busy}
                  onClick={save}
                >
                  {confirm === "off" ? "Turn off" : "Turn on for everyone"}
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </form>
  );
}

/** "8 people see it.", counting each person once, with who they are. */
function Reach({
  reached,
  names,
}: {
  reached: Set<string>;
  names: [string, string][];
}) {
  const [open, setOpen] = useState(false);
  const n = reached.size;
  return (
    <div className={cn("mt-2 text-fg-muted", TYPE.small)}>
      <span>{n === 1 ? "1 person sees it." : `${n} people see it.`}</span>{" "}
      {n > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-link"
        >
          See who
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Who sees it"
          footer={
            <DialogClose asChild>
              <Button>Close</Button>
            </DialogClose>
          }
        >
          <ul>
            {names
              .filter(([id]) => reached.has(id))
              .map(([id, name]) => (
                <li key={id} className="py-1">
                  {name}
                </li>
              ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
