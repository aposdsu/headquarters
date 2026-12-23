import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

export type Ring = {
  /** Where it is, seen from the focused element. */
  where: "its own" | "around it" | "inside it";
  /** Drawn within the edge of the element that has it. */
  inside: boolean;
  /** The sides a box around it cuts off, and which box. */
  cut: string[];
};

/**
 * Every focus ring showing at the keyboard's place: on the focused element, on
 * anything in it, and on anything around it. There should be exactly one.
 */
export const ringsShowing = (page: Page) =>
  page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body) return [];

    const ringed = (el: Element) => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(el);
      return (
        outlineStyle !== "none" &&
        parseFloat(outlineWidth) > 0 &&
        outlineColor !== "rgba(0, 0, 0, 0)"
      );
    };

    /** The sides of the ring outside a box that clips or scrolls what's in it. */
    const cutOff = (el: Element) => {
      const style = getComputedStyle(el);
      const reach =
        parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      const box = el.getBoundingClientRect();
      const ring = {
        left: box.left - reach,
        top: box.top - reach,
        right: box.right + reach,
        bottom: box.bottom + reach,
      };
      const cut: string[] = [];
      const check = (
        by: string,
        edge: { left: number; top: number; right: number; bottom: number },
        x: boolean,
        y: boolean,
      ) => {
        if (x && ring.left < edge.left - 0.5) cut.push(`left, by ${by}`);
        if (x && ring.right > edge.right + 0.5) cut.push(`right, by ${by}`);
        if (y && ring.top < edge.top - 0.5) cut.push(`top, by ${by}`);
        if (y && ring.bottom > edge.bottom + 0.5) cut.push(`bottom, by ${by}`);
      };
      let fixed = style.position === "fixed";
      // What's fixed to the window isn't clipped by the boxes it's written in.
      for (
        let a = el.parentElement;
        !fixed && a && a !== document.body;
        a = a.parentElement
      ) {
        const s = getComputedStyle(a);
        const paint = /paint|strict|content/.test(s.contain);
        const x = paint || s.overflowX !== "visible";
        const y = paint || s.overflowY !== "visible";
        if ((x || y) && s.display !== "inline") {
          const outer = a.getBoundingClientRect();
          const left = outer.left + a.clientLeft;
          const top = outer.top + a.clientTop;
          check(
            `<${a.tagName.toLowerCase()} class="${a.getAttribute("class")}">`,
            {
              left,
              top,
              right: left + a.clientWidth,
              bottom: top + a.clientHeight,
            },
            x,
            y,
          );
        }
        fixed = s.position === "fixed";
      }
      const { clientWidth, clientHeight } = document.documentElement;
      check(
        "the window",
        { left: 0, top: 0, right: clientWidth, bottom: clientHeight },
        true,
        true,
      );
      return cut;
    };

    const around: Element[] = [];
    for (
      let el = focused.parentElement;
      el && el !== document.body;
      el = el.parentElement
    )
      around.push(el);

    return [
      { where: "its own" as const, elements: [focused] },
      {
        where: "inside it" as const,
        elements: [...focused.querySelectorAll("*")],
      },
      { where: "around it" as const, elements: around },
    ].flatMap(({ where, elements }) =>
      elements.filter(ringed).map((el) => {
        const { outlineOffset, outlineWidth } = getComputedStyle(el);
        return {
          where,
          inside: parseFloat(outlineOffset) <= -parseFloat(outlineWidth),
          cut: cutOff(el),
        };
      }),
    );
  });

/** Only where the rings are. */
export const focusRings = async (page: Page) =>
  (await ringsShowing(page)).map((ring) => ring.where);

/** One ring, drawn within its element's edge, with no side of it cut off. */
export const expectWholeRingInside = (
  page: Page,
  where: Ring["where"],
  message: string,
) =>
  expect
    .poll(() => ringsShowing(page), { message })
    .toEqual([{ where, inside: true, cut: [] }]);

/** Puts the focus on a button or link the way a keyboard does. */
export async function reachByKeyboard(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(target).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}

/**
 * How a control is painted, read from a picture of it, so a fade counts however
 * it's made. `ring` is the contrast of the most visible line just outside each
 * edge against the page beyond it, on the side where it's weakest, and `clear`
 * how many pixels thick it is where that contrast is at least 3:1, on the side
 * where it's thinnest, so a ring that is half covered counts as half. `around` is
 * that page, `fill` the control's own colour by its left edge, and `average`
 * everything inside it.
 */
export async function painted(page: Page, control: Locator) {
  await control.evaluate(async (el) => {
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const ending = document
      .getAnimations()
      .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(ending.map((a) => a.finished));
  });
  const box = (await control.boundingBox())!;
  const room = 8;
  const clip = {
    x: Math.floor(box.x) - room,
    y: Math.floor(box.y) - room,
    width: Math.ceil(box.width) + 2 * room + 1,
    height: Math.ceil(box.height) + 2 * room + 1,
  };
  const picture = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(
    async ({ picture, clip, box }) => {
      const bytes = Uint8Array.from(atob(picture), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
      );
      const canvas = new OffscreenCanvas(image.width, image.height);
      const drawing = canvas.getContext("2d")!;
      drawing.drawImage(image, 0, 0);
      const scale = image.width / clip.width;
      const read = (x: number, y: number, width = 1, height = 1) =>
        drawing.getImageData(
          Math.floor((x - clip.x) * scale),
          Math.floor((y - clip.y) * scale),
          width,
          height,
        ).data;
      const at = (x: number, y: number) => [...read(x, y)].slice(0, 3);
      const luminance = (color: number[]) => {
        const [r, g, b] = color.map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const contrast = (a: number[], b: number[]) => {
        const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
        return (high! + 0.05) / (low! + 0.05);
      };

      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const outside = [
        (d: number) => at(middle.x, box.y - d),
        (d: number) => at(middle.x, box.y + box.height + d),
        (d: number) => at(box.x - d, middle.y),
        (d: number) => at(box.x + box.width + d, middle.y),
      ];
      const steps = Array.from({ length: 10 }, (_, i) => 0.5 + i / 2);
      const sides = outside.map((side) =>
        Math.max(...steps.map((d) => contrast(side(d), side(7)))),
      );

      // Each of the picture's own pixels, from the edge out to where the page is.
      const pixels = Array.from(
        { length: Math.floor(5 * scale) },
        (_, i) => (i + 0.5) / scale,
      );
      const clear = outside.map(
        (side) =>
          pixels.filter((d) => contrast(side(d), side(7)) >= 3).length / scale,
      );

      const inset = 3;
      const inside = read(
        box.x + inset,
        box.y + inset,
        Math.floor((box.width - 2 * inset) * scale),
        Math.floor((box.height - 2 * inset) * scale),
      );
      const average = [0, 1, 2].map((channel) => {
        let sum = 0;
        for (let i = channel; i < inside.length; i += 4) sum += inside[i]!;
        return sum / (inside.length / 4);
      });
      return {
        ring: Math.min(...sides),
        clear: Math.min(...clear),
        around: outside[0]!(7),
        fill: at(box.x + 4, middle.y),
        average,
      };
    },
    { picture, clip, box },
  );
}
