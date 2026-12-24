"use client";

import { Camera, CircleAlert, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AuthScreen } from "@/components/auth-screen";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { uploadDetail } from "@/lib/file-detail";
import { prepareUpload } from "@/lib/prepare-upload";
import type { UploadSettings } from "@/lib/uploads";
import { cn, within15s } from "@/lib/utils";
import {
  finishCheckInPhoto,
  sendCheckInPhoto,
  startCheckInPhoto,
} from "../actions";
import { ScanResult, type Result } from "../results";

/** A check-in photo only needs to show who is where. */
const LONGEST_SIDE = 1280;

// Placeholder copy, not yet worded by the designer.
const NOT_SENT = "Couldn't send your photo. Try again.";

type Photo = { name: string; blob: Blob; type: string; preview: string };

export function PhotoForm({
  eventId,
  uploadSettings,
}: {
  eventId: string;
  uploadSettings: UploadSettings;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const preview = photo?.preview;
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const choose = async (file?: File) => {
    if (!file) return;
    setError(undefined);
    const prepared = await prepareUpload(
      file,
      "photo",
      {
        ...uploadSettings,
        photo: { ...uploadSettings.photo, longestSide: LONGEST_SIDE },
      },
      { imagesOnly: true },
    );
    if (!prepared.ok) return setError(prepared.reason);
    setPhoto({
      name: file.name,
      blob: prepared.blob,
      type: prepared.type,
      preview: URL.createObjectURL(prepared.blob),
    });
  };

  const send = async () => {
    if (busy || !photo) return;
    setBusy(true);
    setError(undefined);
    try {
      const link = await within15s(
        startCheckInPhoto(eventId, {
          contentType: photo.type,
          size: photo.blob.size,
        }),
      );
      if (!link.ok) throw new Error(link.error);
      const put = await fetch(link.data.url, {
        method: "PUT",
        body: photo.blob,
        headers: { "content-type": photo.type },
        signal: AbortSignal.timeout(30_000),
      });
      if (!put.ok) throw new Error(`Upload answered ${put.status}.`);
      const done = await within15s(finishCheckInPhoto(link.data.fileId));
      if (!done.ok) throw new Error(done.error);
      const sent = await within15s(
        sendCheckInPhoto({ eventId, fileId: link.data.fileId }),
      );
      if (!sent.ok) throw new Error(sent.error);
      const { outcome } = sent.data;
      setResult(
        outcome === "checked-in" || outcome === "added"
          ? { kind: "sent" }
          : outcome === "not-signed-up"
            ? { kind: "not-signed-up" }
            : // Closed or already in: the page itself says which.
              null,
      );
      if (outcome === "closed" || outcome === "already") location.reload();
    } catch {
      setError(NOT_SENT);
    }
    setBusy(false);
  };

  if (result) return <ScanResult result={result} eventId={eventId} />;
  return (
    <AuthScreen heading="Check in with a photo">
      <NeedsJavaScriptNote>
        Sending a photo needs JavaScript. Turn it on in your browser to check in
        with one.
      </NeedsJavaScriptNote>
      <p className="mt-4 text-center">
        Take a photo that shows you&apos;re there, like the place or the group.
        The organiser reviews it, and it&apos;s deleted when the event closes.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Photo"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void choose(file);
        }}
      />
      {!photo && (
        <Button
          size="page"
          className="mt-4"
          onClick={() => input.current?.click()}
        >
          <Camera aria-hidden />
          <span className="lg:hidden">Take a photo</span>
          <span className="hidden lg:inline">Choose a photo</span>
        </Button>
      )}
      {photo && (
        <>
          <ul className="mt-4 rounded-md border border-border-default">
            <li className="flex flex-wrap items-center gap-3 px-4 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview */}
              <img
                src={photo.preview}
                alt=""
                className="size-10 shrink-0 rounded-md object-cover"
              />
              <span className="min-w-20 flex-1">
                <span className={cn("block truncate", TYPE.itemTitle)}>
                  {photo.name}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {uploadDetail(photo.type, photo.blob.size)}
                </span>
              </span>
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove ${photo.name}`}
                disabled={busy}
                onClick={() => setPhoto(null)}
              >
                <Trash2 aria-hidden className="text-fg-muted" />
              </Button>
            </li>
          </ul>
          <Button
            variant="primary"
            busy={busy}
            onClick={send}
            size="page"
            className="mt-4"
          >
            {busy ? "Sending…" : "Send photo"}
          </Button>
        </>
      )}
      {error && (
        <p
          role="alert"
          className={cn("mt-2 flex gap-2 text-danger-fg", TYPE.small)}
        >
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          {error}
        </p>
      )}
    </AuthScreen>
  );
}
