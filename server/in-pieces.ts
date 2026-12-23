const PIECE = 64 * 1024;

/**
 * These bytes as a stream of small pieces, for an answer that can pass 4.5 MB.
 * Vercel's limit spares only streamed answers, and it doesn't say whether one
 * sent in a single piece counts, so this is a precaution. Read the bytes in
 * full first, so every check on them has passed before the first piece goes.
 */
export function inPieces(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(sent, sent + PIECE));
      sent += PIECE;
    },
  });
}
