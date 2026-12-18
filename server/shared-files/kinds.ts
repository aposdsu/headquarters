// The kinds of shared file and the words and icons they show with. Nothing
// here reads the database or the request, so the browser can import it.

export const FILE_KINDS = [
  "doc",
  "sheet",
  "slides",
  "pdf",
  "image",
  "page",
  "file",
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** The kind's word in a file's details line, such as "Google Doc · Updated Mar 10". */
export const KIND_WORDS: Record<FileKind, string> = {
  doc: "Google Doc",
  sheet: "Google Sheet",
  slides: "Google Slides",
  pdf: "PDF",
  image: "Image",
  page: "Web page",
  file: "File",
};

/** The kind's icon, as a Lucide name. */
export const KIND_ICONS: Record<FileKind, string> = {
  doc: "file-text",
  sheet: "file-spreadsheet",
  slides: "presentation",
  pdf: "file",
  image: "image",
  page: "link",
  file: "file",
};

export function isFileKind(value: string): value is FileKind {
  return (FILE_KINDS as readonly string[]).includes(value);
}

/** The kind of file a MIME type is (a Drive file's, or a link's Content-Type). */
export function kindOfMimeType(mimeType: string): FileKind | null {
  const type = mimeType.toLowerCase();
  if (type === "application/vnd.google-apps.document") return "doc";
  if (type === "application/vnd.google-apps.spreadsheet") return "sheet";
  if (type === "application/vnd.google-apps.presentation") return "slides";
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("image/")) return "image";
  if (type === "text/html" || type === "application/xhtml+xml") return "page";
  return null;
}

const EXTENSIONS: Record<string, FileKind> = {
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  doc: "file",
  docx: "file",
  xls: "file",
  xlsx: "file",
  ppt: "file",
  pptx: "file",
};

/** The kind a link's path says it is, or null when it names no file. */
export function kindOfPath(pathname: string): FileKind | null {
  const extension = /\.([a-z0-9]{2,5})$/i.exec(pathname)?.[1]?.toLowerCase();
  return extension ? (EXTENSIONS[extension] ?? null) : null;
}

/** The Kind filter's choices: the words it offers, and the kind each one lists. */
export const KIND_FILTER: readonly { value: FileKind; label: string }[] = [
  { value: "doc", label: "Google Docs" },
  { value: "sheet", label: "Google Sheets" },
  { value: "slides", label: "Google Slides" },
  { value: "pdf", label: "PDFs" },
  { value: "image", label: "Images" },
  { value: "page", label: "Web pages" },
  { value: "file", label: "Other files" },
];
