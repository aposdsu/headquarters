import type { CSSProperties } from "react";

/** WCAG relative luminance of a "#RRGGBB" color. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The text color on the chapter's color: white
 * or #1F2328, whichever measures higher against it.
 */
export function onChapterColor(color: string): "#FFFFFF" | "#1F2328" {
  const bg = luminance(color);
  const contrast = (fg: number) =>
    (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  return contrast(1) >= contrast(luminance("#1F2328")) ? "#FFFFFF" : "#1F2328";
}

/** The chapter color as the CSS variables the logo mark is drawn with. */
export const markColors = (color: string) =>
  ({
    "--chapter": color,
    "--on-chapter": onChapterColor(color),
  }) as CSSProperties;
