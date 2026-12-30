import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";

/** One box of a position's or a group's details, named by its header. */
export function DetailBox({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-11 items-center gap-2 rounded-t-md border-b border-border-default bg-canvas-subtle px-4 py-2">
        <h3 className={TYPE.sectionTitle}>{title}</h3>
        {aside && <span className="ml-auto">{aside}</span>}
      </div>
      {children}
    </section>
  );
}
