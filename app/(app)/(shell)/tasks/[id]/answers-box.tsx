import { format, parseISO } from "date-fns";
import { FileText, Image as ImageIcon } from "lucide-react";
import { TYPE } from "@/components/ui/type";
import { uploadDetail } from "@/lib/file-detail";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import {
  askedQuestions,
  isDay,
  isFileAnswer,
  type Answers,
  type FileAnswer,
  type FormQuestion,
  type FormSection,
} from "@/server/task-form-model";
import { UPLOAD_DELETED, type UploadInfo } from "@/server/task-uploads";
import { Box } from "../../groups/parts";

// A member's answers to a task's form as box rows: the question in small
// `fg-muted`, then the answer under it. A question in a section the answers
// skipped was never asked, so it's left out.

// Placeholder copy, not yet worded by the designer.
const NO_ANSWER = "No answer";

/** What a member answered, written out: a date as a day, checkboxes as a list. */
function written(question: FormQuestion, answers: Answers): string | null {
  const answer = answers[question.id];
  if (Array.isArray(answer)) return answer.length ? answer.join(", ") : null;
  if (typeof answer !== "string" || !answer) return null;
  return question.kind === "date" && isDay(answer)
    ? format(parseISO(answer), "EEE, MMM d, yyyy")
    : answer;
}

type Files = {
  taskId: string;
  /** What became of each file, by its id. */
  info: Record<string, UploadInfo>;
  timeZone: string;
};

// Placeholder copy, not yet worded by the designer, for the task closing.
const WHY: Record<string, string> = {
  [UPLOAD_DELETED.approved]: ", after approval",
  [UPLOAD_DELETED.closed]: ", when the task closed",
};

/** A file answer: a link that opens it, or once it's deleted, its name and when. */
function FileLine({ file, files }: { file: FileAnswer; files: Files }) {
  const info = files.info[file.fileId];
  if (!info || info.deletedAt) {
    return (
      <div className="text-fg-muted">
        <p className={cn("break-words", TYPE.body)}>{file.name}</p>
        {info?.deletedAt && (
          <p className={TYPE.small}>
            Deleted {formatChapterTime(info.deletedAt, files.timeZone, "MMM d")}
            {WHY[info.deleteReason ?? ""]}
          </p>
        )}
      </div>
    );
  }
  const Icon = info.contentType.startsWith("image/") ? ImageIcon : FileText;
  return (
    <div className="mt-1 flex items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-canvas-subtle outline-1 -outline-offset-1 outline-border-muted">
        <Icon aria-hidden className="size-4 text-fg-muted" />
      </span>
      <span className="min-w-0">
        <a
          href={`/tasks/${files.taskId}/files/${file.fileId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="break-words text-link"
        >
          {file.name}
        </a>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {uploadDetail(info.contentType, info.size)}
        </span>
      </span>
    </div>
  );
}

export function AnswersBox({
  title,
  sections,
  questions,
  answers,
  files,
}: {
  title: string;
  sections: FormSection[];
  questions: FormQuestion[];
  answers: Answers;
  files: Files;
}) {
  const asked = new Set(askedQuestions(sections, questions, answers));
  // An answer kept from before the form changed still shows.
  const rows = questions.filter((q) => asked.has(q) || q.id in answers);
  return (
    <Box title={title}>
      {rows.map((q) => {
        const answer = written(q, answers);
        const file = answers[q.id];
        return (
          <li
            key={q.id}
            className="border-border-muted px-4 py-3 not-first:border-t"
          >
            <p className={cn("text-fg-muted", TYPE.small)}>{q.label}</p>
            {isFileAnswer(file) ? (
              <FileLine file={file} files={files} />
            ) : (
              <p
                className={cn(
                  "whitespace-pre-line",
                  TYPE.body,
                  !answer && "text-fg-muted",
                )}
              >
                {answer ?? NO_ANSWER}
              </p>
            )}
          </li>
        );
      })}
    </Box>
  );
}
