// Sends a file from the browser straight to a Google Drive upload that HQ's
// server started. Google keeps what has arrived, so an upload that stopped goes
// on from there.

/** Google takes a file in multiples of this many bytes, except the last piece. */
const PIECE = 256 * 1024;
/** With no sign of life for this long, the connection counts as dropped. */
const SILENCE_MS = 15_000;

export type Sent =
  /** The whole file is in Drive. */
  | { state: "done"; driveFileId: string }
  /** All but the last piece arrived, as asked, so Drive hasn't changed yet. */
  | { state: "held" }
  /** The connection dropped. */
  | { state: "stopped" }
  | { state: "unavailable" }
  /** Google gave the upload up; it has to start again. */
  | { state: "gone" };

type Answer = { status: number; range: string | null; body: string };

/** One request to the upload's address; null when no answer came back in time. */
function put(
  url: string,
  body: Blob | null,
  range: string,
  signal: AbortSignal,
  onProgress?: (sent: number) => void,
): Promise<Answer | null> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    // fetch can't tell how much of a file it has sent.
    const request = new XMLHttpRequest();
    let silence: ReturnType<typeof setTimeout>;
    const alive = () => {
      clearTimeout(silence);
      silence = setTimeout(() => request.abort(), SILENCE_MS);
    };
    const answer = (value: Answer | null) => {
      clearTimeout(silence);
      resolve(value);
    };
    request.open("PUT", url);
    request.setRequestHeader("Content-Range", range);
    request.upload.onprogress = (e) => {
      alive();
      onProgress?.(e.loaded);
    };
    request.onload = () =>
      answer({
        status: request.status,
        range: request.getResponseHeader("Range"),
        body: request.responseText,
      });
    request.onerror = () => answer(null);
    request.onabort = () => answer(null);
    signal.addEventListener("abort", () => request.abort(), { once: true });
    alive();
    request.send(body);
  });
}

/** What an answer other than "go on" (308) means. */
function ended(answer: Answer): Sent {
  if (answer.status === 200 || answer.status === 201) {
    const { id } = JSON.parse(answer.body) as { id: string };
    return { state: "done", driveFileId: id };
  }
  return { state: answer.status >= 500 ? "unavailable" : "gone" };
}

export async function sendToDrive({
  sessionUrl,
  file,
  resume,
  holdLast,
  signal,
  onProgress,
}: {
  sessionUrl: string;
  file: File;
  /** Some of it may have been sent already: asks Google how much. */
  resume: boolean;
  /** Keeps the last piece back, since Drive's file changes when it arrives. */
  holdLast: boolean;
  signal: AbortSignal;
  onProgress: (sent: number) => void;
}): Promise<Sent> {
  let from = 0;
  if (resume) {
    const asked = await put(sessionUrl, null, `bytes */${file.size}`, signal);
    if (!asked) return { state: "stopped" };
    if (asked.status !== 308) return ended(asked);
    const last = /-(\d+)$/.exec(asked.range ?? "")?.[1];
    from = last ? Number(last) + 1 : 0;
  }
  const to = holdLast ? Math.floor((file.size - 1) / PIECE) * PIECE : file.size;
  if (from >= to) return { state: "held" };
  onProgress(from);
  const answer = await put(
    sessionUrl,
    file.slice(from, to),
    `bytes ${from}-${to - 1}/${file.size}`,
    signal,
    (sent) => onProgress(from + sent),
  );
  if (!answer) return { state: "stopped" };
  if (answer.status !== 308) return ended(answer);
  return { state: holdLast ? "held" : "stopped" };
}
