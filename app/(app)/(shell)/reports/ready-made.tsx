import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

/** The ready-made reports, each a link to its own page. */
export function ReadyMade({
  builder,
  money,
}: {
  /** While it's on, two of them open in the report view. */
  builder: boolean;
  /** Also "Who owes what", for those who may see money. */
  money: boolean;
}) {
  // Descriptions other than the first are placeholder copy, not yet worded by
  // the designer.
  const reports = [
    {
      href: "/reports/attendance",
      name: "Attendance across events",
      about: "Who came to each event this term",
    },
    ...(money
      ? [
          {
            href: builder ? "/reports/new?ready=who-owes-what" : "/money",
            name: "Who owes what",
            about: "What each member still owes.",
          },
        ]
      : []),
    {
      href: builder
        ? "/reports/new?ready=member-details"
        : "/reports/member-details",
      name: "Member details",
      about: "Every member, with the details you can see.",
    },
  ];
  return (
    <section
      aria-labelledby="ready-made"
      className="overflow-hidden rounded-md border border-border-default"
    >
      <h2
        id="ready-made"
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        Ready-made
      </h2>
      <ul>
        {reports.map((r) => (
          <li
            key={r.href}
            className="border-t border-border-muted first:border-t-0"
          >
            <Link
              href={r.href}
              className="flex min-h-12 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
            >
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>{r.name}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {r.about}
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 text-fg-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
