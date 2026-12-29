"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sendToDrive } from "@/lib/drive-upload";
import { fileSize } from "@/lib/file-detail";
import { isSignedOut } from "@/lib/signed-out";
import { within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_MB,
  uploadType,
} from "@/server/shared-files/uploadable";
import type { UploadProblem } from "@/server/shared-files/uploads";
import { cancelUpload } from "./actions";

// One file on its way to the chapter's Drive. HQ starts the upload, the
// browser sends the file to Google, and an upload that isn't kept is given up,
// so nothing of it stays in Drive.

/** What leaves nothing to do but close the dialog. */
type Stuck = Exclude<UploadProblem, "google-unavailable" | "too-fast">;

export type UploadState =
  | { state: "empty" }
  /** HQ doesn't take this file. */
  | { state: "refused"; file: File; message: string }
  | { state: "uploading"; file: File; percent: number }
  | { state: "ready"; file: File }
  /** The connection dropped: it can go on from there. */
  | { state: "stopped"; file: File }
  | { state: "unavailable"; file: File }
  | { state: Stuck | "too-fast"; file: File }
  /** The member can't upload anymore, or what it was for is gone. */
  | { state: "cant"; gone: boolean };

type Start = (file: {
  name: string;
  size: number;
  contentType: string;
}) => Promise<
  ActionResult<
    { status: "ready"; sessionUrl: string } | { status: UploadProblem }
  >
>;

/** What one upload has got to; replaced when another file is chosen. */
type Run = {
  file: File;
  percent: number;
  stop: AbortController;
  sessionUrl: string | null;
  driveFileId: string | null;
};

/** Whether an upload has got to where closing the dialog is all that's left. */
export const isStuck = ({ state }: UploadState): boolean =>
  ![
    "empty",
    "refused",
    "uploading",
    "ready",
    "stopped",
    "unavailable",
    "too-fast",
  ].includes(state);

const giveUp = (sessionUrl: string) =>
  void cancelUpload({ sessionUrl }).catch(() => {});

export function useDriveUpload(
  start: Start,
  /** Waits to send the last piece until `finish`, so cancelling changes nothing in Drive. */
  { holdLast = false } = {},
) {
  const [upload, setUpload] = useState<UploadState>({ state: "empty" });
  const current = useRef<Run | null>(null);

  const stop = useCallback(() => {
    const run = current.current;
    current.current = null;
    run?.stop.abort();
    if (run?.sessionUrl) giveUp(run.sessionUrl);
  }, []);
  useEffect(() => stop, [stop]);

  /** Sends what's left; answers whether all of it that should be sent is. */
  async function send(run: Run, resume: boolean, hold: boolean) {
    const { file } = run;
    const show = (next: UploadState) => {
      if (current.current === run) setUpload(next);
    };
    // At once, so "Try again" can't be pressed twice.
    show({ state: "uploading", file, percent: run.percent });
    const sent = await sendToDrive({
      sessionUrl: run.sessionUrl!,
      file,
      resume,
      holdLast: hold,
      signal: run.stop.signal,
      onProgress: (bytes) => {
        run.percent = Math.floor((bytes / file.size) * 100);
        show({ state: "uploading", file, percent: run.percent });
      },
    });
    if (sent.state === "done") run.driveFileId = sent.driveFileId;
    if (sent.state === "done" || sent.state === "held") {
      show({ state: "ready", file });
      return true;
    }
    if (sent.state === "gone") run.sessionUrl = null;
    show({
      state: sent.state === "unavailable" ? "unavailable" : "stopped",
      file,
    });
    return false;
  }

  async function begin(file: File) {
    stop();
    const contentType = uploadType(file.name, file.type);
    const message =
      file.size > MAX_UPLOAD_BYTES
        ? `${file.name} is ${fileSize(file.size)}. Files can be up to ${MAX_UPLOAD_MB} MB.`
        : contentType
          ? null
          : "The app takes PDFs, images, and Word, Excel and PowerPoint files.";
    if (message || !contentType) {
      setUpload({ state: "refused", file, message: message ?? "" });
      return;
    }
    const run: Run = {
      file,
      percent: 0,
      stop: new AbortController(),
      sessionUrl: null,
      driveFileId: null,
    };
    current.current = run;
    setUpload({ state: "uploading", file, percent: 0 });

    const asked = start({ name: file.name, size: file.size, contentType });
    // One that starts after it was given up is given up too.
    const dropLate = () =>
      asked.then(
        (late) =>
          late.ok &&
          late.data.status === "ready" &&
          giveUp(late.data.sessionUrl),
        () => {},
      );
    let result;
    try {
      // The form it's in is saved later, once the file is up.
      result = await within15s(asked, { read: true });
    } catch {
      void dropLate();
      if (current.current === run) setUpload({ state: "unavailable", file });
      return;
    }
    if (current.current !== run) return void dropLate();
    if (!result.ok) {
      // Signed in again, "Try again" starts it.
      if (isSignedOut(result)) return setUpload({ state: "stopped", file });
      if (result.error === "invalid-input") {
        const { size, contentType } = result.fieldErrors;
        const why = size?.[0] ?? contentType?.[0];
        if (why) return setUpload({ state: "refused", file, message: why });
      }
      return setUpload({ state: "cant", gone: result.error === "not-found" });
    }
    if (result.data.status !== "ready") return fail(result.data.status);
    run.sessionUrl = result.data.sessionUrl;
    await send(run, false, holdLast);
  }

  /** HQ couldn't use the chapter's Drive. */
  function fail(status: UploadProblem) {
    const run = current.current;
    if (!run) return;
    setUpload({
      state: status === "google-unavailable" ? "unavailable" : status,
      file: run.file,
    });
  }

  return {
    upload,
    begin,
    fail,
    /** Whether the whole file is in Drive, so only adding it is left. */
    arrived: () => Boolean(current.current?.driveFileId),
    /** Goes on from where it stopped, or starts again when Google never had it. */
    async retry() {
      const run = current.current;
      if (!run) return;
      if (run.sessionUrl) await send(run, true, holdLast);
      else await begin(run.file);
    },
    /** The uploaded file's id in Drive, sending any piece held back; null when that fails. */
    async finish(): Promise<string | null> {
      const run = current.current;
      if (!run?.sessionUrl) return null;
      if (!run.driveFileId) await send(run, true, false);
      return current.current === run ? run.driveFileId : null;
    },
    /** Stops the upload and deletes what arrived. */
    clear() {
      stop();
      setUpload({ state: "empty" });
    },
    /** The upload is in use now, so closing no longer gives it up. */
    keep() {
      current.current = null;
    },
  };
}
