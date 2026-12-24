import {
  readFilePath,
  sentFile,
  type Copy,
} from "../../../lib/messages/files.ts";
import { pictureType } from "../../../lib/links/reading.ts";
import { PHOTO_TYPES } from "../../../lib/messages/contract.ts";
import {
  checkFile,
  type FileGrant,
  type Secrets,
} from "../../../lib/messages/sign.ts";

// Photos and files pass through the Worker between a tab and the bucket, and
// never through the chapter's object. An address says all that may be done with
// it, and is signed, so nothing here takes the browser's word for anything.

type Files = {
  bucket: R2Bucket;
  secrets: Secrets;
  /** Uses up an address for sending. False when it's no longer good. */
  use: (id: string, copy: Copy) => Promise<boolean>;
  /** Notes that it's in the bucket. False when nothing waits for it any more. */
  stored: (id: string, copy: Copy) => Promise<boolean>;
};

/** HQ's pages are at another address. Whoever has a signed one may use it. */
const FROM_ANYWHERE = { "Access-Control-Allow-Origin": "*" };

const answer = (status: number) =>
  new Response(null, { status, headers: FROM_ANYWHERE });

/** What a browser asks before it sends a file to another address. */
export const beforeSending = () =>
  new Response(null, {
    status: 204,
    headers: {
      ...FROM_ANYWHERE,
      "Access-Control-Allow-Methods": "PUT",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    },
  });

/** Sends a file, or shows one. */
export async function fileRequest(
  request: Request,
  url: URL,
  files: Files,
): Promise<Response> {
  const asked = readFilePath(request.method, url);
  if (
    !asked ||
    !(await checkFile(files.secrets, asked.grant, asked.signature, Date.now()))
  )
    return answer(403);
  return asked.grant.method === "PUT"
    ? take(request, asked.grant, files)
    : show(asked.grant, files.bucket);
}

// ---- Showing one ----

/** A name for a header: anything but plain letters goes as its bytes. */
const inHeader = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

async function show(grant: FileGrant, bucket: R2Bucket): Promise<Response> {
  const object = await bucket.get(grant.key);
  if (!object) return answer(404);
  const isPdf = grant.type === "application/pdf";
  const opens = grant.type.startsWith("image/") || isPdf;
  const seconds = Math.floor((grant.until - Date.now()) / 1_000);
  return new Response(object.body, {
    headers: {
      ...FROM_ANYWHERE,
      "Content-Type": grant.type,
      "Content-Length": String(object.size),
      "Content-Disposition": `${opens && !grant.download ? "inline" : "attachment"}; filename*=UTF-8''${inHeader(grant.name)}`,
      "Cache-Control": `private, max-age=${Math.max(0, seconds)}, immutable`,
      "X-Content-Type-Options": "nosniff",
      // Nothing here can run as a page, whatever is in it. Browsers don't open
      // a PDF under this, and a PDF is never a page of this address.
      ...(!isPdf && {
        "Content-Security-Policy": "default-src 'none'; sandbox",
      }),
    },
  });
}

// ---- Taking one in ----

/** As much of a file's start as is looked at. */
const START = 256;

/** The folder each kind of Office file keeps its own parts in. */
const OFFICE: Partial<Record<FileGrant["type"], string>> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "word/",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xl/",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "ppt/",
};
/** What any of them can start with. */
const OFFICE_STARTS = [
  "[Content_Types].xml",
  "_rels/",
  "docProps/",
  "customXml/",
];

/** Whether a file that starts like this can be of this type. */
export function fits(type: FileGrant["type"], start: Uint8Array): boolean {
  if ((PHOTO_TYPES as readonly string[]).includes(type))
    return pictureType(start) === type;
  const text = new TextDecoder("latin1").decode(start);
  if (type === "application/pdf") return text.startsWith("%PDF-");
  const folder = OFFICE[type];
  if (!folder) return false;
  // They're ZIP files. The first file inside has its name at byte 30, and how
  // long that is at byte 26.
  if (!text.startsWith("PK\x03\x04") || start.length < 30) return false;
  const first = text.slice(30, 30 + start[26]! + start[27]! * 256);
  return [...OFFICE_STARTS, folder].some((one) => first.startsWith(one));
}

/** The first bytes of a body, and all of it again with those bytes in front. */
async function peek(body: ReadableStream<Uint8Array>, size: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < START) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
  }
  reader.releaseLock();
  const start = new Uint8Array(await new Blob(chunks).arrayBuffer());
  return {
    start: start.subarray(0, START),
    /** It fails, and so does whatever reads it, at any other size than this. */
    whole: () => {
      const exact = new FixedLengthStream(size);
      const pour = async () => {
        const writer = exact.writable.getWriter();
        try {
          if (start.byteLength > 0) await writer.write(start);
          writer.releaseLock();
          await body.pipeTo(exact.writable);
        } catch (error) {
          await exact.writable.abort(error).catch(() => {});
          throw error;
        }
      };
      return { readable: exact.readable, poured: pour() };
    },
  };
}

async function take(
  request: Request,
  { key, size, type }: FileGrant,
  { bucket, use, stored }: Files,
): Promise<Response> {
  const file = sentFile(key);
  if (!file) return answer(403);
  const { headers, body } = request;
  const length = headers.get("Content-Length");
  if (
    !body ||
    headers.get("Content-Type") !== type ||
    (length !== null && Number(length) !== size)
  )
    return answer(400);
  const { start, whole } = await peek(body, size);
  if (!fits(type, start)) {
    await body.cancel().catch(() => {});
    return answer(415);
  }
  // Before any of it is kept: one address never puts two things in one place,
  // even once the first has gone.
  if (!(await use(file.id, file.copy))) {
    await body.cancel().catch(() => {});
    return answer(403);
  }
  const { readable, poured } = whole();
  const [kept, all] = await Promise.allSettled([
    bucket.put(key, readable, {
      httpMetadata: { contentType: type },
      onlyIf: new Headers({ "If-None-Match": "*" }),
    }),
    poured,
  ]);
  if (kept.status === "fulfilled" && kept.value === null) return answer(403);
  if (kept.status === "rejected" || all.status === "rejected") {
    // It broke off, or it's longer or shorter than was said.
    await bucket.delete(key);
    return answer(400);
  }
  if (!(await stored(file.id, file.copy))) {
    await bucket.delete(key);
    return answer(403);
  }
  return answer(204);
}
