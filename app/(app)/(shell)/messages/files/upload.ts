import type { Refusal } from "@/lib/messages/contract";
import type { MessagesModel } from "../model";
import type { Made } from "./choose";

// Asking the service for a place for each file, and sending it there.

/** A stalled upload counts as failed after this. */
const GIVE_UP_MS = 5 * 60_000;

/** Sends one copy to its place. It fails on anything but "saved". */
function put(
  address: string,
  body: Blob,
  type: string,
  stop: AbortSignal,
  onLoaded: (bytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // `fetch` doesn't say how much has gone.
    const request = new XMLHttpRequest();
    const failed = () => reject(new Error("It didn't upload."));
    request.open("PUT", address);
    request.setRequestHeader("Content-Type", type);
    request.timeout = GIVE_UP_MS;
    request.upload.onprogress = ({ loaded }) => onLoaded(loaded);
    request.onload = () =>
      request.status >= 200 && request.status < 300 ? resolve() : failed();
    request.onerror = request.ontimeout = request.onabort = failed;
    if (stop.aborted) return failed();
    stop.addEventListener("abort", () => request.abort(), { once: true });
    request.send(body);
  });
}

export type Place = { put: string; putSmall: string | null };
export type Asked = {
  id: string;
  made: Made;
  /** The id it was tried under before, when it already had a place. */
  insteadOf?: string;
};

export type Answer =
  | { ok: true; places: ReadonlyMap<string, Place> }
  /** `why` is null when no answer came. */
  | { ok: false; why: Refusal | null; until?: number };

/** Where to send these files. */
export async function askForPlaces(
  model: MessagesModel,
  chatId: string,
  files: readonly Asked[],
  chatPhoto = false,
): Promise<Answer> {
  const answer = await model.ask({
    type: "attach",
    chatId,
    files: files.map(({ id, made: { about, small }, insteadOf }) => {
      const { name, size } = about;
      const same = { id, name, size, ...(insteadOf && { insteadOf }) };
      return about.kind === "photo"
        ? {
            ...same,
            kind: "photo",
            type: about.type,
            width: about.width!,
            height: about.height!,
            small: { type: small!.type, size: small!.blob.size },
          }
        : { ...same, kind: "file", type: about.type };
    }),
    ...(chatPhoto && { chatPhoto }),
  });
  if (answer?.type === "attached")
    return {
      ok: true,
      places: new Map(answer.files.map((file) => [file.id, file])),
    };
  return answer?.type === "refused"
    ? { ok: false, why: answer.why, until: answer.until }
    : { ok: false, why: null };
}

/** Sends a file, and a photo's small copy, saying how far it is from 0 to 1. */
export async function upload(
  model: MessagesModel,
  { about, full, small }: Made,
  place: Place,
  stop: AbortController,
  onProgress: (part: number) => void = () => {},
): Promise<void> {
  const copies = [
    { address: place.put, body: full, type: about.type },
    ...(small && place.putSmall
      ? [{ address: place.putSmall, body: small.blob, type: small.type }]
      : []),
  ];
  const all = copies.reduce((sum, { body }) => sum + body.size, 0);
  const loaded = copies.map(() => 0);
  try {
    await Promise.all(
      copies.map(({ address, body, type }, i) =>
        put(model.fileUrl(address), body, type, stop.signal, (bytes) => {
          loaded[i] = bytes;
          onProgress(Math.min(1, loaded.reduce((a, b) => a + b, 0) / all));
        }),
      ),
    );
  } catch (error) {
    // The other copy is no use without this one.
    stop.abort();
    throw error;
  }
}
