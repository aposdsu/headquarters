import { Network, Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Page } from "@/app/(app)/_shell/page-frame";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { indexTree } from "@/lib/family-tree";
import { plural } from "@/lib/counted-words";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadTree } from "@/server/family-tree";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";

// Manage families: the chapter's families and the lines in no family.
export const instant = false;
export default async function FamiliesPage() {
  await requireFeature("family-tree");
  const [viewer, access] = await Promise.all([
    getRequestViewer(),
    getRequestAccess(),
  ]);
  if (!viewer || !access || !can(access, "manage-families")) notFound();
  const tree = await loadTree(getDb(), viewer);
  if (!tree) notFound();
  const index = indexTree(tree);
  const counts = (scope: string) =>
    `${plural(index.linesOf(scope).length, "line")} · ${plural(index.count(index.membersOf(scope)), "member")}`;
  const none = index.linesOf("none");
  return (
    <Page
      title="Families"
      width="list"
      actions={
        <Link
          href="/members/family-tree/families/new"
          className={buttonClass("primary", "control")}
        >
          <Plus aria-hidden />
          New family
        </Link>
      }
    >
      <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
        {index.data.families.map((f) => (
          <li key={f.id} className="border-b border-border-muted">
            <Link
              href={`/members/family-tree/families/${f.id}`}
              className="flex min-h-15 items-center gap-3 px-4 py-2 focus-inside hover:bg-control-hover"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-avatar-bg text-fg-muted">
                <Network aria-hidden className="size-4" />
              </span>
              <span>
                <span className={cn("block", TYPE.itemTitle)}>{f.name}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {counts(f.id)}
                </span>
              </span>
            </Link>
          </li>
        ))}
        <li className="px-4 py-3">
          <span className={cn("block", TYPE.itemTitle)}>No family</span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {plural(none.length, "line")} ·{" "}
            {plural(index.count(index.membersOf("none")), "member")}. Lines that
            aren&rsquo;t in a family.
          </span>
        </li>
      </ul>
    </Page>
  );
}
