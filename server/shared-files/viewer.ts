import { googleUrl } from "../google/urls.ts";
import type { FileKind } from "./kinds.ts";

// Where a shared file's preview comes from. Drive files and PDFs are shown by
// Google's own viewer in a frame, images by HQ's route, web pages by their
// link preview card. Nothing here reads the network.

/** The part of a file the viewer's address needs. */
export type Viewable = {
  kind: FileKind;
  url: string;
  driveFileId: string | null;
  resourceKey: string | null;
};

const PREVIEW_PATH: Partial<Record<FileKind, string>> = {
  doc: "https://docs.google.com/document/d",
  sheet: "https://docs.google.com/spreadsheets/d",
  slides: "https://docs.google.com/presentation/d",
};

/**
 * The address of Google's viewer for the file, or null when the file isn't
 * one Google's viewer shows (a PDF outside Drive and every Drive file are).
 */
export function viewerUrl(file: Viewable): string | null {
  if (file.driveFileId) {
    const base = PREVIEW_PATH[file.kind] ?? "https://drive.google.com/file/d";
    const id = encodeURIComponent(file.driveFileId);
    const key = file.resourceKey
      ? `?resourcekey=${encodeURIComponent(file.resourceKey)}`
      : "";
    return googleUrl(`${base}/${id}/preview${key}`);
  }
  if (file.kind === "pdf") {
    return googleUrl(
      `https://docs.google.com/viewer?embedded=true&url=${encodeURIComponent(file.url)}`,
    );
  }
  return null;
}
