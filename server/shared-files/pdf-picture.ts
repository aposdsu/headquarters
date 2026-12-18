import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

// HQ's picture of a PDF's first page, for the file list's thumbnails. It's
// drawn here, from the bytes HQ read, by PDF.js: the file is never sent to a
// third party. A PDF that can't be drawn (locked with a password, broken, or
// slow) has no picture, and its row keeps the kind's icon.

/** The picture is this many pixels wide: enough for a tile at twice the density. */
export const PICTURE_WIDTH = 480;
/** A page taller than this many times its width is cut off below it. */
const MAX_HEIGHT_RATIO = 2;
export const DRAW_TIMEOUT_MS = 15_000;

/**
 * Where PDF.js reads the fourteen standard fonts a PDF may use without
 * embedding them. Looked up from the app's folder, not this file's: the
 * browser tests load server code as CommonJS, where `import.meta` doesn't parse.
 */
function standardFonts(): string | undefined {
  try {
    const root = path.dirname(
      createRequire(path.join(process.cwd(), "package.json")).resolve(
        "pdfjs-dist/package.json",
      ),
    );
    return `${pathToFileURL(path.join(root, "standard_fonts")).href}/`;
  } catch {
    return undefined;
  }
}

/** What PDF.js draws on in Node: a canvas from @napi-rs/canvas, which it loads itself. */
type CanvasFactory = {
  create(
    width: number,
    height: number,
  ): {
    canvas: { toBuffer(type: "image/png"): Uint8Array };
    context: { fillStyle: string; fillRect(...box: number[]): void };
  };
};

async function draw(bytes: Uint8Array): Promise<Buffer | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: standardFonts(),
    // A PDF can carry script and font programs; none of it is run.
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const scale = PICTURE_WIDTH / natural.width;
    const viewport = page.getViewport({ scale });
    const height = Math.min(
      Math.ceil(viewport.height),
      PICTURE_WIDTH * MAX_HEIGHT_RATIO,
    );
    const { canvas, context } = (
      document.canvasFactory as unknown as CanvasFactory
    ).create(PICTURE_WIDTH, height);
    // A PDF's page has no background of its own.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, PICTURE_WIDTH, height);
    await page.render({
      canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: context as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return Buffer.from(canvas.toBuffer("image/png"));
  } finally {
    await task.destroy();
  }
}

/** A PNG of the PDF's first page, or null when it can't be drawn. Never throws. */
export async function firstPagePicture(
  bytes: Uint8Array,
): Promise<Buffer | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      draw(bytes),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), DRAW_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
