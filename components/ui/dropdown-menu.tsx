"use client";

import { Check } from "lucide-react";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import {
  createContext,
  useContext,
  useRef,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { returnFocusIfNone } from "./return-focus";
import { TYPE } from "./type";

// shadcn/ui's DropdownMenu: fades in and moves 8px from its button.

/** The menu's own button, once it has been pressed. */
const Pressed = createContext<RefObject<HTMLElement | null>>({ current: null });

export function DropdownMenu(props: ComponentProps<typeof MenuPrimitive.Root>) {
  const pressedRef = useRef<HTMLElement>(null);
  return (
    <Pressed value={pressedRef}>
      <MenuPrimitive.Root {...props} />
    </Pressed>
  );
}

export function DropdownMenuTrigger({
  onPointerDown,
  ...props
}: ComponentProps<typeof MenuPrimitive.Trigger>) {
  const pressedRef = useContext(Pressed);
  return (
    <MenuPrimitive.Trigger
      onPointerDown={(event) => {
        pressedRef.current = event.currentTarget;
        onPointerDown?.(event);
      }}
      {...props}
    />
  );
}

export const DropdownMenuRadioGroup = MenuPrimitive.RadioGroup;

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  onCloseAutoFocus,
  onInteractOutside,
  ...props
}: ComponentProps<typeof MenuPrimitive.Content>) {
  const pressedRef = useContext(Pressed);
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        sideOffset={sideOffset}
        onCloseAutoFocus={returnFocusIfNone(onCloseAutoFocus)}
        // Its own button opens and closes it. Counted as a press outside too, one
        // that reopens a menu still fading out would close it again.
        onInteractOutside={(event) => {
          onInteractOutside?.(event);
          if (pressedRef.current?.contains(event.target as Node))
            event.preventDefault();
        }}
        className={cn(
          // A long menu (every account type, say) scrolls instead of running
          // off the screen.
          "z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-60 overflow-y-auto rounded-lg border border-border-default bg-popover p-2 text-popover-foreground shadow-overlay duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none",
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

const item =
  "flex min-h-11 cursor-default items-center gap-2 rounded-md px-2 text-[0.9375rem] leading-5.5 outline-none select-none data-[highlighted]:bg-control-hover md:text-sm md:leading-5 lg:min-h-8 pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-muted data-[disabled]:[&>svg]:opacity-50 data-[disabled]:[&_[data-item-text]]:opacity-50";

/** One choice of several, with a check on the chosen one (a Sort menu). */
export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.RadioItem>) {
  return (
    <MenuPrimitive.RadioItem className={cn(item, className)} {...props}>
      <span className="flex size-4 shrink-0">
        <MenuPrimitive.ItemIndicator>
          <Check aria-hidden />
        </MenuPrimitive.ItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Item>) {
  return <MenuPrimitive.Item className={cn(item, className)} {...props} />;
}

/**
 * An item's words with why it's disabled under them. The item fades its icon
 * and words, never the reason, which has to stay readable.
 */
export function DropdownMenuItemText({
  children,
  reason,
}: {
  children: ReactNode;
  reason?: string | null | false;
}) {
  return (
    <span className="flex flex-col">
      <span data-item-text>{children}</span>
      {reason && (
        <span className={cn("text-fg-muted", TYPE.small)}>{reason}</span>
      )}
    </span>
  );
}

export function DropdownMenuSeparator() {
  return (
    <MenuPrimitive.Separator className="-mx-2 my-2 h-px bg-border-muted" />
  );
}

/** A choice that's on or off, ticked while it's on. */
export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.CheckboxItem>) {
  return (
    <MenuPrimitive.CheckboxItem className={cn(item, className)} {...props}>
      <span className="flex size-4 shrink-0">
        <MenuPrimitive.ItemIndicator>
          <Check aria-hidden />
        </MenuPrimitive.ItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

/** A group of choices in the menu, with its name over them. */
export function DropdownMenuGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <MenuPrimitive.Group aria-label={label}>
      <MenuPrimitive.Label
        className={cn("px-2 pt-2 pb-1 text-fg-muted", TYPE.label)}
      >
        {label}
      </MenuPrimitive.Label>
      {children}
    </MenuPrimitive.Group>
  );
}
