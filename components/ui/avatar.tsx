import { User } from "lucide-react";
import type { ComponentType } from "react";
import { AvatarPhoto } from "./avatar-photo";
import { cn } from "@/lib/utils";

// Avatar: a circle with a 1px inner outline. It shows the member's photo, and
// their initials in fg-muted 600 on avatar-bg, at the initials size for each
// avatar size, until the photo loads or when it can't.

const SIZE = {
  24: "size-6 text-xs",
  32: "size-8 text-[0.8125rem]",
  40: "size-10 text-sm",
  64: "size-16 text-xl",
  96: "size-24 text-[2rem]",
  128: "size-32 text-[2.5rem]",
} as const;

export type AvatarSize = keyof typeof SIZE;

/** The person icon for someone with no name to show, in each avatar size. */
const FORMER_ICON: Record<AvatarSize, string> = {
  24: "size-3",
  32: "size-4",
  40: "size-4",
  64: "size-7",
  // A profile's avatar is 96px, and 128px on desktop.
  96: "size-10 lg:size-14",
  128: "size-14",
};

export function MemberAvatar({
  initials,
  size,
  photoUrl,
  onPhotoFailed,
  lazyPhoto,
  className,
}: {
  initials: string;
  size: AvatarSize;
  photoUrl?: string | null;
  /** Where something else than the initials takes its place. */
  onPhotoFailed?: () => void;
  /** Asks for the photo only once it's near the screen, never while hidden. */
  lazyPhoto?: boolean;
  className?: string;
}) {
  if (!initials && !photoUrl) {
    return <FormerMemberAvatar size={size} className={className} />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-avatar-bg font-semibold text-fg-muted",
        SIZE[size],
        className,
      )}
    >
      {initials}
      {photoUrl && (
        <AvatarPhoto url={photoUrl} onFailed={onPhotoFailed} lazy={lazyPhoto} />
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_var(--logo-outline)]" />
    </span>
  );
}

/**
 * Someone whose account was deleted: a person icon and no initials. The words
 * "Former member" beside it say who.
 */
export function FormerMemberAvatar({
  size,
  className,
}: {
  size: AvatarSize;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-avatar-bg text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)]",
        SIZE[size],
        className,
      )}
    >
      <User className={FORMER_ICON[size]} />
    </span>
  );
}

/**
 * Anything that isn't a person (an account type, group or position): a
 * square with a 6px radius and a 16px icon, as GitHub draws teams.
 */
export function SquareAvatar({
  icon: Icon,
  size,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  size: 24 | 32;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md bg-avatar-bg text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)]",
        size === 24 ? "size-6" : "size-8",
        className,
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}
