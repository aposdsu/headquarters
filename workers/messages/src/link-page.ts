import {
  mediaType,
  PAGE_MAX_BYTES,
  PAGE_TYPES,
} from "../../../lib/links/reading.ts";
import { noteMeta, type PageTags } from "../../../lib/links/page.ts";

// Finding what a page says about itself, as it arrives and no further than its
// head.

/** The charset a page names in its first bytes, for one that doesn't in its header. */
const NAMED = /<meta[^>]{0,200}?charset\s*=\s*["']?([\w-]+)/i;

/**
 * Reads a body that may break off. Whoever reads from it is told so, and without
 * this the runtime also logs it as an error nobody dealt with.
 */
function readerOf(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  reader.closed.catch(() => {});
  return reader;
}

/** A body as it arrives. One that breaks off just ends, too short to be read. */
export async function* chunksOf(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  const reader = readerOf(body);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    // Whoever has read enough leaves the rest where it is.
    await reader.cancel().catch(() => {});
  }
}

const ENDED = { done: true, value: undefined } as const;

/** A body's bytes up to a number of them, and the charset they're in. */
async function start(
  response: Response,
  max: number,
): Promise<{ body: ReadableStream<Uint8Array>; charset: string }> {
  const reader = readerOf(response.body!);
  const first = await reader.read();
  let left = max;
  const give = (
    { done, value }: ReadableStreamReadResult<Uint8Array>,
    to: ReadableStreamDefaultController<Uint8Array>,
  ) => {
    if (!done) to.enqueue(value.subarray(0, left));
    left -= value?.byteLength ?? 0;
    if (!done && left > 0) return;
    to.close();
    if (!done) void reader.cancel().catch(() => {});
  };
  const inHeader = /charset\s*=\s*"?([\w-]+)/i.exec(
    response.headers.get("content-type") ?? "",
  )?.[1];
  const words = new TextDecoder("latin1").decode(
    first.value?.subarray(0, 4_096),
  );
  return {
    charset: inHeader ?? NAMED.exec(words)?.[1] ?? "utf-8",
    body: new ReadableStream<Uint8Array>({
      start: (to) => give(first, to),
      // One that breaks off has said all it's going to say.
      pull: async (to) => give(await reader.read().catch(() => ENDED), to),
      cancel: (why) => reader.cancel(why),
    }),
  };
}

/** A charset the parser knows, or the web's own when the page made one up. */
function known(charset: string): string {
  try {
    return new TextDecoder(charset).encoding;
  } catch {
    return "utf-8";
  }
}

/** The tags in a page's head, or null when it isn't a page. */
export async function tagsOf(response: Response): Promise<PageTags | null> {
  const type = mediaType(response.headers.get("content-type"));
  if (!PAGE_TYPES.includes(type) || !response.body) return null;
  const { body, charset } = await start(response, PAGE_MAX_BYTES);
  const tags: PageTags = { meta: {} };
  let isOver = false;
  let inTitle = false;
  const page = new HTMLRewriter()
    .on("head", {
      element: (head) =>
        head.onEndTag(() => {
          isOver = true;
        }),
    })
    .on("body", {
      element: () => {
        isOver = true;
      },
    })
    .on("meta", {
      element: (meta) => {
        if (!isOver) noteMeta(tags, (name) => meta.getAttribute(name));
      },
    })
    .on("title", {
      element: () => {
        // The first one only, even when it's empty.
        inTitle = !isOver && tags.title === undefined;
        if (inTitle) tags.title = "";
      },
      text: ({ text }) => {
        if (inTitle) tags.title += text;
      },
    })
    .transform(
      new Response(body, {
        headers: { "content-type": `text/html; charset=${known(charset)}` },
      }),
    );
  const reader = readerOf(page.body!);
  while (!isOver && !(await reader.read()).done);
  await reader.cancel().catch(() => {});
  return tags;
}
