"use client";

import { Copy } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import {
  differs,
  unsentKey,
  useUnsent,
  writeUnsent,
} from "@/lib/unsent-answers";
import { cn } from "@/lib/utils";
import {
  isEmptyAnswer,
  isFileAnswer,
  type Answers,
  type FormQuestion,
  type FormSection,
} from "@/server/task-form-model";
import { Box } from "../../groups/parts";
import { AnswerRows, listedQuestions, NO_ANSWER, written } from "./answer-rows";

// Answers typed on this device that can't be sent any more, on the task's
// page: because the task closed first, or the answers sent before were
// approved first.

type Props = {
  taskId: string;
  memberId: string;
  /** When the answers HQ has were sent, or null when there are none. */
  sentAt: number | null;
};

/** The task closed first: everything they typed, so nothing they wrote is lost. */
export function ClosedFirst({
  taskId,
  memberId,
  sentAt,
  sections,
  questions,
  sent,
}: Props & {
  sections: FormSection[];
  questions: FormQuestion[];
  sent: Answers;
}) {
  const unsent = useUnsent(unsentKey(memberId, taskId), sentAt);
  if (!unsent || !differs(questions, unsent.values, sent)) return null;
  // The form holds an empty answer to every question, asked or not.
  const values = Object.fromEntries(
    Object.entries(unsent.values).filter(([, a]) => !isEmptyAnswer(a)),
  );
  const listed = listedQuestions(sections, questions, values);

  async function copy() {
    try {
      await navigator.clipboard.writeText(
        listed
          .map((q) => `${q.label}\n${written(q, values) ?? NO_ANSWER}`)
          .join("\n\n"),
      );
      toast.success("Copied.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't copy your answers. Try again.");
    }
  }

  return (
    <div>
      <Flash variant="attention">
        <p>This task closed before your answers were sent.</p>
        <p>Ask an officer if you can still send them.</p>
      </Flash>
      <div className="mt-4">
        <Box
          title="What you typed"
          aside={
            <Button size="small" onClick={() => void copy()}>
              <Copy aria-hidden />
              Copy
            </Button>
          }
        >
          <AnswerRows
            questions={listed}
            answers={values}
            file={(f) => {
              const before = Object.values(sent).some(
                (a) => isFileAnswer(a) && a.fileId === f.fileId,
              );
              return (
                <div className="text-fg-muted">
                  <p className={cn("break-words", TYPE.body)}>{f.name}</p>
                  {!before && <p className={TYPE.small}>Not sent</p>}
                </div>
              );
            }}
          />
        </Box>
      </div>
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        Only you can see this, on this device, until you sign out.
      </p>
    </div>
  );
}

/** Their answers were approved first: said once, right after "Send answers". */
export function ApprovedFirst({ taskId, memberId, sentAt }: Props) {
  const key = unsentKey(memberId, taskId);
  const unsent = useUnsent(key, sentAt);
  const refused = unsent?.refused === true;
  const kept = useRef(unsent);
  useEffect(() => {
    kept.current = unsent;
  });

  // Leaving the page ends it. The changes stay, for if the answers are
  // reopened.
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(leaving.current);
    if (!refused) return;
    const said = () => {
      if (kept.current?.refused) {
        writeUnsent(key, { ...kept.current, refused: undefined });
      }
    };
    window.addEventListener("pagehide", said);
    return () => {
      window.removeEventListener("pagehide", said);
      // Development runs an effect twice, which isn't leaving.
      leaving.current = setTimeout(said);
    };
  }, [key, refused]);

  if (!refused) return null;
  return (
    <Flash variant="info">
      <p>Your changes weren&apos;t sent.</p>
      <p>
        Your answers were approved first. If they&apos;re wrong, ask an officer
        to reopen them.
      </p>
    </Flash>
  );
}
