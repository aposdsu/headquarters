"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useKeptPage } from "@/components/kept-page";
import { CropPhoto } from "@/components/photo-crop-dialog";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { openPhoto, PHOTO_ACCEPT } from "@/lib/open-photo";
import {
  PHOTO_LARGE,
  PHOTO_SMALL,
  renderSquare,
  type Crop,
} from "@/lib/photo-crop";
import { within15s } from "@/lib/utils";
import { removePhoto, savePhoto, startPhotoUpload } from "../../actions";

// The profile photo on Edit profile: the avatar with Add photo, or Change
// photo and Remove photo. A photo saves or goes at once, not with the form.

const NOT_SAVED = "Your photo didn't save. Try again.";

export function PhotoField({
  memberId,
  initials,
  name,
  isSelf,
  photoUrl,
}: {
  memberId: string;
  initials: string;
  name: string;
  isSelf: boolean;
  photoUrl: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{
    bitmap: ImageBitmap;
    url: string;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Saved apart from the form, so a page kept by a refused save shows it too.
  const { showLatest } = useKeptPage();

  // Frees the chosen photo's memory when it's replaced or the page goes.
  useEffect(
    () => () => {
      if (photo) {
        photo.bitmap.close();
        URL.revokeObjectURL(photo.url);
      }
    },
    [photo],
  );

  async function choose(file: File) {
    setPhoto(null);
    setOpen(true);
    const opened = await openPhoto(file);
    setProblem(opened.ok ? null : opened.problem);
    if (opened.ok) setPhoto(opened.photo);
  }

  async function save(crop: Crop, circle: number) {
    if (!photo || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const copies = await Promise.all(
        ([PHOTO_LARGE, PHOTO_SMALL] as const).map(async (pixels) => {
          const blob = await renderSquare(photo.bitmap, crop, circle, pixels);
          const link = await within15s(
            startPhotoUpload({
              kind: "profile-photo",
              contentType: "image/jpeg",
              size: blob.size,
              belongsToType: `member-photo-${pixels}`,
              belongsToId: memberId,
            }),
            { read: true },
          );
          if (!link.ok) throw new Error(link.error);
          const put = await fetch(link.data.url, {
            method: "PUT",
            body: blob,
            headers: { "content-type": "image/jpeg" },
            signal: AbortSignal.timeout(15_000),
          });
          if (!put.ok) throw new Error(`Upload answered ${put.status}.`);
          return link.data.fileId;
        }),
      );
      const result = await within15s(
        savePhoto({
          memberId,
          largeFileId: copies[0],
          smallFileId: copies[1],
        }),
        { read: true },
      );
      if (!result.ok) throw new Error(result.error);
      setOpen(false);
      showLatest();
      toast.success("Photo saved.");
    } catch {
      setProblem(NOT_SAVED);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      const result = await within15s(removePhoto({ memberId }), { read: true });
      if (!result.ok) throw new Error(result.error);
      setConfirmRemove(false);
      showLatest();
      toast.success("Photo removed.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't remove the photo. Try again.");
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="flex items-center gap-4">
      <MemberAvatar initials={initials} size={96} photoUrl={photoUrl} />
      <div className="flex flex-col items-start gap-2">
        <Button onClick={() => input.current?.click()}>
          <Camera aria-hidden />
          {photoUrl ? "Change photo" : "Add photo"}
        </Button>
        {photoUrl && (
          <Button
            variant="danger-outline"
            onClick={() => setConfirmRemove(true)}
          >
            Remove photo
          </Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={PHOTO_ACCEPT}
        aria-label="Photo file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void choose(file);
        }}
      />
      <CropPhoto
        open={open}
        photo={photo}
        problem={problem}
        saving={saving}
        onSave={save}
        onChooseAnother={() => input.current?.click()}
        onClose={() => setOpen(false)}
      />
      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent
          title={isSelf ? "Remove your photo?" : `Remove ${name}'s photo?`}
          description={
            isSelf
              ? "Your initials show in its place."
              : "Their initials show in its place."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={removing}>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={removing} onClick={remove}>
                Remove photo
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}
