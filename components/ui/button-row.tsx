import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/**
 * How a set of buttons that ends a task is laid out, for the sticky action bar,
 * a sheet or dialog footer and a confirmation alike.
 *
 * It goes by the width of the box holding the row, not the screen's. Narrower
 * than `WIDE`, width follows how likely a button is to be pressed. `main`: the
 * main button (the last child) fills the width and sits first, left; the other
 * follows at its natural width. `equal`: both share the row in equal widths, in
 * the order given. At 460px and over, every button keeps its natural width,
 * right-aligned, the main action last. Three or more buttons stack when narrow,
 * the main one on top, and so does a pair whose labels don't fit on one line.
 */
export type ButtonWeight = "main" | "equal";

// Written out in full, since Tailwind finds classes by reading the source.
// "@min-[460px]" is the row's own width from which buttons keep their natural
// width; the same number is in every class below.
const ROW =
  "flex flex-wrap gap-2 @min-[460px]:flex-row @min-[460px]:flex-nowrap @min-[460px]:justify-end has-[>:nth-child(3)]:flex-col has-[>:nth-child(3)]:flex-nowrap has-[>:nth-child(3)]:[&>*]:w-full has-[>:nth-child(3)]:[&>*]:flex-none @min-[460px]:has-[>:nth-child(3)]:flex-row @min-[460px]:has-[>:nth-child(3)]:[&>*]:w-auto";

const WEIGHT = {
  equal: "[&>*]:min-w-fit [&>*]:flex-1 @min-[460px]:[&>*]:flex-none",
  main: "[&>:last-child]:order-first [&>:last-child]:min-w-fit [&>:last-child]:flex-1 @min-[460px]:[&>:last-child]:order-none @min-[460px]:[&>:last-child]:flex-none",
};

export function buttonRowClass(weight: ButtonWeight = "main") {
  return cn(ROW, WEIGHT[weight]);
}

/**
 * The row sits in a box of its own that measures the space it has, so its
 * layout follows the drawer, dialog or column it's in. `className` is for the
 * row itself (its padding, say) and `boxClassName` for the box around it.
 */
export function ButtonRow({
  weight = "main",
  className,
  boxClassName,
  ...props
}: ComponentProps<"div"> & { weight?: ButtonWeight; boxClassName?: string }) {
  return (
    <div className={cn("@container", boxClassName)}>
      <div {...props} className={cn(buttonRowClass(weight), className)} />
    </div>
  );
}

/**
 * Cancel only closes, so it's plain text, not a button that competes with the
 * main one. Turns a default "Cancel" button into the invisible one, wherever it
 * sits in the row (inside a close control, say).
 */
export function plainCancel(children: ReactNode): ReactNode {
  return Children.map(children, plainCancelOf);
}

function plainCancelOf(child: ReactNode): ReactNode {
  if (!isValidElement(child)) return child;
  const el = child as ReactElement<{
    children?: ReactNode;
    variant?: string;
    asChild?: boolean;
  }>;
  if (el.type === Fragment) return plainCancel(el.props.children);
  // A close control that hands its job to its one child wants it as is.
  if (el.props.asChild && isValidElement(el.props.children))
    return cloneElement(el, undefined, plainCancelOf(el.props.children));
  if (
    el.type === Button &&
    el.props.children === "Cancel" &&
    (el.props.variant ?? "default") === "default"
  )
    return cloneElement(el, { variant: "invisible" });
  return child;
}
