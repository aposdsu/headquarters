"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { StepIndicator } from "@/components/ui/step-indicator";
import { TYPE } from "@/components/ui/type";
import {
  differs,
  readUnsent,
  unsentKey,
  withoutGone,
  writeUnsent,
} from "@/lib/unsent-answers";
import { useHydrated } from "@/lib/use-media";
import type { UploadSettings } from "@/lib/uploads";
import { cn, within15s } from "@/lib/utils";
import {
  askedQuestions,
  hasOptions,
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
import { doneDay } from "../../words";
import type { PreviewOption } from "../form/draft";
import { FileQuestion, focusControl } from "./file-question";

// The form a member fills in for a task: each question a field of its own
// kind, "Send answers" at the end. Sending again replaces what they sent. A form
// with sections shows one at a time, along the path the answers lead through.
// Answers are kept on this device as they're typed, until they're sent.
// The editor's preview is this same form, which keeps and sends nothing.

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't send your answers. Try again.";
const EMPTY = "Answer this question.";
const UNTITLED_QUESTION = "Untitled question";
const UNTITLED_SECTION = "Untitled section";
const END_ID = "preview-end";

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

type Props = {
  taskId: string;
  memberId: string;
  taskTitle: string;
  /** Empty for a form without sections. */
  sections: FormSection[];
  questions: FormQuestion[];
  /** What the member sent before, by question id. */
  initial: Answers;
  /** The files they've uploaded that HQ still has, sent or not. */
  held: string[];
  /** Null where nothing uploads, as in the preview. */
  uploadSettings: UploadSettings | null;
  /** When they sent it, or null when they haven't. */
  sentAt: number | null;
  timeZone: string;
};

/** The form waits for the browser, which alone holds unsent answers. */
export function AnswerForm(props: Props) {
  return useHydrated() ? <Form {...props} /> : null;
}

/** The form as a member first meets it, for the editor to try out. */
export function PreviewForm({
  onClose,
  ...form
}: Pick<Props, "taskTitle" | "sections" | "questions"> & {
  onClose: () => void;
}) {
  return (
    <Form
      {...form}
      taskId=""
      memberId=""
      initial={{}}
      held={[]}
      uploadSettings={null}
      sentAt={null}
      timeZone=""
      onClosePreview={onClose}
    />
  );
}

function Form({
  taskId,
  memberId,
  taskTitle,
  sections,
  questions,
  initial,
  held: heldAtFirst,
  uploadSettings,
  sentAt,
  timeZone,
  onClosePreview,
}: Props & { onClosePreview?: () => void }) {
  const router = useRouter();
  const preview = onClosePreview !== undefined;
  // The preview's title can't share the id of the page's behind it.
  const titleId = preview ? "preview-title" : "page-title";
  const key = unsentKey(memberId, taskId);
  // With every file uploaded since the page opened.
  const [held, setHeld] = useState(heldAtFirst);
  /** The answers kept on this device, less any file HQ has since deleted. */
  const keptHere = () => {
    const kept = preview ? null : readUnsent(key, sentAt);
    return kept && withoutGone(kept, initial, held);
  };
  const [draft] = useState(keptHere);
  const [values, setValues] = useState<Answers>(() =>
    valuesFor(questions, draft?.values ?? initial),
  );
  const [at, setAt] = useState(draft?.at ?? sections[0]?.id);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [ended, setEnded] = useState(false);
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

  // Kept as they're typed, and as the member moves between sections.
  const unkept = useRef(false);
  useEffect(() => {
    if (!unkept.current) return;
    unkept.current = false;
    writeUnsent(key, { values, at, sentAt });
  }, [key, values, at, sentAt]);

  /** When the answers on the page were kept, if they aren't the ones sent. */
  const keptAt = () => {
    const kept = keptHere();
    return kept && differs(questions, kept.values, initial)
      ? kept.savedAt
      : null;
  };
  const [stillHere, setStillHere] = useState(keptAt);
  // The page stays in the document, hidden, after the member leaves it, so
  // this says what it shows if they come back.
  const left = useRef(() => {});
  useLayoutEffect(() => {
    left.current = () => {
      setStillHere(keptAt());
      setSending(false);
      // Leaving stops an upload.
      setUploading([]);
    };
  });
  useLayoutEffect(() => () => left.current(), []);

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
    unkept.current = !preview;
    setAt(id);
    setErrors({});
    // Leaving a section stops its uploads.
    setUploading([]);
    setResting(true);
    focusAfter.current = titleId;
  }

  const set = (id: string, value: Answer) => {
    unkept.current = !preview;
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

  // In the preview nothing uploads, and a choice with no options can't be
  // made, so neither stops the officer reaching the end.
  const answerable = (q: FormQuestion) =>
    !preview ||
    (q.kind !== "file" && !(hasOptions(q.kind) && q.options.length === 0));

  const emptyIn = (asked: FormQuestion[]) =>
    Object.fromEntries(
      asked
        .filter(
          (q) => q.required && answerable(q) && isEmptyAnswer(values[q.id]),
        )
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
    if (preview) {
      setEnded(true);
      setResting(true);
      focusAfter.current = END_ID;
      return;
    }
    setSending(true);
    try {
      const result = await within15s(sendAnswers({ taskId, answers: values }));
      if (result.ok) {
        toast.success("Sent.");
        writeUnsent(key, null);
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
      // The task closed, or the answers were approved, while this was open. The
      // task's page says which, and still has what was typed.
      if (result.error === "closed") {
        // What's kept has anything typed since "Send answers", too.
        const kept = readUnsent(key, sentAt) ?? { values, at, sentAt };
        writeUnsent(key, {
          ...kept,
          refused: differs(questions, kept.values, initial),
        });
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
  const nextLabel = next
    ? next.title
      ? `Next: ${next.title}`
      : "Next"
    : "Send answers";
  const back = () => goTo(path[step - 1]!.id);
  const form = (
    <form
      onSubmit={submit}
      noValidate
      className={preview ? undefined : "pb-17.25 lg:pb-0"}
    >
      <div className="flex flex-col gap-4">
        {missing > 1 && (
          <Flash variant="danger">
            Answer {missing} questions before sending.
          </Flash>
        )}
        {shown.map((q) => {
          const value = values[q.id];
          const before = initial[q.id];
          const file = isFileAnswer(value) ? value : null;
          const sent = isFileAnswer(before) ? before : null;
          return q.kind === "file" ? (
            <FileQuestion
              key={q.id}
              q={q}
              taskId={taskId}
              // HQ says whether a file already sent is still there; what's kept
              // on this device can be older than that.
              value={file && file.fileId === sent?.fileId ? sent : file}
              sent={sent?.fileId ?? null}
              settings={uploadSettings}
              error={errors[q.id]}
              onChange={(file) => {
                if (file) setHeld((all) => [...all, file.fileId]);
                set(q.id, file ?? "");
              }}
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
      {preview ? (
        <PreviewFooter>
          <Button onClick={step === 0 ? onClosePreview : back}>
            {step === 0 ? "Close" : "Back"}
          </Button>
          <Button type="submit" variant="primary" disabled={resting}>
            {nextLabel}
          </Button>
        </PreviewFooter>
      ) : (
        <FormButtons
          submit={uploading.length ? "Uploading…" : nextLabel}
          busy={sending}
          disabled={resting || uploading.length > 0}
          busyLabel="Sending…"
          quiet={step === 0}
          cancelLabel={step === 0 ? "Cancel" : "Back"}
          onCancel={() =>
            step === 0 ? router.push(`/tasks/${taskId}`) : back()
          }
        />
      )}
    </form>
  );
  if (preview) {
    if (ended) {
      return (
        <>
          <p id={END_ID} tabIndex={-1}>
            That&apos;s the end of the form. Nothing was sent.
          </p>
          <PreviewFooter>
            <Button
              disabled={resting}
              onClick={() => {
                setValues(valuesFor(questions, {}));
                setAt(sections[0]?.id);
                setEnded(false);
                setResting(true);
                focusAfter.current = titleId;
              }}
            >
              Start again
            </Button>
            <Button disabled={resting} onClick={onClosePreview}>
              Close
            </Button>
          </PreviewFooter>
        </>
      );
    }
    const note = (
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        This is what members see. Nothing you enter here is saved or sent.
      </p>
    );
    if (questions.length === 0) {
      return (
        <>
          {note}
          <p>No questions yet.</p>
          <PreviewFooter>
            <Button onClick={onClosePreview}>Close</Button>
          </PreviewFooter>
        </>
      );
    }
    return (
      <>
        {note}
        {section && (
          <StepIndicator
            unit="Section"
            step={step + 1}
            steps={path.length}
            className="mb-3"
          />
        )}
        <h2
          id={titleId}
          tabIndex={-1}
          className={cn(
            TYPE.sectionTitle,
            section?.description ? "mb-1" : "mb-4",
            section && !section.title && "text-fg-muted",
          )}
        >
          {section ? section.title || UNTITLED_SECTION : taskTitle}
        </h2>
        {section?.description && <Description text={section.description} />}
        {form}
      </>
    );
  }

  const kept = stillHere !== null && (
    <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
      Your answers from {doneDay(new Date(stillHere), timeZone)} are still here.
    </p>
  );
  if (!section) {
    return (
      <>
        {kept}
        {form}
      </>
    );
  }
  return (
    <>
      <StepIndicator
        unit="Section"
        step={step + 1}
        steps={path.length}
        className="mb-3"
      />
      <h1
        id={titleId}
        tabIndex={-1}
        className={cn(
          "text-xl leading-7 font-semibold lg:text-2xl lg:leading-8",
          section.description || kept ? "mb-1" : "mb-4",
        )}
      >
        {section.title || taskTitle}
      </h1>
      {kept}
      {section.description && <Description text={section.description} />}
      {form}
    </>
  );
}

/** A section's description, under its title. */
function Description({ text }: { text: string }) {
  return (
    <p className="mb-4 break-words whitespace-pre-line text-fg-muted">{text}</p>
  );
}

/** The preview's buttons, held at the foot of its dialog. */
function PreviewFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 -mx-4 mt-4 flex flex-col-reverse gap-2 border-t border-border-default bg-canvas p-4 md:flex-row md:justify-end">
      {children}
    </div>
  );
}

/** A question's title, or what stands in for one not typed yet. */
function questionTitle(q: FormQuestion) {
  return q.label || <span className="text-fg-muted">{UNTITLED_QUESTION}</span>;
}

/** An option's words, muted while it only stands in for them. */
function optionWords(o: PreviewOption) {
  return o.unfilled ? (
    <span className="text-fg-muted">{o.label}</span>
  ) : (
    o.label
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

  // A list still without options, as the preview can show, says so too.
  if (
    q.kind === "choice" ||
    q.kind === "checkboxes" ||
    (q.kind === "dropdown" && q.options.length === 0)
  ) {
    // Several controls share one label, so the question is the group's.
    return (
      <div>
        <p id={`${id}-label`} className="font-semibold">
          {questionTitle(q)}
          {!q.required && (
            <span className="font-normal text-fg-muted"> (Optional)</span>
          )}
        </p>
        {q.help && (
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{q.help}</p>
        )}
        <div id={id} className="mt-2">
          {q.options.length === 0 ? (
            <p className="text-fg-muted">No options yet.</p>
          ) : q.kind === "choice" ? (
            <RadioGroup
              hideLabel
              label={q.label || UNTITLED_QUESTION}
              value={text}
              onChange={onChange}
              options={q.options.map((o) => ({
                value: o.label,
                label: optionWords(o),
              }))}
            />
          ) : (
            <fieldset className="flex flex-col">
              <legend className="sr-only">
                {q.label || UNTITLED_QUESTION}
              </legend>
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
                  {optionWords(o)}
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
      label={questionTitle(q)}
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
