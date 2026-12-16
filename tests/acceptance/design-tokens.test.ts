import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The progress bar's fill colors are design tokens in the global stylesheet:
// light first, dark under the color scheme query. A bar is a graphic, so it
// needs 3:1 against its track.

const [light = "", dark = ""] = readFileSync("app/globals.css", "utf8").split(
  "@media (prefers-color-scheme: dark)",
);

const token = (css: string, name: string) =>
  css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, "i"))?.[1];

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
};

describe.each([
  [
    "light",
    light,
    { "progress-fill": "#1f883d", "progress-fill-danger": "#d1242f" },
  ],
  [
    "dark",
    dark,
    { "progress-fill": "#2ea043", "progress-fill-danger": "#f85149" },
  ],
])("in %s mode", (_mode, css, fills) => {
  it.each(Object.entries(fills))(
    "Confirm the %s token exists and stands out from the progress track",
    (name, value) => {
      expect(token(css, name)?.toLowerCase()).toBe(value);
      expect(
        contrast(token(css, name)!, token(css, "progress-track")!),
      ).toBeGreaterThanOrEqual(3);
    },
  );
});
