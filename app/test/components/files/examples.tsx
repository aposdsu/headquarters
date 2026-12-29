"use client";

import { Link as LinkIcon, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import {
  UploadRow,
  type Upload as UploadState,
} from "@/components/add-file-dialog";
import { FileRow, FileRows } from "@/components/file-row";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";

const MB = 1024 * 1024;

const uploading: UploadState = {
  key: "uploading",
  name: "Beach cleanup flyer.pdf",
  state: "uploading",
  loaded: 1.2 * MB,
  total: 3.4 * MB,
  contentType: "application/pdf",
  thumbnail: null,
};
const failed: UploadState = {
  key: "failed",
  name: "Sign-in sheet.pdf",
  state: "failed",
  loaded: 0,
  total: 2 * MB,
  contentType: "application/pdf",
  thumbnail: null,
  problem: "Couldn't upload.",
  retry: new File([], "Sign-in sheet.pdf"),
};
const wrongKind: UploadState = {
  ...failed,
  key: "wrong-kind",
  name: "Cleanup video.mov",
  contentType: "video/quicktime",
  problem: "The app can't use this kind of file. Choose a PNG, JPG or PDF.",
  retry: undefined,
};

const trash = (name: string) => (
  <Button variant="invisible" size="icon" aria-label={`Remove ${name}`}>
    <Trash2 aria-hidden className="text-fg-muted" />
  </Button>
);

/** File rows in their states, and the Upload | Link switch. */
export function FilesExamples() {
  const [side, setSide] = useState<"upload" | "link">("upload");
  return (
    <>
      <section
        data-testid="file-rows"
        aria-label="File rows"
        className="max-w-[640px] p-4"
      >
        <FileRows>
          <FileRow
            kind="document"
            name="Conservancy waiver.pdf"
            detail="PDF · 1.2 MB"
            href="#waiver"
            actions={trash("Conservancy waiver.pdf")}
          />
          <FileRow
            kind="image"
            name="Flyer.png"
            detail="PNG · 820 KB"
            href="#flyer"
            actions={trash("Flyer.png")}
          />
          <FileRow
            kind="link"
            name="Volunteer schedule"
            detail="Web page · canva.com"
            href="#schedule"
            actions={trash("Volunteer schedule")}
          />
        </FileRows>
      </section>
      <section
        data-testid="file-upload-rows"
        aria-label="Uploading file rows"
        className="max-w-[640px] p-4"
      >
        <FileRows>
          <UploadRow row={uploading} onRemove={() => {}} onRetry={() => {}} />
          <UploadRow row={failed} onRemove={() => {}} onRetry={() => {}} />
          <UploadRow row={wrongKind} onRemove={() => {}} onRetry={() => {}} />
        </FileRows>
      </section>
      <section
        data-testid="add-file-switch"
        aria-label="Add file switch"
        className="max-w-[480px] p-4"
      >
        <SegmentedControl
          label="Add a file by"
          fill
          value={side}
          options={[
            { value: "upload", label: "Upload", icon: Upload },
            { value: "link", label: "Link", icon: LinkIcon },
          ]}
          onChange={setSide}
        />
      </section>
    </>
  );
}
