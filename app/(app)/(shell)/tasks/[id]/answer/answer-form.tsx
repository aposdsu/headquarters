"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { StepIndicator } from "@/components/ui/step-indicator";
import { TYPE } from "@/components/ui/type";
import { draftKey } from "@/lib/drafts";
import { useHydrated } from "@/lib/use-media";
import type { UploadSettings } from "@/lib/uploads";
import { cn, within15s } from "@/lib/utils";
import {
  askedQuestions,
  isEmptyAnswer,
  isFileAnswer,
  pathOf,
  type Answer,
  type Answers,
  type FormQuestion,
  type FormSection,
} from "@/server/task-form-model";
import { FormButtons } from "../../../members/form-buttons";
import { sendAnswers } from "../../actions";
import { FileQuestion, focusControl } from "./file-question";

// The form a member fills in for a task: each question a field of its own
// kind, "Send answers" at the end. Sending again replaces what they sent. A form
// with sections shows one at a time, along the path the answers lead through,
// and keeps unsent answers on this device as the member moves between them.

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't send your answers. Try again.";
const EMPTY = "Answer this question.";

/** The answers a question holds before anything is typed, or from what was sent. */
function valuesFor(questions: FormQuestion[], sent: Answers): Answers {
  return Object.fromEntries(
    questions.map((q): [string, Answer] => {
      const answer = sent[q.id];
      return q.kind === "checkboxes"
        ? [q.id, Array.isArray(answer) ? answer : []]
        : q.kind === "file" && isFileAnswer(answer)
          ? [q.id, answer]
          : [q.id, typeof answer === "string" ? answer : ""];
    }),
  );
}

/** Answers not sent yet, and the section the member had reached. */
type Draft = {
  values: Answers;
  at: string;
  /** When the answers it started from were sent, or null for the first time. */
  sentAt: number | null;
};

function readDraft(key: string, sentAt: number | null): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? "null");
    // Answers sent since, from another device say, replace the draft.
    return d && typeof d.values === "object" && d.values && d.sentAt === sentAt
      ? d
      : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
  } catch {
    // Storage is full or blocked: the answers still live in the page.
  }
}

type Props = {
  taskId: string;
  memberId: string;
  taskTitle: string;
  /** Empty for a form without sections. */
  sections: FormSection[];
  questions: FormQuestion[];
  /** What the member sent before, by question id. */
  initial: Answers;
  uploadSettings: UploadSettings;
  /** When they sent it, or null when they haven't. */
  sentAt: number | null;
};

/** A form with sections waits for the browser, which alone holds the draft. */
export function AnswerForm(props: Props) {
  const hydrated = useHydrated();
  if (props.sections.length > 0 && !hydrated) return null;
  return <Form {...props} />;
}

function Form({
  taskId,
  memberId,
  taskTitle,
  sections,
  questions,
  initial,
  uploadSettings,
  sentAt,
}: Props) {
  const router = useRouter();
  const sectioned = sections.length > 0;
  const key = draftKey("task-form-draft", memberId, taskId);
  const [draft] = useState(() => (sectioned ? readDraft(key, sentAt) : null));
  const [values, setValues] = useState<Answers>(() =>
    valuesFor(questions, draft?.values ?? initial),
  );
  const [at, setAt] = useState(draft?.at ?? sections[0]?.id);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  // "Next" becomes "Send answers" in the same place, so it rests for a moment
  // after a move: a double tap never sends a section nobody has seen.
  const [resting, setResting] = useState(false);
  // The questions with a file still on its way.
  const [uploading, setUploading] = useState<string[]>([]);
  useEffect(() => {
    if (!resting) return;
    const timer = setTimeout(() => setResting(false), 500);
    return () => clearTimeout(timer);
  }, [resting]);

  // Once sent, the page stays in the document, hidden, after the member leaves
  // it, so clear what's typed there: the task page shows the answers. If the
  // hidden page comes back (the browser's Back), fetch the saved answers; the
  // key changes with them, so the form starts again from what was sent.
  const sentOk = useRef(false);
  const cleared = useRef(false);
  useLayoutEffect(() => {
    if (cleared.current) {
      cleared.current = false;
      router.refresh();
    }
    return () => {
      if (!sentOk.current) return;
      sentOk.current = false;
      cleared.current = true;
      setValues(valuesFor(questions, {}));
      setSending(false);
    };
  }, [questions, router]);

  const path = pathOf(sections, questions, values);
  // The section reached may be off the path once the form has changed.
  const step = Math.max(
    path.findIndex((s) => s.id === at),
    0,
  );
  const section = path[step];
  const next = path[step + 1];
  const shown = section
    ? questions.filter((q) => q.sectionId === section.id)
    : questions;

  // The element to focus once the screen has redrawn.
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    if (!focusAfter.current) return;
    const field = document.getElementById(focusAfter.current);
    focusAfter.current = null;
    field?.scrollIntoView({ block: "center" });
    field?.focus();
    // A question with several controls can't take the focus itself.
    if (field && document.activeElement !== field) focusControl(field);
  });

  /** Opens a section, keeping the answers so far on this device. */
  function goTo(id: string) {
    writeDraft(key, { values, at: id, sentAt });
    setAt(id);
    setErrors({});
    // Leaving a section stops its uploads.
    setUploading([]);
    setResting(true);
    focusAfter.current = "page-title";
  }

  const set = (id: string, value: Answer) => {
    setValues((v) => ({ ...v, [id]: value }));
    setErrors((e) =>
      Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)),
    );
  };

  /** Shows what's empty, and goes to the first question with an error. */
  function show(found: Record<string, string>): boolean {
    const first = questions.find((q) => found[q.id]);
    if (!first) return false;
    if (first.sectionId) setAt(first.sectionId);
    setErrors(found);
    focusAfter.current = `q-${first.id}`;
    return true;
  }

  const emptyIn = (asked: FormQuestion[]) =>
    Object.fromEntries(
      asked
        .filter((q) => q.required && isEmptyAnswer(values[q.id]))
        .map((q) => [q.id, EMPTY]),
    );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending || resting || uploading.length || show(emptyIn(shown))) return;
    if (next) {
      goTo(next.id);
      return;
    }
    // An earlier section can have a new question since the draft was kept.
    if (show(emptyIn(askedQuestions(sections, questions, values)))) return;
    setSending(true);
    // The last section's answers survive a send that fails, too.
    if (section) writeDraft(key, { values, at: section.id, sentAt });
    try {
      const result = await within15s(sendAnswers({ taskId, answers: values }));
      if (result.ok) {
        toast.success("Sent.");
        writeDraft(key, null);
        sentOk.current = true;
        router.push(`/tasks/${taskId}`);
        return;
      }
      if (result.error === "invalid-input") {
        const found = Object.fromEntries(
          Object.entries(result.fieldErrors).map(([id, m]) => [id, m[0]]),
        );
        if (show(found)) {
          setSending(false);
          return;
        }
      }
      // The task closed, or the answers were approved, while this was open.
      if (result.error === "closed") {
        writeDraft(key, null);
        router.push(`/tasks/${taskId}`);
        return;
      }
      throw new Error(result.error);
    } catch {
      toast.error(FAILED);
    }
    setSending(false);
  }

  const missing = Object.keys(errors).length;
  const form = (
    <form onSubmit={submit} noValidate className="pb-[69px] lg:pb-0">
      <div className="flex flex-col gap-4">
        {missing > 1 && (
          <Flash variant="danger">
            Answer {missing} questions before sending.
          </Flash>
        )}
        {shown.map((q) => {
          const value = values[q.id];
          const before = initial[q.id];
          return q.kind === "file" ? (
            <FileQuestion
              key={q.id}
              q={q}
              taskId={taskId}
              value={isFileAnswer(value) ? value : null}
              sent={isFileAnswer(before) ? before.fileId : null}
              inDraft={(fileId) => {
                const saved = sectioned && readDraft(key, sentAt)?.values[q.id];
                return isFileAnswer(saved) && saved.fileId === fileId;
              }}
              settings={uploadSettings}
              error={errors[q.id]}
              onChange={(file) => set(q.id, file ?? "")}
              onBusy={(busy) =>
                setUploading((all) => [
                  ...all.filter((id) => id !== q.id),
                  ...(busy ? [q.id] : []),
                ])
              }
            />
          ) : (
            <Question
              key={q.id}
              q={q}
              value={value}
              error={errors[q.id]}
              onChange={(v) => set(q.id, v)}
            />
          );
        })}
      </div>
      <FormButtons
        submit={
          uploading.length
            ? "Uploading…"
            : next
              ? next.title
                ? `Next: ${next.title}`
                : "Next"
              : "Send answers"
        }
        busy={sending}
        disabled={resting || uploading.length > 0}
        busyLabel="Sending…"
        quiet={step === 0}
        cancelLabel={step === 0 ? "Cancel" : "Back"}
        onCancel={() =>
          step === 0
            ? router.push(`/tasks/${taskId}`)
            : goTo(path[step - 1]!.id)
        }
      />
    </form>
  );
  if (!section) return form;
  return (
    <>
      <StepIndicator
        unit="Section"
        step={step + 1}
        steps={path.length}
        className="mb-3"
      />
      <h1
        id="page-title"
        tabIndex={-1}
        className={cn(
          "text-xl leading-7 font-semibold lg:text-2xl lg:leading-8",
          section.description ? "mb-1" : "mb-4",
        )}
      >
        {section.title || taskTitle}
      </h1>
      {section.description && (
        <p className="mb-4 break-words whitespace-pre-line text-fg-muted">
          {section.description}
        </p>
      )}
      {form}
    </>
  );
}

/** One question as the field its kind calls for. */
function Question({
  q,
  value,
  error,
  onChange,
}: {
  q: FormQuestion;
  value: Answer;
  error?: string;
  onChange: (value: Answer) => void;
}) {
  const id = `q-${q.id}`;
  const text = typeof value === "string" ? value : "";
  const ticked = Array.isArray(value) ? value : [];

  if (q.kind === "choice" || q.kind === "checkboxes") {
    // Several controls share one label, so the question is the group's.
    return (
      <div>
        <p id={`${id}-label`} className="font-semibold">
          {q.label}
          {!q.required && (
            <span className="font-normal text-fg-muted"> (Optional)</span>
          )}
        </p>
        {q.help && (
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{q.help}</p>
        )}
        <div id={id} className="mt-2">
          {q.kind === "choice" ? (
            <RadioGroup
              hideLabel
              label={q.label}
              value={text}
              onChange={onChange}
              options={q.options.map((o) => ({
                value: o.label,
                label: o.label,
              }))}
            />
          ) : (
            <fieldset className="flex flex-col">
              <legend className="sr-only">{q.label}</legend>
              {q.options.map((o) => (
                <CheckboxRow
                  key={o.label}
                  checked={ticked.includes(o.label)}
                  onCheckedChange={(on) =>
                    onChange(
                      on
                        ? [...ticked, o.label]
                        : ticked.filter((x) => x !== o.label),
                    )
                  }
                >
                  {o.label}
                </CheckboxRow>
              ))}
            </fieldset>
          )}
        </div>
        {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      </div>
    );
  }

  return (
    <Field
      id={id}
      label={q.label}
      optional={!q.required}
      hint={q.help || undefined}
      error={error}
    >
      {(props) =>
        q.kind === "paragraph" ? (
          <textarea
            {...props}
            value={text}
            maxLength={5000}
            rows={4}
            onChange={(e) => onChange(e.target.value)}
            className={cn(fieldClass(error), "h-auto py-2 md:h-auto lg:h-auto")}
          />
        ) : q.kind === "dropdown" ? (
          <select
            {...props}
            value={text}
            onChange={(e) => onChange(e.target.value)}
            className={fieldClass(error)}
          >
            <option value="" />
            {q.options.map((o) => (
              <option key={o.label} value={o.label}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            {...props}
            type={q.kind === "date" ? "date" : "text"}
            value={text}
            maxLength={500}
            onChange={(e) => onChange(e.target.value)}
            className={cn(
              fieldClass(error),
              q.kind === "date" && "md:w-[200px]",
            )}
          />
        )
      }
    </Field>
  );
}
