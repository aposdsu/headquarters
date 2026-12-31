import { fileSize } from "@/lib/file-detail";
import { drawCopies, type Drawn } from "@/lib/prepare-upload";
import {
  DOCUMENT_TYPES,
  LIMITS,
  PHOTO_TYPES,
  type FileView,
} from "@/lib/messages/shapes";

// What can be put with a message, and why something can't.

type DocumentType = (typeof DOCUMENT_TYPES)[number];
type PhotoType = (typeof PHOTO_TYPES)[number];

const OFFICE = "application/vnd.openxmlformats-officedocument";
const ENDINGS: Readonly<Record<string, DocumentType>> = {
  pdf: "application/pdf",
  docx: `${OFFICE}.wordprocessingml.document`,
  xlsx: `${OFFICE}.spreadsheetml.sheet`,
  pptx: `${OFFICE}.presentationml.presentation`,
};
/** What the device's picker offers for "File". */
export const DOCUMENTS = [
  ...Object.keys(ENDINGS).map((ending) => `.${ending}`),
  ...DOCUMENT_TYPES,
].join();

const isPhoto = (file: File) => file.type.startsWith("image/");
/** By its name: a computer without Office gives these no type. */
const documentType = (name: string): DocumentType | undefined =>
  ENDINGS[name.split(".").at(-1)!.toLowerCase()];

export type Chosen =
  | { kind: "photo"; file: File }
  | { kind: "file"; file: File; type: DocumentType };

const cantSend = (name: string) =>
  `The app can't send ${name}. You can send photos, PDFs, and Word, Excel and PowerPoint files.`;

/** Those that can go with a message that has room for this many more, and what to say of the rest. */
export function sorted(
  files: readonly File[],
  room: number,
): { chosen: Chosen[]; says: string[] } {
  const says: string[] = [];
  const good = files.flatMap((file): Chosen[] => {
    if (isPhoto(file)) return [{ kind: "photo", file }];
    const type = documentType(file.name);
    if (!type || file.size === 0) {
      says.push(cantSend(file.name));
      return [];
    }
    if (file.size > LIMITS.fileBytes) {
      says.push(
        `${file.name} is ${fileSize(file.size)}. Files can be up to 10 MB.`,
      );
      return [];
    }
    return [{ kind: "file", file, type }];
  });
  const over = good.length - room;
  if (over > 0)
    says.push(
      `You can send up to ${LIMITS.files} at a time, so ${over} ${over === 1 ? "was" : "were"} left out.`,
    );
  return { chosen: good.slice(0, Math.max(0, room)), says };
}

/** One that's ready to go, with everything the service is told of it. */
type MadePhoto = {
  about: {
    kind: "photo";
    name: string;
    type: PhotoType;
    size: number;
    width: number;
    height: number;
  };
  full: Blob;
  small: Drawn & { type: PhotoType };
};
type MadeFile = {
  about: {
    kind: "file";
    name: string;
    type: DocumentType;
    size: number;
    width: null;
    height: null;
  };
  full: Blob;
  small: null;
};
export type Made = MadePhoto | MadeFile;

const isPhotoType = (type: string): type is PhotoType =>
  (PHOTO_TYPES as readonly string[]).includes(type);

/** Longest side in pixels, and quality. The small copy is sharp in a chat's 280px. */
const FULL = { longestSide: 1600, quality: 80 };
const SMALL = { longestSide: 560, quality: 65 };

/** The same name with the ending of what it became. */
const renamed = (name: string, type: PhotoType) =>
  `${name.replace(/\.[^.]*$/, "")}.${type === "image/webp" ? "webp" : "jpg"}`;

/** Its end, which says what kind it is. Half a character is never left at the start. */
const cut = (name: string) => name.slice(-200).replace(/^[\udc00-\udfff]/, "");

/**
 * A photo drawn again in two sizes. Never the file itself, however small: that
 * may say where it was taken. Null when this browser can't open it.
 */
async function makePhoto(file: File): Promise<MadePhoto | null> {
  const drawn = await drawCopies(file, [FULL, SMALL]).catch(() => null);
  if (!drawn) return null;
  const [full, small] = drawn as [Drawn, Drawn];
  const { type } = full.blob;
  const smallType = small.blob.type;
  if (!isPhotoType(type) || !isPhotoType(smallType)) return null;
  if (
    full.blob.size > LIMITS.photoBytes ||
    small.blob.size > LIMITS.smallPhotoBytes
  )
    return null;
  return {
    about: {
      kind: "photo",
      name: cut(renamed(file.name, type)),
      type,
      size: full.blob.size,
      width: full.width,
      height: full.height,
    },
    full: full.blob,
    small: { ...small, type: smallType },
  };
}

export type Refused = { says: string };

export async function make(one: Chosen): Promise<Made | Refused> {
  const { file } = one;
  if (one.kind === "photo")
    return (await makePhoto(file)) ?? { says: cantSend(file.name) };
  const { type } = one;
  return {
    about: {
      kind: "file",
      name: cut(file.name),
      type,
      size: file.size,
      width: null,
      height: null,
    },
    full: file,
    small: null,
  };
}

// ---- What a message's files are called ----

/** "Photo", "3 photos", or the file's name. */
export function filesSay(photos: number, file: string | null): string | null {
  if (photos > 0) return photos === 1 ? "Photo" : `${photos} photos`;
  return file;
}

/** "PDF · 240 KB". */
export function detailOf({ type, size }: Pick<FileView, "type" | "size">) {
  const [ending = "File"] =
    Object.entries(ENDINGS).find(([, one]) => one === type) ?? [];
  return `${ending.toUpperCase()} · ${fileSize(size)}`;
}
