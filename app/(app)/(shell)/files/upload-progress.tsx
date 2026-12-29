"use client";

import { Check } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { uploadDetail } from "@/lib/file-detail";
import { cn } from "@/lib/utils";
import { kindOfMimeType } from "@/server/shared-files/kinds";
import { UPLOAD_ACCEPT, uploadType } from "@/server/shared-files/uploadable";
import { KindSquare } from "./kind-icon";
import type { UploadState } from "./use-drive-upload";

/** The file being uploaded, and under it how far it is or what went wrong. */
export function UploadProgress({
  upload,
  onRetry,
  onChoose,
  orLink = true,
}: {
  upload: Exclude<UploadState, { state: "empty" | "cant" }>;
  onRetry: () => void;
  onChoose: (file: File) => void;
  /** Attaching a link is another way, which a new version doesn't have. */
  orLink?: boolean;
}) {
  const { file } = upload;
  const type = uploadType(file.name, file.type) ?? file.type;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <KindSquare kind={kindOfMimeType(type) ?? "file"} />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", TYPE.itemTitle)}>
            {file.name}
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {uploadDetail(type, file.size)}
          </span>
        </span>
      </div>
      <Status
        upload={upload}
        onRetry={onRetry}
        onChoose={onChoose}
        orLink={orLink}
      />
    </div>
  );
}

function Status({
  upload,
  onRetry,
  onChoose,
  orLink,
}: Parameters<typeof UploadProgress>[0]) {
  switch (upload.state) {
    case "uploading":
      return (
        <div>
          <div
            role="progressbar"
            aria-label={`Uploading ${upload.file.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={upload.percent}
            className="h-2 overflow-hidden rounded-full bg-progress-track"
          >
            <div
              className="h-full bg-accent-emphasis"
              style={{ width: `${upload.percent}%` }}
            />
          </div>
          <p className={cn("mt-2 text-fg-muted tabular-nums", TYPE.small)}>
            {`Uploading… ${upload.percent}%`}
          </p>
        </div>
      );
    case "ready":
      return (
        <p role="status" className="flex items-center gap-2">
          <Check aria-hidden className="size-4 shrink-0 text-success-fg" />
          Uploaded to the chapter&apos;s Drive
        </p>
      );
    case "refused":
      return (
        <Flash variant="danger" action={<ChooseAnother onChoose={onChoose} />}>
          <span className="break-words">{upload.message}</span>
        </Flash>
      );
    case "stopped":
    case "unavailable":
    case "too-fast":
      return (
        <Flash
          variant="danger"
          action={
            <Button size="small" onClick={onRetry}>
              Try again
            </Button>
          }
        >
          {TRY_AGAIN[upload.state]}
        </Flash>
      );
    case "not-set-up":
      return (
        <Flash variant="danger">
          Uploads aren&apos;t set up yet. Ask the system admin to choose where
          the app keeps them. You can attach a link instead.
        </Flash>
      );
    case "not-working":
      return (
        <Flash variant="danger">
          The app can&apos;t upload files right now. Ask the system admin to fix
          it. The System page tells them how. You can attach a link instead.
        </Flash>
      );
    default:
      return (
        <Flash variant="danger">
          {REFUSED[upload.state]}
          {orLink && " You can attach a link instead."}
        </Flash>
      );
  }
}

const TRY_AGAIN = {
  stopped: "The upload stopped. Try again.",
  unavailable: "Google didn't answer. Try again in a minute.",
  "too-fast":
    "Google is getting too many files from the app at once. Try again in a few minutes.",
};

/** What Google refused, and who can put it right. */
const REFUSED = {
  "drive-full":
    "The chapter's Google storage is full. Ask whoever manages the chapter's Google Workspace to make room.",
  "shared-drive-full":
    "The chapter's shared drive has as many files as Google allows. Ask whoever manages the chapter's Google Workspace to clear some out.",
  reconnect:
    "The app can't upload files right now. Ask the system admin to fix it. The System page tells them how.",
  "folder-gone":
    "The app can't add files to its folder anymore. Ask the system admin to choose it again.",
  "not-allowed":
    "Google Workspace doesn't let the app use Drive. Ask whoever manages the chapter's Google Workspace to allow it.",
  "cant-share":
    "Google won't let the app share this file with anyone who has the link. Ask whoever manages the chapter's Google Workspace to allow it.",
  "cant-change":
    "Google won't let the app change this file. Ask whoever manages the chapter's shared drive to check that the app's files account can edit it, or add this version as a new file.",
};

function ChooseAnother({ onChoose }: { onChoose: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <FileInput ref={input} onChoose={onChoose} />
      <Button size="small" onClick={() => input.current?.click()}>
        Choose another file
      </Button>
    </>
  );
}

/** The device's file chooser, opened by clicking it from code. */
export function FileInput({
  ref,
  onChoose,
}: {
  ref: React.Ref<HTMLInputElement>;
  onChoose: (file: File) => void;
}) {
  return (
    <input
      ref={ref}
      type="file"
      accept={UPLOAD_ACCEPT}
      className="hidden"
      onChange={(e) => {
        const chosen = e.target.files?.[0];
        e.target.value = "";
        if (chosen) onChoose(chosen);
      }}
    />
  );
}
