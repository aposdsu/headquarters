"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

// Avatar: a circle with a 1px inner outline. It shows the member's photo, and
// their initials in fg-muted 600 on avatar-bg, at the initials size for each
// avatar size, until the photo loads or when it can't.

const SIZE = {
  24: "size-6 text-xs",
  32: "size-8 text-[13px]",
  40: "size-10 text-sm",
  96: "size-24 text-[32px]",
  128: "size-32 text-[40px]",
} as const;

export type AvatarSize = keyof typeof SIZE;

export function MemberAvatar({
  initials,
  size,
  photoUrl,
  className,
}: {
  initials: string;
  size: AvatarSize;
  photoUrl?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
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
      {photoUrl && failed !== photoUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- a signed R2 link, already the right size
        <img
          src={photoUrl}
          alt=""
          onError={() => setFailed(photoUrl)}
          className="absolute inset-0 size-full object-cover"
        />
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_0_0_1px_var(--logo-outline)]" />
    </span>
  );
}
