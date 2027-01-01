import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

/** The status line: a 16px icon in its tone, then the words in 600. */
export function Status({
  icon,
  under,
  children,
}: {
  icon: ReactNode;
  under?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-20 flex-1">
      <p className="flex items-start gap-2 [&_svg]:mt-[3px] [&_svg]:size-4 [&_svg]:shrink-0 page-lg:[&_svg]:mt-0.5">
        {icon}
        <span className="min-w-0 font-semibold wrap-anywhere">{children}</span>
      </p>
      {under && <p className={cn("pl-6 text-fg-muted", TYPE.small)}>{under}</p>}
    </div>
  );
}
