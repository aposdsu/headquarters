"use client";

import { ChevronsUpDown, LogOut, Settings, User } from "lucide-react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useShell } from "./nav";
import { signOut } from "./sign-out";

/** Where signing out leads: members and the system admin sign in apart. */
export function useSignInPage() {
  return useShell().systemAdmin ? "/system/sign-in" : "/";
}

/** The member's initials on the avatar background, until members have photos. */
export function Avatar({ size }: { size: 24 | 32 }) {
  const { member } = useShell();
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-avatar-bg font-semibold text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)]",
        size === 24 ? "size-6 text-xs" : "size-8 text-[0.8125rem]",
      )}
    >
      {member.initials}
    </span>
  );
}

/**
 * The account menu: from the
 * avatar in the phone and tablet app bar, or upward from the account button
 * at the bottom of the desktop sidebar.
 */
export function AccountMenu({
  variant,
}: {
  variant: "avatar" | "sidebar" | "strip";
}) {
  const { member, profileOn, systemAdmin } = useShell();
  const to = useSignInPage();
  return (
    // Not modal: a modal menu hides the rest of the page from screen readers
    // with aria-hidden while its links stay focusable.
    <DropdownMenu modal={false}>
      {/* Without JavaScript, the trigger is a link to the menu page, which
          has the same choices ((shell)/menu/page.tsx). */}
      <DropdownMenuTrigger asChild>
        <a
          href="/menu"
          role="button"
          onClick={(e) => e.preventDefault()}
          className={cn(
            "flex items-center rounded-md hover:bg-control-hover",
            variant === "avatar" &&
              "h-11 w-[min(2.75rem,20vw)] justify-center rounded-full",
            variant === "sidebar" &&
              "min-h-10 w-full gap-2 px-2 text-left focus-visible:-outline-offset-2",
            variant === "strip" &&
              "size-10 justify-center focus-visible:-outline-offset-2",
          )}
        >
          <Avatar size={variant === "avatar" ? 32 : 24} />
          {variant !== "sidebar" && (
            <span className="sr-only">{member.name}</span>
          )}
          {variant === "sidebar" && (
            <>
              <span className="min-w-0 flex-1 truncate font-semibold">
                {member.name}
              </span>
              <ChevronsUpDown aria-hidden className="size-4 text-fg-muted" />
            </>
          )}
        </a>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={variant === "avatar" ? "bottom" : "top"}
        align={variant === "avatar" ? "end" : "start"}
      >
        <div className="px-2 py-1">
          <p className="line-clamp-2 text-[0.9375rem] leading-5 font-semibold md:leading-5.5 lg:text-sm lg:leading-5">
            {member.name}
          </p>
          <p className="truncate text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5">
            {member.email}
          </p>
          {systemAdmin && (
            <p className="text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5">
              System admin
            </p>
          )}
        </div>
        <DropdownMenuSeparator />
        {profileOn && (
          <DropdownMenuItem asChild>
            <Link href="/profile">
              <User aria-hidden />
              Your profile
            </Link>
          </DropdownMenuItem>
        )}
        {/* The system admin's Settings is in its navigation; their own
            account is one of its pages. */}
        {systemAdmin ? (
          <>
            <DropdownMenuItem asChild>
              <Link href="/system/settings/account">
                <User aria-hidden />
                Your account
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : (
          <>
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings aria-hidden />
                Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          onSelect={() => void signOut({ to, system: systemAdmin })}
        >
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
