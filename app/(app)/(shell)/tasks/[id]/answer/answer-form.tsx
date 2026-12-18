"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import {
  isEmptyAnswer,
  type Answer,
  type Answers,
  type FormQuestion,
} from "@/server/task-form-model";
import { FormButtons } from "../../../members/form-buttons";
import { sendAnswers } from "../../actions";

// The form a member fills in for a task: each question a field of its own
// kind, "Send answers" at the end. Sending again replaces what they sent.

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
        : [q.id, typeof answer === "string" ? answer : ""];
    }),
  );
}

export function AnswerForm({
  taskId,
  questions,
  initial,
}: {
  taskId: string;
  questions: FormQuestion[];
  /** What the member sent before, by question id. */
  initial: Answers;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Answers>(() =>
    valuesFor(questions, initial),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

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

  const set = (id: string, value: Answer) => {
    setValues((v) => ({ ...v, [id]: value }));
    setErrors((e) =>
      Object.fromEntries(Object.entries(e).filter(([k]) => k !== id)),
    );
  };

  function show(found: Record<string, string>): boolean {
    setErrors(found);
    const first = questions.find((q) => found[q.id]);
    if (!first) return false;
    const field = document.getElementById(`q-${first.id}`);
    field?.scrollIntoView({ block: "center" });
    field?.focus();
    return true;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    if (
      show(
        Object.fromEntries(
          questions
            .filter((q) => q.required && isEmptyAnswer(values[q.id]))
            .map((q) => [q.id, EMPTY]),
        ),
      )
    ) {
      return;
    }
    setSending(true);
    try {
      const result = await within15s(sendAnswers({ taskId, answers: values }));
      if (result.ok) {
        toast.success("Sent.");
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
  return (
    <form onSubmit={submit} noValidate className="pb-[69px] lg:pb-0">
      <div className="flex flex-col gap-4">
        {missing > 1 && (
          <Flash variant="danger">
            Answer {missing} questions before sending.
          </Flash>
        )}
        {questions.map((q) => (
          <Question
            key={q.id}
            q={q}
            value={values[q.id]}
            error={errors[q.id]}
            onChange={(v) => set(q.id, v)}
          />
        ))}
      </div>
      <FormButtons
        submit="Send answers"
        busy={sending}
        busyLabel="Sending…"
        quiet
        onCancel={() => router.push(`/tasks/${taskId}`)}
      />
    </form>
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
            className={cn(fieldClass(error), "h-auto py-2")}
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
