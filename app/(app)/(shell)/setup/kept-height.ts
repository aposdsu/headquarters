/** How tall Home's setup box was last time in this browser, in pixels. */
export const HEIGHT_COOKIE = "home-setup-height";

const TALLEST = 2000;

/** The height to keep for it while it loads: 0 for none, or a cookie that isn't one. */
export function keptHeight(cookie: string | undefined): number {
  const height = Number(cookie);
  return Number.isInteger(height) && height > 0 && height <= TALLEST
    ? height
    : 0;
}
