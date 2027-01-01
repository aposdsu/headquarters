"use client";

import { UploadProgress } from "@/app/(app)/(shell)/files/upload-progress";
import { SharedFileUploads } from "@/app/(app)/system/settings/uploads/shared-file-uploads";

const FLYER = new File(
  [new Uint8Array(2.4 * 1024 * 1024)],
  "Spring formal flyer.pdf",
  { type: "application/pdf" },
);
const CLIP = new File([new Uint8Array(1024)], "Retreat.mp4", {
  type: "video/mp4",
});
const FILES = "files@example.test";
const PICKER = { clientId: "1-example", apiScript: "", signInScript: "" };

const nothing = () => {};

/** An upload in each of its states, and the system admin's upload folder in each of its own. */
export function UploadExamples() {
  return (
    <>
      <div data-testid="files-upload" className="flex max-w-120 flex-col gap-6">
        {(
          [
            { state: "uploading", file: FLYER, percent: 45 },
            { state: "ready", file: FLYER },
            {
              state: "refused",
              file: CLIP,
              message:
                "HQ takes PDFs, images, and Word, Excel and PowerPoint files.",
            },
            { state: "stopped", file: FLYER },
            { state: "not-set-up", file: FLYER },
          ] as const
        ).map((upload) => (
          <UploadProgress
            key={upload.state}
            upload={upload}
            onRetry={nothing}
            onChoose={nothing}
          />
        ))}
      </div>
      <div
        data-testid="files-upload-folder"
        className="flex max-w-120 flex-col gap-6"
      >
        {(
          [
            {
              state: "ready",
              folderId: "1",
              folderName: "Chapter files",
              address: FILES,
            },
            { state: "no-folder", address: FILES },
            { state: "not-connected", ended: false },
          ] as const
        ).map((setup) => (
          <SharedFileUploads
            key={setup.state}
            appName="APO App"
            setup={setup}
            picker={PICKER}
          />
        ))}
      </div>
    </>
  );
}
