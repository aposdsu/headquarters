import { LoaderCircle } from "lucide-react";
import type { ComponentProps, SyntheticEvent } from "react";
import { cn } from "@/lib/utils";

// shadcn/ui's Button. Sizes: "control" is 36px on phones, 40px on
// tablets and 32px on desktop; "small" is 28px everywhere; "bar" is the
// sticky action bar's 44px. Every one keeps a 44px tap area on touch screens.

// A busy button's veil (in buttonClass) covers its border too, but never reaches
// past a button without one, onto the focus ring.
const BORDER = "border aria-busy:focus-visible:after:-inset-px";

const VARIANT = {
  primary: `${BORDER} border-button-primary-border bg-button-primary font-medium text-white hover:bg-button-primary-hover disabled:hover:bg-button-primary aria-busy:hover:bg-button-primary`,
  default: `${BORDER} border-border-default bg-button-default font-medium text-button-default-fg hover:bg-control-hover disabled:hover:bg-button-default aria-busy:hover:bg-button-default [&_svg]:text-fg-muted`,
  danger: `${BORDER} border-button-primary-border bg-button-danger font-medium text-white hover:bg-button-danger-hover disabled:hover:bg-button-danger aria-busy:hover:bg-button-danger`,
  "danger-outline": `${BORDER} border-border-default bg-button-default font-medium text-danger-fg hover:bg-control-hover disabled:hover:bg-button-default aria-busy:hover:bg-button-default`,
  invisible:
    "font-medium text-fg-default hover:bg-control-hover disabled:hover:bg-transparent aria-busy:hover:bg-transparent",
};

const SIZE = {
  control: "h-9 px-3 md:h-10 md:px-4 lg:h-8 lg:px-3",
  small: "h-7 px-2 text-xs leading-4.5 md:text-sm lg:text-xs",
  // Buttons that share a bar too narrow for them wrap their labels.
  bar: "min-h-11 shrink px-4 py-1 font-semibold whitespace-normal lg:h-11 lg:min-h-0",
  // Full width on a page with no app bar or menu around it, such as signing in:
  // the action bar's button, 40px on desktop.
  page: "min-h-11 w-full px-4 py-1 whitespace-normal max-lg:font-semibold lg:min-h-10",
  /** A square icon button, as tall as a control beside it. */
  icon: "size-9 md:size-10 lg:size-8",
};

/** For a control-sized button that may be wider than its box: it takes the box's width, wraps its label and gets taller. */
export const wrapsLabel =
  "h-auto min-h-9 max-w-full py-1 whitespace-normal md:h-auto md:min-h-10 lg:h-auto lg:min-h-8";

/**
 * For a default button that phones and tablets show in a row and desktop's
 * right column shows as an invisible one: full width, its words on the left.
 */
export const INVISIBLE_ON_DESKTOP =
  "page-lg:w-full page-lg:justify-start page-lg:border-0 page-lg:aria-busy:focus-visible:after:inset-0 page-lg:bg-transparent page-lg:text-fg-default page-lg:hover:bg-control-hover page-lg:disabled:hover:bg-transparent page-lg:aria-busy:hover:bg-transparent page-lg:[&_svg]:text-current";

export type ButtonProps = ComponentProps<"button"> & {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  /**
   * Shows the spinner and ignores presses; children say the verb in progress.
   * It keeps focus, which a disabled button would drop to the top of the page.
   */
  busy?: boolean;
};

/**
 * Grows what a finger can tap to 44px, without changing the look. For a
 * `relative` control that's drawn smaller; `buttonClass` has it already.
 */
export const tapArea =
  "before:absolute before:top-1/2 before:left-1/2 before:size-full before:min-h-11 before:min-w-11 before:-translate-1/2 lg:before:hidden pointer-coarse:before:block";

export function buttonClass(
  variant: keyof typeof VARIANT = "default",
  size: keyof typeof SIZE = "control",
  className?: string,
) {
  return cn(
    "relative inline-flex shrink-0 items-center justify-center gap-2 rounded-md whitespace-nowrap select-none disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-not-allowed aria-busy:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
    // Opacity would fade the focus ring too, so a busy button with the ring is
    // faded by a veil of the page's color over it instead.
    "aria-busy:focus-visible:opacity-100 aria-busy:focus-visible:after:absolute aria-busy:focus-visible:after:inset-0 aria-busy:focus-visible:after:rounded-[inherit] aria-busy:focus-visible:after:bg-canvas/50",
    tapArea,
    VARIANT[variant],
    SIZE[size],
    className,
  );
}

const ignore = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/** Also stops a form's Enter key, which presses its submit button. */
const BUSY = {
  "aria-busy": true,
  "aria-disabled": true,
  onClick: ignore,
  // A menu's button opens on these instead of a click.
  onPointerDown: undefined,
  onKeyDown: undefined,
};

export function Button({
  variant,
  size,
  busy = false,
  disabled,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled && !busy}
      className={buttonClass(variant, size, className)}
      {...props}
      {...(busy && BUSY)}
    >
      {busy && (
        <LoaderCircle
          aria-hidden
          className="animate-spin [animation-duration:0.8s] motion-reduce:animate-none"
        />
      )}
      {children}
    </button>
  );
}
