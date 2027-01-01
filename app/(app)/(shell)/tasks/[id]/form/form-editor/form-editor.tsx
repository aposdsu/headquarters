"use client";

import { Plus } from "lucide-react";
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
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { focusField } from "@/lib/focus-field";
import { cn, within15s, couldnt } from "@/lib/utils";
import {
  findLoops,
  hasOptions,
  MAX_QUESTIONS,
  MAX_SECTIONS,
} from "@/server/task-form-model";
import type { DeleteUploads } from "@/server/task-uploads";
import type { TaskForm } from "@/server/tasks";
import { Page } from "../../../../../_shell/page-frame";
import { FormButtons } from "../../../../members/form-buttons";
import { Affected, plural } from "../../../../groups/parts";
import { describeForm, saveTaskForm } from "../../../actions";
import {
  formOf,
  itemName,
  itemsOf,
  mended,
  newQuestion,
  newSection,
  previewOf,
  questionsOf,
  sectionsOf,
  withoutSection,
  type QuestionDraft,
  type SectionDraft,
} from "../draft";
import { PreviewForm } from "../../answer/answer-form";
import { usePreview } from "../use-preview";
import { ClosedQuestion } from "./closed-question";
import { OpenQuestion } from "./open-question";
import { Problems } from "./question-problems";
import { SectionBox } from "./section-box";

// The form editor: a task's questions as boxes, one open at a time, with a box
// for each section between them once there are two. Nothing is saved until
// "Save form".

type Removed = Extract<
  Awaited<ReturnType<typeof describeForm>>,
  { ok: true }
>["data"]["removed"];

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
    } catch (error) {
      toast.error(couldnt("save the form", error));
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
