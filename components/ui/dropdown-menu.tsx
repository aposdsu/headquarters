"use client";

import { Check } from "lucide-react";
import { DropdownMenu as MenuPrimitive } from "radix-ui";
import {
  createContext,
  useContext,
  useRef,
  type ComponentProps,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { returnFocusIfNone } from "./return-focus";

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
  "flex min-h-11 cursor-default items-center gap-2 rounded-md px-2 text-[15px] leading-[22px] outline-none select-none data-[highlighted]:bg-control-hover md:text-sm md:leading-5 lg:min-h-8 pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-muted";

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

export function DropdownMenuSeparator() {
  return (
    <MenuPrimitive.Separator className="-mx-2 my-2 h-px bg-border-muted" />
  );
}
