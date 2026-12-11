// Makes the chapter's logo in the browser before it's uploaded (DESIGN.md ›
// Chapter settings › General): a 512-pixel square PNG, the logo fitted
// inside it at its own proportions on a transparent background. The server
// checks the result (setChapterLogo). Browser only.

export const LOGO_PIXELS = 512;

export type PreparedLogo =
  { ok: true; blob: Blob; notSquare: boolean } | { ok: false; reason: string };

const NOT_PNG =
  "Choose a PNG file. PNGs keep the logo's transparent background.";

export async function prepareLogo(file: Blob): Promise<PreparedLogo> {
  if (file.type !== "image/png") return { ok: false, reason: NOT_PNG };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, reason: NOT_PNG };
  }
  const { width, height } = bitmap;
  if (Math.max(width, height) < LOGO_PIXELS) {
    bitmap.close();
    return {
      ok: false,
      reason: `This logo is ${width} × ${height} pixels. Choose one at least ${LOGO_PIXELS} × ${LOGO_PIXELS}.`,
    };
  }
  const scale = LOGO_PIXELS / Math.max(width, height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = LOGO_PIXELS;
  canvas.height = LOGO_PIXELS;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    bitmap,
    Math.round((LOGO_PIXELS - w) / 2),
    Math.round((LOGO_PIXELS - h) / 2),
    w,
    h,
  );
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) return { ok: false, reason: NOT_PNG };
  return { ok: true, blob, notSquare: width !== height };
}
