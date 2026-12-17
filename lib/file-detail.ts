// How a file row describes a file: its kind and size ("PNG · 820 KB"), or a
// link's kind and site ("Web page · canva.com").

const KINDS: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPG",
  "image/webp": "WebP",
  "application/pdf": "PDF",
};

/** The kind of file a content type is, as a row names it. */
export function fileKind(contentType: string): string {
  return KINDS[contentType] ?? "File";
}

/** A size in KB under a megabyte, else in MB with one decimal. */
export function fileSize(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  return `${(kb / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function uploadDetail(contentType: string, bytes: number): string {
  return `${fileKind(contentType)} · ${fileSize(bytes)}`;
}

export function linkDetail(site: string): string {
  return `Web page · ${site}`;
}
