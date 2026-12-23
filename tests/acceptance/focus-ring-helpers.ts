import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

export type Ring = {
  /** Where it is, seen from the focused element. */
  where: "its own" | "around it" | "inside it" | "beside it";
  /** Drawn within the edge of the element that has it. */
  inside: boolean;
  /** The sides a box around it cuts off, and which box. */
  cut: string[];
  /** The ring's outer edges, in the window. */
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** How thick it's drawn, and how round the corners it follows are. */
  width: number;
  radius: number;
};

/**
 * Every focus ring showing at the keyboard's place: on the focused element, on
 * anything in it, on anything around it, and on what's drawn in its stead when
 * it can't be seen itself. There should be exactly one.
 */
export const ringsShowing = (page: Page) =>
  page.evaluate(async () => {
    // A color that is still fading in isn't the ring's yet.
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined)),
    );
    const focused = document.activeElement;
    if (!focused || focused === document.body) return [];

    // Other outlines, such as a thumbnail's border, are only decoration.
    const probe = document.body.appendChild(document.createElement("span"));
    probe.style.color = "var(--focus-ring)";
    const ringColor = getComputedStyle(probe).color;
    probe.remove();

    const ringed = (el: Element) => {
      const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(el);
      return (
        outlineStyle !== "none" &&
        parseFloat(outlineWidth) > 0 &&
        outlineColor === ringColor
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
      // A box taller than the window runs off it however it's scrolled, which
      // is not something cutting its ring.
      check(
        "the window",
        { left: 0, top: 0, right: clientWidth, bottom: clientHeight },
        true,
        ring.bottom - ring.top <= clientHeight,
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

    // A control nobody can see has its ring on the shape drawn next to it.
    const unseen = getComputedStyle(focused).opacity === "0";
    const next = focused.nextElementSibling;

    return [
      { where: "its own" as const, elements: [focused] },
      { where: "beside it" as const, elements: unseen && next ? [next] : [] },
      {
        where: "inside it" as const,
        elements: [...focused.querySelectorAll("*")],
      },
      { where: "around it" as const, elements: around },
    ].flatMap(({ where, elements }) =>
      elements.filter(ringed).map((el) => {
        const { outlineOffset, outlineWidth, borderTopLeftRadius } =
          getComputedStyle(el);
        const reach = parseFloat(outlineOffset) + parseFloat(outlineWidth);
        const box = el.getBoundingClientRect();
        return {
          where,
          inside: parseFloat(outlineOffset) <= -parseFloat(outlineWidth),
          cut: cutOff(el),
          left: box.left - reach,
          right: box.right + reach,
          top: box.top - reach,
          bottom: box.bottom + reach,
          width: parseFloat(outlineWidth),
          radius: parseFloat(borderTopLeftRadius),
        };
      }),
    );
  });

/**
 * The sides of these rings that something is painted over, such as a picture
 * drawn after its tile's ring. A ring can be drawn, uncut, and still not be
 * seen, so this reads the pixels of a picture of the window along each side.
 */
export async function ringsCovered(page: Page, rings: Ring[]) {
  // One pixel to a CSS pixel keeps it quick.
  const picture = await page.screenshot({
    animations: "disabled",
    caret: "hide",
    scale: "css",
  });
  return page.evaluate(
    async ({ data, rings }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const scale = image.width / window.innerWidth;

      const probe = document.body.appendChild(document.createElement("span"));
      probe.style.color = "var(--focus-ring)";
      const ring = getComputedStyle(probe).color.match(/\d+/g)!.map(Number);
      probe.remove();

      return rings.flatMap(({ left, right, top, bottom, width, radius }) => {
        const sides = [
          { side: "top", across: true, at: top + width / 2 },
          { side: "bottom", across: true, at: bottom - width / 2 },
          { side: "left", across: false, at: left + width / 2 },
          { side: "right", across: false, at: right - width / 2 },
        ];
        return sides.flatMap(({ side, across, at }) => {
          const [from, to] = across ? [left, right] : [top, bottom];
          // Only the straight part of the side: the corners curve away.
          const round = Math.min(
            (radius || 0) + width,
            (right - left) / 2,
            (bottom - top) / 2,
          );
          const start = from + round;
          const length = to - from - 2 * round;
          const points = length > 2 ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.5];
          let seen = 0;
          let hidden = 0;
          for (const part of points) {
            const along = start + Math.max(length, 0) * part;
            const [x, y] = across ? [along, at] : [at, along];
            // What's outside the window isn't in the picture to be judged.
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
            seen++;
            // The ring is two pixels thick. On a denser screen an edge of it
            // blends into one of them, so either showing its colour will do.
            const found = [-0.5, 0.5].some((off) => {
              const pixel = context.getImageData(
                Math.floor((across ? x : x + off) * scale),
                Math.floor((across ? y + off : y) * scale),
                1,
                1,
              ).data;
              return ring.every((v, i) => Math.abs(pixel[i]! - v) <= 32);
            });
            if (!found) hidden++;
          }
          // One odd pixel is a smoothed edge; two, or all of them, is cover.
          return hidden > 1 || (hidden > 0 && hidden === seen)
            ? [`${side} (${hidden} of ${seen} points)`]
            : [];
        });
      });
    },
    { data: picture.toString("base64"), rings },
  );
}

/** Every ring showing, with what cuts it off and what covers it. */
export async function ringsSeen(page: Page) {
  const rings = await ringsShowing(page);
  const covered = rings.length ? await ringsCovered(page, rings) : [];
  return rings.map(({ where, inside, cut }) => ({
    where,
    inside,
    cut,
    covered,
  }));
}

/** Only where the rings are. */
export const focusRings = async (page: Page) =>
  (await ringsShowing(page)).map((ring) => ring.where);

/** One ring, drawn within its element's edge, all of it in sight. */
export const expectWholeRingInside = (
  page: Page,
  where: Ring["where"],
  message: string,
) =>
  expect
    .poll(() => ringsSeen(page), { message })
    .toEqual([{ where, inside: true, cut: [], covered: [] }]);

/** One ring, inside or outside, with no side of it cut off or covered. */
export const expectWholeRing = (page: Page, message: string) =>
  expect
    .poll(
      async () =>
        (await ringsSeen(page)).map(({ cut, covered }) => ({ cut, covered })),
      { message },
    )
    .toEqual([{ cut: [], covered: [] }]);

/** Puts the focus on a button or link the way a keyboard does. */
export async function reachByKeyboard(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(target).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
