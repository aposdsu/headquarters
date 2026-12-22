import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

export type Ring = {
  /** Where it is, seen from the focused element. */
  where: "its own" | "around it" | "inside it" | "beside it";
  /** Drawn within the edge of the element that has it. */
  inside: boolean;
  /** The sides a box around it cuts off, and which box. */
  cut: string[];
  /** The ring's outer top and bottom, down the window. */
  top: number;
  bottom: number;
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
        const { outlineOffset, outlineWidth } = getComputedStyle(el);
        const reach = parseFloat(outlineOffset) + parseFloat(outlineWidth);
        const box = el.getBoundingClientRect();
        return {
          where,
          inside: parseFloat(outlineOffset) <= -parseFloat(outlineWidth),
          cut: cutOff(el),
          top: box.top - reach,
          bottom: box.bottom + reach,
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
    .poll(
      async () =>
        (await ringsShowing(page)).map(({ where, inside, cut }) => ({
          where,
          inside,
          cut,
        })),
      { message },
    )
    .toEqual([{ where, inside: true, cut: [] }]);

/** Puts the focus on a button or link the way a keyboard does. */
export async function reachByKeyboard(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(target).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
