import { cn } from "@/lib/utils";

// DESIGN.md › Components › Avatar: a circle with a 1px inner outline. Until
// members have photos (their own ticket), it shows their initials in
// fg-muted 600 on avatar-bg, at the initials size for each avatar size.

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
  className,
}: {
  initials: string;
  size: AvatarSize;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-avatar-bg font-semibold text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)]",
        SIZE[size],
        className,
      )}
    >
      {initials}
    </span>
  );
}
