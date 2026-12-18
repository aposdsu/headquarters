import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** A facts box row: its icon, then what's said. */
export function Fact({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3 border-border-muted px-4 py-3 not-first:border-t">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}
