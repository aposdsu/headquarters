"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { RefusalFlash, refusalOf, toastRefusal } from "@/components/refusal";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { startDayError } from "@/lib/requirements-start";
import {
  noPermissionsToday,
  outsideToday,
  recordsText,
  termQuestions,
  type TermQuestion,
  type Carries,
  type TermRecords,
} from "@/lib/term-changes";
import { within15s } from "@/lib/utils";
import { readTermRefusal, removeTerm, saveTerm } from "../../actions";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";

// The term form. Changes that reach everyone (making a term current, moving
// the last day of the term today is in, or moving today out of it) ask first;
// deleting a term that records use is refused with what uses it.

type Term = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  requirementsStartOn: string | null;
  isCurrent: boolean;
};
type Fields = {
  name: string;
  startsOn: string;
  endsOn: string;
  /** Empty while nobody has chosen it. */
  requirementsStartOn: string;
  isCurrent: boolean;
};
/** What they've said yes to so far: the server refuses each without it. */
type Agreed = {
  /** Taking officers' permissions away today. */
  confirmed?: boolean;
  /** The term that stops being current. */
  replaces?: string;
  /** HQ starting the term as soon as it's saved. */
  starts?: boolean;
};
const FIELDS = ["name", "startsOn", "endsOn", "requirementsStartOn"] as const;
type Errors = Partial<Record<(typeof FIELDS)[number], string>>;

const LIST = "/settings/chapter/terms";

function check({
  name,
  startsOn,
  endsOn,
  requirementsStartOn,
}: Fields): Errors {
  const errors: Errors = {};
  if (!name.trim()) errors.name = "Enter the term's name.";
  if (!startsOn) errors.startsOn = "Enter the first day.";
  if (!endsOn) errors.endsOn = "Enter the last day.";
  else if (startsOn && endsOn < startsOn) {
    errors.endsOn = "Enter a last day after the first day.";
  } else if (startsOn) {
    const outside = startDayError(requirementsStartOn, { startsOn, endsOn });
    if (outside) errors.requirementsStartOn = outside;
  }
  return errors;
}

export const TermForm = startsAfresh(OpenTermForm);

function OpenTermForm({
  term,
  others,
  today,
  canRename,
  canChangeDates,
  usage,
  reviews = false,
  carries = null,
}: {
  term: Term | null;
  /** Every other term. */
  others: Term[];
  /** Today in the chapter's time zone, "YYYY-MM-DD". */
  today: string;
  canRename: boolean;
  canChangeDates: boolean;
  usage: TermRecords[];
  /** A new term that starts later opens the page about what carries over. */
  reviews?: boolean;
  /** Whether HQ carries last term over to this one by itself. */
  carries?: Carries;
}) {
  const router = useRouter();
  const saved: Fields = {
    name: term?.name ?? "",
    startsOn: term?.startsOn ?? "",
    endsOn: term?.endsOn ?? "",
    requirementsStartOn: term?.requirementsStartOn ?? "",
    // A new term starts as the current one while the chapter has none.
    isCurrent: term ? term.isCurrent : !others.some((t) => t.isCurrent),
  };
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: fields,
    showsSaved: !!term,
    saving,
  });
  const { keep, showLatest, leave, refused: notSaved } = useKeptPage();
  const [refused, setRefused] = useState<string | null>(null);
  const focusRefused = useRefusedField();
  // What saving asks first, one question after the other.
  const [asking, setAsking] = useState<{
    questions: TermQuestion[];
    at: number;
    agreed: Agreed;
  } | null>(null);
  const [deleting, setDeleting] = useState<"confirm" | "refused" | null>(null);
  const [removing, setRemoving] = useState(false);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    if (checked) setErrors(check(next));
  };

  const ask = (questions: TermQuestion[], agreed: Agreed = {}) =>
    setAsking({ questions, at: 0, agreed });
  const asked = (terms = others, day = today, startsNow = false) =>
    termQuestions({
      saved: term,
      next: { ...fields, name: fields.name.trim() },
      others: terms.filter((t) => t.id !== term?.id),
      today: day,
      carries,
      startsNow,
    });

  function refuse(why: string | null) {
    setRefused(why);
    window.scrollTo({ top: 0 });
    focusRefused("refused");
  }

  async function save(agreed: Agreed = {}) {
    setAsking(null);
    setSaving(true);
    keep();
    try {
      const result = await within15s(
        saveTerm({
          ...(term && { termId: term.id }),
          // Only what they changed, so it doesn't take back what someone else
          // changed since the page opened.
          ...(fields.name.trim() !== term?.name && {
            name: fields.name.trim(),
          }),
          ...(fields.startsOn !== term?.startsOn && {
            startsOn: fields.startsOn,
          }),
          ...(fields.endsOn !== term?.endsOn && { endsOn: fields.endsOn }),
          ...(fields.requirementsStartOn !== saved.requirementsStartOn && {
            requirementsStartOn: fields.requirementsStartOn || null,
          }),
          // An existing term sends only a new tick, so a page left open while
          // another term was made current doesn't take that back.
          ...((!term || (fields.isCurrent && !term.isCurrent)) && {
            isCurrent: fields.isCurrent,
          }),
          ...agreed,
        }),
      );
      if (result.ok) {
        const name = fields.name.trim();
        const { id } = term ?? (result.data as { id: string });
        // Its page: to review what will carry over, or what just did.
        const opens =
          canRename &&
          (agreed.starts ||
            (!term &&
              reviews &&
              fields.startsOn > today &&
              others.some((t) => t.startsOn < fields.startsOn)));
        toast.success(
          !term && opens
            ? `Created ${name}.`
            : agreed.starts
              ? `Saved. ${name} has started.`
              : "Saved.",
        );
        leaving.saved();
        showLatest();
        router.push(opens ? `${LIST}/${id}/start` : LIST);
      } else if (result.error === "invalid-input") {
        const f: Record<string, string[]> = result.fieldErrors;
        if (term && f.confirmed) {
          // The page was open past midnight, or someone else moved the dates.
          ask([outsideToday(term.name)], agreed);
        } else if ("now" in result && result.now) {
          // It was the night before by the time they saved, say, or someone
          // else made a term current since the page opened.
          const { terms, today: day } = result.now;
          ask(
            asked(terms, day, !!f.starts).filter((q) =>
              f.starts ? q.starts : q.replaces,
            ),
            agreed,
          );
        } else if (refusalOf(result)) {
          refuse(refusalOf(result));
        } else {
          setChecked(true);
          setErrors({
            name: f.name?.[0],
            startsOn: f.startsOn?.[0],
            endsOn: f.endsOn?.[0],
            requirementsStartOn: f.requirementsStartOn?.[0],
          });
          const first = FIELDS.find((k) => f[k]);
          if (first) focusRefused(`term-${first}`);
        }
      } else if (!notSaved(result.error)) {
        throw new Error(result.error);
      }
    } catch {
      toast.error("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    const first = FIELDS.find((k) => found[k]);
    if (first) {
      focusField(`term-${first}`);
      return;
    }
    setRefused(null);
    const questions = asked();
    if (!questions.length) return save();
    // A refusal comes before any question about the dates.
    const { startsOn, endsOn } = fields;
    if (term && (startsOn !== term.startsOn || endsOn !== term.endsOn)) {
      setSaving(true);
      keep();
      try {
        const answer = await within15s(
          readTermRefusal({
            termId: term.id,
            ...(startsOn !== term.startsOn && { startsOn }),
            ...(endsOn !== term.endsOn && { endsOn }),
          }),
          { read: true },
        );
        if (!answer.ok && notSaved(answer.error)) return;
        if (!answer.ok) throw new Error(answer.error);
        if (answer.data) return refuse(answer.data);
      } catch {
        toast.error("Couldn't save. Try again.");
        return;
      } finally {
        setSaving(false);
      }
    }
    ask(questions);
  }

  async function remove() {
    if (!term || removing) return;
    setRemoving(true);
    keep();
    try {
      const result = await within15s(removeTerm({ termId: term.id }));
      if (result.ok) {
        leave();
        toast.success("Deleted.");
        router.push(LIST);
      } else if (result.error === "invalid-input") {
        // Records were added since the page opened.
        setDeleting(null);
        toastRefusal(
          result,
          result.fieldErrors.termId?.[0] ?? "Couldn't delete.",
        );
      } else if (notSaved(result.error)) {
        setDeleting(null);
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
  const question = asking?.questions[asking.at];
  // Being current doesn't give officers their permissions: the dates do.
  const noPermissions =
    fields.isCurrent && noPermissionsToday(fields, others, today);
  const datesLocked = !canChangeDates;
  const namesLocked = !canRename;

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      <KeptNotice thing="term" replaces={false} busy={saving} />
      <RefusalFlash id="refused" className="mb-4">
        {refused}
      </RefusalFlash>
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
          <div className="flex flex-col gap-4 md:flex-row md:flex-wrap md:gap-4">
            {/* As wide as its field, so a message under it wraps instead of
                moving the other date. */}
            <div className="md:max-w-50 md:min-w-40 md:flex-1">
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
                    className={`${fieldClass(errors.startsOn || overlapping ? "error" : undefined)} md:max-w-50`}
                  />
                )}
              </Field>
            </div>
            <div className="md:min-w-40 md:flex-1">
              <Field id="term-endsOn" label="Last day" error={errors.endsOn}>
                {(props) => (
                  <input
                    {...props}
                    type="date"
                    value={fields.endsOn}
                    onChange={(e) => set("endsOn", e.target.value)}
                    disabled={datesLocked}
                    className={`${fieldClass(errors.endsOn)} md:max-w-50`}
                  />
                )}
              </Field>
            </div>
          </div>
          <p className={`mt-2 text-fg-muted ${TYPE.small}`}>
            Officers have their permissions from the first day to the end of the
            last, unless a hand-over moves them sooner. Between terms, only
            admins have theirs.
          </p>
        </div>

        {/* Placeholder copy, not yet worded by the designer. */}
        <Field
          id="term-requirementsStartOn"
          label="Requirements start on"
          hint="The day members start being measured, such as the first day of classes. Before it, and until you choose it, nobody is behind."
          error={errors.requirementsStartOn}
        >
          {(props) => (
            <input
              {...props}
              type="date"
              value={fields.requirementsStartOn}
              min={fields.startsOn || undefined}
              max={fields.endsOn || undefined}
              onChange={(e) => set("requirementsStartOn", e.target.value)}
              disabled={datesLocked}
              className={`${fieldClass(errors.requirementsStartOn)} md:max-w-50`}
            />
          )}
        </Field>

        <div>
          <label className="flex min-h-11 items-center gap-2 font-semibold lg:min-h-8">
            <input
              type="checkbox"
              checked={fields.isCurrent}
              onChange={(e) => set("isCurrent", e.target.checked)}
              // A chapter always has a current term once it has had one.
              disabled={namesLocked || term?.isCurrent}
              aria-describedby="term-isCurrent-hint"
              className="size-4 accent-[var(--accent-emphasis)]"
            />
            This is the current term
          </label>
          <p id="term-isCurrent-hint" className={`text-fg-muted ${TYPE.small}`}>
            {term?.isCurrent
              ? "To change it, open another term and make that one current."
              : "Only one term is current. Requirements use it, and so does everything else between terms."}
          </p>
          {noPermissions && (
            <Flash variant="attention" className="mt-3">
              {noPermissions}
            </Flash>
          )}
        </div>
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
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

      <Dialog
        open={question !== undefined}
        onOpenChange={(open) => !open && setAsking(null)}
      >
        {asking && question && (
          <DialogContent
            title={question.title}
            description={question.description}
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant={question.takesAway ? "danger" : "primary"}
                  onClick={() => {
                    const { questions, at } = asking;
                    const agreed = {
                      ...asking.agreed,
                      ...(question.takesAway && { confirmed: true }),
                      ...(question.replaces && { replaces: question.replaces }),
                      ...(question.starts && { starts: true }),
                    };
                    if (at + 1 < questions.length) {
                      setAsking({ questions, at: at + 1, agreed });
                    } else void save(agreed);
                  }}
                >
                  {question.button}
                </Button>
              </>
            }
          >
            <KeptNotice thing="term" replaces={false} className="mb-3" />
            {question.unreviewed && (
              <p>
                {canRename && term ? (
                  <>
                    Nobody has reviewed what carries over.{" "}
                    <Link
                      href={`${LIST}/${term.id}/start`}
                      className="text-link underline"
                    >
                      Review it first
                    </Link>
                  </>
                ) : (
                  "Nobody has reviewed what carries over, so last term's officers carry on."
                )}
              </p>
            )}
          </DialogContent>
        )}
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
                className="border-border-muted px-3 py-2 not-first:border-t first-letter:uppercase"
              >
                {recordsText(u)}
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
          onClick={() => leaving.go(LIST)}
          disabled={saving}
        >
          Cancel
        </Button>
      </>
    );
  }
}
