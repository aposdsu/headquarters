"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Copy,
  Ellipsis,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, fieldClass, fieldTap } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { StatusLabel } from "@/components/ui/status-label";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { focusField } from "@/lib/focus-field";
import { cn, within15s } from "@/lib/utils";
import {
  canBranch,
  findLoops,
  hasOptions,
  KIND_LABELS,
  MAX_QUESTIONS,
  MAX_SECTIONS,
  QUESTION_KINDS,
  SUBMIT,
  type QuestionKind,
} from "@/server/task-form-model";
import type { DeleteUploads } from "@/server/task-uploads";
import type { TaskForm } from "@/server/tasks";
import { Page } from "../../../../_shell/page-frame";
import { FormButtons } from "../../../members/form-buttons";
import { Affected, plural } from "../../../groups/parts";
import { describeForm, saveTaskForm } from "../../actions";
import {
  formOf,
  itemName,
  itemsOf,
  mended,
  newQuestion,
  newSection,
  NEXT,
  previewOf,
  questionsOf,
  sectionsOf,
  withoutSection,
  type QuestionDraft,
  type SectionDraft,
} from "./draft";
import { PreviewForm } from "../answer/answer-form";
import { usePreview } from "./use-preview";

// The form editor: a task's questions as boxes, one open at a time, with a box
// for each section between them once there are two. Nothing is saved until
// "Save form".

type Problems = {
  label?: string;
  options?: string;
  /** Goes back to an earlier section: the message, and the select to change. */
  loop?: { message: string; field: string };
};

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't save the form. Try again.";
// Placeholder copy, not yet worded by the designer.
const UNTITLED = "Untitled question";

type Removed = Extract<
  Awaited<ReturnType<typeof describeForm>>,
  { ok: true }
>["data"]["removed"];

const LOOP = "Choose a later section or Submit form.";

export const FormEditor = startsAfresh(OpenFormEditor);

function OpenFormEditor({
  taskId,
  taskTitle,
  children,
  form,
  deleteUploads: savedDeleteUploads,
  answered,
}: {
  taskId: string;
  taskTitle: string;
  /** What the page shows above the boxes. */
  children?: React.ReactNode;
  form: TaskForm;
  deleteUploads: DeleteUploads;
  /** How many members have sent answers. */
  answered: number;
}) {
  const router = useRouter();
  const {
    open: previewing,
    link: previewLink,
    show: showPreview,
    close: closePreview,
  } = usePreview();
  const [items, setItems] = useState(() => itemsOf(form));
  const box = useRef<HTMLDivElement>(null);
  useKeptRows(box, {
    label: "Questions",
    rows: items,
    // A form without sections still has one box for them, which isn't saved.
    saved: form.sections.length ? itemsOf(form) : questionsOf(itemsOf(form)),
    nameOf: itemName,
    onRestore: (kept) => setItems(mended(kept)),
  });
  const questions = questionsOf(items);
  const sections = sectionsOf(items);
  const [open, setOpen] = useState<string | null>(null);
  const [deleteUploads, setDeleteUploads] = useState(savedDeleteUploads);
  const [problems, setProblems] = useState<Record<string, Problems>>({});
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [items, deleteUploads],
    showsSaved: true,
    saving,
  });
  const { keep, showLatest, refused } = useKeptPage();
  // The questions whose answers this save would remove, while it asks.
  const [removed, setRemoved] = useState<Removed | null>(null);
  // The element to focus once the screen has redrawn.
  const focusAfter = useRef<string | null>(null);
  const setFocus = (id: string) => {
    focusAfter.current = id;
  };

  useEffect(() => {
    if (!focusAfter.current) return;
    focusField(focusAfter.current);
    focusAfter.current = null;
  });

  const clear = (key: string) => setProblems((p) => ({ ...p, [key]: {} }));

  const change = (key: string, edit: (q: QuestionDraft) => QuestionDraft) => {
    setItems((all) =>
      all.map((x) => (x.type === "question" && x.key === key ? edit(x) : x)),
    );
    clear(key);
  };

  const changeSection = (key: string, edit: Partial<SectionDraft>) => {
    setItems((all) =>
      all.map((x) =>
        x.type === "section" && x.key === key ? { ...x, ...edit } : x,
      ),
    );
    clear(key);
  };

  function add() {
    if (questions.length >= MAX_QUESTIONS) return;
    const q = newQuestion();
    setItems((all) => [...all, q]);
    setOpen(q.key);
    setFocus(`${q.key}-label`);
  }

  function addSection() {
    if (sections.length >= MAX_SECTIONS) return;
    const section = newSection();
    setItems((all) => [...all, section]);
    setFocus(`${section.key}-title`);
  }

  function move(key: string, by: -1 | 1) {
    setItems((all) => {
      const i = all.findIndex((x) => x.key === key);
      const j = i + by;
      // Section 1 stays first.
      if (i < 1 || j < 1 || j >= all.length) return all;
      const next = all.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    // Its number, and what counts as an earlier section, may have changed.
    setProblems({});
    setFocus(`${key}-${by < 0 ? "up" : "down"}`);
  }

  function duplicate(q: QuestionDraft) {
    if (questions.length >= MAX_QUESTIONS) return;
    const copy: QuestionDraft = {
      ...q,
      key: crypto.randomUUID(),
      id: undefined,
      options: q.options.map((o) => ({ ...o, key: crypto.randomUUID() })),
    };
    setItems(items.flatMap((x) => (x.key === q.key ? [x, copy] : [x])));
    setOpen(copy.key);
  }

  function remove(key: string) {
    const i = questions.findIndex((q) => q.key === key);
    const rest = questions.filter((q) => q.key !== key);
    setItems(items.filter((x) => x.key !== key));
    setOpen(rest[i]?.key ?? rest[i - 1]?.key ?? null);
  }

  function removeSection(key: string) {
    setItems(withoutSection(items, key));
    setProblems({});
  }

  /** The refusals the saved form would get, so most never leave the page. */
  function check(): Record<string, Problems> {
    const found: Record<string, Problems> = {};
    questions.forEach((q, i) => {
      const own: Problems = {};
      if (!q.label.trim()) own.label = `Give question ${i + 1} a title.`;
      if (hasOptions(q.kind) && !q.options.some((o) => o.label.trim())) {
        own.options = `Add at least one option to question ${i + 1}.`;
      }
      if (own.label || own.options) found[q.key] = own;
    });
    const saved = formOf(items);
    for (const loop of findLoops(saved.sections, saved.questions)) {
      const { message, section, question, option } = loop;
      const q = question === undefined ? undefined : questions[question];
      const key = q ? q.key : sections[section].key;
      const field = q ? `${q.options[option!].key}-goto` : `${key}-next`;
      if (!found[key]?.loop) {
        found[key] = { ...found[key], loop: { message, field } };
      }
    }
    return found;
  }

  /** Shows the problems, opens the first box with one and moves focus to it. */
  function show(found: Record<string, Problems>): boolean {
    setProblems(found);
    const first = items.find((x) => found[x.key]);
    if (!first) return false;
    const { label, options, loop } = found[first.key];
    if (first.type === "question") setOpen(first.key);
    setFocus(
      label || !(options || loop)
        ? `${first.key}-label`
        : options
          ? `${first.key}-add`
          : loop!.field,
    );
    return true;
  }

  /** Sections that loop can't be gone through, so they're shown instead. */
  function openPreview() {
    const loops = Object.entries(check()).flatMap(([key, { loop }]) =>
      loop ? [[key, { loop }] as const] : [],
    );
    if (loops.length) show(Object.fromEntries(loops));
    else showPreview();
  }

  /** Refused, and so asks again, if answers to any other question would go. */
  async function save(removesAnswers: string[]) {
    setSaving(true);
    keep();
    try {
      const form = { taskId, ...formOf(items) };
      const result = await within15s(
        saveTaskForm({ ...form, deleteUploads, removesAnswers }),
      );
      if (result.ok) {
        toast.success("Saved.");
        leaving.saved();
        // The page is kept for when the member comes back, ready to save again.
        startTransition(() => {
          setSaving(false);
          setRemoved(null);
          showLatest();
          router.push(`/tasks/${taskId}`);
        });
        return;
      }
      if (
        result.error === "invalid-input" &&
        result.fieldErrors.removesAnswers
      ) {
        const change = await within15s(describeForm(form), { read: true });
        if (!change.ok) throw new Error(change.error);
        setRemoved(change.data.removed);
        setSaving(false);
        return;
      }
      if (result.error === "invalid-input") {
        const found: Record<string, Problems> = {};
        for (const [field, messages] of Object.entries(result.fieldErrors)) {
          const [list, index, part] = field.split(".");
          if (list !== "questions") continue;
          const q = questions[Number(index)];
          if (!q || (part !== "label" && part !== "options")) continue;
          found[q.key] = { ...found[q.key], [part]: messages[0] };
        }
        if (show(found)) {
          setRemoved(null);
          setSaving(false);
          return;
        }
      }
      if (refused(result.error)) {
        setRemoved(null);
        setSaving(false);
        return;
      }
      throw new Error(result.error);
    } catch {
      toast.error(FAILED);
    }
    setSaving(false);
  }

  const loops = [
    ...new Set(items.flatMap((x) => problems[x.key]?.loop?.message ?? [])),
  ];
  const shared = (q: QuestionDraft) => ({
    q,
    number: questions.indexOf(q) + 1,
    problems: problems[q.key] ?? {},
  });
  // The section each box is in, counting from 0, as they're drawn in order.
  const sectionAt = (index: number) =>
    sectionsOf(items.slice(0, index + 1)).length - 1;

  const seen = previewing ? previewOf(items) : null;

  return (
    <Page
      title={`Form for ${taskTitle}`}
      width="form"
      sub={
        <span className={TYPE.small}>
          Members fill this in from the task.{" "}
          <button
            ref={previewLink}
            type="button"
            aria-haspopup="dialog"
            onClick={openPreview}
            className="text-link underline"
          >
            Preview
          </button>
          <Link
            href={`/tasks/${taskId}`}
            className="ml-2 hidden text-link underline lg:inline"
          >
            Back to the task
          </Link>
        </span>
      }
    >
      {children}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving && !show(check())) void save([]);
        }}
        noValidate
        className="pb-17.25 lg:pb-0"
      >
        {leaving.question}
        <div className="flex flex-col gap-4">
          <KeptNotice thing="task" busy={saving} className="" />
          <div ref={box} className="flex flex-col gap-4">
            {loops.map((message) => (
              <Flash key={message} variant="danger">
                {message}
              </Flash>
            ))}
            {answered > 0 && (
              <Flash variant="attention">
                {answered === 1 ? "1 member has" : `${answered} members have`}{" "}
                sent answers. Removing a question, or changing its type, removes
                their answers to it, files included.
              </Flash>
            )}
            {items.map((x, i) =>
              x.type === "section" ? (
                sections.length > 1 && (
                  <SectionBox
                    key={x.key}
                    section={x}
                    at={sectionAt(i)}
                    sections={sections}
                    loop={Boolean(problems[x.key]?.loop)}
                    change={(edit) => changeSection(x.key, edit)}
                    remove={() => removeSection(x.key)}
                  />
                )
              ) : x.key === open ? (
                <OpenQuestion
                  key={x.key}
                  {...shared(x)}
                  // Section 1's box is always the first.
                  first={i === 1}
                  last={i === items.length - 1}
                  at={sectionAt(i)}
                  sections={sections}
                  change={(edit) => change(x.key, edit)}
                  move={(by) => move(x.key, by)}
                  duplicate={() => duplicate(x)}
                  remove={() => remove(x.key)}
                  setFocus={setFocus}
                />
              ) : (
                <ClosedQuestion
                  key={x.key}
                  {...shared(x)}
                  onOpen={() => setOpen(x.key)}
                />
              ),
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={add}
                disabled={questions.length >= MAX_QUESTIONS}
              >
                <Plus aria-hidden />
                Add question
              </Button>
              <Button
                onClick={addSection}
                disabled={sections.length >= MAX_SECTIONS}
              >
                <Plus aria-hidden />
                Add section
              </Button>
            </div>
          </div>
          {questions.some((q) => q.kind === "file") && (
            <div className="mt-2 border-t border-border-default pt-6">
              <RadioGroup
                label="When uploaded files are deleted"
                value={deleteUploads}
                onChange={setDeleteUploads}
                options={[
                  {
                    value: "after-approval",
                    label: "After they're approved",
                    hint: "The record of who sent what, and when, stays.",
                  },
                  { value: "when-task-closes", label: "When the task closes" },
                ]}
              />
              <p
                role="status"
                className={cn("mt-2 text-fg-muted empty:hidden", TYPE.small)}
              >
                {deleteUploads !== savedDeleteUploads &&
                  "Files already deleted don't come back."}
              </p>
            </div>
          )}
        </div>
        <FormButtons
          submit="Save form"
          busy={saving}
          busyLabel="Saving…"
          quiet
          onCancel={() => leaving.go(`/tasks/${taskId}`)}
        />
      </form>
      <Dialog
        open={removed !== null}
        onOpenChange={(o) => !o && !saving && setRemoved(null)}
      >
        {removed && (
          <DialogContent
            title="Save this form?"
            description="Answers members sent to these questions are removed, approved ones included. This can't be undone."
            bodyClassName="*:first:mt-0"
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  onClick={() => void save(removed.map((q) => q.id))}
                >
                  Save and remove answers
                </Button>
              </>
            }
          >
            <KeptNotice thing="task" className="mb-3" />
            <Affected
              rows={removed.map((q) => ({
                key: q.id,
                label: (
                  <>
                    <span className="block break-words">{q.label}</span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {q.change === "removed" ? "Removed" : "Type changed"} ·{" "}
                      {plural(q.answers, "answer")}
                      {q.files > 0 && ` and ${plural(q.files, "file")}`}
                    </span>
                  </>
                ),
              }))}
            />
            <p className={cn("mt-3 text-fg-muted", TYPE.small)}>
              Nobody is asked to answer again.
            </p>
          </DialogContent>
        )}
      </Dialog>
      {/* Outside the editor's form, so nothing in the preview can save it. */}
      <Dialog open={previewing} onOpenChange={(on) => !on && closePreview()}>
        {seen && (
          <DialogContent
            title="Preview"
            // Answers typed in a preview are never kept.
            changed={false}
            footer={null}
            // The preview's buttons are its own, pinned to the bottom edge.
            bodyClassName="pb-0"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              previewLink.current?.focus();
            }}
            // Clipped, so the pinned buttons keep the rounded corners.
            className="overflow-hidden md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]"
          >
            <PreviewForm
              taskTitle={taskTitle}
              sections={seen.sections}
              questions={seen.questions}
              onClose={closePreview}
            />
          </DialogContent>
        )}
      </Dialog>
    </Page>
  );
}

const box = "overflow-hidden rounded-md border bg-canvas";
const boxHeader =
  "flex min-h-12 items-center gap-1 border-b border-border-default bg-canvas-subtle py-1 pr-2 pl-4";

/** Where a section or an option goes: the next section, a named one, or the end. */
function GoToSelect({
  value,
  at,
  sections,
  nextLabel,
  named,
  onChange,
  className,
  ...props
}: {
  /** NEXT, SUBMIT or a section's key. */
  value: string;
  /** The section it's in, counting from 0. */
  at: number;
  sections: SectionDraft[];
  nextLabel: string;
  /** The words for section 3, "Go to section 3" say, before its title. */
  named: (number: number) => string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"select">, "value" | "onChange">) {
  const last = at === sections.length - 1;
  return (
    <select
      {...props}
      // After the last section comes the end of the form.
      value={last && value === NEXT ? SUBMIT : value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      {!last && <option value={NEXT}>{nextLabel}</option>}
      {sections.map(
        (s, i) =>
          // Its own section shows only once a move has made it the choice.
          (i !== at || value === s.key) && (
            <option key={s.key} value={s.key}>
              {named(i + 1)}
              {s.title.trim() && `: ${s.title.trim()}`}
            </option>
          ),
      )}
      <option value={SUBMIT}>Submit form</option>
    </select>
  );
}

/** A section: its title, its description and what comes after it. */
function SectionBox({
  section,
  at,
  sections,
  loop,
  change,
  remove,
}: {
  section: SectionDraft;
  at: number;
  sections: SectionDraft[];
  /** What comes after it is an earlier section. */
  loop: boolean;
  change: (edit: Partial<SectionDraft>) => void;
  remove: () => void;
}) {
  const heading = `Section ${at + 1} of ${sections.length}`;
  const error = loop ? LOOP : undefined;
  return (
    <section aria-label={heading} className={cn(box, "border-border-default")}>
      <div className={boxHeader}>
        <h2 className={cn("mr-auto", TYPE.sectionTitle)}>{heading}</h2>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="invisible"
              size="icon"
              aria-label={`More for section ${at + 1}`}
            >
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {at === 0 ? (
              <DropdownMenuItem disabled className="items-start py-1.5">
                <Trash2 aria-hidden className="mt-0.5" />
                <DropdownMenuItemText reason="The form starts here">
                  Delete section
                </DropdownMenuItemText>
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                className="text-danger-fg [&_svg]:text-danger-fg"
                onSelect={remove}
              >
                <Trash2 aria-hidden />
                Delete section
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-col gap-4 p-4">
        <Field id={`${section.key}-title`} label="Section title">
          {(props) => (
            <input
              {...props}
              value={section.title}
              maxLength={200}
              onChange={(e) => change({ title: e.target.value })}
              className={fieldClass()}
            />
          )}
        </Field>
        <Field id={`${section.key}-description`} label="Description" optional>
          {(props) => (
            <textarea
              {...props}
              value={section.description}
              maxLength={500}
              rows={3}
              onChange={(e) => change({ description: e.target.value })}
              className={cn(fieldClass(), "h-auto py-2 md:h-auto lg:h-auto")}
            />
          )}
        </Field>
        <Field
          id={`${section.key}-next`}
          label="After this section"
          error={error}
        >
          {(props) => (
            <GoToSelect
              {...props}
              value={section.next}
              at={at}
              sections={sections}
              nextLabel="Go to the next section"
              named={(n) => `Go to section ${n}`}
              onChange={(next) => change({ next })}
              className={fieldClass(error)}
            />
          )}
        </Field>
      </div>
    </section>
  );
}

/** A closed question: one row to open it. */
function ClosedQuestion({
  q,
  number,
  problems,
  onOpen,
}: {
  q: QuestionDraft;
  number: number;
  problems: Problems;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        box,
        "flex min-h-14 w-full flex-wrap items-center gap-2 px-4 py-3 text-left hover:bg-control-hover",
        problems.label || problems.options || problems.loop
          ? "border-danger-fg"
          : "border-border-default",
      )}
    >
      <span className="min-w-20 flex-1">
        <span className={cn("block truncate", TYPE.itemTitle)}>
          {number}. {q.label.trim() || UNTITLED}
        </span>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {KIND_LABELS[q.kind]}
        </span>
      </span>
      {q.required && <StatusLabel>Required</StatusLabel>}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
    </button>
  );
}

/** The open question: its fields, and the buttons that move, copy and delete it. */
function OpenQuestion({
  q,
  number,
  first,
  last,
  at,
  sections,
  problems,
  change,
  move,
  duplicate,
  remove,
  setFocus,
}: {
  q: QuestionDraft;
  number: number;
  first: boolean;
  last: boolean;
  /** The section it's in, counting from 0. */
  at: number;
  sections: SectionDraft[];
  problems: Problems;
  change: (edit: (q: QuestionDraft) => QuestionDraft) => void;
  move: (by: -1 | 1) => void;
  duplicate: () => void;
  remove: () => void;
  setFocus: (id: string) => void;
}) {
  const addOption = () => {
    const key = crypto.randomUUID();
    change((d) => ({
      ...d,
      options: [...d.options, { key, label: "", goTo: NEXT }],
    }));
    setFocus(`${key}-option`);
  };
  const changeOption = (key: string, edit: { label?: string; goTo?: string }) =>
    change((d) => ({
      ...d,
      options: d.options.map((x) => (x.key === key ? { ...x, ...edit } : x)),
    }));
  const mayBranch = sections.length > 1 && canBranch(q.kind);
  const optionsError = problems.options ?? (problems.loop && LOOP);
  return (
    <section
      aria-label={`Question ${number}`}
      className={cn(box, "border-border-default")}
    >
      <div className={boxHeader}>
        <h2 className={cn("mr-auto", TYPE.sectionTitle)}>Question {number}</h2>
        <Button
          id={`${q.key}-up`}
          variant="invisible"
          size="icon"
          aria-label="Move up"
          disabled={first}
          onClick={() => move(-1)}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button
          id={`${q.key}-down`}
          variant="invisible"
          size="icon"
          aria-label="Move down"
          disabled={last}
          onClick={() => move(1)}
        >
          <ArrowDown aria-hidden />
        </Button>
        {/* Not modal: a modal menu hides the rest of the page from screen readers. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="invisible" size="icon" aria-label="More">
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={duplicate}>
              <Copy aria-hidden />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-danger-fg [&_svg]:text-danger-fg"
              onSelect={remove}
            >
              <Trash2 aria-hidden />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-col gap-4 p-4">
        <Field id={`${q.key}-label`} label="Question" error={problems.label}>
          {(props) => (
            <input
              {...props}
              value={q.label}
              maxLength={500}
              onChange={(e) => change((d) => ({ ...d, label: e.target.value }))}
              className={fieldClass(problems.label)}
            />
          )}
        </Field>
        <Field id={`${q.key}-help`} label="Help text" optional>
          {(props) => (
            <input
              {...props}
              value={q.help}
              maxLength={500}
              onChange={(e) => change((d) => ({ ...d, help: e.target.value }))}
              className={fieldClass()}
            />
          )}
        </Field>
        <Field id={`${q.key}-type`} label="Type">
          {(props) => (
            <select
              {...props}
              value={q.kind}
              onChange={(e) =>
                change((d) => ({ ...d, kind: e.target.value as QuestionKind }))
              }
              className={cn(fieldClass(), "md:w-80")}
            >
              {QUESTION_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {hasOptions(q.kind) && (
          <fieldset aria-describedby={optionsError && `${q.key}-options-error`}>
            <legend className="font-semibold">Options</legend>
            <ul className="mt-2 flex flex-col gap-2">
              {q.options.map((o, i) => (
                <li
                  key={o.key}
                  className="flex items-center gap-2 max-md:flex-wrap"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 border border-border-field bg-canvas",
                      q.kind === "checkboxes" ? "rounded-sm" : "rounded-full",
                    )}
                  />
                  <label className={cn(fieldTap, "min-w-0 flex-1")}>
                    <input
                      id={`${o.key}-option`}
                      aria-label={`Option ${i + 1}`}
                      value={o.label}
                      maxLength={200}
                      onChange={(e) =>
                        changeOption(o.key, { label: e.target.value })
                      }
                      className={fieldClass()}
                    />
                  </label>
                  {mayBranch && q.branch && (
                    <GoToSelect
                      id={`${o.key}-goto`}
                      // Placeholder copy, not yet worded by the designer.
                      aria-label={`After ${o.label.trim() || `option ${i + 1}`}`}
                      aria-invalid={
                        problems.loop?.field === `${o.key}-goto` || undefined
                      }
                      value={o.goTo}
                      at={at}
                      sections={sections}
                      nextLabel="Next section"
                      named={(n) => `Section ${n}`}
                      onChange={(goTo) => changeOption(o.key, { goTo })}
                      className={cn(
                        fieldClass(
                          problems.loop?.field === `${o.key}-goto`
                            ? LOOP
                            : undefined,
                        ),
                        // On phones it has the line under its option.
                        "max-md:order-last max-md:ml-6 max-md:w-[calc(100%-24px)] md:w-[46%] md:shrink-0",
                      )}
                    />
                  )}
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Remove option ${o.label.trim() || i + 1}`}
                    onClick={() =>
                      change((d) => ({
                        ...d,
                        options: d.options.filter((x) => x.key !== o.key),
                      }))
                    }
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
            <Button id={`${q.key}-add`} className="mt-2" onClick={addOption}>
              <Plus aria-hidden />
              Add option
            </Button>
            {optionsError && (
              <FieldError id={`${q.key}-options-error`}>
                {optionsError}
              </FieldError>
            )}
          </fieldset>
        )}
        {q.kind === "file" && (
          <p className={cn("text-fg-muted", TYPE.small)}>
            Members can upload one image or PDF up to 10 MB. Only they and the
            people who approve this task can see it.
          </p>
        )}
        <div className="flex flex-col gap-4 border-t border-border-default pt-2">
          <SwitchRow
            id={`${q.key}-required`}
            label="Required"
            checked={q.required}
            onChange={(on) => change((d) => ({ ...d, required: on }))}
          />
          {mayBranch && (
            <SwitchRow
              id={`${q.key}-branch`}
              label="Go to a section based on the answer"
              checked={q.branch}
              onChange={(on) => change((d) => ({ ...d, branch: on }))}
            />
          )}
        </div>
      </div>
    </section>
  );
}

function SwitchRow({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
