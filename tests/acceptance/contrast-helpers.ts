import type { Locator } from "@playwright/test";

/** The contrast of an element's text on its own background, once it has settled. */
export async function textContrast(target: Locator): Promise<number> {
  return target.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
    const style = getComputedStyle(el);
    const luminance = (color: string) => {
      const [r, g, b] = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map((v) => {
          const c = Number(v) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const [low, high] = [
      luminance(style.color),
      luminance(style.backgroundColor),
    ].sort((a, b) => a - b);
    return (high! + 0.05) / (low! + 0.05);
  });
}
