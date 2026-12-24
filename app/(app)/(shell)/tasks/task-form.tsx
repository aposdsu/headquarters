"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useState } from "react";
import { toast } from "sonner";
import { startsAfresh, useStartOver } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import {
  MemberPicker,
  PickOne,
  type PickableMember,
} from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import { Affected, plural } from "../groups/parts";
import { FormButtons } from "../members/form-buttons";
import { count, create, describeChange, remove, update } from "./actions";
import { taskDay } from "./state-label";

// The task form: title, instructions, term, due date (with when it closes),
// who it's for (the audience picker and how many it covers) and how it's
// done: ticked off, or by a form someone approves. Editing adds Delete, and a
// change to who it's for is confirmed first.

export type FormTerm = { id: string; name: string; endsOn: string };

type Values = {
  title: string;
  instructions: string;
  termId: string;
  dueOn: string;
  /** Picker ids: "account-type:<id>", "group:<id>", "position:<id>", "member:<id>". */
  chosen: string[];
  how: "tick" | "form";
  /** Who approves a form task's answers, a member's id. */
  approverId: string | null;
};

type Errors = Partial<
  Record<"title" | "dueOn" | "audience" | "termId" | "approver", string>
>;

const HOW = {
  tick: "Each member marks it done.",
  form: "Members fill in a form you build next, and someone approves it.",
};

const PICKER = "Search account types, groups, positions and members";
// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't save the task. Try again.";

/** The action's audience from the picker's ids. */
function audienceOf(chosen: string[]) {
  const of = (kind: string) =>
    chosen
      .filter((c) => c.startsWith(`${kind}:`))
      .map((c) => c.slice(kind.length + 1));
  return {
    accountTypeIds: of("account-type"),
    groupIds: of("group"),
    positionIds: of("position"),
    memberIds: of("member"),
  };
}

export const TaskForm = startsAfresh(OpenTaskForm);

function OpenTaskForm({
  task,
  terms,
  choices,
  approvers,
  formBuilder,
  initial,
}: {
  /** The saved task when editing, with how many it covers now. */
  task?: { id: string; title: string; covers: number };
  terms: FormTerm[];
  choices: PickableMember[];
  /** The people who hold "Approve form answers". */
  approvers: PickableMember[];
  /** "A form" is offered while the form builder is on. */
  formBuilder: boolean;
  initial: Values;
}) {
  const router = useRouter();
  const startOver = useStartOver();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: { ...values, chosen: [...values.chosen].sort() },
    showsSaved: !!task,
    saving,
  });
  const focusRefused = useRefusedField();
  const [covers, setCovers] = useState<number | null>(task?.covers ?? null);
  // What saving would change, and which question about it is on screen.
  const [change, setChange] = useState<{
    gain: string[];
    lose: string[];
    ticks: number;
  } | null>(null);
  const [asking, setAsking] = useState<"audience" | "ticks" | null>(null);
  // The second question's button takes the first one's place, so it rests for a
  // moment: a double tap never answers a question nobody has read.
  const [resting, setResting] = useState(false);
  useEffect(() => {
    if (!resting) return;
    const timer = setTimeout(() => setResting(false), 500);
    return () => clearTimeout(timer);
  }, [resting]);
  // The form's idempotency key, so a double submit makes one task.
  const [key] = useState(() => crypto.randomUUID());

  const set = <K extends keyof Values>(k: K, v: Values[K]) => {
    setValues((s) => ({ ...s, [k]: v }));
    const shown =
      k === "chosen" ? "audience" : k === "approverId" ? "approver" : k;
    setErrors((e) => ({ ...e, [shown]: undefined }));
  };

  // How many members the choice covers in the term, as it changes.
  const audienceKey = `${values.termId}|${values.chosen.join(",")}`;
  useEffect(() => {
    if (values.chosen.length === 0) return;
    let live = true;
    count({ termId: values.termId, audience: audienceOf(values.chosen) }).then(
      (r) => live && r.ok && setCovers(r.data),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // The key holds the term and the choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audienceKey]);

  const term = terms.find((t) => t.id === values.termId);
  const closing =
    values.dueOn && term
      ? values.dueOn > term.endsOn
        ? `It closes on its due date, ${taskDay(values.dueOn)}.`
        : `It closes ${taskDay(term.endsOn)}, at the end of ${term.name}.`
      : "Choose a due date.";

  const input = () => ({
    title: values.title,
    instructions: values.instructions,
    termId: values.termId,
    dueOn: values.dueOn,
    how: values.how,
    approverMemberId: values.how === "form" ? values.approverId : null,
    audience: audienceOf(values.chosen),
  });

  function check(): boolean {
    const found: Errors = {};
    if (!values.title.trim()) found.title = "Give the task a title.";
    if (!values.dueOn) found.dueOn = "Choose a due date.";
    if (values.chosen.length === 0) found.audience = "Choose who it's for.";
    setErrors(found);
    const wrong = Object.keys(found);
    focusField(...wrong);
    return !wrong.length;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !check()) return;
    if (task) {
      // A change to who it's for is confirmed first, and so is one to a form,
      // which removes the ticks.
      const saved = initial.chosen.slice().sort().join(",");
      if (
        saved !== values.chosen.slice().sort().join(",") ||
        initial.termId !== values.termId ||
        initial.how !== values.how
      ) {
        setSaving(true);
        try {
          const r = await within15s(
            describeChange({
              id: task.id,
              termId: values.termId,
              audience: audienceOf(values.chosen),
              how: values.how,
            }),
            { read: true },
          );
          if (!r.ok) throw new Error(r.error);
          const first =
            r.data.gain.length || r.data.lose.length
              ? "audience"
              : r.data.ticks
                ? "ticks"
                : null;
          if (first) {
            setChange(r.data);
            setAsking(first);
            setSaving(false);
            return;
          }
        } catch {
          toast.error(FAILED);
          setSaving(false);
          return;
        }
      }
    }
    await save();
  }

  async function save() {
    setSaving(true);
    try {
      const result = await within15s(
        task
          ? update({ id: task.id, ...input() })
          : create({ id: key, ...input() }),
      );
      if (result.ok) {
        const keptFirst = saidKeptFirst(result, {
          label: "Edit",
          onClick: () => router.push(`/tasks/${key}/edit`),
        });
        if (!keptFirst) toast.success("Saved.");
        leaving.saved();
        // A task done by a form goes on to build it; any other to the task,
        // where officers reach Who's done and Edit task.
        const id = task?.id ?? key;
        // The page is kept for when the officer comes back, ready to save again.
        startTransition(() => {
          if (!task) startOver();
          setSaving(false);
          setAsking(null);
          router.push(
            // What the first try saved may not be done by a form.
            values.how === "form" && initial.how !== "form" && !keptFirst
              ? `/tasks/${id}/form`
              : `/tasks/${id}`,
          );
        });
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        const found: Errors = {
          title: f.title?.[0],
          dueOn: f.dueOn?.[0],
          termId: f.termId?.[0],
          approver: f.approverMemberId?.[0],
          audience: f.audience?.[0] ?? f[""]?.[0],
        };
        setErrors(found);
        focusRefused(
          ...(Object.keys(found) as (keyof Errors)[]).filter((k) => found[k]),
        );
        setAsking(null);
      } else {
        throw new Error(result.error);
      }
    } catch {
      toast.error(FAILED);
    }
    setSaving(false);
  }

  return (
    <>
      <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
        {leaving.question}
        <div className="flex flex-col gap-4">
          <Field id="title" label="Title" error={errors.title}>
            {(props) => (
              <input
                {...props}
                value={values.title}
                maxLength={200}
                onChange={(e) => set("title", e.target.value)}
                className={fieldClass(errors.title)}
              />
            )}
          </Field>
          <Field id="instructions" label="Instructions" optional>
            {(props) => (
              <textarea
                {...props}
                value={values.instructions}
                maxLength={5000}
                rows={4}
                onChange={(e) => set("instructions", e.target.value)}
                className={cn(fieldClass(), "h-auto py-2 md:h-auto lg:h-auto")}
              />
            )}
          </Field>
          <Field id="termId" label="Term" error={errors.termId}>
            {(props) => (
              <select
                {...props}
                value={values.termId}
                onChange={(e) => set("termId", e.target.value)}
                className={cn(fieldClass(errors.termId), "md:w-50")}
              >
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            id="dueOn"
            label="Due date"
            error={errors.dueOn}
            below={closing}
          >
            {(props) => (
              <input
                {...props}
                type="date"
                value={values.dueOn}
                onChange={(e) => set("dueOn", e.target.value)}
                className={cn(fieldClass(errors.dueOn), "md:w-50")}
              />
            )}
          </Field>
          <Field
            id="audience"
            label="Who it's for"
            hint="People who join a group or position later get the task too."
            error={errors.audience}
            below={
              values.chosen.length === 0
                ? "Choose who it's for."
                : covers !== null && `Covers ${plural(covers, "member")}`
            }
          >
            {(props) => (
              <MemberPicker
                id={props.id}
                describedBy={props["aria-describedby"]}
                error={errors.audience}
                members={choices}
                chosen={values.chosen}
                onChange={(ids) => set("chosen", ids)}
                label={PICKER}
                title="Who it's for"
                placeholder={PICKER}
                chosenDetail
              />
            )}
          </Field>
          <Field id="how" label="How it's done" below={HOW[values.how]}>
            {(props) => (
              <select
                {...props}
                value={values.how}
                onChange={(e) => set("how", e.target.value as Values["how"])}
                className={cn(fieldClass(), "md:w-80")}
              >
                <option value="tick">They tick it off</option>
                {(formBuilder || values.how === "form") && (
                  <option value="form">A form</option>
                )}
              </select>
            )}
          </Field>
          {values.how === "form" && (
            <Field
              id="approver"
              label="Who approves"
              hint="They're notified of each submission."
              error={errors.approver}
            >
              {(props) => (
                <PickOne
                  id={props.id}
                  items={approvers}
                  value={values.approverId}
                  onChange={(id) => set("approverId", id)}
                  label="Who approves"
                  title="Who approves"
                  error={errors.approver}
                  describedBy={props["aria-describedby"]}
                />
              )}
            </Field>
          )}
        </div>
        <FormButtons
          submit={
            values.how === "form" && !task
              ? "Next: build the form"
              : task
                ? "Save changes"
                : "Create task"
          }
          busy={saving}
          busyLabel="Saving…"
          quiet
          onCancel={() =>
            leaving.go(task ? `/tasks/${task.id}` : "/requirements?tab=tasks")
          }
        />
      </form>

      {task && (
        <DeleteTask id={task.id} title={task.title} covers={task.covers} />
      )}

      <Dialog
        open={asking === "audience"}
        onOpenChange={(o) => !o && !saving && setAsking(null)}
      >
        {change && (
          <DialogContent
            title="Save who it's for?"
            description={
              <>
                {[
                  change.gain.length > 0 &&
                    `${plural(change.gain.length, "member")} ${change.gain.length === 1 ? "gets" : "get"} this task`,
                  change.lose.length > 0 &&
                    `${change.lose.length} ${change.lose.length === 1 ? "loses" : "lose"} it`,
                ]
                  .filter(Boolean)
                  .join(" and ")}
                .
              </>
            }
            bodyClassName="*:first:mt-0"
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  busy={saving}
                  onClick={() => {
                    if (!change.ticks) return void save();
                    setAsking("ticks");
                    setResting(true);
                  }}
                >
                  Save changes
                </Button>
              </>
            }
          >
            <Affected
              rows={[
                ...(change.gain.length
                  ? [
                      {
                        label: `Get it: ${change.gain.length}`,
                        names: change.gain,
                      },
                    ]
                  : []),
                ...(change.lose.length
                  ? [
                      {
                        label: `Lose it: ${change.lose.length}`,
                        names: change.lose,
                      },
                    ]
                  : []),
              ]}
            />
          </DialogContent>
        )}
      </Dialog>
      <Dialog
        open={asking === "ticks"}
        onOpenChange={(o) => !o && !saving && setAsking(null)}
      >
        {change && (
          <DialogContent
            title="Make this task a form?"
            description={
              change.ticks === 1
                ? "1 member has ticked it off. Their tick is removed, and they fill in the form instead. Changing it back later doesn't bring the tick back."
                : `${change.ticks} members have ticked it off. Their ticks are removed, and they fill in the form instead. Changing it back later doesn't bring the ticks back.`
            }
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  disabled={resting}
                  onClick={() => void save()}
                >
                  Make it a form
                </Button>
              </>
            }
          />
        )}
      </Dialog>
    </>
  );
}

/** The edit form's last section: deleting the task, once confirmed. */
function DeleteTask({
  id,
  title,
  covers,
}: {
  id: string;
  title: string;
  covers: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function confirm() {
    if (deleting) return;
    setDeleting(true);
    try {
      const result = await within15s(remove({ id }));
      if (!result.ok) throw new Error(result.error);
      // Placeholder copy, not yet worded by the designer.
      toast.success(`Deleted ${title}.`);
      router.push("/requirements?tab=tasks");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error(`Couldn't delete ${title}. Try again.`);
      setDeleting(false);
    }
  }

  return (
    <section className="mt-8 border-t border-border-default pt-6">
      {/* Placeholder copy, not yet worded by the designer. */}
      <h2 className="text-base leading-6 font-semibold">Delete task</h2>
      <Button
        variant="danger-outline"
        className="mt-3"
        onClick={() => setOpen(true)}
      >
        Delete task…
      </Button>
      <Dialog open={open} onOpenChange={(o) => !deleting && setOpen(o)}>
        <DialogContent
          title={`Delete ${title}?`}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={deleting}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={deleting}
                onClick={() => void confirm()}
              >
                Delete task
              </Button>
            </>
          }
        >
          <p className={TYPE.body}>
            It leaves the task lists of {plural(covers, "member")}, and the
            record of who did it goes too.
          </p>
        </DialogContent>
      </Dialog>
    </section>
  );
}
