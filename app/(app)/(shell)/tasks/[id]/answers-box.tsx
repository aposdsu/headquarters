import { FileText, Image as ImageIcon } from "lucide-react";
import { TYPE } from "@/components/ui/type";
import { uploadDetail } from "@/lib/file-detail";
import { cn } from "@/lib/utils";
import { formatChapterTime } from "@/server/chapter-time";
import type {
  Answers,
  FileAnswer,
  FormQuestion,
  FormSection,
} from "@/server/task-form-model";
import { UPLOAD_DELETED, type UploadInfo } from "@/server/task-uploads";
import { Box } from "../../groups/parts";
import { AnswerRows, listedQuestions } from "./answer-rows";

// A member's answers to a task's form, as sent, in a box.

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
  return (
    <Box title={title}>
      <AnswerRows
        questions={listedQuestions(sections, questions, answers)}
        answers={answers}
        file={(answer) => <FileLine file={answer} files={files} />}
      />
    </Box>
  );
}
