const PIECE = 64 * 1024;

/**
 * These bytes as a stream, for an answer that can pass 4.5 MB: Vercel refuses
 * a larger one sent whole. Read them in full first, so every check on them has
 * passed before the first piece goes.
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
