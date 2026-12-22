"use client";

import { ChevronsUpDown, KeyRound, LogOut, Settings, User } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { POPUPS_SHOWN_KEY } from "@/lib/announcements";
import { dropPushSubscription, pushDeviceHeader } from "@/lib/push-device";
import { dropKept } from "@/lib/kept-forms";
import { cn } from "@/lib/utils";
import { useShell } from "./nav";

/** Ends the session with Better Auth, then opens the sign-in screen. */
export function useSignOut(onFail?: () => void) {
  const router = useRouter();
  const { systemAdmin } = useShell();
  return async () => {
    const device = await pushDeviceHeader();
    const ended = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { ...device, "content-type": "application/json" },
      body: "{}",
      // A request that hangs counts as failed.
      signal: AbortSignal.timeout(15_000),
    }).then(
      (res) => res.ok,
      () => false,
    );
    if (!ended) {
      // The session is still live, so stay on the page and say so.
      onFail?.();
      toast.error("Couldn't sign out. Check your connection and try again.", {
        id: "sign-out",
      });
      return;
    }
    // The next sign-in is a new visit, so the news window may open again.
    sessionStorage.removeItem(POPUPS_SHOWN_KEY);
    dropKept(sessionStorage);
    await dropPushSubscription();
    router.replace(systemAdmin ? "/system/sign-in" : "/");
    router.refresh();
  };
}

/** The member's initials on the avatar background, until members have photos. */
export function Avatar({ size }: { size: 24 | 32 }) {
  const { member } = useShell();
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-avatar-bg font-semibold text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)]",
        size === 24 ? "size-6 text-xs" : "size-8 text-[13px]",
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
  const { member, profileOn, permissionsHref, systemAdmin } = useShell();
  const signOut = useSignOut();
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
            variant === "avatar" && "size-11 justify-center rounded-full",
            variant === "sidebar" && "min-h-10 w-full gap-2 px-2 text-left",
            variant === "strip" && "size-10 justify-center",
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
          <p className="line-clamp-2 text-[15px] leading-5 font-semibold md:leading-[22px] lg:text-sm lg:leading-5">
            {member.name}
          </p>
          <p className="truncate text-[13px] leading-[18px] text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-[18px]">
            {member.email}
          </p>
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
        {/* The system admin's Settings is in its navigation. */}
        {!systemAdmin && (
          <>
            <DropdownMenuItem asChild>
              <Link href="/settings">
                <Settings aria-hidden />
                Settings
              </Link>
            </DropdownMenuItem>
            {permissionsHref && (
              <DropdownMenuItem asChild>
                <Link href={permissionsHref}>
                  <KeyRound aria-hidden />
                  Your permissions
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={signOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
