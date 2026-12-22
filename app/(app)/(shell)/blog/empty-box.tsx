import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The empty state: an icon, what's missing, and what to do about it. */
export function EmptyBox({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
      <Icon aria-hidden className="size-6 text-fg-muted" />
      <p className="text-base leading-6 font-semibold wrap-anywhere">{title}</p>
      {text && <p className="text-fg-muted">{text}</p>}
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}
