import Link from "next/link";
import { cn } from "@/lib/utils";

// Reports' tabs, each its own address: links, so they work as any page does.

export function ReportsTabs({
  current,
  builder,
  profiles,
  term,
}: {
  current: "overview" | "progress" | "profiles" | "custom";
  /**
   * Whether the report builder is on. Custom reports has its own address then,
   * and Reports opens on Overview; without it, Reports is Custom reports.
   */
  builder: boolean;
  /** Whether they may see whose profile needs fixing. */
  profiles: boolean;
  /** The term asked for in the address, which goes with every tab. */
  term?: string;
}) {
  const query = term ? `?term=${encodeURIComponent(term)}` : "";
  const tabs = [
    ...(builder
      ? [{ id: "overview", label: "Overview", href: "/reports" }]
      : []),
    { id: "progress", label: "Member progress", href: "/reports/progress" },
    ...(profiles
      ? [{ id: "profiles", label: "Profiles", href: "/reports/profiles" }]
      : []),
    {
      id: "custom",
      label: "Custom reports",
      href: builder ? "/reports/custom" : "/reports",
    },
  ];
  return (
    <nav
      aria-label="Reports"
      className="mb-4 flex [scrollbar-width:none] gap-2 overflow-x-auto border-b border-border-default [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={`${t.href}${query}`}
          prefetch={false}
          aria-current={t.id === current ? "page" : undefined}
          className={cn(
            "group relative flex h-12 shrink-0 items-center px-2 whitespace-nowrap outline-none!",
            t.id === current &&
              "font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-tab-indicator",
          )}
        >
          {/* The ring is on this shape, clear of the current tab's line and
              of the row's edge, which cuts off anything outside it. */}
          <span className="-mx-2 flex h-8 items-center rounded-md px-2 -outline-offset-2 outline-(--focus-ring) group-focus-visible:outline-2 hover:bg-control-hover">
            {t.label}
          </span>
        </Link>
      ))}
    </nav>
  );
}
