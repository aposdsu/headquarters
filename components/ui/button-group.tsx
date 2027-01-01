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
 * It goes by the width of the box holding the group, not the screen's. Narrower
 * than 460px, width follows how likely a button is to be pressed. `primary`: the
 * primary button (the last child) fills the width and sits first, left; the other
 * follows at its natural width. `equal`: both share the group in equal widths, in
 * the order given. At 460px and over, every button keeps its natural width,
 * right-aligned, the primary action last. Three or more buttons stack when narrow,
 * the primary one on top, and so does a pair whose labels don't fit on one line.
 */
export type ButtonWeight = "primary" | "equal";

// Written out in full, since Tailwind finds classes by reading the source.
// "@min-[28.75rem]" (460px at the normal text size) is the group's own width from which buttons keep their natural
// width; the same number is in every class below.
const ROW =
  "flex flex-wrap gap-2 [&>*]:whitespace-normal @min-[28.75rem]:flex-row @min-[28.75rem]:flex-nowrap @min-[28.75rem]:justify-end has-[>:nth-child(3)]:flex-col has-[>:nth-child(3)]:flex-nowrap has-[>:nth-child(3)]:[&>*]:w-full has-[>:nth-child(3)]:[&>*]:flex-none @min-[28.75rem]:has-[>:nth-child(3)]:flex-row @min-[28.75rem]:has-[>:nth-child(3)]:[&>*]:w-auto";

const WEIGHT = {
  equal: "[&>*]:min-w-fit [&>*]:flex-1 @min-[28.75rem]:[&>*]:flex-none",
  primary:
    "[&>:last-child]:order-first [&>:last-child]:min-w-fit [&>:last-child]:flex-1 @min-[28.75rem]:[&>:last-child]:order-none @min-[28.75rem]:[&>:last-child]:flex-none",
};

export function buttonGroupClass(weight: ButtonWeight = "primary") {
  return cn(ROW, WEIGHT[weight]);
}

/**
 * The group sits in a box of its own that measures the space it has, so its
 * layout follows the drawer, dialog or column it's in. `className` is for the
 * group itself (its padding, say) and `boxClassName` for the box around it.
 */
export function ButtonGroup({
  weight = "primary",
  className,
  boxClassName,
  ...props
}: ComponentProps<"div"> & { weight?: ButtonWeight; boxClassName?: string }) {
  return (
    <div className={cn("@container", boxClassName)}>
      <div {...props} className={cn(buttonGroupClass(weight), className)} />
    </div>
  );
}

/**
 * Cancel only closes, so it's plain text, not a button that competes with the
 * primary one. Turns a default "Cancel" button into the invisible one, wherever it
 * sits in the group (inside a close control, say).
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
