"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Two taps or clicks this close together change its size. */
const DOUBLE_MS = 300;
/** Fingers this much further apart, or nearer, do too. */
const APART = 1.15;
const TOGETHER = 0.87;

type Point = { clientX: number; clientY: number };

const between = ([a, b]: readonly [Point, Point]): Point => ({
  clientX: (a.clientX + b.clientX) / 2,
  clientY: (a.clientY + b.clientY) / 2,
});
const apart = ([a, b]: readonly [Point, Point]) =>
  Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

export const BIGGER = "Make the photo bigger";
export const SMALLER = "Make the photo smaller";

/**
 * An image as big as fits its box, or bigger and scrolled inside it. Two taps
 * or two fingers change which, and so does a button of whoever draws it.
 */
export function ZoomImage({
  big,
  onBig,
  className,
  boxClassName,
  ...image
}: Omit<ComponentProps<"img">, "onClick"> & {
  big: boolean;
  onBig: (big: boolean) => void;
  boxClassName?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** What stays in the middle as it grows, as parts of its width and height. */
  const at = useRef<readonly [number, number]>([0.5, 0.5]);
  const tappedAt = useRef(-Infinity);
  const pinch = useRef<number | null>(null);

  function change(to: boolean, { clientX, clientY }: Point) {
    const { left, top, width, height } = box.current!.getBoundingClientRect();
    at.current = [(clientX - left) / width, (clientY - top) / height];
    onBig(to);
  }

  useLayoutEffect(() => {
    if (!big) return;
    const el = box.current!;
    const [x, y] = at.current;
    el.scrollTo(
      (el.scrollWidth - el.clientWidth) * x,
      (el.scrollHeight - el.clientHeight) * y,
    );
    at.current = [0.5, 0.5];
  }, [big]);

  return (
    <div
      ref={box}
      // Placeholder copy, not yet worded by the designer. Reached by keyboard, so it can be scrolled with the arrow keys.
      tabIndex={big ? 0 : undefined}
      role={big ? "group" : undefined}
      aria-label={big ? "The photo, bigger" : undefined}
      onClick={(e) => {
        const twice = e.timeStamp - tappedAt.current < DOUBLE_MS;
        tappedAt.current = twice ? -Infinity : e.timeStamp;
        if (twice) change(!big, e);
      }}
      onTouchStart={({ touches }) => {
        pinch.current =
          touches.length === 2 ? apart([touches[0]!, touches[1]!]) : null;
      }}
      onTouchMove={({ touches }) => {
        if (touches.length !== 2 || pinch.current === null) return;
        const fingers = [touches[0]!, touches[1]!] as const;
        const by = apart(fingers) / pinch.current;
        if (big ? by > TOGETHER : by < APART) return;
        pinch.current = null;
        change(!big, between(fingers));
      }}
      className={cn(
        "h-full w-full",
        big
          ? "touch-pan-x touch-pan-y overflow-auto overscroll-contain"
          : "flex items-center justify-center overflow-hidden",
        boxClassName,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- signed addresses, and whoever draws it gives its words */}
      <img
        draggable={false}
        {...image}
        className={cn(
          "object-contain",
          big
            ? "my-[12vh] h-auto w-[260%] max-w-none"
            : "max-h-full max-w-full",
          className,
        )}
      />
    </div>
  );
}
