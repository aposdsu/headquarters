"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CropCover } from "@/components/photo-crop-dialog";
import { COVER } from "@/lib/blog";
import { openPhoto, type OpenedPhoto } from "@/lib/open-photo";
import { renderFrame, type Crop, type Frame } from "@/lib/photo-crop";
import { uploadBlogImage } from "./upload-image";

/**
 * Chooses, crops and stores a 16:9 image. `inputId` is the file input that
 * "Choose another image" opens again.
 */
export function useImageCrop({
  postId,
  inputId,
  onSaved,
}: {
  postId: string;
  inputId: string;
  onSaved: (image: { fileId: string; url: string; name: string }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [photo, setPhoto] = useState<OpenedPhoto | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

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

  async function choose(chosen: File) {
    setPhoto(null);
    setFile(chosen);
    const opened = await openPhoto(chosen);
    setProblem(opened.ok ? null : opened.problem);
    if (opened.ok) setPhoto(opened.photo);
  }

  async function save(crop: Crop, frame: Frame) {
    if (!photo || !file || saving) return;
    setSaving(true);
    setProblem(null);
    const blob = await renderFrame(photo.bitmap, crop, frame, COVER);
    const stored = await uploadBlogImage(postId, blob, "image/jpeg");
    setSaving(false);
    if (!stored.ok) return setProblem(stored.reason);
    onSaved({
      fileId: stored.fileId,
      url: URL.createObjectURL(blob),
      name: file.name,
    });
    setFile(null);
    toast.success("Cover saved.");
  }

  return {
    choose,
    dialog: (
      <CropCover
        open={file !== null}
        photo={photo}
        problem={problem}
        saving={saving}
        onSave={(crop, frame) => void save(crop, frame)}
        onChooseAnother={() => document.getElementById(inputId)?.click()}
        onClose={() => setFile(null)}
      />
    ),
  };
}
