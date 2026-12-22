"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  PHOTO_LARGE,
  PHOTO_SMALL,
  renderSquare,
  type Crop,
} from "@/lib/photo-crop";
import { within15s } from "@/lib/utils";
import { removePhoto, savePhoto, startPhotoUpload } from "../../actions";
import { CropPhoto } from "./photo-crop";

// The profile photo on Edit profile: the avatar with Add photo, or Change
// photo and Remove photo. A photo saves or goes at once, not with the form.

const MAX_BYTES = 20 * 1024 * 1024;
const TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
];
const EXTENSIONS = /\.(jpe?g|png|webp|heic|heif)$/i;
const NOT_A_PHOTO = "Choose a photo: a JPG, PNG, HEIC or WebP file.";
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
    if (!TYPES.includes(file.type) && !EXTENSIONS.test(file.name)) {
      setProblem(NOT_A_PHOTO);
      return;
    }
    if (file.size > MAX_BYTES) {
      const mb = Math.round(file.size / (1024 * 1024));
      setProblem(`That photo is ${mb} MB. Choose one up to 20 MB.`);
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      setProblem(null);
      setPhoto({ bitmap, url: URL.createObjectURL(file) });
    } catch {
      setProblem(NOT_A_PHOTO);
    }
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
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
        aria-label="Photo file"
        tabIndex={-1}
        className="sr-only"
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
