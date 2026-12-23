import { format, parseISO } from "date-fns";
import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  askedQuestions,
  isDay,
  isFileAnswer,
  type Answers,
  type FileAnswer,
  type FormQuestion,
  type FormSection,
} from "@/server/task-form-model";

// Answers to a task's form as a box's rows: the question in small muted type,
// then the answer under it. The same rows show answers that were sent and
// ones that only this device has.

// Placeholder copy, not yet worded by the designer.
export const NO_ANSWER = "No answer";

/** The questions to list: a question in a section the answers skipped was never asked. */
export function listedQuestions(
  sections: FormSection[],
  questions: FormQuestion[],
  answers: Answers,
): FormQuestion[] {
  const asked = new Set(askedQuestions(sections, questions, answers));
  // An answer kept from before the form changed still shows.
  return questions.filter((q) => asked.has(q) || q.id in answers);
}

/** What a member answered, written out: a date as a day, checkboxes as a list. */
export function written(
  question: FormQuestion,
  answers: Answers,
): string | null {
  const answer = answers[question.id];
  if (isFileAnswer(answer)) return answer.name;
  if (Array.isArray(answer)) return answer.length ? answer.join(", ") : null;
  if (!answer) return null;
  return question.kind === "date" && isDay(answer)
    ? format(parseISO(answer), "EEE, MMM d, yyyy")
    : answer;
}

export function AnswerRows({
  questions,
  answers,
  file,
}: {
  questions: FormQuestion[];
  answers: Answers;
  /** How a file is shown. */
  file: (answer: FileAnswer) => ReactNode;
}) {
  return questions.map((q) => {
    const answer = answers[q.id];
    const text = written(q, answers);
    return (
      <li
        key={q.id}
        className="border-border-muted px-4 py-3 not-first:border-t"
      >
        <p className={cn("text-fg-muted", TYPE.small)}>{q.label}</p>
        {isFileAnswer(answer) ? (
          file(answer)
        ) : (
          <p
            className={cn(
              "break-words whitespace-pre-line",
              TYPE.body,
              !text && "text-fg-muted",
            )}
          >
            {text ?? NO_ANSWER}
          </p>
        )}
      </li>
    );
  });
}
