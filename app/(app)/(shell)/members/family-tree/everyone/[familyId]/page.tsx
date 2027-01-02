import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { TYPE } from "@/components/ui/type";
import {
  byPlace,
  familyName,
  indexTree,
  lineName,
  type TreePerson,
} from "@/lib/family-tree";
import { plural } from "@/lib/counted-words";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadTree } from "@/server/family-tree";
import { getRequestViewer } from "@/server/request";

// Everyone in a family: one box per line, members grouped by PNM class,
// newest first.
export const instant = false;
export default async function EveryonePage({
  params,
}: PageProps<"/members/family-tree/everyone/[familyId]">) {
  await requireFeature("family-tree");
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const { familyId } = await params;
  const tree = await loadTree(getDb(), viewer);
  if (!tree) notFound();
  const index = indexTree(tree);
  const family = index.families.get(z.uuid().safeParse(familyId).data ?? "");
  if (!family) notFound();
  const lines = index.linesOf(family.id);

  /** "Active · Big: Aisha Mohammed". */
  const about = (p: TreePerson) => {
    const bigs = index
      .bigsOf(p.id)
      .filter((l) => l.official)
      .map((l) => index.people.get(l.bigId)!.name);
    const also = index
      .familiesOf(p.id)
      .filter((id) => id !== null && id !== family.id)
      .map((id) => familyName(index.families.get(id!)));
    return [
      p.status,
      bigs.length
        ? `${bigs.length > 1 ? "Bigs" : "Big"}: ${bigs.join(", ")}`
        : "Starts the line",
      also.length && `Also in the ${also.join(", ")}`,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  return (
    <Page
      title={`Everyone in the ${familyName(family)}`}
      width="list"
      sub={`${plural(index.count(index.membersOf(family.id)), "member")} in ${plural(lines.length, "line")}`}
    >
      <div className="flex flex-col gap-4">
        {lines.length === 0 && (
          <p className="text-fg-muted">
            No lines in the {familyName(family)} yet.
          </p>
        )}
        {lines.map((line) => {
          const people = line.memberIds
            .map((id) => index.people.get(id)!)
            .filter((p) => !p.gone);
          if (people.length === 0) return null;
          // Newest class first; by first name within it.
          const sorted = [...people].sort(
            (a, b) =>
              (b.classStart ?? "").localeCompare(a.classStart ?? "") ||
              byPlace(a, b),
          );
          const classes = Map.groupBy(sorted, (p) =>
            p.pnmClass ? `${p.pnmClass} PNM class` : "No PNM class",
          );
          const title = lineName(index.people.get(line.rootId)!);
          return (
            <section
              key={line.rootId}
              aria-label={title}
              className="overflow-hidden rounded-md border border-border-default bg-canvas"
            >
              <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
                <h2 className={TYPE.sectionTitle}>{title}</h2>
                <span className="rounded-full bg-counter-bg px-1.5 text-xs">
                  {people.length}
                </span>
              </div>
              {[...classes].map(([heading, members]) => (
                <div key={heading}>
                  <h3 className="border-b border-border-muted bg-canvas-subtle px-4 py-1.5 text-xs font-semibold text-fg-muted">
                    {heading}
                  </h3>
                  <ul>
                    {members.map((p) => (
                      <li key={p.id} className="border-b border-border-muted">
                        <Link
                          href={`/members/${p.id}`}
                          className="flex min-h-15 items-center gap-3 px-4 py-2 focus-inside hover:bg-control-hover lg:min-h-13"
                        >
                          <MemberAvatar
                            initials={p.initials}
                            size={40}
                            photoUrl={p.photoUrl}
                            className="lg:size-8 lg:text-[0.8125rem]"
                          />
                          <span className="min-w-0">
                            <span className={cn("block", TYPE.itemTitle)}>
                              {p.name}
                              {p.pronouns && (
                                <span
                                  className={cn(
                                    "ml-1 font-normal text-fg-muted",
                                    TYPE.small,
                                  )}
                                >
                                  {p.pronouns}
                                </span>
                              )}
                            </span>
                            <span
                              className={cn("block text-fg-muted", TYPE.small)}
                            >
                              {about(p)}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </Page>
  );
}
