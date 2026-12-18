import type { FileKind } from "./kinds.ts";

// Where a row, tile or preview asks for a file's picture. Nothing here reads
// the database or the request, so the browser can import it.

type Pictured = {
  id: string;
  kind: FileKind;
  driveFileId: string | null;
  /** HQ made a picture of its first page. */
  hasPicture: boolean;
};

/**
 * HQ's address for the file's picture, or null when the file has none to ask
 * for, so the row shows the kind's icon without a request that can't succeed.
 */
export function pictureSrc(
  file: Pictured,
  size: "thumbnail" | "full",
): string | null {
  const has =
    file.driveFileId !== null ||
    file.kind === "image" ||
    file.kind === "page" ||
    (file.kind === "pdf" && file.hasPicture);
  if (!has) return null;
  return `/api/shared-files/picture?id=${file.id}&size=${size}`;
}
