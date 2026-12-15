"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { shortDate } from "@/lib/term-dates";
import { within15s } from "@/lib/utils";
import { removeTerm, saveTerm } from "../../actions";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";

// DESIGN.md › Chapter settings › Terms › The term form. Changes that reach
// everyone (making a term current, moving the current term's last day) ask
// first; deleting a term that records use is refused with what uses it.

type Term = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};
type Fields = {
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};
type Errors = Partial<Record<"name" | "startsOn" | "endsOn", string>>;

const LIST = "/settings/chapter/terms";

function check({ name, startsOn, endsOn }: Fields): Errors {
  const errors: Errors = {};
  if (!name.trim()) errors.name = "Enter the term's name.";
  if (!startsOn) errors.startsOn = "Enter the first day.";
  if (!endsOn) errors.endsOn = "Enter the last day.";
  else if (startsOn && endsOn < startsOn) {
    errors.endsOn = "Enter a last day after the first day.";
  }
  return errors;
}

/** "May 8" for the confirmation's title, from a "YYYY-MM-DD" date. */
const monthDay = (iso: string) => shortDate(iso).replace(/, \d+$/, "");

export function TermForm({
  term,
  currentName,
  canRename,
  canChangeDates,
  usage,
}: {
  term: Term | null;
  /** The name of the term that's current now, if there is one. */
  currentName: string | null;
  canRename: boolean;
  canChangeDates: boolean;
  usage: { label: string; count: number }[];
}) {
  const router = useRouter();
  const saved: Fields = {
    name: term?.name ?? "",
    startsOn: term?.startsOn ?? "",
    endsOn: term?.endsOn ?? "",
    isCurrent: term?.isCurrent ?? false,
  };
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<"current" | "last-day" | null>(null);
  const [deleting, setDeleting] = useState<"confirm" | "refused" | null>(null);
  const [removing, setRemoving] = useState(false);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    if (checked) setErrors(check(next));
  };

  const name = fields.name.trim() || "this term";
  // What needs a yes first, in the order the dialogs ask.
  const needed = (): "current" | "last-day" | null => {
    if (fields.isCurrent && !saved.isCurrent && currentName) return "current";
    if (term?.isCurrent && fields.endsOn !== saved.endsOn) return "last-day";
    return null;
  };

  async function save() {
    setConfirm(null);
    setSaving(true);
    try {
      const result = await within15s(
        saveTerm({
          ...(term && { termId: term.id }),
          name: fields.name.trim(),
          startsOn: fields.startsOn,
          endsOn: fields.endsOn,
          isCurrent: fields.isCurrent,
        }),
      );
      if (result.ok) {
        toast.success("Saved.");
        router.push(LIST);
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setChecked(true);
        setErrors({
          name: f.name?.[0],
          startsOn: f.startsOn?.[0],
          endsOn: f.endsOn?.[0],
        });
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, after DESIGN.md › Error states › An action failed.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    const first = (["name", "startsOn", "endsOn"] as const).find(
      (k) => found[k],
    );
    if (first) {
      document.getElementById(`term-${first}`)?.focus();
      return;
    }
    const ask = needed();
    if (ask) setConfirm(ask);
    else void save();
  }

  async function remove() {
    if (!term || removing) return;
    setRemoving(true);
    try {
      const result = await within15s(removeTerm({ termId: term.id }));
      if (result.ok) {
        toast.success("Deleted.");
        router.push(LIST);
      } else if (result.error === "invalid-input") {
        // Records were added since the page opened.
        setDeleting(null);
        toast.error(result.fieldErrors.termId?.[0] ?? "Couldn't delete.");
      } else {
        throw new Error(result.error);
      }
    } catch {
      toast.error("Couldn't delete the term. Try again.");
    } finally {
      setRemoving(false);
    }
  }

  const overlapping = errors.endsOn?.startsWith("These dates overlap");
  const create = term === null;
  const datesLocked = !canChangeDates;
  const namesLocked = !canRename;

  return (
    <form onSubmit={submit} noValidate className="pb-[69px] lg:pb-0">
      <h3 className="mb-4 text-base leading-6 font-semibold">
        {term ? term.name : "New term"}
      </h3>
      {namesLocked && (
        <p className={`-mt-2 mb-4 text-fg-muted ${TYPE.small}`}>
          You can change this term&apos;s dates.
        </p>
      )}
      <div className="flex flex-col gap-4">
        <Field id="term-name" label="Name" error={errors.name}>
          {(props) => (
            <input
              {...props}
              value={fields.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="Spring 2027"
              autoComplete="off"
              disabled={namesLocked}
              className={fieldClass(errors.name)}
            />
          )}
        </Field>

        <div>
          <div className="flex flex-col gap-4 md:flex-row md:gap-4">
            <Field
              id="term-startsOn"
              label="First day"
              error={overlapping ? undefined : errors.startsOn}
            >
              {(props) => (
                <input
                  {...props}
                  type="date"
                  value={fields.startsOn}
                  onChange={(e) => set("startsOn", e.target.value)}
                  disabled={datesLocked}
                  aria-invalid={
                    errors.startsOn || overlapping ? true : undefined
                  }
                  className={`${fieldClass(errors.startsOn || overlapping ? "error" : undefined)} md:w-[200px]`}
                />
              )}
            </Field>
            <Field id="term-endsOn" label="Last day" error={errors.endsOn}>
              {(props) => (
                <input
                  {...props}
                  type="date"
                  value={fields.endsOn}
                  onChange={(e) => set("endsOn", e.target.value)}
                  disabled={datesLocked}
                  className={`${fieldClass(errors.endsOn)} md:w-[200px]`}
                />
              )}
            </Field>
          </div>
          <p className={`mt-2 text-fg-muted ${TYPE.small}`}>
            Position permissions end on the last day, unless a transition ends
            them sooner.
          </p>
        </div>

        <div>
          <label className="flex min-h-11 items-center gap-2 font-semibold lg:min-h-8">
            <input
              type="checkbox"
              checked={fields.isCurrent}
              onChange={(e) => set("isCurrent", e.target.checked)}
              disabled={namesLocked}
              aria-describedby="term-isCurrent-hint"
              className="size-4 accent-[var(--accent-emphasis)]"
            />
            This is the current term
          </label>
          <p id="term-isCurrent-hint" className={`text-fg-muted ${TYPE.small}`}>
            Only one term is current. Home pages, requirements and the roster
            use it.
          </p>
        </div>
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div className="fixed inset-x-0 bottom-[calc(48px+env(safe-area-inset-bottom))] z-20 flex min-h-[69px] items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[480px]:bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden">
        {buttons(true)}
      </div>

      {term && canRename && (
        <div className="mt-8">
          {term.isCurrent ? (
            <p className={`text-fg-muted ${TYPE.small}`}>
              The current term can&apos;t be deleted.
            </p>
          ) : (
            <Button
              variant="danger-outline"
              onClick={() => setDeleting(usage.length ? "refused" : "confirm")}
            >
              Delete term…
            </Button>
          )}
        </div>
      )}

      <Dialog open={confirm !== null} onOpenChange={() => setConfirm(null)}>
        <DialogContent
          title={
            confirm === "last-day"
              ? `Change ${term?.name}'s last day to ${monthDay(fields.endsOn)}?`
              : `Make ${name} the current term?`
          }
          description={
            confirm === "last-day"
              ? `Officers whose position has no transition lose its permissions at the end of ${monthDay(fields.endsOn)}, not ${monthDay(saved.endsOn)}.`
              : `${currentName} stops being current. Home pages, requirements and the roster switch to ${name}.`
          }
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                onClick={() => {
                  // Moving the last day of a term that is also being made
                  // current asks both questions, one after the other.
                  if (
                    confirm === "current" &&
                    term?.isCurrent &&
                    fields.endsOn !== saved.endsOn
                  ) {
                    setConfirm("last-day");
                  } else void save();
                }}
              >
                {confirm === "last-day" ? "Change last day" : "Make current"}
              </Button>
            </>
          }
        />
      </Dialog>

      <Dialog
        open={deleting === "confirm"}
        onOpenChange={() => setDeleting(null)}
      >
        <DialogContent
          title={`Delete ${term?.name}?`}
          description="It has no records yet."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={removing} onClick={remove}>
                Delete term
              </Button>
            </>
          }
        />
      </Dialog>

      <Dialog
        open={deleting === "refused"}
        onOpenChange={() => setDeleting(null)}
      >
        <DialogContent
          title={`${term?.name} can't be deleted`}
          description="These records belong to it:"
          hideX
          footer={
            <DialogClose asChild>
              <Button>Close</Button>
            </DialogClose>
          }
        >
          <ul className="rounded-md border border-border-default">
            {usage.map((u) => (
              <li
                key={u.label}
                className="border-border-muted px-3 py-2 not-first:border-t"
              >
                {u.count} {u.label}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </form>
  );

  function buttons(bar: boolean) {
    return (
      <>
        <Button
          type="submit"
          variant="primary"
          size={bar ? "bar" : "control"}
          busy={saving}
          className={bar ? "flex-1 md:flex-none" : undefined}
        >
          {create
            ? saving
              ? "Creating…"
              : "Create term"
            : saving
              ? "Saving…"
              : "Save changes"}
        </Button>
        <Button
          variant={bar ? "invisible" : "default"}
          size={bar ? "bar" : "control"}
          onClick={() => router.push(LIST)}
          disabled={saving}
        >
          Cancel
        </Button>
      </>
    );
  }
}
