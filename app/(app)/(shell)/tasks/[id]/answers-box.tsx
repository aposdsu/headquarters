import { format, parseISO } from "date-fns";
import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { Answers, FormQuestion } from "@/server/task-form-model";
import { Box } from "../../groups/parts";

// A member's answers to a task's form as box rows: the question in small
// `fg-muted`, then the answer under it.

// Placeholder copy, not yet worded by the designer.
const NO_ANSWER = "No answer";

/** What a member answered, written out: a date as a day, checkboxes as a list. */
function written(question: FormQuestion, answers: Answers): string | null {
  const answer = answers[question.id];
  if (Array.isArray(answer)) return answer.length ? answer.join(", ") : null;
  if (typeof answer !== "string" || !answer) return null;
  return question.kind === "date"
    ? format(parseISO(answer), "EEE, MMM d, yyyy")
    : answer;
}

export function AnswersBox({
  title,
  questions,
  answers,
}: {
  title: ReactNode;
  questions: FormQuestion[];
  answers: Answers;
}) {
  return (
    <Box title={String(title)}>
      {questions.map((q) => {
        const answer = written(q, answers);
        return (
          <li
            key={q.id}
            className="border-border-muted px-4 py-3 not-first:border-t"
          >
            <p className={cn("text-fg-muted", TYPE.small)}>{q.label}</p>
            <p
              className={cn(
                "whitespace-pre-line",
                TYPE.body,
                !answer && "text-fg-muted",
              )}
            >
              {answer ?? NO_ANSWER}
            </p>
          </li>
        );
      })}
    </Box>
  );
}
